/** Operator-staged #10 trial on the already verified representative host. */
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { EnvironmentManager } from '../src/environment/manager.js';
import {
  ExecutionController,
  type ExecutionRecord,
} from '../src/execution/controller.js';
import { ExecutionRuntime } from '../src/execution/runtime.js';
import { QueueStore } from '../src/queue/store.js';
import { parseReview } from '../src/review/findings.js';
import { reviewPackage } from '../src/review/package.js';
import { runEnvironmentFixture } from './environment-fixture.js';

assert.equal(
  process.env.CF_HOST_VERIFY,
  'disposable-synthetic-opencode-only',
  'Use the verified restricted host with the synthetic fixture only',
);

const marker = 'manual-takeover.txt';
const markerText = 'Code Foundry #10 host restart check';
const [command, root, findings, approvedBy] = process.argv.slice(2);

if (command === 'start') {
  assert.ok(process.env.TMPDIR, 'Set TMPDIR to a persistent host directory');
  class TakeoverRuntime extends ExecutionRuntime {
    constructor(
      readonly store: QueueStore,
      readonly taskId: string,
      manager: EnvironmentManager,
    ) {
      super(manager.runtime);
    }

    override async run(...args: Parameters<ExecutionRuntime['run']>) {
      if (args[3].mode === 'coding') {
        const onLine = args[7];
        let requested = false;
        args[7] = (line) => {
          onLine?.(line);
          if (
            !requested &&
            (JSON.parse(line) as { type: string }).type === 'tool_use'
          ) {
            this.store.requestExecutionControl(this.taskId, 'takeover');
            requested = true;
          }
        };
      }
      return super.run(...args);
    }
  }

  const report = await runEnvironmentFixture({
    retainGateways: true,
    executionFixture: true,
    reviewFixture: true,
    reviewStageInstruction:
      '\n\nFor the initial implementation, change only clamp.mjs and leave the required comment for a separately authorized review correction. During correction, apply the independently recorded finding. Preserve manual-takeover.txt if it exists.',
    verifyFailures: true,
    onReady: async (store, manager, environment, issue) => {
      const id = environment.taskId;
      const controller = new ExecutionController(
        store,
        manager,
        new TakeoverRuntime(store, id, manager),
      );
      const { execution } = (await controller.execute(id, issue)) as {
        execution: ExecutionRecord;
      };
      assert.equal(execution.outcome, 'paused');
      assert.equal(execution.controlAction, 'takeover');
      assert.ok(execution.session);
      for (const container of execution.containers)
        assert.equal(
          manager.runtime.execute('docker', [
            'inspect',
            '--format',
            '{{.State.Running}}',
            container,
          ]),
          'false',
        );
      console.log(
        JSON.stringify(
          {
            worktree: environment.worktree,
            fixtureRoot: dirname(dirname(environment.root)),
            pausedAttempt: execution.attemptId,
            marker,
            markerText,
          },
          null,
          2,
        ),
      );
    },
  });
  assert.equal(report.complete, true, report.error ?? 'Host checkpoint failed');
} else {
  assert.ok(root && resolve(root) === root && realpathSync(root) === root);
  const db = join(root, 'private/state.sqlite');
  assert.ok(lstatSync(db).isFile());
  const store = new QueueStore(db);
  try {
    const task = store
      .list()
      .find(
        ({ repository, number }) =>
          repository === 'synthetic/fixture' && number === 1,
      );
    assert.ok(task);
    const environment = store.environment(task.id);
    assert.ok(environment);
    assert.equal(dirname(dirname(environment.root)), root);
    const controller = new ExecutionController(
      store,
      new EnvironmentManager(store, db),
    );
    if (command === 'resume') {
      const previous = store.latestExecution(task.id) as ExecutionRecord | null;
      assert.equal(previous?.outcome, 'paused');
      assert.equal(previous?.controlAction, 'takeover');
      const path = join(environment.worktree, marker);
      assert.ok(lstatSync(path).isFile());
      assert.equal(readFileSync(path, 'utf8').trim(), markerText);
      const { execution } = (await controller.execute(
        task.id,
        task.issue,
        true,
      )) as {
        execution: ExecutionRecord;
      };
      assert.equal(execution.outcome, 'candidate-ready');
      assert.equal(execution.resumedFrom, previous.attemptId);
      assert.ok(execution.handoff);
      assert.ok(readFileSync(execution.handoff, 'utf8').includes(marker));
      console.log(
        reviewPackage(store, task.id, join(root, 'first-review.json')),
      );
    } else if (command === 'correct') {
      assert.ok(
        findings && approvedBy && approvedBy.trim(),
        'Provide findings JSON and explicit correction approval',
      );
      const input = parseReview(JSON.parse(readFileSync(findings, 'utf8')));
      assert.equal(input.decision, 'changes-requested');
      const recorded = store
        .reviews(task.id)
        .find(({ attemptId }) => attemptId === input.attemptId);
      if (recorded) {
        assert.deepEqual(recorded, {
          ...input,
          id: recorded.id,
          recordedAt: recorded.recordedAt,
        });
      }
      const review = recorded ?? store.recordReview(task.id, input);
      assert.equal(review.decision, 'changes-requested');
      const { execution } = (await controller.correct(
        task.id,
        task.issue,
        review.id,
        approvedBy,
      )) as { execution: ExecutionRecord };
      assert.equal(execution.outcome, 'candidate-ready');
      console.log(
        reviewPackage(store, task.id, join(root, 'second-review.json')),
      );
    } else if (command === 'accept') {
      assert.ok(findings, 'Provide the independent acceptance JSON');
      const input = parseReview(JSON.parse(readFileSync(findings, 'utf8')));
      assert.equal(input.decision, 'accepted');
      store.recordReview(task.id, input);
      console.log(
        reviewPackage(store, task.id, join(root, 'accepted-review.json')),
      );
    } else {
      throw new Error('Expected start, resume, correct, or accept');
    }
  } finally {
    store.close();
  }
}
