// READ-7 to READ-11 (docs/specs/34-a-read-for-another-tool.md): the facts the read gives a tool's Team,
// Design and Review views, each from a file code-kit already owns: a lane's agent file, the approval log,
// the reviews' evidence and the spec-check reports. A fact code-kit doesn't record is null or [], never guessed.
import { record, specCheckFile, statePath } from './record.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { citedIds, specCheckRows } from './plan.mjs';
import { globsOverlap } from './teamfacts.mjs';
import { projectWorktrees } from './rules.mjs';
import { checkPhase } from './productconfig.mjs';

const jsonLines = (file) => {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
};

/** An agent file's pieces: `line` (its front-matter description), the **Skills to use:** names, the **Lane rules:** and the **Prove your work with:** command. */
export function readAgent(root, agent) {
  if (!agent) return null;
  let text;
  try {
    text = readFileSync(join(root, '.claude/agents', `${agent}.md`), 'utf8');
  } catch {
    return null;
  }
  const front = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const line = front.match(/^description:\s*(.*)$/m)?.[1]?.trim() || null;
  const skillsLine = text.match(/^\*\*Skills to use:\*\*(.*)$/m)?.[1];
  const skills = skillsLine
    ? skillsLine
        .split(',')
        .map((n) => n.replace(/[`*]/g, '').trim())
        .filter((n) => /^[a-z0-9][a-z0-9-]*$/.test(n))
    : [];
  const rules = [];
  const at = text.split('\n');
  const start = at.findIndex((l) => /^Lane rules:\s*$/.test(l));
  if (start >= 0)
    for (const l of at.slice(start + 1)) {
      if (/^(Always:|<!--)/.test(l)) break;
      if (/^- /.test(l)) rules.push({ text: l.slice(2).trim(), requirements: citedIds(l) });
      else if (l.trim() && rules.length) rules[rules.length - 1].text += ` ${l.trim()}`;
    }
  const proves =
    text
      .match(/^\*\*Prove your work with:\*\*\s*(.*)$/m)?.[1]
      ?.trim()
      .replace(/^`(.*)`$/, '$1') || null;
  return { line, skills, rules, proves };
}

/** The approval log's entries, oldest first (the main checkout's: what's merged). Read once per read. */
export const approvalLog = (root) =>
  jsonLines(join(projectWorktrees(root)[0] ?? root, record(root).approvalLog));

const said = (e) => ({ words: e.reason ?? '', at: e.grantedAt ?? e.at });

/** The agent's own file's first approval-log entry: the one that added the lane. */
const approvalOfLane = (log, agent) => {
  const e = agent && log.find((x) => x.file === `.claude/agents/${agent}.md`);
  return e ? said(e) : null;
};

/** READ-7: the lanes, with what a Team view shows of each. */
export function laneFacts(root, config, log) {
  return Object.entries(config.lanes).map(([name, l]) => {
    const paths = l.paths ?? [];
    const a = readAgent(root, l.agent);
    const runs = (config.checks ?? [])
      .filter((c) => checkPhase(config, c) === 'immediate')
      .filter((c) => (c.files ?? []).some((f) => paths.some((p) => globsOverlap(f, p))))
      .flatMap((c) => c.run ?? []);
    return {
      name,
      agent: l.agent ?? null,
      label: l.label ?? null,
      paths,
      exclude: l.exclude ?? [],
      line: a?.line ?? null,
      layers: (config.layers ?? [])
        .filter((y) => (y.paths ?? []).some((yp) => paths.some((p) => globsOverlap(yp, p))))
        .map((y) => ({
          name: y.name,
          paths: y.paths,
          mayImport: y.mayImport ?? [],
          mustNot: y.denyPackages ?? [],
        })),
      skills: a?.skills ?? [],
      proves: a?.proves ?? (runs.length ? [...new Set(runs)].join(' && ') : null),
      rules: a?.rules ?? [],
      approval: approvalOfLane(log, l.agent),
    };
  });
}

/** READ-8: the security reviewer's agent and what it says it does, or null without its file. */
export function reviewerFact(root) {
  const a = readAgent(root, 'security-reviewer');
  return a ? { agent: 'security-reviewer', line: a.line } : null;
}

/** READ-9: every review's screenshot record, oldest first, paths as recorded. */
export function evidenceFacts(root) {
  const file = join(projectWorktrees(root)[0] ?? root, statePath(root, 'reviews.jsonl'));
  return jsonLines(file)
    .filter((r) => r.verdict === 'evidence')
    .map((r) => ({
      at: r.at ?? null,
      branch: r.branch ?? null,
      sha: r.sha ?? null,
      story: r.story ?? null,
      file: r.file ?? null,
      screen: r.screen ?? null,
      state: r.state ?? null,
      design: r.design ?? null,
      image: r.image ?? null,
    }));
}

/** READ-10: a story's spec-check report as { path, rows: [{ requirement, status, where, note }] }, or null without one. */
export function specCheckFact(root, story) {
  if (!story.branch) return null;
  const rel = specCheckFile(root, story.branch);
  const file = join(projectWorktrees(root)[0] ?? root, rel);
  if (!existsSync(file)) return null;
  const rows = specCheckRows(readFileSync(file, 'utf8')).map(
    ({ requirement, status, where, note }) => ({ requirement, status, where, note }),
  );
  return { path: rel, rows };
}

/**
 * READ-11: a register entry's approval: the latest `design` approval in the log made on the branch
 * `design/<story>` (how the design skill names it), or whose words name the story; null when none.
 * `feedback` is [] always: code-kit records the person's words only with the approval.
 */
export function designFacts(log, entry) {
  const story = String(entry.story ?? '');
  const branch = story ? `design/${story.toLowerCase()}` : null;
  const word = story ? new RegExp(`\\b${story}\\b`, 'i') : null;
  const e = log
    .filter(
      (x) =>
        x.approval === 'design' &&
        !x.setup &&
        (x.branch === branch || (word && word.test(x.reason ?? ''))),
    )
    .at(-1);
  return { approval: e ? said(e) : null, feedback: [] };
}
