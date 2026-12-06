#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { approvedIssues, ticket, unresolved } from './issues.mjs';

const [action, source, ...extra] = process.argv.slice(2);
const env = process.env;
const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
}).trim();
const get = (path) => JSON.parse(readFileSync(path, 'utf8'));
const branch = () => git('branch', '--show-current');
const head = () => git('rev-parse', 'HEAD');
const clean = () => !git('status', '--porcelain', '--untracked-files=all');
const localBranch = (name) => git('for-each-ref', '--format=%(objectname)', `refs/heads/${name}`);
const report = { status: 'blocked', skipped: [], attempted: [] };
let child;
let stopping = false;
let lock;
let stopPath;
let ownsLock = false;

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    stopping = true;
    child?.kill('SIGTERM');
    if (stopPath) {
      try { writeFileSync(stopPath, `Stop requested by ${signal}\n`, { mode: 0o600 }); }
      catch (error) { console.error(`Could not record pause: ${error.message}`); }
    }
  });
}

function choices(root, label) {
  if (!source.startsWith('file:')) return approvedIssues(source, label);
  const manifest = resolve(source.slice(5));
  const inside = (path) => {
    const actual = realpathSync(path);
    const fromRoot = relative(root, actual);
    if (fromRoot === '..' || fromRoot.startsWith('../') || isAbsolute(fromRoot)) {
      throw new Error('Fixture must be inside the disposable checkout');
    }
    return actual;
  };
  return get(inside(manifest)).map((file) => {
    const ref = `file:${inside(resolve(root, file))}`;
    return { ...ticket(ref), ref };
  });
}

async function launch(ref, label, excluded, record, duration) {
  const stdout = openSync(join(record, 'report.json'), 'wx', 0o600);
  const stderr = openSync(join(record, 'launcher.log'), 'wx', 0o600);
  let timedOut = false;
  try {
    const exit = await new Promise((done, reject) => {
      child = spawn(process.execPath, [fileURLToPath(new URL('./ticket.mjs', import.meta.url)), 'implement', ref], {
        env: { ...env, CODE_FOUNDRY_REQUIRED_LABEL: label, CODE_FOUNDRY_EXCLUDE_LABELS: excluded.join(',') },
        stdio: ['ignore', stdout, stderr],
      });
      const timeout = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
      }, duration * 1000);
      child.once('error', (error) => { clearTimeout(timeout); reject(error); });
      child.once('close', (code) => { clearTimeout(timeout); child = undefined; done(code); });
    });
    let outcome;
    try { outcome = get(join(record, 'report.json')); } catch { /* Missing report requires inspection. */ }
    return { exit, timedOut, outcome };
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
}

