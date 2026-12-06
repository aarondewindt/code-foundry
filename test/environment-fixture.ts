/** Shared real Git/Docker/PG18 fixture; callers select retention explicitly. */
import {
  spawn,
  spawnSync,
  execFileSync,
  type ChildProcess,
} from 'node:child_process';
import { once } from 'node:events';
import { strict as assert } from 'node:assert';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnvironmentManager } from '../src/environment/manager.js';
import { run } from '../src/environment/system.js';
import { DockerRuntime, reviewedImages } from '../src/environment/runtime.js';
import { QueueStore } from '../src/queue/store.js';
import type { Project } from '../src/queue/config.js';
import type { IssueSnapshot } from '../src/queue/github.js';
import { verifyIntake } from './integration/intake.js';
import type { Environment } from '../src/environment/types.js';

export async function runEnvironmentFixture(options: {
  retainGateways: boolean;
  reportPath?: string;
  verifyFailures?: boolean;
  executionFixture?: boolean;
  reviewFixture?: boolean;
  reviewStageInstruction?: string;
  onReady?: (
    store: QueueStore,
    manager: EnvironmentManager,
    environment: Environment,
    issue: IssueSnapshot,
  ) => Promise<void>;
}) {
  const gateways: ChildProcess[] = [];
  const root = mkdtempSync(join(tmpdir(), 'cf-b2-fixture-'));
  console.log(`Retained integration root: ${root}`);
  for (const name of [
    'source',
    'tasks',
    'private',
    'shared',
    'model1',
    'model2',
  ])
    mkdirSync(join(root, name), { mode: 0o700 });
  const source = join(root, 'source');
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
        },
      },
    ).trim();
  git('init', '-q', '--initial-branch=main', source);
  writeFileSync(
    join(source, '.code-foundry-synthetic'),
    'code-foundry-synthetic-v1\n',
  );
  writeFileSync(join(source, 'fixture.txt'), 'synthetic source\n');
  if (options.executionFixture) {
    writeFileSync(
      join(source, 'clamp.mjs'),
      'export const clamp = (value) => value;\n',
    );
    writeFileSync(
      join(source, 'clamp.test.mjs'),
      "import {test} from 'node:test'; import assert from 'node:assert/strict'; import {clamp} from './clamp.mjs'; test('bounds',()=>{assert.equal(clamp(-2,0,10),0);assert.equal(clamp(12,0,10),10);});\n",
    );
  }
  git('-C', source, 'add', '.');
  git(
    '-C',
    source,
    '-c',
    'user.name=B2 Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'Disposable synthetic integration seed',
  );
  writeFileSync(join(source, 'fixture.txt'), 'uncommitted source edits\n');
  writeFileSync(join(root, 'shared/attachment.txt'), 'synthetic attachment\n');
  const original = git('-C', source, 'status', '--porcelain');
  const db = join(root, 'private/state.sqlite');
  let store = new QueueStore(db);
  const project: Project = {
    repository: 'synthetic/fixture',
    taskRoot: join(root, 'tasks'),
    validation: [['node', '--test']],
    serviceRefs: { database: 'synthetic-only' },
    defaultProfile: 'local',
    profiles: {
      local: {
        agent: 'build',
        provider: 'ollama',
        model: 'gpt-oss:20b',
        runtimeSeconds: options.executionFixture ? 600 : 120,
        maxToolCalls: 16,
        maxRepairs: options.executionFixture ? 1 : 0,
      },
    },
    allowedOverrides: [],
  };
  let first: { environment: Environment; issue: IssueSnapshot } | undefined;
  let checking: Environment | undefined;
  const report: {
    complete: boolean;
    environments: unknown[];
    manual: string;
    diffs: string[];
    failureChecks: string[];
    error?: string;
    dockerFailure?: string;
    readinessFailure?: {
      exit: string;
      oomKilled: boolean;
      check?: string;
      exception?: string;
      probeLine?: number;
      dockerLogsUnavailable?: boolean;
    };
  } = {
    complete: false,
    environments: [],
    diffs: [],
    failureChecks: [],
    manual: options.retainGateways
      ? 'Open both printed worktree paths in host VS Code and a devcontainer with identical absolute mounts; verify editing/diff. This is not automated.'
      : 'Guest evidence only. Actual Ubuntu/VS Code path editing and deployment enforcement remain separate host acceptance.',
  };
  const diagnosticRuntime = new DockerRuntime((program, args, input) => {
    try {
      return run(program, args, input);
    } catch (error) {
      if (
        program === 'docker' &&
        [
          'create',
          'exec',
          'info',
          'inspect',
          'start',
          'stop',
          'volume',
        ].includes(args[0] ?? '')
      )
        report.dockerFailure =
          args[0] === 'start' && args.includes('--attach')
            ? 'start-readiness-probe'
            : args[0]!;
      throw error;
    }
  });
  try {
    for (const number of [1, 2]) {
      const modelGateway = join(root, `model${number}`);
      const gateway = spawn(
        'python3',
        ['runtime/environment/model_gateway.py', modelGateway, 'gpt-oss:20b'],
        { stdio: 'ignore', detached: options.retainGateways },
      );
      gateways.push(gateway);
      let startupFailed = false;
      gateway.on('error', () => {
        startupFailed = true;
      });
      if (options.retainGateways) gateway.unref();
      const until = Date.now() + 5000;
      while (!existsSync(join(root, `model${number}.gateway.json`))) {
        if (startupFailed || gateway.exitCode !== null || Date.now() > until)
          throw new Error('Supervisor model gateway did not start');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const issue: IssueSnapshot = {
        repository: project.repository,
        number,
        url: `https://github.com/synthetic/fixture/issues/${number}`,
        title: 'Explicit synthetic integration fixture',
        body: options.reviewFixture
          ? 'Implement clamp and preserve clamp.test.mjs.\n\n- [ ] Clamp values to the inclusive bounds.\n- [ ] Document the boundary with an "inclusive bounds" source comment in clamp.mjs.' +
            (options.reviewStageInstruction ?? '')
          : options.executionFixture
            ? 'Explicitly approved synthetic implementation ticket: implement named ESM clamp(value,min,max), returning min for values below min, max above max, and the unchanged value otherwise. Change only clamp.mjs and preserve clamp.test.mjs. No network, external services, GitHub operations or publication are authorized. This local fixture is not a GitHub issue admission.'
            : 'Synthetic verification, not a GitHub issue admission',
        state: 'open',
        labels: [],
        comments: [],
        milestone: null,
        blockers: [],
        dependenciesVerified: true,
        dependencyLimitation: null,
        fetchedAt: new Date().toISOString(),
      };
      const manager = new EnvironmentManager(store, db, diagnosticRuntime);
      const config = {
        source,
        shared: join(root, 'shared'),
        modelGateway,
        workerImage: reviewedImages.worker,
        databaseImage: reviewedImages.database,
      };
      const intake =
        options.reviewFixture && number === 1
          ? verifyIntake(db, join(root, 'private'), issue, project, config)
          : undefined;
      const task =
        intake?.task ??
        store.enqueue(
          issue,
          project,
          'Operator explicitly invoked disposable integration verification',
        );
      const env =
        intake?.environment ?? manager.prepare(task.id, issue, config);
      if ('blocked' in env) throw new Error('Synthetic task blocked');
      if (intake)
        report.failureChecks.push(
          'cli-open-blocker-refused-before-preparation',
        );
      assert.equal(env.status, 'ready');
      assert.equal(git('-C', source, 'status', '--porcelain'), original);
      assert.equal(
        readFileSync(join(source, 'fixture.txt'), 'utf8'),
        'uncommitted source edits\n',
      );
      assert.equal(
        readFileSync(join(root, 'shared/attachment.txt'), 'utf8'),
        'synthetic attachment\n',
      );
      writeFileSync(join(env.worktree, 'fixture.txt'), `task ${number} only\n`);
      assert.ok(
        git('-C', env.worktree, 'diff').includes(`+task ${number} only`),
      );
      report.environments.push(env);
      report.diffs.push(git('-C', env.worktree, 'diff'));
      store.close();
      store = new QueueStore(db);
      assert.deepEqual(store.environment(task.id), env);

      if (number === 1)
        first = { environment: env, issue: intake?.issue ?? issue };
      if (options.verifyFailures) {
        const manifest = join(root, `model${number}.gateway.json`);
        const originalManifest = readFileSync(manifest, 'utf8');
        try {
          const changed = JSON.parse(originalManifest) as { model: string };
          changed.model = 'forbidden';
          writeFileSync(manifest, JSON.stringify(changed));
          assert.throws(() =>
            new EnvironmentManager(store, db, diagnosticRuntime).check(env),
          );
        } finally {
          writeFileSync(manifest, originalManifest);
        }
        assert.equal(
          new DockerRuntime().gatewayIdentity(env.config, env.model),
          env.gatewayIdentity,
        );
        report.failureChecks.push(`gateway-substitution-denied:${number}`);
      }
      console.log(
        JSON.stringify({
          taskId: task.id,
          worktree: env.worktree,
          ready: true,
        }),
      );
    }
    const environments = store.list().map((t) => store.environment(t.id)!);
    assert.notEqual(
      environments[0]!.resources.databaseId,
      environments[1]!.resources.databaseId,
    );
    assert.notEqual(environments[0]!.root, environments[1]!.root);
    if (first && options.onReady) {
      checking = first.environment;
      await options.onReady(
        store,
        new EnvironmentManager(store, db, diagnosticRuntime),
        first.environment,
        first.issue,
      );
      checking = undefined;
    }
    for (const environment of environments.slice(1)) {
      checking = environment;
      new EnvironmentManager(store, db, diagnosticRuntime).check(environment);
      checking = undefined;
    }
    report.complete = true;
  } catch (error) {
    report.error =
      error instanceof Error ? error.message : 'Integration failed';
    const failed = store
      .list()
      .map(({ id }) => store.environment(id))
      .find(
        (environment) =>
          environment?.status === 'failed' &&
          environment.stage === 'worker-readiness',
      );
    const id = (failed ?? checking)?.resources.workerId;
    if (id && /^[a-f0-9]{64}$/.test(id)) {
      try {
        const runtime = new DockerRuntime();
        const [exit = '', oomKilled] = runtime
          .execute('docker', [
            'inspect',
            '--format',
            '{{.State.ExitCode}} {{.State.OOMKilled}}',
            id,
          ])
          .split(' ');
        // Docker logs can contain task data. Persist only fixed-format diagnostic identifiers.
        const logs = spawnSync('docker', ['logs', '--tail', '30', id], {
          encoding: 'utf8',
          timeout: 10000,
          maxBuffer: 32768,
          env: {
            PATH: process.env.PATH ?? '/usr/bin:/bin',
            HOME: '/nonexistent',
            LC_ALL: 'C',
          },
        });
        const diagnostic = [logs.stdout, logs.stderr].join('\n');
        const check =
          /^RuntimeError: Readiness check failed: ([a-zA-Z]+)(?::[^\n]*)?$/m.exec(
            diagnostic,
          )?.[1];
        const exception =
          /^(?:[a-z_]+\.)*(TimeoutExpired|CalledProcessError|TimeoutError|ConnectionResetError|ConnectionRefusedError|FileNotFoundError|PermissionError|JSONDecodeError|OSError|RuntimeError|ValueError|KeyError|RemoteDisconnected):/m.exec(
            diagnostic,
          )?.[1];
        const probeLine =
          /File "<string>", line ([1-9][0-9]{0,3}), in <module>/.exec(
            diagnostic,
          )?.[1];
        report.readinessFailure = {
          exit,
          oomKilled: oomKilled === 'true',
          ...(check ? { check } : {}),
          ...(exception ? { exception } : {}),
          ...(probeLine ? { probeLine: Number(probeLine) } : {}),
          ...(logs.status !== 0 ? { dockerLogsUnavailable: true } : {}),
        };
      } catch {
        // Preserve the original preparation failure if inspection also fails.
      }
    }
  } finally {
    store.close();
    if (!options.retainGateways) {
      for (const gateway of gateways) {
        try {
          if (
            gateway.exitCode !== null ||
            gateway.signalCode !== null ||
            !gateway.pid
          )
            continue;
          const exited = once(gateway, 'exit', {
            signal: AbortSignal.timeout(3000),
          });
          gateway.kill('SIGTERM');
          try {
            await exited;
          } catch {
            const killed = once(gateway, 'exit', {
              signal: AbortSignal.timeout(3000),
            });
            gateway.kill('SIGKILL');
            await killed;
          }
        } catch {
          report.complete = false;
          report.error = 'Fixture gateway termination unverified';
        }
      }
    }
    writeFileSync(
      options.reportPath ?? join(root, 'report.json'),
      JSON.stringify(report, null, 2),
      {
        mode: 0o600,
      },
    );
    console.log(
      options.retainGateways
        ? 'Host fixture resources and gateways retained; no automatic cleanup occurred.'
        : 'Fixture resources retained by the manager; outer disposable VM owns guest teardown.',
    );
  }

  return { root, ...report };
}
