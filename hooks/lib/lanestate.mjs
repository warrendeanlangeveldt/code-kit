// MIG-11. In the old layout each lane kept its reports, spec checks and screenshots in its own
// checkout. The move carries the main checkout's state and the worktrees themselves, so these
// files stayed where they were. Once the old ignore rule is gone they read as writes to the other
// record, and the lane audit refuses every later command in that lane. Carry them into the shared
// record. No byte is lost or replaced, and a lane's file never becomes live state other than its
// own report or spec check: the same folder holds the queue, the claims and the reviews.
import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { LAYOUTS, branchFileName } from './paths.mjs';

const { old, new: current } = LAYOUTS;
const own = ['reports', 'spec-check'];
const entry = (path) => lstatSync(path, { throwIfNoEntry: false });
const same = (a, b) => {
  const [x, y] = [entry(a), entry(b)];
  return (
    !!x?.isFile() && !!y?.isFile() && x.size === y.size && readFileSync(a).equals(readFileSync(b))
  );
};

export const laneArchive = (lane) => join(current.state, 'before-migration', 'lane-' + lane);

/**
 * What becomes of each file a lane's checkout still holds in the old state folder. `trees` are
 * `{ lane, dir, branch }` with `dir` relative to `root`. Reads only. Each plan has
 * `moves` (a report or spec check the shared record lacks), `drops` (a copy the record already
 * holds, byte for byte), `keeps` (anything else, archived per lane) and `tracked` (files the
 * lane's branch commits, which stay with the branch).
 */
export function laneState(root, trees, safePaths, paused = false) {
  const lanes = [];
  const problems = [];
  for (const { lane, dir, branch } of trees) {
    const folder = join(dir, old.state);
    const archive = laneArchive(lane);
    try {
      safePaths(root, [folder, archive]);
    } catch (e) {
      problems.push(e.message);
      continue;
    }
    const top = entry(join(root, folder));
    if (!top) continue;
    if (!top.isDirectory()) {
      problems.push('Move ' + folder + ' aside first. Expected the folder of old lane state.');
      continue;
    }
    const listed = spawnSync(
      'git',
      ['--no-optional-locks', '-C', join(root, dir), 'ls-files', '-z', '--', old.state],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );
    if (listed.status !== 0) {
      problems.push('Restore the worktree ' + dir + ' first. Git cannot list ' + folder + '.');
      continue;
    }
    const tracked = new Set(listed.stdout.split('\0').filter(Boolean));
    // A paused move copies the active branch's report and spec check to the record first (MIG-9).
    const active =
      paused && branch && branch !== 'detached'
        ? own.map((category) => join(category, branchFileName(branch)))
        : [];
    const plan = { lane, dir, folder, moves: [], drops: [], keeps: [], tracked: 0, folders: [] };
    const walk = (rel) => {
      for (const name of readdirSync(join(root, folder, rel)).sort()) {
        const path = join(rel, name);
        const from = join(folder, path);
        const info = entry(join(root, from));
        if (info.isDirectory()) {
          walk(path);
          plan.folders.push(path);
        } else if (!info.isFile())
          problems.push('Move ' + from + ' aside first. Only plain files are carried.');
        else if (tracked.has(join(old.state, path))) plan.tracked++;
        else {
          const live = join(current.state, path);
          const central = [live, join(old.state, path)].find((p) => entry(join(root, p)));
          const to = join(archive, path);
          if (active.includes(path) || (central && same(join(root, from), join(root, central))))
            plan.drops.push(from);
          else if (!central && own.includes(path.split('/')[0]))
            plan.moves.push({ from, to: live });
          else if (!entry(join(root, to))) plan.keeps.push({ from, to });
          else if (same(join(root, from), join(root, to))) plan.drops.push(from);
          else
            problems.push(
              'Resolve the earlier saved copy at ' + to + ' before carrying ' + from + '.',
            );
        }
      }
    };
    walk('');
    // Files the branch tracks are the branch's: a folder holding only those needs no carrying.
    if (laneStateCount(plan) || !plan.tracked) lanes.push(plan);
  }
  return { lanes, problems };
}

export const laneStateCount = (plan) => plan.moves.length + plan.drops.length + plan.keeps.length;

export function describeLaneState(plan) {
  const parts = [];
  const files = (n) => n + (n === 1 ? ' file' : ' files');
  if (plan.moves.length) parts.push(files(plan.moves.length) + ' to ' + current.state);
  if (plan.drops.length)
    parts.push(
      plan.drops.length +
        (plan.drops.length === 1 ? ' copy' : ' copies') +
        ' the record already holds removed',
    );
  if (plan.keeps.length)
    parts.push(files(plan.keeps.length) + ' kept in ' + laneArchive(plan.lane));
  if (plan.tracked) parts.push(files(plan.tracked) + ' tracked on the branch left in the worktree');
  return (
    'Carry ' + plan.folder + (parts.length ? '  ' + parts.join(', ') : '  empty folder removed')
  );
}

/** Carries one lane's plan out. A destination that appeared since the plan was read stops it. */
export function carryLaneState(root, plan) {
  for (const { from, to } of [...plan.moves, ...plan.keeps]) {
    const target = join(root, to);
    if (entry(target)) throw Error('Destination already exists at ' + to);
    mkdirSync(dirname(target), { recursive: true });
    renameSync(join(root, from), target);
  }
  for (const from of plan.drops) unlinkSync(join(root, from));
  // Children were listed before their parents. A folder with tracked files stays.
  for (const rel of [...plan.folders, '']) {
    const folder = join(root, plan.folder, rel);
    if (entry(folder)?.isDirectory() && !readdirSync(folder).length) rmdirSync(folder);
  }
}
