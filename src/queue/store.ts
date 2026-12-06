import type { Correction, Review, ReviewInput } from '../review/findings.js';
import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CleanupStage, Environment } from '../environment/types.js';
import type { Overrides, Profile, Project } from './config.js';
import { resolveProfile } from './config.js';
import type { IssueSnapshot } from './github.js';
import { blockedReason, specificationHash } from './github.js';

export type Status =
  | 'queued'
  | 'blocked'
  | 'running'
  | 'candidate-ready'
  | 'failed'
  | 'needs-local-repair'
  | 'paused'
  | 'cancelled';
export interface Task {
  id: string;
  repository: string;
  number: number;
  status: Status;
  reason: string | null;
  issue: IssueSnapshot;
  project: Project;
  profile: Profile;
  approvalSource: string;
  approvedAt: string;
  createdAt: string;
  updatedAt: string;
}
export type ExecutionAction = 'pause' | 'takeover' | 'force-stop';
export interface Claim {
  attemptId: string;
  token: string;
  task: Task;
}
const transitions: Record<Status, Status[]> = {
  queued: ['cancelled'],
  blocked: ['cancelled'],
  running: [
    'candidate-ready',
    'blocked',
    'failed',
    'needs-local-repair',
    'paused',
  ],
  'candidate-ready': [],
  failed: [],
  'needs-local-repair': [],
  paused: [],
  cancelled: [],
};
export class QueueStore {
  readonly #db: DatabaseSync;
  readonly path: string;
  constructor(path: string) {
    const absolute = (this.path = resolve(path));
    mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
    for (const file of [absolute, `${absolute}-wal`, `${absolute}-shm`]) {
      const metadata = lstatSync(file, { throwIfNoEntry: false });
      if (metadata && (!metadata.isFile() || metadata.isSymbolicLink())) {
        throw new Error('State files must be regular private files');
      }
      if (metadata) chmodSync(file, 0o600);
    }
    this.#db = new DatabaseSync(absolute, {
      timeout: 5_000,
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
    });
    chmodSync(absolute, 0o600);
    this.#db.exec(
      'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
    );
    try {
      this.#transaction(() => {
        const version = this.#db
          .prepare('PRAGMA user_version')
          .get()?.user_version;
        if (version === 0) {
          this.#db.exec(`
            CREATE TABLE tasks (
              id TEXT PRIMARY KEY, repository TEXT NOT NULL, number INTEGER NOT NULL,
              status TEXT NOT NULL CHECK(status IN ('queued','blocked','running','candidate-ready','failed','needs-local-repair','paused','cancelled')),
              payload TEXT NOT NULL, UNIQUE(repository,number)
            );
            CREATE UNIQUE INDEX one_active_execution ON tasks ((1)) WHERE status='running';
            CREATE TABLE attempts (
              id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), token TEXT NOT NULL,
              started_at TEXT NOT NULL, finished_at TEXT, snapshot TEXT NOT NULL, outcome TEXT
            );
            CREATE UNIQUE INDEX one_active_attempt ON attempts ((1)) WHERE finished_at IS NULL;
            CREATE TABLE events (
              sequence INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES tasks(id),
              at TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL
            );
            PRAGMA user_version=1;
          `);
        } else if (
          version !== 1 &&
          version !== 2 &&
          version !== 3 &&
          version !== 4 &&
          version !== 5
        )
          throw new Error('Unsupported state schema version');
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS environments (
            task_id TEXT PRIMARY KEY REFERENCES tasks(id),
            attempt_id TEXT NOT NULL UNIQUE REFERENCES attempts(id),
            payload TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS executions (
            attempt_id TEXT PRIMARY KEY REFERENCES attempts(id),
            task_id TEXT NOT NULL REFERENCES tasks(id),
            finished_at TEXT, payload TEXT NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS one_live_execution ON executions ((1)) WHERE finished_at IS NULL;
          CREATE TABLE IF NOT EXISTS execution_controls (
            attempt_id TEXT PRIMARY KEY REFERENCES executions(attempt_id),
            action TEXT NOT NULL CHECK(action IN ('pause','takeover','force-stop'))
          );
          CREATE TABLE IF NOT EXISTS reviews (
            id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL REFERENCES tasks(id),
            attempt_id TEXT NOT NULL UNIQUE REFERENCES executions(attempt_id),
            payload TEXT NOT NULL
          );
          PRAGMA user_version=5;
        `);
      });
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }
  close(): void {
    this.#db.close();
  }
  #transaction<T>(action: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }
  #event(id: string, kind: string, payload: unknown): void {
    this.#db
      .prepare('INSERT INTO events(task_id,at,kind,payload) VALUES(?,?,?,?)')
      .run(id, new Date().toISOString(), kind, JSON.stringify(payload));
  }
  #save(task: Task): void {
    this.#db
      .prepare('UPDATE tasks SET status=?,payload=? WHERE id=?')
      .run(task.status, JSON.stringify(task), task.id);
  }
  get(id: string): Task {
    const row = this.#db
      .prepare('SELECT payload FROM tasks WHERE id=?')
      .get(id);
    if (!row) throw new Error('Unknown task');
    return JSON.parse(String(row.payload)) as Task;
  }
  list(): Task[] {
    return this.#db
      .prepare('SELECT payload FROM tasks ORDER BY rowid')
      .all()
      .map((row) => JSON.parse(String(row.payload)) as Task);
  }
  events(id: string): unknown[] {
    this.get(id);
    return this.#db
      .prepare(
        'SELECT sequence,at,kind,payload FROM events WHERE task_id=? ORDER BY sequence',
      )
      .all(id)
      .map((row) => ({
        ...row,
        payload: JSON.parse(String(row.payload)) as unknown,
      }));
  }
  attempts(id: string): unknown[] {
    this.get(id);
    return this.#db
      .prepare(
        'SELECT id,started_at,finished_at,snapshot,outcome FROM attempts WHERE task_id=? ORDER BY rowid',
      )
      .all(id)
      .map((row) => ({
        ...row,
        snapshot: JSON.parse(String(row.snapshot)) as unknown,
      }));
  }
  enqueue(
    issue: IssueSnapshot,
    project: Project,
    approvalSource: string,
    selected?: string,
    overrides: Overrides = {},
  ): Task {
    if (!approvalSource.trim() || approvalSource.length > 500)
      throw new Error('Explicit approval source is required');
    if (issue.repository !== project.repository)
      throw new Error('Issue does not match project');
    const profile = resolveProfile(project, selected, overrides);
    return this.#transaction(() => {
      const existing = this.#db
        .prepare('SELECT id FROM tasks WHERE repository=? AND number=?')
        .get(issue.repository.toLowerCase(), issue.number);
      if (existing) {
        const task = this.get(String(existing.id));
        const same =
          specificationHash(task.issue) === specificationHash(issue) &&
          JSON.stringify(task.project) === JSON.stringify(project) &&
          JSON.stringify(task.profile) === JSON.stringify(profile);
        if (same) return task;
        if (this.environment(task.id))
          throw new Error(
            'Cannot replace approval for a task with a retained environment',
          );
        if (!['queued', 'blocked'].includes(task.status))
          throw new Error(
            'Cannot replace approval for a started or terminal task',
          );
        const reason = blockedReason(issue);
        Object.assign(task, {
          issue,
          project,
          profile,
          approvalSource,
          approvedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          reason,
          status: reason ? 'blocked' : 'queued',
        });
        this.#save(task);
        this.#event(task.id, 'approval-replaced', task);
        return task;
      }
      const now = new Date().toISOString();
      const reason = blockedReason(issue);
      const task: Task = {
        id: randomUUID(),
        repository: issue.repository,
        number: issue.number,
        status: reason ? 'blocked' : 'queued',
        reason,
        issue,
        project,
        profile,
        approvalSource,
        approvedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      this.#db
        .prepare(
          'INSERT INTO tasks(id,repository,number,status,payload) VALUES(?,?,?,?,?)',
        )
        .run(
          task.id,
          issue.repository.toLowerCase(),
          issue.number,
          task.status,
          JSON.stringify(task),
        );
      this.#event(task.id, 'approved', task);
      return task;
    });
  }
  claim(
    id: string,
    fresh: IssueSnapshot,
    reserve?: (claim: Claim) => unknown,
    retry = false,
    correction?: Correction,
  ): Claim | { task: Task; blocked: true } {
    return this.#transaction(() => {
      const task = this.get(id);
      if (correction) {
        const review = this.reviews(id).find(
          ({ id }) => id === correction.review.id,
        );
        const latest = this.latestExecution(id) as {
          attemptId: string;
          reviewSha256?: string;
        } | null;
        if (
          !review ||
          review.decision !== 'changes-requested' ||
          review.findings.some(({ kind }) => kind !== 'code') ||
          latest?.attemptId !== review.attemptId ||
          latest.reviewSha256 !== review.candidateSha256 ||
          JSON.stringify(review) !== JSON.stringify(correction.review) ||
          !correction.approvedBy.trim() ||
          correction.approvedBy.length > 500 ||
          !reserve
        )
          throw new Error(
            'Correction requires current code findings and explicit local approval',
          );
      }
      const allowed = correction
        ? ['candidate-ready']
        : retry
          ? ['paused', 'failed', 'needs-local-repair', 'blocked']
          : ['queued', 'blocked'];
      if (!allowed.includes(task.status))
        throw new Error('Task is not claimable');
      if (this.#db.prepare("SELECT id FROM tasks WHERE status='running'").get())
        throw new Error(
          'An execution claim is already active; reconcile it before continuing',
        );
      if (
        this.#db
          .prepare(
            'SELECT attempt_id FROM executions WHERE finished_at IS NULL',
          )
          .get()
      )
        throw new Error(
          'An execution still requires termination reconciliation',
        );
      if (fresh.repository !== task.repository || fresh.number !== task.number)
        throw new Error('Revalidation does not match task');
      const reason =
        specificationHash(fresh) !== specificationHash(task.issue)
          ? 'Issue specification changed; enqueue again with explicit approval'
          : blockedReason(fresh);
      if (reason) {
        Object.assign(task, {
          status: retry || correction ? task.status : 'blocked',
          reason,
          updatedAt: new Date().toISOString(),
        });
        this.#save(task);
        this.#event(id, 'claim-blocked', { reason, issue: fresh });
        return { task, blocked: true };
      }
      const attemptId = randomUUID();
      const token = randomUUID();
      const now = new Date().toISOString();
      const snapshot = {
        issue: fresh,
        project: task.project,
        profile: task.profile,
        approvalSource: task.approvalSource,
        approvedAt: task.approvedAt,
        ...(correction ? { correction } : {}),
      };
      this.#db
        .prepare(
          'INSERT INTO attempts(id,task_id,token,started_at,snapshot) VALUES(?,?,?,?,?)',
        )
        .run(attemptId, id, token, now, JSON.stringify(snapshot));
      Object.assign(task, { status: 'running', reason: null, updatedAt: now });
      this.#save(task);
      this.#event(id, 'claimed', { attemptId, snapshot });
      const claim = { attemptId, token, task };
      if (reserve) {
        const payload = reserve(claim);
        this.#db
          .prepare(
            'INSERT INTO executions(attempt_id,task_id,payload) VALUES(?,?,?)',
          )
          .run(attemptId, id, JSON.stringify(payload));
        this.#event(id, 'execution', payload);
      }
      return claim;
    });
  }
  environment(id: string): Environment | null {
    this.get(id);
    const row = this.#db
      .prepare('SELECT payload FROM environments WHERE task_id=?')
      .get(id);
    return row ? (JSON.parse(String(row.payload)) as Environment) : null;
  }
  recordEnvironmentCleanup(id: string, stage: CleanupStage): void {
    this.#transaction(() => {
      const environment = this.environment(id);
      if (!environment) throw new Error('No retained environment');
      const next = {
        runtime: 'filesystem',
        filesystem: 'complete',
        complete: null,
      };
      if (
        (environment.cleanup ? next[environment.cleanup] : 'runtime') !== stage
      )
        throw new Error('Invalid environment cleanup stage');
      environment.cleanup = stage;
      this.#db
        .prepare('UPDATE environments SET payload=? WHERE task_id=?')
        .run(JSON.stringify(environment), id);
      this.#event(id, 'environment-cleanup', {
        stage,
        owner: environment.owner,
      });
    });
  }
  environmentOwner(id: string): { attemptId: string; token: string } {
    const environment = this.environment(id);
    const row = this.#db
      .prepare(
        'SELECT id,token FROM attempts WHERE task_id=? AND finished_at IS NULL',
      )
      .get(id);
    if (!environment || row?.id !== environment.attemptId)
      throw new Error('No active environment reservation');
    return { attemptId: String(row.id), token: String(row.token) };
  }
  reserveEnvironment(environment: Environment, token: string): void {
    this.#transaction(() => {
      this.#assertOwner(environment.taskId, environment.attemptId, token);
      this.#db
        .prepare(
          'INSERT INTO environments(task_id,attempt_id,payload) VALUES(?,?,?)',
        )
        .run(
          environment.taskId,
          environment.attemptId,
          JSON.stringify(environment),
        );
      this.#event(environment.taskId, 'environment-reserved', environment);
    });
  }
  saveEnvironment(environment: Environment, token: string): void {
    this.#transaction(() => {
      this.#assertOwner(environment.taskId, environment.attemptId, token);
      const prior = this.environment(environment.taskId);
      if (
        !prior ||
        prior.owner !== environment.owner ||
        prior.attemptId !== environment.attemptId
      )
        throw new Error('Environment ownership mismatch');
      this.#db
        .prepare('UPDATE environments SET payload=? WHERE task_id=?')
        .run(JSON.stringify(environment), environment.taskId);
      this.#event(environment.taskId, 'environment-stage', environment);
      if (environment.status === 'ready') {
        this.#db
          .prepare('UPDATE attempts SET finished_at=?,outcome=? WHERE id=?')
          .run(
            environment.updatedAt,
            'environment-ready',
            environment.attemptId,
          );
        const task = this.get(environment.taskId);
        Object.assign(task, {
          status: 'queued',
          updatedAt: environment.updatedAt,
        });
        this.#save(task);
      }
    });
  }
  assertEnvironmentOwner(id: string, attemptId: string, token: string): void {
    this.#assertOwner(id, attemptId, token);
  }
  execution(attemptId: string): unknown {
    const row = this.#db
      .prepare('SELECT payload FROM executions WHERE attempt_id=?')
      .get(attemptId);
    return row ? (JSON.parse(String(row.payload)) as unknown) : null;
  }
  activeExecution(
    id: string,
  ): { attemptId: string; token: string; payload: unknown } | null {
    const row = this.#db
      .prepare(
        'SELECT attempts.id,token,payload FROM executions JOIN attempts ON attempts.id=executions.attempt_id WHERE executions.task_id=? AND executions.finished_at IS NULL',
      )
      .get(id);
    return row
      ? {
          attemptId: String(row.id),
          token: String(row.token),
          payload: JSON.parse(String(row.payload)) as unknown,
        }
      : null;
  }
  latestExecution(id: string): unknown {
    const row = this.#db
      .prepare(
        'SELECT payload FROM executions WHERE task_id=? ORDER BY rowid DESC LIMIT 1',
      )
      .get(id);
    return row ? (JSON.parse(String(row.payload)) as unknown) : null;
  }
  reviews(id: string): Review[] {
    this.get(id);
    return this.#db
      .prepare('SELECT payload FROM reviews WHERE task_id=? ORDER BY rowid')
      .all(id)
      .map((row) => JSON.parse(String(row.payload)) as Review);
  }
  recordReview(id: string, input: ReviewInput): Review {
    return this.#transaction(() => {
      const task = this.get(id);
      const latest = this.latestExecution(id) as {
        attemptId: string;
        reviewSha256?: string;
      } | null;
      if (
        task.status !== 'candidate-ready' ||
        latest?.attemptId !== input.attemptId ||
        latest.reviewSha256 !== input.candidateSha256
      )
        throw new Error(
          'Review must match the current candidate and its digest',
        );
      if (
        this.reviews(id).some(({ attemptId }) => attemptId === input.attemptId)
      )
        throw new Error(
          'An independent decision already exists for this candidate',
        );
      const review = {
        ...input,
        id: randomUUID(),
        recordedAt: new Date().toISOString(),
      };
      this.#db
        .prepare(
          'INSERT INTO reviews(id,task_id,attempt_id,payload) VALUES(?,?,?,?)',
        )
        .run(review.id, id, input.attemptId, JSON.stringify(review));
      this.#event(id, 'review-recorded', review);
      return review;
    });
  }
  executions(id: string): unknown[] {
    this.get(id);
    return this.#db
      .prepare('SELECT payload FROM executions WHERE task_id=? ORDER BY rowid')
      .all(id)
      .map((row) => JSON.parse(String(row.payload)) as unknown);
  }
  requestExecutionControl(id: string, action: ExecutionAction): string {
    return this.#transaction(() => {
      const active = this.activeExecution(id);
      if (!active) throw new Error('No active execution');
      this.#db
        .prepare(
          `
        INSERT INTO execution_controls(attempt_id,action) VALUES(?,?)
        ON CONFLICT(attempt_id) DO UPDATE SET action=excluded.action
        WHERE execution_controls.action != 'force-stop'
      `,
        )
        .run(active.attemptId, action);
      this.#event(id, 'execution-control-requested', {
        attemptId: active.attemptId,
        action,
      });
      return active.attemptId;
    });
  }
  executionControl(attemptId: string): ExecutionAction | undefined {
    return this.#db
      .prepare('SELECT action FROM execution_controls WHERE attempt_id=?')
      .get(attemptId)?.action as ExecutionAction | undefined;
  }
  saveExecution(
    id: string,
    ownership: { attemptId: string; token: string },
    payload: unknown,
  ): void {
    this.#transaction(() => {
      this.#assertOwner(id, ownership.attemptId, ownership.token);
      const result = this.#db
        .prepare(
          'UPDATE executions SET payload=? WHERE attempt_id=? AND finished_at IS NULL',
        )
        .run(JSON.stringify(payload), ownership.attemptId);
      if (result.changes !== 1) throw new Error('Execution is not active');
      this.#event(id, 'execution', payload);
    });
  }
  finishExecution(
    id: string,
    ownership: { attemptId: string; token: string },
    target: Status,
    reason: string,
    payload: unknown,
  ): Task {
    return this.#transaction(() => {
      this.#assertOwner(id, ownership.attemptId, ownership.token);
      if (
        ![
          'candidate-ready',
          'blocked',
          'failed',
          'needs-local-repair',
          'paused',
        ].includes(target)
      )
        throw new Error('Invalid execution outcome');
      const action = this.executionControl(ownership.attemptId);
      if (action) {
        target = 'paused';
        reason = `Verified stopped for ${action}`;
        Object.assign(payload as object, {
          outcome: target,
          controlAction: action,
        });
      }
      const now = new Date().toISOString();
      const result = this.#db
        .prepare(
          'UPDATE executions SET finished_at=?,payload=? WHERE attempt_id=? AND finished_at IS NULL',
        )
        .run(now, JSON.stringify(payload), ownership.attemptId);
      if (result.changes !== 1) throw new Error('Execution is not active');
      this.#db
        .prepare('UPDATE attempts SET finished_at=?,outcome=? WHERE id=?')
        .run(now, target, ownership.attemptId);
      const task = this.get(id);
      Object.assign(task, { status: target, reason, updatedAt: now });
      this.#save(task);
      this.#event(id, 'execution-finished', { target, reason, payload });
      return task;
    });
  }
  #assertOwner(id: string, attemptId: string, token: string): void {
    const row = this.#db
      .prepare(
        'SELECT id,token FROM attempts WHERE task_id=? AND finished_at IS NULL',
      )
      .get(id);
    if (
      row?.id !== attemptId ||
      row.token !== token ||
      this.get(id).status !== 'running'
    )
      throw new Error('Active attempt ownership is required');
  }
  transition(
    id: string,
    target: Status,
    reason: string,
    ownership?: { attemptId: string; token: string },
  ): Task {
    if (!reason.trim() || reason.length > 2_000)
      throw new Error('A bounded transition reason is required');
    return this.#transaction(() => {
      const task = this.get(id);
      if (!transitions[task.status].includes(target))
        throw new Error('Invalid task state transition');
      if (task.status === 'running') {
        if (
          this.#db
            .prepare(
              'SELECT attempt_id FROM executions WHERE task_id=? AND finished_at IS NULL',
            )
            .get(id)
        )
          throw new Error(
            'Active execution requires verified termination; manual transitions refused',
          );
        const attempt = this.#db
          .prepare(
            'SELECT id,token FROM attempts WHERE task_id=? AND finished_at IS NULL',
          )
          .get(id);
        if (
          !ownership ||
          attempt?.id !== ownership.attemptId ||
          attempt.token !== ownership.token
        )
          throw new Error('Active attempt ownership is required');
        this.#db
          .prepare('UPDATE attempts SET finished_at=?,outcome=? WHERE id=?')
          .run(new Date().toISOString(), target, ownership.attemptId);
      }
      const from = task.status;
      Object.assign(task, {
        status: target,
        reason,
        updatedAt: new Date().toISOString(),
      });
      this.#save(task);
      this.#event(id, 'transition', {
        from,
        to: target,
        reason,
        attemptId: ownership?.attemptId ?? null,
      });
      return task;
    });
  }
}
