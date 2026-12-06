import { createHash } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { dirname, join } from 'node:path';
import { executionLock } from '../execution/lock.js';
import type { ExecutionRecord } from '../execution/controller.js';
import type { EnvironmentManager } from './manager.js';
import { inspectRetainedGit } from './git.js';
import { run, within } from './system.js';
import type { CleanupStage, Environment } from './types.js';

function manifest(manager: EnvironmentManager, id: string): Environment {
  const environment = manager.store.environment(id);
  if (!environment) throw new Error('No retained environment');
  const { cleanup, ...recorded } = environment;
  const task = manager.store.get(id);
  if (
    !/^[a-f0-9-]{36}$/.test(environment.owner) ||
    environment.root !== join(task.project.taskRoot, environment.owner) ||
    environment.worktree !== join(environment.root, 'worktree') ||
    realpathSync(task.project.taskRoot) !== task.project.taskRoot
  )
    throw new Error('Task path ownership mismatch');
  const path = join(manager.control(environment), 'manifest.json');
  const info = lstatSync(path);
  if (
    realpathSync(path) !== path ||
    !info.isFile() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0 ||
    !isDeepStrictEqual(JSON.parse(readFileSync(path, 'utf8')), recorded)
  )
    throw new Error('Supervisor manifest ownership mismatch');
  return cleanup ? { ...recorded, cleanup } : recorded;
}

function filesystem(environment: Environment, path: string): boolean {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return false;
  if (
    !info.isDirectory() ||
    realpathSync(path) !== path ||
    info.dev !== environment.filesystem?.device ||
    info.ino !== environment.filesystem.inode
  )
    throw new Error('Task filesystem ownership mismatch');
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8')
    .split('\n')
    .map((line) =>
      line
        .split(' ')[4]
        ?.replace(/\\([0-7]{3})/g, (_, octal: string) =>
          String.fromCharCode(parseInt(octal, 8)),
        ),
    );
  if (mounts.some((mount) => mount && within(path, mount)))
    throw new Error(
      'Mounted filesystems inside task storage require manual handling',
    );
  return true;
}

export function inspectEnvironment(manager: EnvironmentManager, id: string) {
  const unlock = executionLock(manager.store.path);
  try {
    const environment = manifest(manager, id);
    const retained = filesystem(environment, environment.root);
    const tomb = environment.root + '.cleanup';
    const storage = retained
      ? environment.root
      : environment.cleanup === 'filesystem' && filesystem(environment, tomb)
        ? tomb
        : null;
    return {
      taskId: id,
      status: environment.status,
      stage: environment.stage,
      owner: environment.owner,
      provisioningAttempt: environment.attemptId,
      worktree: environment.worktree,
      root: environment.root,
      manifest: join(manager.control(environment), 'manifest.json'),
      filesystem: environment.filesystem,
      base: environment.base,
      branch: environment.branch,
      git:
        retained && environment.status === 'ready'
          ? inspectRetainedGit(environment)
          : null,
      diskBytes: storage
        ? Number(run('du', ['-sx', '-B1', '--', storage]).split(/\s+/)[0])
        : 0,
      database: environment.database?.identity,
      resources: environment.resources,
      ports: environment.ports,
      cleanup: environment.cleanup ?? null,
    };
  } finally {
    unlock();
  }
}

