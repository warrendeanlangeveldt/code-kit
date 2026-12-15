// Node's view of the record. The mod uses only the pure table and the CLI's selected paths.
import { randomUUID } from 'node:crypto';
import { projectOf } from './adapters/claude.mjs';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { remembered } from './readcache.mjs';
import { LAYOUTS, branchFileName, journalFile, managed } from './paths.mjs';
export * from './paths.mjs';

const git = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
/** The project's main checkout, from any folder in it or its worktrees. */
export function mainCheckout(dir) {
  // READ-3: asked once per read.
  return remembered(`main checkout ${resolve(dir)}`, () => {
    const common = git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
    return common.status === 0 ? dirname(common.stdout.trim()) : null;
  });
}

const { old, new: current } = LAYOUTS;
export function recordRoot(dir) {
  const root = resolve(dir || '.');
  if (!existsSync(root)) return root;
  if (lstatSync(join(root, '.git'), { throwIfNoEntry: false })?.isDirectory()) return root;
  return mainCheckout(root) ?? root;
}
export function layout(dir) {
  const root = recordRoot(dir);
  const hasOld = existsSync(join(root, old.config));
  return existsSync(join(root, current.config))
    ? hasOld
      ? 'both'
      : 'new'
    : hasOld
      ? 'old'
      : 'none';
}
export const record = (root) => (['new', 'both'].includes(layout(root)) ? current : old);
export const statePath = (root, ...parts) => [record(root).state, ...parts].join('/');
export const specCheckFile = (root, branch) =>
  statePath(root, 'spec-check', branchFileName(branch));
export const reportFile = (root, branch) => statePath(root, 'reports', branchFileName(branch));

export function legacyLocal(root) {
  return (
    [old.draft, old.approvals, old.state].some((p) => existsSync(join(root, p))) ||
    (existsSync(join(root, old.worktrees)) &&
      readdirSync(join(root, old.worktrees)).some((n) => n.startsWith('lane-')))
  );
}

export function recordStatus(dir) {
  const root = recordRoot(dir);
  const kind = layout(root);
  const moving = existsSync(join(root, journalFile));
  const local = kind === 'new' && legacyLocal(root);
  const blocked = moving || local || kind === 'both';
  const why = moving
    ? 'A migration is under way. The record is moving.'
    : kind === 'both'
      ? 'The record is in two places, ' + old.config + ' and ' + current.config + '.'
      : local
        ? 'The local record is still in ' + old.dir + '/ after the migration.'
        : kind === 'old'
          ? 'The project record is still in ' + old.dir + '/.'
          : '';
  const message =
    why && why + ' Run code-kit migrate to see the moves and code-kit migrate --apply to finish.';
  return { root, layout: kind, blocked, message, moving, local };
}

// Replace the two managed files atomically. Never follow a link into another directory or file.
export function maintain(root) {
  const folder = join(root, current.dir);
  mkdirSync(folder, { recursive: true });
  for (const rel of [
    current.dir,
    current.state,
    current.approvals,
    current.worktrees,
    current.config,
    current.approvalLog,
    current.baseline,
    ...Object.keys(managed),
  ]) {
    if (lstatSync(join(root, rel), { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error('Remove the symbolic link at ' + rel + ' before using code-kit.');
  }
  for (const [rel, content] of Object.entries(managed)) {
    const file = join(root, rel);
    if (existsSync(file) && readFileSync(file, 'utf8') === content) continue;
    const tmp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(tmp, content, { flag: 'wx' });
    renameSync(tmp, file);
  }
}

// One CLI or hook invocation serves one project. Commands run in their own checkout.
export const active = record(
  process.argv[1]?.endsWith('/code-kit.mjs') ? process.cwd() : projectOf(),
);
