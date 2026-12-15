// MIG-9. A stopped project can still have reviewed branches in its queue and
// unfinished work in its lane checkouts. No Git refs or review decisions are rewritten.
import {
  copyFileSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LAYOUTS, branchFileName } from './paths.mjs';
import { markMerging, mergingNow, releaseMergeLock, running, waiting } from './queue.mjs';

import { spawnSync } from 'node:child_process';
const { old, new: current } = LAYOUTS;
// A report added on a branch before migration may be unambiguously relocated
// by Git. Use that result only if *every* conflict is a byte-identical evidence
// move and the clean merge produces the very same tree. No other auto-resolution.
export function evidenceMergeOptions(dir, tip) {
  const run = (...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  const blob = (ref, path) => {
    const r = run('rev-parse', '--verify', '-q', ref + ':' + path);
    return r.status === 0 ? r.stdout.trim() : null;
  };
  if (!blob('HEAD', current.config) || !blob(tip, old.config)) return [];
  const args = ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', tip];
  const check = run('-c', 'merge.directoryRenames=conflict', ...args);
  if (check.status !== 1) return [];
  const [tree, ...paths] = check.stdout.split('\0').filter(Boolean);
  if (
    !paths.length ||
    paths.some((path) => {
      if (!['reports', 'spec-check'].some((p) => path.startsWith(current.state + '/' + p + '/')))
        return true;
      const before = path.replace(current.state, old.state);
      const source = blob(tip, before);
      if (!source || source !== blob(tree, path) || blob('HEAD', path) || blob(tip, path))
        return true;
      return run('ls-tree', tip, '--', before).stdout?.startsWith('100644 blob ') !== true;
    })
  )
    return [];
  const options = ['-c', 'merge.directoryRenames=true'];
  const resolved = run(...options, ...args);
  return resolved.status === 0 && resolved.stdout.split('\0')[0] === tree ? options : [];
}

export function queueProblems(root, dir, git, carry) {
  const file = join(dir, 'merge-queue.json');
  if (!existsSync(file)) return [];
  let queue;
  try {
    queue = JSON.parse(readFileSync(file, 'utf8'));
  } catch {}
  if (!Array.isArray(queue) || queue.some((e) => !e || typeof e.branch !== 'string' || !e.state))
    return ['Repair the unreadable merge queue before migrating.'];
  const issues = [];
  for (const e of waiting(queue)) {
    if (mergingNow(e)) issues.push('Wait for the live merge of ' + e.branch + ' to finish.');
    let tip;
    try {
      tip = git(root, 'rev-parse', '--verify', 'refs/heads/' + e.branch);
    } catch {}
    if (!tip || e.commit !== tip)
      issues.push('Review ' + e.branch + ' again. Its queued commit is absent or changed.');
    else
      carry.push(
        e.branch +
          ' at ' +
          tip.slice(0, 10) +
          (e.with?.length ? ' with ' + e.with.join(', ') : '') +
          (e.state === 'merging' ? ' (interrupted merge returns to waiting)' : ' (queued)'),
      );
  }
  return issues;
}

// The queue returns to exactly the reviewed commit, in order. A dead process never
// marks a merge successful. Existing queue pauses, story holds and partners stay.
export function restoreQueue(root, git) {
  const dir = join(root, current.state);
  const issues = queueProblems(root, dir, git, []);
  if (issues.length) throw Error(issues.join(' '));
  const lock = join(dir, 'merge-queue.lock');
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    if (!pid || running(pid)) throw Error('Wait for the merge queue lock to be released.');
    releaseMergeLock(root, pid);
  }
  const file = join(dir, 'merge-queue.json');
  if (!existsSync(file)) return;
  for (const e of waiting(JSON.parse(readFileSync(file, 'utf8'))))
    if (e.state === 'merging') markMerging(root, e.branch, null);
}

// Each old lane saved its own report. In the shared layout the active branch's
// copy belongs in the central record. Keep both versions on a disagreement.
export function laneReports(root, trees, evidence, safePaths, carry, apply = false) {
  const issues = [];
  const tracked = new Set(evidence.map((e) => e.to));
  for (const tree of trees) {
    if (tree.branch === 'detached') continue;
    for (const category of ['reports', 'spec-check']) {
      const name = branchFileName(tree.branch);
      const rel = join(category, name);
      const source = join(tree.from, old.state, rel);
      const to = join(current.state, rel);
      const archive = join(current.state, 'before-migration', rel);
      safePaths(root, [source, to, archive, join(old.state, rel)]);
      const from = join(root, source);
      if (!existsSync(from)) continue;
      if (!lstatSync(from).isFile()) throw Error('Expected a plain lane report at ' + source);
      const data = readFileSync(from);
      const dest = join(root, to);
      const existing = existsSync(dest) ? dest : join(root, old.state, rel);
      const different = existsSync(existing) && !readFileSync(existing).equals(data);
      if (existsSync(existing) && !different) continue;
      if (different && tracked.has(to)) {
        issues.push('Review the competing tracked report at ' + to + ' and ' + source + ' first.');
        continue;
      }
      const previous = join(root, archive);
      if (
        different &&
        existsSync(previous) &&
        !readFileSync(existing).equals(readFileSync(previous))
      ) {
        issues.push('Resolve the earlier saved report at ' + archive + ' first.');
        continue;
      }
      carry.push(
        source + ' → ' + to + (different ? ' (keep earlier copy at ' + archive + ')' : ''),
      );
      if (!apply) continue;
      if (different && !existsSync(previous)) {
        mkdirSync(dirname(previous), { recursive: true });
        copyFileSync(existing, previous, constants.COPYFILE_EXCL);
      }
      mkdirSync(dirname(dest), { recursive: true });
      const tmp = dest + '.' + randomUUID();
      copyFileSync(from, tmp, constants.COPYFILE_EXCL);
      renameSync(tmp, dest);
    }
  }
  return issues;
}
