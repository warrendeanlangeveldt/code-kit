// Requirements and stories, read from the project's docs. Specs (docs.specs) hold requirements as
// headings `### BOOK-4 Short name` (`(removed)` at the end drops one); the plan (docs.plan) holds
// stories as `### ST-12 Title` followed by `**Lane:**`, `**Requirements:**`, `**Depends on:**` and
// `**Status:**` lines, and for a fix, `**Fixes:**`. A lane builds a story on the branch `<lane>/st-12`. The lane `lead` marks the
// lead's own stories (contracts, foundations, spikes), which the lead builds rather than dispatches;
// `**Requirements:** none` marks a story that delivers no requirement, such as a spike. Specs written
// before code-kit keep their own ids: a story cites one in backticks (`A105`, `OP.Guide.open`), and it's
// a requirement where a spec names it (TRACE-5).
import { agentTrees, record, recordStatus, statePath } from './record.mjs';
import { remembered } from './readcache.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readEvents } from './events.mjs';
import { laneClaims } from './laneclaims.mjs';
import { readQueue, waiting } from './queue.mjs';
import { waitingStories } from './questions.mjs';
import { sentBack } from './reviews.mjs';
import { isTestFile } from './testfiles.mjs';
import { streamOfLane, streamOfPlanFile } from './streams.mjs';