async function execute() {
  if (extra.length || !['run', 'stop', 'resume'].includes(action) || (action === 'run') !== Boolean(source)) {
    throw new Error('Usage: queue.mjs run owner/repo | stop | resume');
  }
  const root = git('rev-parse', '--show-toplevel');
  process.chdir(root);
  const state = git('rev-parse', '--path-format=absolute', '--git-common-dir');
  const directory = join(state, 'code-foundry-queue');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stop = stopPath = join(directory, 'stop');
  const active = join(directory, 'active.json');
  lock = join(directory, 'lock');
  if (action === 'stop') {
    writeFileSync(stop, 'Stop requested\n', { mode: 0o600 });
    report.status = 'stop_requested';
    return;
  }
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Queue lock is already held: ${lock}`);
    throw error;
  }
  ownsLock = true;
  writeFileSync(join(lock, 'pid'), `${process.pid}\n`, { mode: 0o600 });
  if (existsSync(active)) throw new Error(`Inspect the interrupted attempt in ${active} before continuing`);
  if (action === 'resume') {
    rmSync(stop, { force: true });
    report.status = 'ready';
    return;
  }
  const label = env.CODE_FOUNDRY_APPROVAL_LABEL?.trim();
  const excluded = (env.CODE_FOUNDRY_EXCLUDE_LABELS ?? 'legacy,blocked').split(',').map(x => x.trim()).filter(Boolean);
  const priority = (env.CODE_FOUNDRY_PRIORITY_LABELS ?? 'priority:high,priority:medium,priority:low')
    .split(',').map(x => x.trim()).filter(Boolean);
  const duration = Number(env.CODE_FOUNDRY_TICKET_SECONDS ?? 1200);
  const limit = Number(env.CODE_FOUNDRY_QUEUE_LIMIT ?? 10);
  if (!label || !env.CODE_FOUNDRY_SERVER || !env.OPENCODE_PASSWORD || !env.CODE_FOUNDRY_VALIDATION ||
      !Number.isInteger(duration) || duration < 1 || duration > 3600 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Configure approval label, server, password, validation and valid queue limits');
  }
  const baseBranch = env.CODE_FOUNDRY_QUEUE_BASE || branch();
  if (!baseBranch || baseBranch.startsWith('ticket/') || branch() !== baseBranch || !clean()) {
    throw new Error('Start on the clean queue base branch');
  }
  const base = head();
  report.base = { branch: baseBranch, commit: base };
  const stopped = () => stopping || existsSync(stop);
  if (stopped()) { report.status = 'stopped'; return; }
  const fixtures = source.startsWith('file:');
  if (!fixtures && !/^[\w.-]+\/[\w.-]+$/.test(source)) throw new Error('Use owner/repo for the queue source');
  const scope = fixtures ? 'fixtures' : encodeURIComponent(source.toLowerCase());
  const records = join(directory, scope);
  mkdirSync(records, { recursive: true, mode: 0o700 });
  const rank = ({ labels = [] }) => {
    const index = priority.findIndex((value) => labels.includes(value));
    return index < 0 ? priority.length : index;
  };
  const candidates = choices(root, label).sort((a, b) => rank(a) - rank(b) || a.number - b.number);
  for (const candidate of candidates) {
    if (stopped() || report.attempted.length >= limit) break;
    const { number, ref } = candidate;
    const name = `ticket/${number}`;
    const record = join(records, String(number));
    const skip = (reason) => report.skipped.push({ number, reason });
    if (existsSync(record)) {
      let previous;
      try { previous = get(join(record, 'report.json')); } catch { /* Pending or interrupted attempt. */ }
      skip(previous?.status === 'completed' ? 'already completed locally' : 'previous attempt requires inspection');
      continue;
    }
    if (localBranch(name)) { skip('ticket branch already exists'); continue; }
    const issue = ticket(ref);
    if (issue.state !== 'open' || !issue.labels?.includes(label) ||
        issue.labels.some((value) => excluded.includes(value))) {
      skip('approval, state or exclusion policy');
      continue;
    }
    if (unresolved(issue).length || issue.blockers.some(({ number: dependency, url }) => {
      if (!Number.isSafeInteger(dependency) || (!fixtures &&
          !url?.toLowerCase().startsWith(`https://github.com/${source.toLowerCase()}/issues/`))) return false;
      const commit = localBranch(`ticket/${dependency}`);
      return commit && !git('branch', '--contains', commit, '--list', baseBranch);
    })) { skip('unresolved or locally unmerged prerequisite'); continue; }
    if (stopped()) break;
    if (branch() !== baseBranch || head() !== base || !clean()) throw new Error('Queue base changed during execution');
    mkdirSync(record, { mode: 0o700 });
    const attempt = { ref, baseBranch, base, evidence: record, started: new Date() };
    writeFileSync(active, JSON.stringify(attempt), { flag: 'wx', mode: 0o600 });
    writeFileSync(join(record, 'attempt.json'), JSON.stringify(attempt));
    if (stopped()) {
      rmSync(record, { recursive: true });
      rmSync(active);
      break;
    }
    console.error(`Starting ${ref}`);
    const { exit, timedOut, outcome } = await launch(ref, label, excluded, record, duration);
    const completed = !timedOut && exit === 0 && outcome?.status === 'completed' &&
      outcome.base === base && outcome.branch === name && outcome.commit === head() &&
      branch() === name && clean();
    const plannedBlocker = !timedOut && exit === 1 && outcome?.status === 'blocked' &&
      outcome.plan?.status === 'blocked' && branch() === baseBranch && head() === base && clean();
    const entry = { number, exit, timedOut, status: completed ? 'local_commit' : plannedBlocker ? 'plan_blocked' : 'needs_inspection',
      commit: outcome?.commit ?? null, evidence: record };
    writeFileSync(join(record, 'result.tmp'), JSON.stringify(entry, null, 2));
    renameSync(join(record, 'result.tmp'), join(record, 'result.json'));
    report.attempted.push(entry);
    if (completed) git('switch', baseBranch);
    if (completed || plannedBlocker) rmSync(active);
    if (stopped()) break;
    if (!completed && !plannedBlocker) throw new Error(`Inspect ticket ${number} before continuing`);
  }
  report.status = stopped() ? 'stopped' : report.attempted.length >= limit ? 'limit_reached' : 'drained';
}

try {
  await execute();
} catch (error) {
  report.error = error.message;
} finally {
  if (ownsLock) rmSync(lock, { recursive: true, force: true });
}
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.status === 'blocked' ? 1 : 0;
