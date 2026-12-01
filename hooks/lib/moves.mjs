// A file a branch moves is still the same file. git pairs its old path with its new one (a rename, by
// content), and every rule about a file, as distinct from a place, reads the pairing here: a test's
// approval (REG-2), a standard's recorded breach (CONF-10) and a screen's approved design (HAND-13)
// stay with the file. Who owns a path, what's protected and the layer rules are about where a file is,
// so they don't follow it: a move out of a lane, or into another layer, is a change to both paths.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const git = (root, args, env = process.env) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    env,
  });

/** `git diff --name-status -M -z`, read: [{ status: 'A'|'M'|'D', file, from? }]. */
function changesIn(out) {
  const parts = out.split('\0');
  const changes = [];
  for (let i = 0; i < parts.length - 1;) {
    const status = parts[i++];
    if (status.startsWith('R') || status.startsWith('C')) {
      const from = parts[i++];
      const file = parts[i++];
      // A copy leaves its source where it was: the new file is the branch's own.
      changes.push(status.startsWith('R') ? { status: 'M', from, file } : { status: 'A', file });
    } else
      changes.push({
        status: status[0] === 'D' ? 'D' : status[0] === 'A' ? 'A' : 'M',
        file: parts[i++],
      });
  }
  return changes;
}

/**
 * What changed between two commits: [{ status: 'A'|'M'|'D', file, from? }]. A file git pairs as moved
 * is one change, at its new path, with `from` the path it had.
 */
export const changesBetween = (root, from, to = 'HEAD') =>
  changesIn(git(root, ['diff', '--name-status', '-M', '-z', from, to]));

/** The files those changes moved: Map of each one's path now to the path it had. */
export const movesIn = (changes) =>
  new Map(changes.filter((c) => c.from).map((c) => [c.file, c.from]));

/** The files a branch moved since `from` (where it left its base): Map of the path now to the path then. */
export const movedSince = (root, from, to = 'HEAD') => movesIn(changesBetween(root, from, to));

/** Where the checkout's branch left `base`, or null when it didn't (no such branch, no shared history). */
export function leftAt(root, base) {
  try {
    return (base && git(root, ['merge-base', base, 'HEAD']).trim()) || null;
  } catch {
    return null;
  }
}

const here = new Map();
/**
 * The files moved since `from` in the checkout as it is: by its commits, staged, or only on disk (a file
 * moved and not added yet). git pairs them in an index of its own, so the checkout's stays as it is.
 * Empty when git can't say: a move nobody can see carries nothing with it.
 */
export function movedInCheckout(root, from) {
  const key = `${root}\0${from}`;
  if (here.has(key)) return here.get(key);
  const dir = mkdtempSync(join(tmpdir(), 'code-kit-moves-'));
  let moved = new Map();
  try {
    const index = git(root, ['rev-parse', '--git-path', 'index']).trim();
    const real = isAbsolute(index) ? index : join(root, index);
    if (existsSync(real)) copyFileSync(real, join(dir, 'index'));
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index') };
    git(root, ['add', '-A'], env);
    moved = movesIn(
      changesIn(git(root, ['diff', '--cached', '--name-status', '-M', '-z', from], env)),
    );
  } catch {
    // no pairing: every record keeps the path it names
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  here.set(key, moved);
  return moved;
}

/**
 * The paths each file had on the way, commit by commit since `from`: Map of its path now to those
 * paths, oldest first. A file moved twice has a path in between that neither end of the branch shows,
 * and a record made in between names it.
 */
export function movedByCommits(root, from, to = 'HEAD') {
  const had = new Map();
  let parts = [];
  try {
    parts = git(root, [
      'log',
      '--reverse',
      '--no-merges',
      '-M',
      '--diff-filter=R',
      '--name-status',
      '--format=',
      '-z',
      `${from}..${to}`,
    ]).split('\0');
  } catch {
    return had;
  }
  for (let i = 0; i < parts.length; i++) {
    if (!/^\n*R\d*$/.test(parts[i])) continue;
    const old = parts[++i];
    const now = parts[++i];
    const paths = had.get(old) ?? [];
    had.delete(old);
    had.set(now, [...paths, old]);
  }
  return had;
}

/**
 * Those pairings together, for a record keyed by a path: `was(file)` gives the paths a file had, any
 * of which a record may still name; `to` maps each path a file had, and has no longer, to the path it
 * has now. Each pairing is a Map of a path now to the path, or paths, it had.
 */
export function movesOf(root, ...pairings) {
  const had = new Map();
  const to = new Map();
  for (const pairing of pairings)
    for (const [now, paths] of pairing) {
      if (!existsSync(join(root, now))) continue; // moved, and then taken away
      for (const old of [paths].flat()) {
        had.set(now, [...new Set([...(had.get(now) ?? []), old])]);
        if (!existsSync(join(root, old))) to.set(old, now);
      }
    }
  return { was: (file) => had.get(file) ?? [], to };
}

/**
 * What the checkout's branch moved since it left `base`: by the branch as a whole, commit by commit,
 * and not committed yet, a file moved since its last commit keeping the paths it had before that.
 */
export function movedOnBranch(root, base) {
  const from = leftAt(root, base);
  const uncommitted = movedInCheckout(root, 'HEAD');
  if (!from) return movesOf(root, uncommitted);
  const byCommits = movedByCommits(root, from);
  const onTheWay = new Map(byCommits);
  for (const [now, old] of uncommitted) onTheWay.set(now, [...(byCommits.get(old) ?? []), old]);
  return movesOf(root, movedInCheckout(root, from), onTheWay);
}
