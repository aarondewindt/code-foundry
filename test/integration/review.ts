import { fixtureCli } from './intake.js';
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cleanupEnvironment,
  inspectEnvironment,
} from '../../src/environment/retention.js';
import { DockerRuntime } from '../../src/environment/runtime.js';
import { git, run } from '../../src/environment/system.js';
import { EnvironmentManager } from '../../src/environment/manager.js';
import type { Environment } from '../../src/environment/types.js';
import {
  ExecutionController,
  type ExecutionRecord,
} from '../../src/execution/controller.js';
import type { IssueSnapshot } from '../../src/queue/github.js';
import type { QueueStore } from '../../src/queue/store.js';
import { parseReview } from '../../src/review/findings.js';
import { reviewPackage } from '../../src/review/package.js';

export async function verifyReviewCorrection(
  store: QueueStore,
  manager: EnvironmentManager,
  environment: Environment,
  issue: IssueSnapshot,
  initial: ExecutionRecord,
) {
  const controller = new ExecutionController(store, manager);
  const id = environment.taskId;
  assert.equal(initial.outcome, 'candidate-ready');
  assert.throws(
    () => cleanupEnvironment(manager, id),
    /independently accepted/,
  );
  const first = reviewPackage(store, id, '/home/cf/first-review.json');
  const before = JSON.parse(readFileSync(first.output, 'utf8')) as {
    acceptanceCriteria: { text: string }[];
    candidate: { patch: string; changedFiles: string[] };
    executionHistory: { attemptId: string }[];
  };
  assert.ok(before.candidate.changedFiles.includes('clamp.mjs'));
  assert.equal(before.acceptanceCriteria.length, 2);
  assert.doesNotMatch(before.candidate.patch, /inclusive bounds/);
  const finding = store.recordReview(
    id,
    parseReview({
      attemptId: first.attemptId,
      candidateSha256: first.candidateSha256,
      reviewer: 'Independent representative fixture review',
      decision: 'changes-requested',
      summary:
        'The implementation passes validation but omits the required bounds comment.',
      findings: [
        {
          severity: 'minor',
          kind: 'code',
          files: ['clamp.mjs'],
          criteria: [before.acceptanceCriteria[1]!.text],
          explanation:
            'The exported change contains no inclusive bounds comment.',
          request:
            'Add the required inclusive bounds source comment to clamp.mjs.',
        },
      ],
    }),
  );
  const corrected = (await controller.correct(
    id,
    issue,
    finding.id,
    'Representative fixture correction approval',
  )) as { execution: ExecutionRecord };
  assert.equal(corrected.execution.outcome, 'candidate-ready');
  assert.notEqual(initial.session, corrected.execution.session);
  const second = reviewPackage(store, id, '/home/cf/second-review.json');
  const after = JSON.parse(readFileSync(second.output, 'utf8')) as {
    candidate: { patch: string };
    reviewStatus: string;
    reviews: { id: string }[];
    executionHistory: { attemptId: string }[];
  };
  assert.notEqual(first.candidateSha256, second.candidateSha256);
  assert.match(after.candidate.patch, /inclusive bounds/);
  assert.equal(after.reviewStatus, 'pending');
  assert.equal(after.reviews[0]?.id, finding.id);
  assert.equal(before.executionHistory.at(-1)?.attemptId, first.attemptId);
  assert.deepEqual(
    after.executionHistory.map(({ attemptId }) => attemptId),
    [
      ...before.executionHistory.map(({ attemptId }) => attemptId),
      second.attemptId,
    ],
  );
  for (const attempt of [initial, corrected.execution])
    assert.ok(
      attempt.rounds
        .at(-1)
        ?.validation.every(({ result }) => result.exit === 0),
    );
  assert.equal(
    readFileSync(join(environment.worktree, 'clamp.test.mjs'), 'utf8'),
    readFileSync(join(environment.config.source, 'clamp.test.mjs'), 'utf8'),
  );
  const accepted = store.recordReview(
    id,
    parseReview({
      attemptId: second.attemptId,
      candidateSha256: second.candidateSha256,
      reviewer: 'Representative fixture review verifier',
      decision: 'accepted',
      summary: 'The corrected patch satisfies both fixture criteria.',
      findings: [],
    }),
  );
  // Keep the accepted candidate available even if a later cleanup assertion fails.
  writeFileSync(
    '/home/cf/execution-report.json',
    JSON.stringify(
      {
        stage: 'accepted-review-before-cleanup',
        initial,
        corrected: corrected.execution,
        before,
        after,
        accepted,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  const inspection = fixtureCli<ReturnType<typeof inspectEnvironment>>(
    store.path,
    ['inspect-environment', id],
  );
  assert.ok(inspection.diskBytes > 0);
  assert.ok(
    inspection.git?.changes.some((change) => change.includes('clamp.mjs')),
  );
  assert.throws(
    () => cleanupEnvironment(manager, id),
    /local commits or worktree changes/,
  );
  const otherTask = store.list().find((task) => task.id !== id)!;
  const unrelated = store.environment(otherTask.id)!;
  const otherDiff = git(['-C', unrelated.worktree, 'diff']);
  const restore = [
    '-C',
    environment.worktree,
    'restore',
    '--staged',
    '--worktree',
    '--source',
    environment.base,
    '--',
    '.',
  ];
  git(restore);
  rmSync(join(environment.worktree, 'socket.py'));
  rmSync(join(environment.worktree, 'manual-takeover.txt'), { force: true });
  const indexFlag = ['-C', environment.worktree, 'update-index'];
  git([...indexFlag, '--assume-unchanged', 'clamp.mjs']);
  writeFileSync(
    join(environment.worktree, 'clamp.mjs'),
    '// Manual edit after acceptance\n',
  );
  assert.throws(
    () => cleanupEnvironment(manager, id),
    /local commits or worktree changes/,
  );
  git([...indexFlag, '--no-assume-unchanged', 'clamp.mjs']);
  git(restore);

  const retry = new EnvironmentManager(
    store,
    store.path,
    new DockerRuntime((program, args, input) => {
      if (
        program === 'docker' &&
        args[0] === 'rm' &&
        args[1] === environment.resources.databaseId
      )
        throw new Error('Injected failure after readiness worker removal');
      return run(program, args, input);
    }),
  );
  assert.throws(() => cleanupEnvironment(retry, id), /Injected failure/);
  assert.equal(store.environment(id)?.cleanup, 'runtime');
  assert.ok(existsSync(environment.worktree));
  for (let attempt = 0; attempt < 2; attempt++)
    assert.deepEqual(fixtureCli(store.path, ['cleanup-environment', id]), {
      cleaned: true,
    });
  assert.equal(inspectEnvironment(manager, id).cleanup, 'complete');
  assert.ok(!existsSync(environment.root));
  assert.ok(!existsSync(environment.root + '.cleanup'));
  assert.equal(git(['-C', unrelated.worktree, 'diff']), otherDiff);
  assert.deepEqual(store.environment(otherTask.id), unrelated);
  assert.equal(
    readFileSync(join(environment.config.source, 'fixture.txt'), 'utf8'),
    'uncommitted source edits\n',
  );
  assert.equal(
    readFileSync(join(environment.config.shared, 'attachment.txt'), 'utf8'),
    'synthetic attachment\n',
  );
  assert.equal(store.reviews(id).at(-1)?.id, accepted.id);
  assert.ok(
    existsSync(join(corrected.execution.artifacts, 'review-snapshot.stdout')),
  );
  const remainingContainers = run('docker', [
    'ps',
    '-a',
    '--no-trunc',
    '--format',
    '{{.ID}}',
  ]).split('\n');
  const executionContainers = (
    store.executions(id) as ExecutionRecord[]
  ).flatMap(({ containers }) => containers);
  assert.ok(executionContainers.length > 0);
  for (const resource of [
    environment.resources.databaseId!,
    environment.resources.workerId!,
    ...executionContainers,
  ])
    assert.ok(!remainingContainers.includes(resource));
  assert.ok(
    !run('docker', ['volume', 'ls', '--format', '{{.Name}}'])
      .split('\n')
      .includes(environment.resources.volumeName),
  );

  const testLogs = [initial, corrected.execution].map((execution) => ({
    attemptId: execution.attemptId,
    rounds: execution.rounds.map((round, number) => ({
      coding: readFileSync(
        join(execution.artifacts, `coding-${number}.stdout`),
        'utf8',
      ).slice(-8192),
      validation: round.validation.map(({ command, result }, index) => ({
        command,
        result,
        stdout: readFileSync(
          join(execution.artifacts, `validation-${number}-${index}.stdout`),
          'utf8',
        ).slice(-8192),
        stderr: readFileSync(
          join(execution.artifacts, `validation-${number}-${index}.stderr`),
          'utf8',
        ).slice(-8192),
      })),
    })),
  }));
  return {
    project: store.get(id).project,
    testSource: readFileSync(
      join(environment.config.source, 'clamp.test.mjs'),
      'utf8',
    ),
    testLogs,
    before,
    after,
    accepted,
    inspection,
    events: store.events(id),
    cleanup: {
      unreviewedDenied: true,
      dirtyDenied: true,
      hiddenIndexChangeDenied: true,
      partialFailureRetried: true,
      idempotent: true,
      unrelatedEnvironmentPreserved: true,
      sourceAndAttachmentPreserved: true,
      resourcesRemoved: true,
      reviewAndArtifactsRetained: true,
    },
  };
}