export function cleanupEnvironment(manager: EnvironmentManager, id: string) {
  const unlock = executionLock(manager.store.path);
  try {
    const environment = manifest(manager, id);
    const { store, runtime } = manager;
    const candidate = store.latestExecution(id) as ExecutionRecord | null;
    if (
      environment.status !== 'ready' ||
      store.get(id).status !== 'candidate-ready' ||
      store.activeExecution(id) ||
      !candidate?.finishedAt ||
      !candidate.reviewSha256 ||
      !candidate.dockerDaemon ||
      !store
        .reviews(id)
        .some(
          (review) =>
            review.decision === 'accepted' &&
            review.attemptId === candidate.attemptId &&
            review.candidateSha256 === candidate.reviewSha256,
        )
    )
      throw new Error(
        'Cleanup requires an inactive, independently accepted candidate',
      );
    if (environment.cleanup === 'complete') {
      if (
        [environment.root, environment.root + '.cleanup'].some((path) =>
          lstatSync(path, { throwIfNoEntry: false }),
        )
      )
        throw new Error('Unexpected path after completed cleanup');
      return { cleaned: true };
    }
    const raw = readFileSync(
      join(candidate.artifacts, 'review-snapshot.stdout'),
    );
    if (
      createHash('sha256').update(raw).digest('hex') !== candidate.reviewSha256
    )
      throw new Error('Retained review evidence digest mismatch');

    const tomb = environment.root + '.cleanup';
    const rootExists = filesystem(environment, environment.root);
    const tombExists = filesystem(environment, tomb);
    if (
      (rootExists && tombExists) ||
      (tombExists && environment.cleanup !== 'filesystem') ||
      (!rootExists && environment.cleanup !== 'filesystem')
    )
      throw new Error('Unexpected task filesystem state');
    const protectWork = () => {
      const allowed = new Set([
        'worktree',
        'store.git',
        'environment.json',
        'database.json',
        'home',
        'build',
        'cache',
        'uploads',
        'opencode-data',
        'opencode-config',
        'opencode-state',
        'empty-gh',
      ]);
      if (readdirSync(environment.root).some((entry) => !allowed.has(entry)))
        throw new Error('Unexpected task-root files require manual handling');
      const state = inspectRetainedGit(environment);
      if (
        state.head !== environment.base ||
        state.localCommits.length ||
        state.changes.length
      )
        throw new Error(
          'Cleanup refused because the task has local commits or worktree changes',
        );
    };
    if (rootExists) protectWork();

    const save = (stage: CleanupStage) =>
      store.recordEnvironmentCleanup(id, stage);
    if (environment.cleanup !== 'filesystem') {
      const control = manager.control(environment);
      const { databaseId, workerId, volumeName } = environment.resources;
      if (
        ![databaseId, workerId].every(
          (value) => value && /^[a-f0-9]{64}$/.test(value),
        )
      )
        throw new Error('Missing recorded container identities');
      const docker = (...args: string[]) => runtime.execute('docker', args);
      const verifyDaemon = () => {
        if (docker('info', '--format', '{{.ID}}') !== candidate.dockerDaemon)
          throw new Error('Docker daemon ownership mismatch');
      };
      verifyDaemon();
      const owned = docker(
        'ps',
        '-a',
        '--no-trunc',
        '--filter',
        `label=code-foundry.owner=${environment.owner}`,
        '--format',
        '{{.ID}}',
      )
        .split('\n')
        .filter(Boolean);
      const containers = docker(
        'ps',
        '-a',
        '--no-trunc',
        '--format',
        '{{.ID}}',
      ).split('\n');
      const attempts = store.executions(id) as ExecutionRecord[];
      const executionIds = new Set(
        attempts.flatMap((attempt) =>
          attempt.finishedAt && attempt.dockerDaemon === candidate.dockerDaemon
            ? (attempt.containers ?? [])
            : [],
        ),
      );
      if (
        owned.some(
          (value) =>
            value !== databaseId &&
            value !== workerId &&
            !executionIds.has(value),
        )
      )
        throw new Error('Unexpected task containers require reconciliation');
      const stoppedExecutions = containers.filter((container) =>
        executionIds.has(container),
      );
      for (const container of stoppedExecutions) {
        const identity = docker(
          'inspect',
          '--format',
          '{{.Id}}|{{index .Config.Labels "code-foundry.owner"}}|{{.Image}}|{{.State.Running}}',
          container,
        );
        if (
          !/^[a-f0-9]{64}$/.test(container) ||
          !owned.includes(container) ||
          identity !==
            [
              container,
              environment.owner,
              environment.config.workerImage,
              'false',
            ].join('|')
        )
          throw new Error(
            'Execution container ownership or termination unverified',
          );
      }
      const volumes = docker('volume', 'ls', '--format', '{{.Name}}').split(
        '\n',
      );
      const hasVolume = volumes.includes(volumeName);
      if (hasVolume) runtime.verifyVolume(environment);
      if (
        !environment.cleanup &&
        (!hasVolume ||
          !containers.includes(databaseId!) ||
          !containers.includes(workerId!))
      )
        throw new Error(
          'Recorded runtime resources are missing before cleanup',
        );
      const resources = [
        [workerId!, 'worker'],
        [databaseId!, 'database'],
      ] as const;
      for (const [resource, kind] of resources) {
        if (!containers.includes(resource)) continue;
        runtime.verifyContainer(environment, resource, kind, control);
        if (
          kind === 'worker' &&
          docker('inspect', '--format', '{{.State.Running}}', resource) !==
            'false'
        )
          throw new Error('Active readiness worker refused');
      }
      if (!environment.cleanup) save('runtime');
      for (const container of stoppedExecutions) {
        verifyDaemon();
        docker('rm', container);
      }
      for (const [resource, kind] of resources) {
        if (!containers.includes(resource)) continue;
        verifyDaemon();
        if (kind === 'database') docker('stop', '--time', '2', resource);
        docker('rm', resource);
      }
      if (hasVolume) {
        verifyDaemon();
        runtime.verifyVolume(environment);
        docker('volume', 'rm', volumeName);
      }
      save('filesystem');
    }
    if (rootExists) {
      if (
        !filesystem(environment, environment.root) ||
        filesystem(environment, tomb)
      )
        throw new Error('Task filesystem changed during cleanup');
      protectWork();
      renameSync(environment.root, tomb);
    }
    if (filesystem(environment, tomb)) rmSync(tomb, { recursive: true });
    const parent = openSync(dirname(environment.root), 'r');
    try {
      fsyncSync(parent);
    } finally {
      closeSync(parent);
    }
    save('complete');
    return { cleaned: true };
  } finally {
    unlock();
  }
}
