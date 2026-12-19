// Node's view of the record. The mod uses only the pure table and the CLI's selected paths.
import { createHash, randomUUID } from 'node:crypto';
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
import { dirname, join, relative, resolve } from 'node:path';
import { remembered } from './readcache.mjs';
import { LANE_FILE, LAYOUTS, branchFileName, journalFile, managed } from './paths.mjs';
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

// DIR-4: the old worktree folder also holds ordinary agent checkouts. Git
// defaults a new branch to the directory name. A lane starts detached and
// then switches to its story branch. Keep uncertain entries for migration.
export function laneInventory(root, porcelain) {
  const lanes = [];
  const folder = join(root, old.worktrees);
  const unregistered = new Set(
    existsSync(folder) ? readdirSync(folder).filter((n) => n.startsWith('lane-')) : [],
  );
  for (const entry of porcelain.split('\0\0')) {
    const [first, ...fields] = entry.split('\0');
    if (!first.startsWith('worktree ')) continue;
    const path = first.slice(9);
    const from = relative(root, path);
    if (![old.worktrees, current.worktrees].includes(dirname(from))) continue;
    const name = from.split('/').at(-1);
    if (!/^lane-[\w.-]+$/.test(name)) continue;
    const branch = fields.find((f) => f.startsWith('branch '))?.slice(18) ?? 'detached';
    if (dirname(from) === old.worktrees) {
      unregistered.delete(name);
      if (
        branch === name &&
        lstatSync(join(path, '.git'), { throwIfNoEntry: false })?.isFile() &&
        !lstatSync(join(path, LANE_FILE), { throwIfNoEntry: false })
      )
        continue;
    }
    lanes.push({
      from,
      to: join(current.worktrees, name),
      lane: name.slice(5),
      branch,
      head: fields.find((f) => f.startsWith('HEAD '))?.slice(5),
    });
  }
  return { lanes, unregistered };
}

export function legacyLocal(root) {
  if ([old.draft, old.approvals, old.state].some((p) => existsSync(join(root, p)))) return true;
  const folder = join(root, old.worktrees);
  if (!existsSync(folder) || !readdirSync(folder).some((n) => n.startsWith('lane-'))) return false;
  const list = git(root, 'worktree', 'list', '--porcelain', '-z');
  if (list.status !== 0) return true;
  const { lanes, unregistered } = laneInventory(root, list.stdout);
  return unregistered.size > 0 || lanes.some((w) => w.from !== w.to);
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

// Only init can activate the draft. Recognise its exact bytes during the
// post-command audit, until this checkout advances or a different lead acts.
function activation(root, session, file) {
  const head = git(root, 'rev-parse', '--verify', 'HEAD');
  if (!session || !lstatSync(file).isFile() || root !== recordRoot(root)) return null;
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  return JSON.stringify([root, session, head.status === 0 ? head.stdout.trim() : null, hash]);
}
const receipt = (root) => join(root, current.state, 'init.json');
export function activateDraft(root, session) {
  const draft = join(root, current.draft);
  const proof = activation(root, session, draft);
  if (proof) {
    const tmp = receipt(root) + '.' + randomUUID() + '.tmp';
    mkdirSync(join(root, current.state), { recursive: true });
    writeFileSync(tmp, proof, { flag: 'wx' });
    renameSync(tmp, receipt(root));
  }
  renameSync(draft, join(root, current.config));
}
export function activatedConfig(root, actor, rel) {
  if (rel !== current.config || actor.kind !== 'lead' || actor.helper || !actor.session)
    return false;
  try {
    return (
      lstatSync(receipt(root)).isFile() &&
      readFileSync(receipt(root), 'utf8') === activation(root, actor.session, join(root, rel))
    );
  } catch {
    return false;
  }
}

// One CLI or hook invocation serves one project. Commands run in their own checkout.
export const active = record(
  process.argv[1]?.endsWith('/code-kit.mjs') ? process.cwd() : projectOf(),
);
