import {
  lstatSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Environment } from './types.js';
import { git, within, type Run, run } from './system.js';

export function prepareGit(environment: Environment, execute: Run = run): void {
  const { root, worktree, branch, base, config } = environment;
  // No local clone optimization, hard links, alternates, remotes or source hooks.
  const store = join(root, 'store.git');
  git(
    [
      'clone',
      '--bare',
      '--no-local',
      '--no-hardlinks',
      '--',
      config.source,
      store,
    ],
    execute,
  );
  git(['--git-dir', store, 'remote', 'remove', 'origin'], execute);
  git(
    ['--git-dir', store, 'worktree', 'add', '-b', branch, worktree, base],
    execute,
  );
  for (const directory of ['home', 'cache', 'build', 'uploads'])
    mkdirSync(join(root, directory), { mode: 0o700 });
  verifyGit(environment, execute);
}
export function verifyGit(environment: Environment, execute: Run = run): void {
  const { root, worktree, base, branch } = environment;
  const store = join(root, 'store.git');
  if (realpathSync(root) !== root || realpathSync(worktree) !== worktree)
    throw new Error('Task path mismatch');
  const common = git(
    ['-C', worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
    execute,
  );
  if (common !== store || realpathSync(common) !== store)
    throw new Error('Git metadata escapes task');
  if (
    git(['-C', worktree, 'rev-parse', 'HEAD'], execute) !== base ||
    git(['-C', worktree, 'branch', '--show-current'], execute) !== branch
  )
    throw new Error('Task Git base or branch changed');
  const metadata = resolve(
    worktree,
    readFileSync(join(worktree, '.git'), 'utf8')
      .trim()
      .replace(/^gitdir: /, ''),
  );
  if (
    !within(store, metadata) ||
    realpathSync(metadata) !== metadata ||
    readFileSync(join(metadata, 'gitdir'), 'utf8').trim() !==
      join(worktree, '.git')
  )
    throw new Error('Git worktree back-pointer mismatch');
  function inspect(path: string): void {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      const info = lstatSync(file);
      if (
        info.isSymbolicLink() ||
        (info.isFile() && info.nlink !== 1) ||
        entry.name === 'alternates'
      )
        throw new Error('Shared or linked Git storage refused');
      if (info.isDirectory()) inspect(file);
    }
  }
  inspect(store);
}

export function inspectRetainedGit(environment: Environment) {
  const { root, worktree, base, branch } = environment;
  const store = join(root, 'store.git');
  const config = join(store, 'config');
  const pointer = join(worktree, '.git');
  if (
    [store, config, pointer, worktree].some(
      (path) => realpathSync(path) !== path,
    )
  )
    throw new Error('Linked Git paths refused');

  if (!lstatSync(pointer).isFile())
    throw new Error('Task worktree pointer is not a regular file');
  const metadata = readFileSync(pointer, 'utf8').trim();
  const worktrees = join(store, 'worktrees');
  if (!lstatSync(worktrees).isDirectory())
    throw new Error('Task worktree metadata directory mismatch');
  const worktreeEntries = readdirSync(worktrees);
  if (
    worktreeEntries.length !== 1 ||
    metadata !== `gitdir: ${join(worktrees, worktreeEntries[0]!)}`
  )
    throw new Error('Task worktree metadata mismatch');
  function verifyMetadata(path: string): void {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      const info = lstatSync(file);
      if (
        (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) ||
        (['alternates', 'http-alternates', 'grafts', 'commondir'].includes(
          entry.name,
        ) &&
          !(
            entry.name === 'commondir' &&
            file === join(metadata.slice(8), 'commondir') &&
            readFileSync(file, 'utf8').trim() === '../..'
          ))
      )
        throw new Error('Unexpected Git metadata refused');
      if (info.isDirectory()) verifyMetadata(file);
    }
  }
  verifyMetadata(store);
  if (
    readFileSync(join(metadata.slice(8), 'gitdir'), 'utf8').trim() !== pointer
  )
    throw new Error('Task worktree back-pointer mismatch');
  // Read the config as data before Git opens the repository. The worker can
  // modify this file, and arbitrary config can start programs during status.
  const entries = run('git', [
    'config',
    '--file',
    config,
    '--no-includes',
    '--name-only',
    '--list',
  ]);
  if (
    entries
      .split('\n')
      .some(
        (key) =>
          ![
            'core.repositoryformatversion',
            'core.filemode',
            'core.bare',
            'core.logallrefupdates',
            'extensions.objectformat',
          ].includes(key),
      )
  )
    throw new Error('Task Git configuration requires manual inspection');
  const command = (args: string[], execute?: Run) =>
    git(
      [
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.filemode=true',
        '--no-replace-objects',
        '--no-optional-locks',
        '-c',
        'core.untrackedCache=false',
        '-c',
        'core.quotePath=true',
        '-C',
        worktree,
        ...args,
      ],
      execute,
    );
  if (
    command(['rev-parse', '--path-format=absolute', '--git-common-dir']) !==
      store ||
    command(['branch', '--show-current']) !== branch
  )
    throw new Error('Task Git identity mismatch');
  if (
    command(['ls-files', '--stage'])
      .split('\n')
      .some((line) => line.startsWith('160000 ')) ||
    command(['ls-tree', '-r', base])
      .split('\n')
      .some((line) => line.startsWith('160000 '))
  )
    throw new Error('Task contains submodules requiring manual handling');
  const scratch = mkdtempSync(join(tmpdir(), 'cf-inspect-index-'));
  const againstBase: Run = (program, args) =>
    run('env', [`GIT_INDEX_FILE=${join(scratch, 'index')}`, program, ...args]);
  try {
    command(['read-tree', base], againstBase);
    const status = [
      'status',
      '--porcelain=v2',
      '--untracked-files=all',
      '--ignored',
    ];
    const changes = new Set(
      [
        ...command(status).split('\n'),
        ...command(status, againstBase).split('\n'),
      ].filter(Boolean),
    );
    return {
      head: command(['rev-parse', 'HEAD']),
      localCommits: [
        ...new Set([
          ...command(['rev-list', '--all', '--reflog', '--not', base])
            .split('\n')
            .filter(Boolean),
          ...command(['fsck', '--full', '--no-progress', '--unreachable'])
            .split('\n')
            .flatMap((line) => {
              const match = /^unreachable commit ([a-f0-9]+)$/.exec(line);
              return match ? [match[1]!] : [];
            }),
        ]),
      ],
      changes: [...changes],
    };
  } finally {
    rmSync(scratch, { recursive: true });
  }
}
