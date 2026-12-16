// Stable groups are a projection of the protected plan on the existing merge queue.
import { execFileSync, spawnSync } from 'node:child_process';
import { committedStories, storyBranch } from './plan.mjs';
import { enforcing } from './productconfig.mjs';
import { waiting, readQueue } from './queue.mjs';
import { freshCheckout } from './checkout.mjs';

export const revision = (root, ref) =>
  execFileSync('git', ['-C', root, 'rev-parse', '--verify', ref], { encoding: 'utf8' }).trim();
export function epicScope(root, config, base, entries) {
  if (!enforcing(config)) return { entries, stories: [] };
  const stories = committedStories(root, config.docs.plan, base).filter(
    (s) => s.status !== 'dropped',
  );
  const seen = new Set();
  for (const s of stories) {
    if (seen.has(s.id)) throw Error('Duplicate story ' + s.id + ' in the protected plan.');
    seen.add(s.id);
  }
  const open = waiting(entries);
  const groups = new Map();
  for (const s of stories) {
    if (!s.epic) continue;
    const b = storyBranch(s);
    if (!groups.has(s.epic)) groups.set(s.epic, []);
    groups.get(s.epic).push(b);
  }
  return {
    stories,
    entries: entries.map((e) => {
      const s = stories.find((s) => storyBranch(s) === e.branch);
      if (!s?.epic || !open.includes(e)) return e;
      return {
        ...e,
        epic: s.epic,
        with: [...new Set([...(e.with ?? []), ...groups.get(s.epic)])].filter(
          (b) => b !== e.branch,
        ),
      };
    }),
  };
}

export function validateGroup(root, config, base, entries, group) {
  const { stories } = epicScope(root, config, base, entries);
  const names = group.map((m) => m.branch);
  const members = stories.filter((s) => names.includes(storyBranch(s)));
  const epics = new Set(members.map((s) => s.epic).filter(Boolean));
  for (const m of group) {
    if (!members.some((s) => storyBranch(s) === m.branch && s.epic && s.scenarios?.length))
      throw Error(
        'Assign ' +
          m.branch +
          ' to an Epic and Scenarios in the protected plan. Queue the lane’s story branch.',
      );
    if (!m.commit || !waiting(entries).some((e) => e.branch === m.branch && e.commit === m.commit))
      throw Error('Review and queue ' + m.branch + ' at its current commit.');
  }
  if (epics.size !== 1) throw Error('Use one stable epic ID for stories that land together.');
  for (const s of stories) {
    if (epics.has(s.epic) && !members.includes(s))
      throw Error('Queue ' + storyBranch(s) + ' to complete ' + s.epic + '.');
    if (!members.includes(s)) continue;
    for (const id of s.dependsOn) {
      const dep = stories.find((d) => d.id === id);
      if (!dep) throw Error('Resolve the missing dependency ' + id + ' of ' + s.id + '.');
      if (members.includes(dep) && dep.epic === s.epic) continue;
      const b = storyBranch(dep);
      const landed = entries.some(
        (e) =>
          e.branch === b &&
          e.state === 'merged' &&
          e.commit &&
          spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', e.commit, base]).status ===
            0,
      );
      if (
        !landed &&
        !(dep.status === 'done' && !dep.epic) &&
        !execFileSync(
          'git',
          [
            '-C',
            root,
            'log',
            '-1',
            '--format=%H',
            '--fixed-strings',
            '--grep=Merge ' + b + ' into ',
            base,
          ],
          { encoding: 'utf8' },
        ).trim()
      )
        throw Error('Integrate ' + id + ' before ' + s.id + '.');
    }
  }
  return { members, ids: [...epics].sort() };
}

// A lane may start from a provisional provider. Exclude only the reviewed
// commits already inherited by HEAD, pinned to the protected plan and base.
export function reviewBase(root, base, branch, config) {
  if (!enforcing(config) || !branch) return base;
  const sha = revision(root, base);
  const stories = committedStories(root, config.docs.plan, sha);
  const story = stories.find((s) => storyBranch(s) === branch);
  if (!story?.epic || !story.dependsOn.length) return base;
  const dependencies = waiting(readQueue(root)).filter(
    (entry) =>
      entry.provisional?.base === sha &&
      entry.provisional.epic === story.epic &&
      stories.some(
        (s) =>
          s.epic === story.epic &&
          story.dependsOn.includes(s.id) &&
          storyBranch(s) === entry.branch,
      ) &&
      spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', entry.commit, 'HEAD']).status ===
        0,
  );
  if (!dependencies.length) return base;
  const baseline = freshCheckout(root, sha, { prefix: 'code-kit-providers-', installsFrom: null });
  try {
    for (const dep of dependencies) {
      if (revision(root, 'refs/heads/' + dep.branch) !== dep.commit)
        throw Error('Review ' + dep.branch + ' again before relying on its handoff.');
      execFileSync(
        'git',
        [
          '-C',
          baseline.dir,
          '-c',
          'user.name=code-kit',
          '-c',
          'user.email=code-kit@localhost',
          'merge',
          '--no-edit',
          '--quiet',
          dep.commit,
        ],
        { stdio: 'pipe' },
      );
    }
    return revision(baseline.dir, 'HEAD');
  } finally {
    baseline.remove();
  }
}
