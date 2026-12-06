import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from '../../src/queue/config.js';
import type { IssueSnapshot } from '../../src/queue/github.js';
import type { Task } from '../../src/queue/store.js';
import type {
  Environment,
  EnvironmentConfig,
} from '../../src/environment/types.js';

export function fixtureCli<T>(
  db: string,
  args: string[],
  path = process.env.PATH,
): T {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', '--db', db, ...args],
      {
        encoding: 'utf8',
        env: { PATH: path },
        timeout: 360_000,
        maxBuffer: 1024 * 1024,
      },
    ),
  ) as T;
}

export function verifyIntake(
  db: string,
  privateRoot: string,
  issue: IssueSnapshot,
  project: Project,
  environment: EnvironmentConfig,
) {
  const transport = join(privateRoot, 'transport');
  mkdirSync(transport, { recursive: true, mode: 0o700 });
  const path = transport + ':' + process.env.PATH;
  const blockerUrl = 'https://github.com/synthetic/fixture/issues/99';
  const blocked = {
    ...issue,
    body: issue.body + '\n\n## Blocked by\n- ' + blockerUrl,
  };
  const blocker = join(transport, 'blocker');
  const projectFile = join(privateRoot, 'project.json');
  const envFile = join(privateRoot, 'environment.json');
  writeFileSync(projectFile, JSON.stringify(project));
  writeFileSync(envFile, JSON.stringify(environment));
  writeFileSync(blocker, 'open');
  writeFileSync(
    join(transport, 'gh'),
    `#!${process.execPath}
const { readFileSync } = require('node:fs');
const issue = ${JSON.stringify(blocked)};
const root = 'repos/synthetic/fixture';
const number = issue.number;
const prefix = root + '/issues/' + number;
const endpoint = process.argv.at(-1);
const responses = {
  [root]: { permissions: { pull: true } },
  [prefix]: issue,
  [prefix + '/comments?per_page=100&page=1']: [],
  [prefix + '/dependencies/blocked_by?per_page=100&page=1']: [],
  [root + '/issues/99']: { state: readFileSync(${JSON.stringify(blocker)}, 'utf8') },
};
if (process.argv.slice(2, 7).join(' ') !== 'api --method GET -H Accept: application/vnd.github+json' ||
    !Object.hasOwn(responses, endpoint)) process.exit(1);
console.log(JSON.stringify(responses[endpoint]));
`,
    { mode: 0o700 },
  );
  const task = fixtureCli<Task>(
    db,
    [
      'enqueue',
      issue.url,
      '--config',
      projectFile,
      '--approved-by',
      'Operator invoked disposable acceptance fixture',
    ],
    path,
  );
  const prepare = () =>
    fixtureCli<Environment | { blocked: true }>(
      db,
      ['prepare', task.id, '--environment-config', envFile],
      path,
    );
  assert.equal(task.status, 'blocked');
  assert.deepEqual(prepare(), { blocked: true });
  writeFileSync(blocker, 'closed');
  const ready = prepare();
  if ('blocked' in ready) throw new Error('Fixture remained blocked');
  return {
    task,
    environment: ready,
    issue: {
      ...blocked,
      blockers: [
        { repository: project.repository, number: 99, state: 'closed' },
      ],
    },
  };
}