export const REQUIREMENT = /\b(?!ST-)([A-Z][A-Z0-9]*-\d+)\b/g;
// TRACE-5: an id shaped like BOOK-4 wherever it stands, and one of another shape in backticks. It starts
// with a capital or a digit, which keeps a word of code quoted in the line (`cancel`) out of the ids.
const CITED = /`([A-Z0-9][^`\s]*)`|\b(?!ST-)([A-Z][A-Z0-9]*-\d+)\b/g;
const SHAPED = /^[A-Z][A-Z0-9]*-\d+$/;
/** The requirement ids a line of the plan or a spec-check row cites, in the order written, each once. */
export const citedIds = (text) => [
  ...new Set(
    [...String(text).matchAll(CITED)].map((m) => m[1] ?? m[2]).filter((id) => !/^ST-\d+$/.test(id)),
  ),
];
const STORY_HEADING = /^###\s+(ST-\d+)\b\s*(.*)$/;
const REQUIREMENT_HEADING = /^###\s+((?!ST-)[A-Z][A-Z0-9]*-\d+)\b\s*(.*)$/;
export const STATES = ['todo', 'in progress', 'review', 'done'];
/** A story taken out of the plan (folded into another, or no longer wanted): never built, never waited on. */
export const DROPPED = 'dropped';
export const LEAD = 'lead';
/** ONB-2: the pseudo-lane for design stories, which the lead designs with the person before any screen is built. */
export const DESIGN = 'design';

/** The markdown files at `path`: the file itself, or every one under the folder, sorted. */
export const markdownFiles = (root, path) => {
  const full = join(root, path);
  if (!existsSync(full)) return [];
  if (statSync(full).isFile()) return path.endsWith('.md') ? [path] : [];
  return readdirSync(full, { recursive: true })
    .map((f) => join(path, String(f)).split('\\').join('/'))
    .filter((f) => f.endsWith('.md') && statSync(join(root, f)).isFile())
    .sort();
};

/** Every requirement in the specs: [{ id, title, file, removed }]. */
export function readRequirements(root, specsPath) {
  const found = [];
  for (const file of markdownFiles(root, specsPath)) {
    for (const line of readFileSync(join(root, file), 'utf8').split('\n')) {
      const m = line.match(REQUIREMENT_HEADING);
      if (m)
        found.push({ id: m[1], title: m[2].trim(), file, removed: /\(removed\)\s*$/i.test(m[2]) });
    }
  }
  return found;
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `id` standing on its own in a line: not a part of a longer word, path or dotted name. */
const standsIn = (id) => new RegExp(`(?<![\\w.\\-/])${escaped(id)}(?![\\w\\-/]|\\.\\w)`);
/** `id` opening a line (a table row, a list item, a heading, a definition), and what the line says after it. */
const opens = (id) =>
  new RegExp(`^[\\s|#>*+\\-]*[\`*_]*${escaped(id)}(?![\\w\\-/]|\\.\\w)[\`*_]*[\\s|:·—–-]*([^|]*)`);

/**
 * TRACE-5: the ids of the specs' own shape that stories cite, as requirements: [{ id, title, file, removed,
 * named }]. One is a requirement where a spec names it: `file` is the first spec with a line it opens (its
 * row in a table of acceptance criteria, say), with `title` what that line says next, or else the first
 * spec that mentions it. An id no spec names isn't returned, and the trace says so.
 */
export function namedRequirements(root, specsPath, plan, ids) {
  const wanted = ids.filter((id) => !SHAPED.test(id));
  if (!wanted.length) return [];
  const found = new Map();
  for (const file of markdownFiles(root, specsPath)) {
    if (file === plan) continue;
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    for (const id of wanted) {
      const have = found.get(id);
      if (have?.opened) continue;
      const names = standsIn(id);
      const first = opens(id);
      for (const line of lines) {
        if (!line.includes(id)) continue;
        const m = line.match(first);
        if (m) {
          const title = m[1].replace(/[`*_]/g, '').trim();
          found.set(id, {
            file,
            title: title.length > 80 ? `${title.slice(0, 79)}…` : title,
            opened: true,
          });
          break;
        }
        if (!have && !found.has(id) && names.test(line))
          found.set(id, { file, title: '', opened: false });
      }
    }
  }
  return wanted
    .filter((id) => found.has(id))
    .map((id) => ({
      id,
      title: found.get(id).title,
      file: found.get(id).file,
      removed: false,
      named: true,
    }));
}

/** Every requirement the project has: the specs' headings, and the specs' own ids its stories cite (TRACE-5). */
export function allRequirements(root, specsPath, plan, stories) {
  const defined = readRequirements(root, specsPath).filter((r) => r.file !== plan);
  const have = new Set(defined.map((r) => r.id));
  const cited = [
    ...new Set(stories.filter((s) => s.status !== DROPPED).flatMap((s) => s.requirements)),
  ].filter((id) => !have.has(id));
  return [...defined, ...namedRequirements(root, specsPath, plan, cited)];
}

/**
 * The line of the first heading matching `re` after line `i`, or the end: looked for from `i` on, not from
 * the file's top, so reading every section of a long plan stays linear.
 */
function headingAfter(lines, i, re) {
  let end = i + 1;
  while (end < lines.length && !re.test(lines[end])) end += 1;
  return end;
}

// Each field's pattern, made once: the plan's fields are read many times per story.
const FIELD_PATTERNS = new Map();
const field = (lines, name) => {
  let re = FIELD_PATTERNS.get(name);
  if (!re) FIELD_PATTERNS.set(name, (re = new RegExp(`^\\*\\*${name}:\\*\\*\\s*(.*)$`, 'i')));
  for (const l of lines) {
    const m = l.match(re);
    if (m) return m[1].trim();
  }
  return '';
};

/**
 * Every spec in the specs (code-kit's spec template): [{ id, file, title, outcome, requirements }]. `id`
 * is the number its `# ` heading starts with ("# 21. The hub adapter" → "21"), or else the file's name;
 * `title` the rest of that heading; `outcome` its `**Outcome:**` line, or null; `requirements` the ids of
 * the requirements it holds (removed ones left out). A file with neither an outcome nor a requirement
 * (principles, architecture) isn't a spec. `plan` is the plan, left out where it sits among the specs.
 */
export function readSpecs(root, specsPath, plan = null) {
  const requirements = readRequirements(root, specsPath);
  const found = [];
  for (const file of markdownFiles(root, specsPath)) {
    if (file === plan) continue;
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    const heading = lines.map((l) => l.match(/^#\s+(.+?)\s*$/)).find(Boolean)?.[1] ?? null;
    const numbered = heading?.match(/^(\d+[A-Za-z]?)[.:)]?\s+(.+)$/);
    const outcome = field(lines, 'Outcome') || null;
    const ids = requirements.filter((r) => r.file === file && !r.removed).map((r) => r.id);
    if (!outcome && !ids.length) continue;
    found.push({
      id: numbered ? numbered[1] : file.split('/').pop().replace(/\.md$/, ''),
      file,
      title: numbered ? numbered[2] : heading,
      outcome,
      requirements: ids,
    });
  }
  return found;
}

/** A screen's name as the specs and the register give it, compared: no markdown, one case, one space. */
export const screenKey = (name) =>
  String(name ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** The states a `**States:**` line or a States cell lists, in lower case. */
// A state's own brackets keep their commas: `error (timed out, offline)` is one state.
const statesOf = (text) => {
  const states = [''];
  let depth = 0;
  for (const ch of String(text).replace(/<br\s*\/?>/gi, ',')) {
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
    if (depth === 0 && ',;/'.includes(ch)) states.push('');
    else states[states.length - 1] += ch;
  }
  return states.map((s) => screenKey(s).replace(/\.$/, '')).filter(Boolean);
};

/** A `- **Name** …` bullet that lists a screen: { indent, title }, or null (a field such as `**States:**`). */
function screenBullet(line) {
  const m = line.match(/^(\s*)[-*]\s+\*\*([^*]+?)\*\*/);
  return m && !/:\s*$/.test(m[2]) ? { indent: m[1].length, title: m[2] } : null;
}

const cellsOf = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

/**
 * The screens one `## Screens` section lists, from its lines: `### Name` and `#### Name` headings (a
 * trailing `(…)` left out of the name), `- **Name** …` bullets (by the bold title; a bold title ending in
 * a colon, such as `**States:**`, is a field, not a screen), and a table's rows (by its Screen or Name
 * column, else its first; a States column gives the states).
 */
function screensIn(lines, file) {
  const found = [];
  const fieldStates = (body) => body.match(/\*\*States:\*\*\s*(.+)/i)?.[1] ?? null;
  lines.forEach((line, i) => {
    const heading = line.match(/^#{3,4}\s+(.+?)\s*$/);
    if (heading) {
      const block = lines.slice(i, headingAfter(lines, i, /^#{1,4}\s/));
      // Its own States line comes before any screen listed under it.
      const own = block.findIndex((l, j) => j > 0 && screenBullet(l));
      const listed = fieldStates(block.slice(0, own < 0 ? undefined : own).join('\n'));
      const name = heading[1].replace(/\s*\([^)]*\)\s*$/, '');
      found.push({
        name: screenKey(name),
        title: name.replace(/[*_`]/g, '').trim(),
        file,
        states: listed ? statesOf(listed) : null,
        body: block.join('\n'),
      });
      return;
    }
    const bullet = screenBullet(line);
    if (bullet) {
      const { indent } = bullet;
      const end = lines.findIndex(
        (l, j) =>
          j > i &&
          (/^#{1,4}\s/.test(l) ||
            /^\s*\|/.test(l) ||
            (/^\s*[-*]\s/.test(l) && l.match(/^\s*/)[0].length <= indent)),
      );
      const body = lines.slice(i, end < 0 ? undefined : end).join('\n');
      const listed = fieldStates(body);
      found.push({
        name: screenKey(bullet.title),
        title: bullet.title.trim(),
        file,
        states: listed ? statesOf(listed) : null,
        body,
      });
    }
  });
  // Tables: a header row, its separator, then a row per screen.
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i]) || !/^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) continue;
    if (i > 0 && /^\s*\|/.test(lines[i - 1])) continue;
    const header = cellsOf(lines[i]).map((c) => screenKey(c));
    const nameAt = Math.max(
      header.findIndex((c) => /^(screen|name)\b/.test(c)),
      0,
    );
    const statesAt = header.findIndex((c) => /^states?\b/.test(c));
    for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
      const cells = cellsOf(lines[j]);
      const title = (cells[nameAt] ?? '').replace(/\s*\([^)]*\)\s*$/, '');
      if (!screenKey(title)) continue;
      found.push({
        name: screenKey(title),
        title: title.replace(/[*_`]/g, '').trim(),
        file,
        states: statesAt >= 0 && cells[statesAt] ? statesOf(cells[statesAt]) : null,
        body: lines[j],
      });
    }
  }
  return found;
}

/**
 * HAND-9: every screen the specs' `## Screens` sections list: [{ name, title, file, states, body }].
 * `name` is the screen's name compared (screenKey), `title` as written; `states` what a `**States:**`
 * line or a States column lists, or null when neither does; `body` its text, for the states it mentions.
 */
export function readScreens(root, specsPath) {
  if (!specsPath) return [];
  // READ-3: read once per read; each register entry asks for its screen.
  return structuredClone(
    remembered(`screens ${resolve(root)} ${specsPath}`, () => screensOf(root, specsPath)),
  );
}

function screensOf(root, specsPath) {
  const found = [];
  for (const file of markdownFiles(root, specsPath)) {
    let lines;
    try {
      lines = readFileSync(join(root, file), 'utf8').split('\n');
    } catch {
      continue;
    }
    lines.forEach((line, i) => {
      if (!/^##\s+Screens\b/i.test(line)) return;
      found.push(...screensIn(lines.slice(i + 1, headingAfter(lines, i, /^#{1,2}\s/)), file));
    });
  }
  return found;
}

/** The first paragraph under a story's `**Field:**` lines, on one line, or null. */
function summaryOf(body) {
  const start = body.findIndex((l) => l.trim() && !/^\*\*[^*]+:\*\*/.test(l.trim()));
  if (start < 0) return null;
  const end = body.findIndex((l, j) => j > start && !l.trim());
  const text = body
    .slice(start, end < 0 ? undefined : end)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

/**
 * Every story in the plan: [{ id, title, lane, requirements, dependsOn, status, fixes, milestone, slice, size, screens, summary }].
 * A story's milestone is the `## ` heading above it ("Milestone 5: Your own key"), or null; its summary the
 * paragraph under its fields, on one line, or null.
 */
export function readStories(root, planPath) {
  // READ-3: parsed once per read; each caller gets its own copy.
  return structuredClone(
    remembered(`stories ${resolve(root)} ${planPath}`, () => storiesOf(root, planPath)),
  );
}

// Use the protected plan for membership even when the caller is in a story worktree.
export function committedStories(root, planPath, ref) {
  const read = (...args) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const files = read('ls-tree', '-rz', '--name-only', ref, '--', planPath)
    .split('\0')
    .filter((f) => f.endsWith('.md'));
  return storiesFrom(files, (file) => read('show', ref + ':' + file));
}
function storiesOf(root, planPath) {
  return storiesFrom(markdownFiles(root, planPath), (file) =>
    readFileSync(join(root, file), 'utf8'),
  );
}
function storiesFrom(files, read) {
  const stories = [];
  for (const file of files) {
    const lines = read(file).split('\n');
    let milestone = null;
    lines.forEach((line, i) => {
      const heading = line.match(/^##\s+(.+?)\s*$/);
      if (heading) milestone = heading[1];
      const m = line.match(STORY_HEADING);
      if (!m) return;
      const body = lines.slice(i + 1, headingAfter(lines, i, /^#{1,3}\s/));
      const status = field(body, 'Status').toLowerCase();
      stories.push({
        id: m[1],
        title: m[2].trim(),
        file,
        lane: field(body, 'Lane'),
        ...(field(body, 'Epic') || field(body, 'Scenarios')
          ? {
              epic: field(body, 'Epic'),
              scenarios: field(body, 'Scenarios')
                .split(/[\s,]+/)
                .filter(Boolean),
            }
          : {}),
        ...(field(body, 'Regression') ? { regression: field(body, 'Regression') } : {}),
        requirements: citedIds(field(body, 'Requirements')),
        noRequirements: /^none\b/i.test(field(body, 'Requirements')),
        // REG-1: what a fix story fixes, or null.
        fixes: field(body, 'Fixes') || null,
        // CONF-4: a refactor story's standards, and the files it brings to them.
        // CONF-8: `layers` names the layer rules.
        conforms: [
          ...(/(^|[\s,`])layers\b/i.test(field(body, 'Conforms')) ? ['layers'] : []),
          ...[...field(body, 'Conforms').matchAll(REQUIREMENT)].map((r) => r[1]),
        ],
        files: field(body, 'Files')
          ? field(body, 'Files')
              .split(/[,;]/)
              .map((f) => f.trim().replace(/^`|`$/g, ''))
              .filter(Boolean)
          : [],
        dependsOn: [...field(body, 'Depends on').matchAll(/\bST-\d+\b/g)].map((r) => r[0]),
        status: STATES.includes(status) || status === DROPPED ? status : 'todo',
        milestone,
        // SCHED-2: the slice it belongs to, a feature built across lanes, or null.
        slice: field(body, 'Slice') || null,
        // SCHED-3: small, medium or large, as the lead judged it, or null.
        size:
          field(body, 'Size')
            .toLowerCase()
            .match(/^(small|medium|large)\b/)?.[1] ?? null,
        // HAND-10: the screens a design story designs, where the plan names them, or null.
        screens: field(body, 'Screens')
          ? field(body, 'Screens')
              .split(/[,;]/)
              .map((n) => n.trim())
              .filter(Boolean)
          : null,
        summary: summaryOf(body),
      });
    });
  }
  return stories;
}

/**
 * HUBR-5: each milestone in the plan, in order: [{ name, target }], `name` the `## ` heading a story sits
 * under, `target` the date a `**Target:** YYYY-MM-DD` line under that heading gives, before its first
 * story, or null.
 */
export function readMilestones(root, planPath) {
  const found = [];
  for (const file of markdownFiles(root, planPath)) {
    let current = null;
    for (const line of readFileSync(join(root, file), 'utf8').split('\n')) {
      const heading = line.match(/^##\s+(.+?)\s*$/);
      if (heading) {
        current = { name: heading[1], target: null, open: true };
        found.push(current);
        continue;
      }
      if (/^###\s/.test(line) && current) current.open = false;
      const target = line.match(/^\*\*Target:\*\*\s*(\d{4}-\d{2}-\d{2})\s*$/i);
      if (target && current?.open && !current.target) current.target = target[1];
    }
  }
  return found.map(({ name, target }) => ({ name, target }));
}

export const storyBranch = (story) => `${story.lane}/${story.id.toLowerCase()}`;

/**
 * Requirement IDs each tracked test file names (tests name the IDs they prove): { id: [file, ...] }.
 * `named` are the ids of the specs' own shape to look for as well (TRACE-5).
 */
export function testedRequirements(root, files, specsPath, config, named = []) {
  const tested = {};
  const own = named.map((id) => [id, standsIn(id)]);
  for (const file of files) {
    if (!isTestFile(file, config) || file.startsWith(`${specsPath}/`)) continue;
    let body;
    try {
      body = readFileSync(join(root, file), 'utf8');
    } catch {
      continue; // deleted in the working tree, or not a text file
    }
    for (const [, id] of body.matchAll(REQUIREMENT)) (tested[id] ??= new Set()).add(file);
    for (const [id, names] of own)
      if (body.includes(id) && names.test(body)) (tested[id] ??= new Set()).add(file);
  }
  return Object.fromEntries(Object.entries(tested).map(([id, s]) => [id, [...s]]));
}

const git = (root, ...args) => {
  try {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      // A long-lived project's log runs to megabytes.
      maxBuffer: 256 * 1024 * 1024,
    }).trim();
  } catch {
    return null;
  }
};

/**
 * Every local and origin branch in one read: { ref: { sha, ahead } }, `ahead` the commits it has that
 * `base` hasn't. A project with hundreds of stories has hundreds of branches, and a git call each
 * outlasts the mod's 30 seconds. Git before 2.41 can't count them in the same read: `ahead` is then
 * null, and counted for each branch as it's asked for.
 */
export function branchRefs(root, base) {
  const read = (format) =>
    git(root, 'for-each-ref', `--format=${format}`, 'refs/heads', 'refs/remotes/origin');
  const counted = read(`%(refname)%09%(objectname)%09%(ahead-behind:${base})`);
  const out = counted ?? read('%(refname)%09%(objectname)') ?? '';
  const refs = {};
  for (const line of out.split('\n').filter(Boolean)) {
    const [ref, sha, aheadBehind] = line.split('\t');
    refs[ref] = { sha, ahead: counted === null ? null : Number(aheadBehind.split(' ')[0]) };
  }
  return refs;
}

/**
 * How each local branch was made, from its reflog's oldest entry: (branch) => { sha, at } (the commit
 * it was made at, and when, in milliseconds), or null once the reflog is gone. Read from the file git
 * keeps it in, or from git where there's no file (a reftable repository).
 */
export function branchMaking(root) {
  const common = remembered(`common dir ${resolve(root)}`, () =>
    git(root, 'rev-parse', '--git-common-dir'),
  );
  const dir = common ? (isAbsolute(common) ? common : join(root, common)) : null;
  return (branch) => {
    if (!dir) return null;
    try {
      const first = readFileSync(join(dir, 'logs/refs/heads', branch), 'utf8').split('\n')[0];
      const [head] = first.split('\t');
      const sha = head.split(' ')[1];
      const at = head.match(/> (\d+) [+-]\d{4}$/)?.[1];
      return sha && at ? { sha, at: Number(at) * 1000 } : null;
    } catch {
      const oldest = (
        git(root, 'reflog', 'show', '--date=unix', '--format=%H %gd', `refs/heads/${branch}`) ?? ''
      )
        .split('\n')
        .filter(Boolean)
        .at(-1)
        ?.match(/^([0-9a-f]+) .*@\{(\d+)\}$/);
      return oldest ? { sha: oldest[1], at: Number(oldest[2]) * 1000 } : null;
    }
  };
}

/** The ref of a branch, local first, then on origin; null when neither exists. */
function branchRef(refs, branch) {
  return [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`].find((r) => refs[r]) ?? null;
}

/** Worktree path of each checked-out branch: { branch: path }. */
function worktrees(root) {
  // READ-3: asked once per read.
  const out =
    remembered(`worktree list ${resolve(root)}`, () =>
      git(root, 'worktree', 'list', '--porcelain'),
    ) ?? '';
  const found = {};
  let path;
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) path = line.slice('worktree '.length);
    if (line.startsWith('branch refs/heads/'))
      found[line.slice('branch refs/heads/'.length)] = path;
  }
  return found;
}

/**
 * Where each story is. The plan's `done` stands (the lead marks it after merging, and merged
 * branches are often deleted or squashed). Otherwise git decides: a branch with commits not in
 * `base` is in review. A branch with commits ahead, still at the commit a review sent back, is `sent back`, waiting for
 * its lane's fix. Without a branch, the plan's status stands. A story is `blocked` while a story it
 * depends on isn't done, whatever its branch holds; a todo story whose dependencies are done is `ready`.
 * A story with an open question for the person that holds it (`code-kit ask --blocks`) is `waiting on
 * you`.
 *
 * A branch level with the base is in progress while something builds it: a live claim of its lane (an
 * agent at work on it, SCHED-1), or the branch checked out where a person works (the main checkout, or a
 * worktree of theirs). With nothing on it, it's done when its commits merged (the plan had it in review,
 * the branch moved since it was made, or with no reflog, the base names the story or merged the branch),
 * whatever the plan says yet. A lane's branch that never moved is `stopped`: its agent stopped before its
 * first commit, and the story is ready again (or blocked) for a fresh agent, so its lane isn't held by
 * nothing. A branch only on origin may be a teammate's, and stays in progress unless the base holds it.
 *
 * HAND-10: a design story's branch is committed to as each screen is approved, so with commits ahead it
 * stays in progress while `designing(story, ref)` says screens it designs aren't in its register yet,
 * until the plan's status says `review`.
 */
export function storyStates(root, stories, base, { designing = null } = {}) {
  const trees = worktrees(root);
  const backs = sentBack(root);
  // Queued again since its send-back, at that same commit: a review passed it, and it waits to merge.
  const queued = waiting(readQueue(root));
  const requeued = (branch, back) =>
    queued.some((e) => e.branch === branch && e.commit === back.sha && e.passed > back.at);
  const refs = branchRefs(root, base);
  const claims = laneClaims(root).filter((c) => !c.stale);
  const live = new Set(claims.map((c) => `${c.lane}|${c.story ?? ''}`));
  // A lane agent dispatched on the story and not handed back since: its commits are work in progress,
  // even where the branch moved only by taking in the base (a re-dispatch after a send-back).
  const building = (story) => {
    const claim = claims.find((c) => c.lane === story.lane && c.story === story.id);
    if (!claim) return false;
    const since = Date.parse(claim.since);
    return !readEvents(root, story.id).some(
      (e) => e.kind === 'handback' && Date.parse(e.at) >= since,
    );
  };
  // What the base already holds: the stories its commits name, and the story branches merged into it.
  const onBase = namedOnBase(root, base);
  const making = branchMaking(root);
  const merged = (story, branch) =>
    onBase.stories.has(story.id) || onBase.branches.has(branch.toLowerCase());
  const agentTree = (path) =>
    [agentTrees, record(root).worktrees].some((folder) =>
      path?.split('\\').join('/').includes(`/${folder}/`),
    );
  const builtBy = (story, branch) =>
    live.has(`${story.lane}|${story.id}`) ||
    live.has(`${story.lane}|`) ||
    (trees[branch] !== undefined && !agentTree(trees[branch]));
  const states = stories.map((story) => {
    const branch = storyBranch(story);
    const ref = story.lane ? branchRef(refs, branch) : null;
    const ahead = !ref
      ? 0
      : (refs[ref].ahead ?? Number(git(root, 'rev-list', '--count', `${base}..${ref}`) ?? 0));
    let state = story.status;
    // A queued epic is provisional even if a plan edit prematurely says done.
    if (story.epic && story.status !== DROPPED) {
      if (ahead > 0 || queued.some((e) => e.branch === branch)) state = 'todo';
      else if (!ref && onBase.branches.has(branch.toLowerCase())) state = 'done';
    }
    let stopped = false;
    if (ref && !['done', DROPPED].includes(state)) {
      const head = backs[branch] ? refs[ref].sha : null;
      if (ahead > 0 && head && head === backs[branch].sha && !requeued(branch, backs[branch]))
        state = 'sent back';
      else if (ahead > 0)
        state =
          building(story) || (story.lane === DESIGN && designing?.(story, ref))
            ? 'in progress'
            : 'review';
      else if (story.status === 'review') state = 'done';
      else if (builtBy(story, branch)) state = 'in progress';
      else {
        // Level with the base, and nothing on it: its commits merged (the plan may not say so yet), or
        // none was made. A local branch's reflog says which: it moved from the commit it was made at only
        // by being committed to. Without one, the base's own log says whether it holds the story's work.
        const made = ref.startsWith('refs/heads/') ? making(branch) : null;
        if (made ? made.sha !== refs[ref].sha : merged(story, branch)) state = 'done';
        else if (made && ![LEAD, DESIGN].includes(story.lane)) {
          state = 'todo';
          stopped = true;
        } else state = 'in progress';
      }
    }
    return {
      ...story,
      branch,
      branchExists: Boolean(ref),
      ref,
      ahead,
      worktree: trees[branch] ?? null,
      state,
      stopped,
      waitingOn: [],
    };
  });
  // A dropped story is as good as done for the stories that depend on it: it won't be built.
  const done = new Set(states.filter((s) => ['done', DROPPED].includes(s.state)).map((s) => s.id));
  // ASK-3: a story whose question for the person is open waits on them, whatever its branch holds.
  const asked = waitingStories(root);
  const reviewedBase = queued.some((e) => e.provisional) ? git(root, 'rev-parse', base) : null;
  for (const s of states) {
    if (['done', DROPPED].includes(s.state)) continue;
    s.waitingOn = s.dependsOn.filter((d) => {
      const provider = states.find((p) => p.id === d);
      const entry = queued.find((e) => e.branch === provider?.branch);
      if (!entry?.provisional || !s.epic || provider.epic !== s.epic) return !done.has(d);
      const valid =
        entry.provisional.epic === s.epic &&
        entry.provisional.base === reviewedBase &&
        entry.commit === refs[provider.ref]?.sha &&
        provider.state === 'review';
      if (valid)
        (s.provisional ??= []).push({ story: d, branch: entry.branch, commit: entry.commit });
      return !valid;
    });
    s.waitingFor = asked.has(s.id)
      ? { id: asked.get(s.id).id, question: asked.get(s.id).question }
      : null;
    if (s.waitingFor) s.state = 'waiting on you';
    else if (s.waitingOn.length) s.state = 'blocked';
    else if (s.state === 'todo') s.state = 'ready';
  }
  return states;
}

/** Gaps between specs, plan and tests, as sentences. */
export function traceProblems(requirements, stories, lanes, config = null) {
  const problems = [];
  const ids = new Set(requirements.map((r) => r.id));
  const seen = new Set();
  for (const r of requirements) {
    if (seen.has(r.id)) problems.push(`${r.id} is defined more than once (${r.file})`);
    seen.add(r.id);
  }
  const storyIds = new Map();
  for (const s of stories) {
    // STRM-4: an id is the project's, across every stream's plan.
    if (storyIds.has(s.id))
      problems.push(
        storyIds.get(s.id) === s.file
          ? `${s.id} is in the plan more than once`
          : `${s.id} is in two plans, ${storyIds.get(s.id)} and ${s.file}: a story id is the project's, across every stream`,
      );
    storyIds.set(s.id, s.file);
    // STRM-4: a story on a stream's lane belongs in that stream's plan.
    const byLane = config ? streamOfLane(config, s.lane) : null;
    const byFile = config ? streamOfPlanFile(config, s.file) : null;
    if (byLane && byFile && byLane !== byFile)
      problems.push(
        `${s.id} is in the ${byFile} stream's plan, but its lane, ${s.lane}, is the ${byLane} stream's: move it to that stream's plan, or give it a lane of ${byFile}'s`,
      );
    if (!s.lane) problems.push(`${s.id} has no **Lane:**`);
    else if (s.lane !== LEAD && s.lane !== DESIGN && !lanes.includes(s.lane))
      problems.push(`${s.id} names an unknown lane "${s.lane}"`);
    if (!s.requirements.length && !s.noRequirements && s.status !== DROPPED)
      problems.push(
        `${s.id} cites no requirements: an id is read where it's shaped like BOOK-4, or sits in backticks where the specs' own ids are another shape (write "none" if it delivers none)`,
      );
    for (const r of s.requirements)
      if (!ids.has(r))
        problems.push(`${s.id} cites ${r}, which no spec ${SHAPED.test(r) ? 'defines' : 'names'}`);
    for (const d of s.dependsOn)
      if (!stories.some((o) => o.id === d))
        problems.push(`${s.id} depends on ${d}, which isn't in the plan`);
  }
  const covered = new Set(
    stories.filter((s) => s.status !== DROPPED).flatMap((s) => s.requirements),
  );
  for (const r of requirements)
    if (!r.removed && !covered.has(r.id)) problems.push(`${r.id} is in no story (${r.file})`);
  return problems;
}

/**
 * HAND-10: (story, ref) => whether a design story still has screens to design on its branch: a screen
 * its plan entry names (`**Screens:**`), or else one the `## Screens` sections of its requirements'
 * specs list, with no entry in the register as `ref` has it. The plan's `**Status:** review` says the
 * lead is done with it, whatever is left. Null without a design gate.
 */
function stillDesigning(root, config, requirements) {
  const register = config.designGate?.register;
  if (!register) return null;
  let screens = null;
  return (story, ref) => {
    if (story.status === 'review') return false;
    let wanted = story.screens?.map(screenKey);
    if (!wanted) {
      screens ??= readScreens(root, config.docs?.specs);
      const files = new Set(
        requirements.filter((r) => story.requirements.includes(r.id)).map((r) => r.file),
      );
      wanted = screens.filter((s) => files.has(s.file)).map((s) => s.name);
    }
    if (!wanted.length) return false;
    let entries = [];
    try {
      entries = JSON.parse(git(root, 'show', `${ref}:${register}`) ?? '{}').screens ?? [];
    } catch {
      // an unreadable register on the branch holds no screen yet
    }
    const named = new Set((Array.isArray(entries) ? entries : []).map((e) => screenKey(e?.screen)));
    return wanted.some((w) => !named.has(w));
  };
}

/** The main checkout, from the git folder its worktrees share. */
function mainCheckoutOf(root) {
  const common = remembered(`common dir ${resolve(root)}`, () =>
    git(root, 'rev-parse', '--git-common-dir'),
  );
  return common ? dirname(isAbsolute(common) ? common : join(root, common)) : root;
}

/**
 * The stories and story branches the base's commit messages name: { stories, branches } (Sets). Kept in
 * base-names.json, under state, keyed by the commit the base is at, since a commit's history never changes: git is read
 * again only once the base moves (READ-3).
 */
function namedOnBase(root, base) {
  const sha = git(root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`);
  const file = join(mainCheckoutOf(root), statePath(root, 'cache', 'base-names.json'));
  if (sha)
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8'));
      if (kept.sha === sha)
        return { stories: new Set(kept.stories), branches: new Set(kept.branches) };
    } catch {
      // none kept yet: read git
    }
  const named = { stories: new Set(), branches: new Set() };
  for (const m of (git(root, 'log', sha || base, '--format=%B%x1e') ?? '').matchAll(
    /(?:^|[^A-Za-z0-9-])(ST-\d+)(?!\d)|([A-Za-z0-9_.-]+\/st-\d+)(?![\w-])/gim,
  ))
    if (m[1]) named.stories.add(m[1]);
    else named.branches.add(m[2].toLowerCase());
  if (sha && !recordStatus(root).blocked)
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(
        file,
        JSON.stringify({ sha, stories: [...named.stories], branches: [...named.branches] }),
      );
    } catch {
      // a folder code-kit can't write: read git again next time
    }
  return named;
}

/** The whole picture for `code-kit status` and `code-kit next`: stories, requirements, gaps, drift. */
export function buildStatus(root, config, base, files) {
  // READ-3: built once per read for each base; every caller gets its own copy to change.
  return structuredClone(
    remembered(`status ${resolve(root)} ${base}`, () => statusOf(root, config, base, files)),
  );
}

function statusOf(root, config, base, files) {
  const { specs, plan } = config.docs;
  const planned = readStories(root, plan);
  const requirements = allRequirements(root, specs, plan, planned);
  const stories = storyStates(root, planned, base, {
    designing: stillDesigning(root, config, requirements),
  });
  const tested = testedRequirements(
    root,
    files,
    specs,
    config,
    requirements.filter((r) => r.named).map((r) => r.id),
  );
  const problems = traceProblems(requirements, stories, Object.keys(config.lanes), config);
  const byRequirement = requirements.map((r) => {
    const covering = stories.filter((s) => s.state !== DROPPED && s.requirements.includes(r.id));
    let state = 'no story';
    if (r.removed) state = 'removed';
    else if (covering.length && covering.every((s) => s.state === 'done')) state = 'done';
    else if (
      covering.some((s) =>
        ['in progress', 'review', 'sent back', 'waiting on you', 'done'].includes(s.state),
      )
    )
      state = 'in progress';
    else if (covering.length) state = 'todo';
    return { ...r, state, stories: covering.map((s) => s.id), tests: tested[r.id] ?? [] };
  });
  const drift = stories
    .filter(
      (s) =>
        !['ready', 'blocked', 'waiting on you'].includes(s.state) &&
        s.state !== s.status &&
        !(s.state === 'sent back' && s.status === 'in progress'),
    )
    .map((s) => ({ story: s.id, plan: s.status, actual: s.state }));
  return { stories, requirements: byRequirement, problems, drift };
}

/**
 * The rows of a spec-check report's table (skills/spec-check): [{ requirement, status, where, note }],
 * the first column's requirement id, the status as written (done, partial, missing or conflicts).
 */
export function specCheckRows(text) {
  const lines = String(text).split('\n');
  const head = lines.findIndex((l) => /^\s*\|\s*Requirement\s*\|/i.test(l));
  if (head < 0) return [];
  const rows = [];
  for (const line of lines.slice(head + 1)) {
    if (!/^\s*\|/.test(line)) break;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c) || c === '')) continue;
    const [requirement = '', status = '', where = '', note = ''] = cells;
    rows.push({
      requirement: citedIds(requirement)[0] ?? requirement,
      status: status.toLowerCase(),
      where,
      note,
    });
  }
  return rows;
}
