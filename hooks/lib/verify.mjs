// The rules for a branch's changes as a whole, for CI and the lead's review: the hooks only see work
// done in Claude Code sessions, so a person's commits or another tool would otherwise go unchecked.
// Everything is judged from git (base...HEAD), except the checks, which run in the checkout.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BASELINE_FILE,
  baselineShrinks,
  languagesOf,
  loadBaseline,
  newProblems,
} from './baseline.mjs';
import {
  LAYER_RULES,
  adoptedLayers,
  adoptedProblem,
  adoptedStandards,
  breachesGained,
  breachesOf,
  storyLeft,
  strandedBreaches,
  strandedWords,
  touchedBreaches,
  touchedWords,
} from './conform.mjs';
import { readStories } from './plan.mjs';
import { runChecks } from './checks.mjs';
import { CONFIG_FILE } from './config.mjs';
import { LAYOUTS, branchFileName } from './paths.mjs';
import { COST_APPROVAL, overBudget, overWords, registerFile } from './costs.mjs';
import { isDependencyFile } from './dependencies.mjs';
import {
  designsFor,
  entryProblems,
  freshEntries,
  readRegister,
  registerFollows,
  statesWithoutEvidence,
  strandedEntries,
} from './designs.mjs';
import { movedByCommits, movedSince, movesOf } from './moves.mjs';
import { evidenceRecords } from './reviews.mjs';
import { storyOfBranch } from './teamfacts.mjs';
import { UNPROVEN_SHIPPING, previewEntryProblems, shippingProblems } from './preview.mjs';
import { literalPath, matchesAny } from './glob.mjs';
import { languageOf, layerProblems } from './layers.mjs';
import { cloneCandidate, scanForPromotions } from './promote.mjs';
import { hasStreams } from './streams.mjs';
import { STANDARDS_APPROVAL, standardsFile, standardsWeakenings } from './standards.mjs';
import { TESTS_APPROVAL, branchWeakenings, fixOf, proveFix } from './regression.mjs';
import {
  APPROVAL_LOG,
  APPROVALS_DIR,
  SECRETS,
  laneOf,
  ownerOf,
  owns,
  protectedEntry,
  leadNeedsApproval,
  relayCommand,
  screenProblem,
  sharedListProblem,
} from './rules.mjs';

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });

/** A file's content at `ref`, or null when it doesn't exist there. */
function showAt(root, ref, rel) {
  try {
    return git(root, 'show', `${ref}:${rel}`);
  } catch {
    return null;
  }
}

/** The hash of a file's content at `ref` (git's blob id), or null when it doesn't exist there. */
function blobAt(root, ref, rel) {
  try {
    return git(root, 'rev-parse', '--verify', '-q', `${ref}:${rel}`).trim();
  } catch {
    return null;
  }
}

/** The lane a branch belongs to by its name (`<lane>/<story>`), or null. */
export function laneOfBranch(branch, config) {
  const lane = branch?.split('/')[0];
  if (lane === 'lead') return 'lead';
  return lane && config.lanes[lane] ? lane : null;
}

/** What verify holds a branch to, in words: a lane's paths, or the lead's. */
export const heldTo = (lane) => (lane === 'lead' ? "the lead's paths" : `the ${lane} lane`);

/**
 * Files changed by commits made on the branch itself (first parents, merges left out): on the lead's
 * branch, what the lead wrote, as distinct from lane work it merged in after review.
 */
function directChanges(root, from) {
  const out = git(
    root,
    'log',
    '--first-parent',
    '--no-merges',
    '--format=',
    '--name-only',
    `${from}..HEAD`,
  );
  return new Set(out.split('\n').filter(Boolean));
}

/**
 * Files changed on this branch since it left `base`, and still different from `base` as it is now. A
 * branch with two merge bases (it merged the base, and something it holds later reached the base too)
 * can show a file from an older one as changed; one it holds exactly as the base does isn't its change.
 */
export function branchChanges(root, base) {
  const names = (range) =>
    git(root, 'diff', '--name-only', '--no-renames', '-z', range).split('\0').filter(Boolean);
  const differs = new Set(names(`${base}..HEAD`));
  return names(`${base}...HEAD`).filter((f) => differs.has(f));
}

/**
 * The lines added to the log between `before` and `after`, or null if any earlier line was changed,
 * removed or reordered. Every earlier line must still be there, in order; new lines may sit between
 * them, because `merge=union` (see the README) puts a branch's own entries before the ones the base
 * gained after the branch left it.
 */
export function addedLogLines(before, after) {
  const old = before.split('\n').filter(Boolean);
  const added = [];
  let i = 0;
  for (const line of after.split('\n').filter(Boolean)) {
    if (i < old.length && line === old[i]) i++;
    else added.push(line);
  }
  return i === old.length ? added : null;
}

/** Entries appended to the approval log since commit `from`, plus problems if it was rewritten. */
function logEntries(root, base, previousLog) {
  const before = showAt(root, base, previousLog) ?? '';
  const after = showAt(root, 'HEAD', APPROVAL_LOG) ?? '';
  const added = addedLogLines(before, after);
  if (added === null)
    return {
      entries: [],
      problems: [
        `${APPROVAL_LOG} was edited, not appended to; it is append-only. An entry it has where the branch left the base is gone or changed, as a \`git revert\` of a commit that logged approvals leaves it. Take that commit out of the branch and make it again without the log's change: \`git revert --no-commit <commit>\`, then \`git restore --staged --worktree ${APPROVAL_LOG}\`, then commit.`,
      ],
    };
  const entries = [];
  const problems = [];
  for (const line of added) {
    try {
      entries.push(JSON.parse(line));
    } catch {
      problems.push(`${APPROVAL_LOG} has an entry that isn't valid JSON: ${line.slice(0, 80)}`);
    }
  }
  return { entries, problems };
}

/**
 * Whether every commit since `from` that changed `file` carries the trailer a protected entry names as
 * a person's signature (`signedBy`, a pattern for one line of the message). A person's own commit from
 * their terminal never passes through the hooks, so for such files the signature stands in for the log.
 */
function signedByPerson(root, from, file, signedBy) {
  if (!signedBy) return false;
  const out = git(root, 'log', '--format=%B%x1e', `${from}..HEAD`, '--', literalPath(file));
  const messages = out
    .split('\x1e')
    .map((m) => m.trim())
    .filter(Boolean);
  const line = new RegExp(signedBy, 'm');
  return messages.length > 0 && messages.every((m) => line.test(m));
}

/**
 * Secrets anywhere in the branch's history, not only in the files as they end up: a secret committed
 * and then deleted is still in the commits that merge. Names that look like secret files, from every
 * commit; and, where gitleaks is installed, what it finds in the commits' content.
 */
function historySecrets(root, from, changed) {
  const problems = [];
  const touched = git(root, 'log', '--format=', '--name-only', `${from}..HEAD`)
    .split('\n')
    .filter(Boolean);
  for (const f of new Set(touched))
    if (SECRETS(f) && !changed.includes(f))
      problems.push(
        `${f} may hold secrets, and it's in this branch's history even though it's gone now. Rewrite the history without it before it merges.`,
      );
  const scan = spawnSync(
    'gitleaks',
    ['detect', '--source', root, `--log-opts=${from}..HEAD`, '--redact', '--no-banner'],
    { encoding: 'utf8' },
  );
  if (scan.error?.code !== 'ENOENT' && scan.status === 1)
    problems.push(
      `gitleaks found possible secrets in this branch's commits:\n${`${scan.stdout}${scan.stderr}`.trim()}`,
    );
  return problems;
}

/** The branch checked out at `root`, or null when HEAD is detached. */
function currentBranchOf(root) {
  try {
    const name = git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    return name === 'HEAD' ? null : name;
  } catch {
    return null;
  }
}

// The runtime's own noise, which says nothing about whether the check passed (#57).
const NOISE = [
  /^\(node:\d+\) \[?\w*\]? ?(DeprecationWarning|ExperimentalWarning|Warning)\b/,
  /^\(Use `node --trace-(deprecation|warnings) /,
  /^\s*$/,
  // A tool printing a value it never had (pnpm exec, before it says a command isn't installed).
  /^\s*undefined\s*$/,
];
const FAILING = /\b(fail(ed|ing|s)?|error|✗|✘|×|expected|received|assert|panic|traceback)\b/i;

/**
 * What a failed check printed, as the lead needs it (#57): the runtime's warnings left out, the lines
 * that name a failure first (up to 20), then the last 20 lines.
 */
export function failureOutput(output) {
  const lines = String(output ?? '')
    .split('\n')
    .filter((l) => !NOISE.some((re) => re.test(l)));
  const tail = lines.slice(-20);
  const named = lines.filter((l) => FAILING.test(l) && !tail.includes(l)).slice(0, 20);
  return [...named, ...(named.length ? ['…'] : []), ...tail].join('\n');
}

/**
 * The files changed, every problem with the branch, grouped as { ownership, protected, layers,
 * baseline, design, evidence, tests, regression, standards, checks }, and the checks `skipped` because a
 * tool isn't installed; `evidenceUnchecked` where the review's records aren't kept (HAND-7: CI). `lane` holds the branch to that lane's paths; `checks: false` leaves the project's
 * checks to CI's own steps. `fixes` runs a fix's tests without the fix (REG-1; with the
 * checks unless said); `branch` names the branch when the checkout is detached.
 */
export function verifyBranch({
  root,
  base,
  config,
  lane = null,
  checks = true,
  fixes = checks,
  ownersOnly = false,
  branch = null,
  installsFrom = root,
}) {
  // Where the branch left the base: the base may have moved on since (new log entries, a smaller baseline).
  const from = git(root, 'merge-base', base, 'HEAD').trim();
  const changed = branchChanges(root, base);
  const present = changed.filter((f) => existsSync(join(root, f)));
  // The files the branch moved: what's recorded of each under the path it had is still its own.
  const { was, to: movedTo } = movesOf(root, movedSince(root, from), movedByCommits(root, from));
  const found = {
    ownership: [],
    protected: [],
    layers: [],
    baseline: [],
    design: [],
    evidence: [],
    preview: [],
    tests: [],
    regression: [],
    standards: [],
    cost: [],
    checks: [],
  };
  // MIG-3: the base's layout governs its log, rules and baseline. Crossing the
  // move does not make old grants new or allow the branch to adopt rules again.
  const previous =
    CONFIG_FILE === LAYOUTS.new.config &&
    showAt(root, from, CONFIG_FILE) === null &&
    showAt(root, from, LAYOUTS.old.config) !== null
      ? LAYOUTS.old
      : { config: CONFIG_FILE, baseline: BASELINE_FILE, approvalLog: APPROVAL_LOG };
  const { entries, problems: logProblems } = logEntries(root, from, previous.approvalLog);
  found.protected.push(...logProblems);
  const logged = new Map(entries.map((e) => [e.file, e]));
  const direct = lane === 'lead' ? directChanges(root, from) : null;

  found.ownership.push(...historySecrets(root, from, changed));
  for (const f of changed) {
    if (SECRETS(f))
      found.ownership.push(`${f} may hold secrets; secrets never go in the repository.`);
    if (f === APPROVAL_LOG) continue;
    // An older branch must never bring back a second live record, even if it
    // has a protected-file log entry. Its own historical proof may move intact.
    if (CONFIG_FILE === LAYOUTS.new.config) {
      const old = LAYOUTS.old;
      if (
        [old.config, old.approvalLog, old.baseline, old.draft].includes(f) ||
        f.startsWith(old.state + '/') ||
        f.startsWith(old.approvals + '/')
      ) {
        if (blobAt(root, 'HEAD', f))
          found.protected.push(
            f +
              ' would restore the old project record. Move the change to ' +
              LAYOUTS.new.dir +
              ' and review it again.',
          );
      }
      if (
        branch &&
        lane &&
        ['reports', 'spec-check'].some(
          (k) => f === LAYOUTS.new.state + '/' + k + '/' + branchFileName(branch),
        )
      ) {
        const source = blobAt(
          root,
          'refs/heads/' + branch,
          f.replace(LAYOUTS.new.state, old.state),
        );
        if (
          source &&
          source === blobAt(root, 'HEAD', f) &&
          !blobAt(root, from, f) &&
          blobAt(root, 'refs/heads/' + branch, old.config)
        )
          continue;
      }
    }
    // CONF-5: a baseline with entries only taken out excuses nothing new, so any branch may change it.
    // CONF-10: nor does one that puts a breach under the path the branch moved its file to.
    if (
      f === BASELINE_FILE &&
      baselineShrinks(
        showAt(root, from, previous.baseline) ?? '',
        showAt(root, 'HEAD', f) ?? '',
        was,
      )
    )
      continue;
    // HAND-13: a register that only gives the screens the branch moved their new paths approves nothing
    // new, against where the branch left the base or the base as it is now (merged in since).
    if (
      f === config.designGate?.register &&
      [from, base].some((ref) =>
        registerFollows(showAt(root, ref, f) ?? '', showAt(root, 'HEAD', f) ?? '', was),
      )
    )
      continue;
    const guarded = protectedEntry(f, config);
    const signed = guarded && !logged.has(f) && signedByPerson(root, from, f, guarded.signedBy);
    if (guarded && !logged.has(f) && !signed)
      found.protected.push(
        `${f} is ${guarded.why}, but no approval-log entry records this change. Protected files are committed through Claude Code with code-kit, which logs them.`,
      );
    // WHO-1: where the lead merges, its own change to what the person keeps needs the person's approval,
    // unless the base already holds it as the branch does (the setup's rules, put onto the base first).
    // An approval recorded after the change names the content it approved (`blob`), and covers only that.
    else if (
      guarded &&
      !signed &&
      leadNeedsApproval(guarded.approval, config) &&
      (logged.get(f)?.approval === 'lead' ||
        (logged.get(f)?.blob && logged.get(f).blob !== blobAt(root, 'HEAD', f))) &&
      showAt(root, base, f) !== showAt(root, 'HEAD', f)
    )
      found.protected.push(
        `${f} is ${guarded.why}, and the lead ${logged.get(f)?.approval === 'lead' ? 'changed it without' : 'changed it since it had'} the person's ${guarded.approval} approval. The lead merges here, so nobody else reviews it. Ask the person; once they approve it (they run \`! echo "<what you are approving>" > ${APPROVALS_DIR}/${guarded.approval}\`${config.approvals?.lead ? `, or you record their words with \`${relayCommand(guarded.approval)}\`` : ''}), record their approval for the file as it is with a commit of its own: \`git commit -m "Record the person's ${guarded.approval} approval for ${f}"\`. The commit hook logs it; the file doesn't need to change.`,
      );
    if (matchesAny(f, config.anyActor)) {
      // STRM-6: a branch adds to a shared list; what was there stays as it was, unless the branch owns it.
      if (lane && (lane !== 'lead' || direct.has(f))) {
        const actor = lane === 'lead' ? { kind: 'lead' } : { kind: 'lane', lane };
        const listed = sharedListProblem(
          actor,
          f,
          showAt(root, from, f),
          showAt(root, 'HEAD', f),
          config,
        );
        if (listed) found.ownership.push(listed);
      }
      continue;
    }
    if (lane === 'lead') {
      // The lead's branch is held to the lead's paths for what it changes itself; lane work reaches it
      // by merging the lane's branch, which verify held to that lane.
      if (!direct.has(f)) continue;
      const entry = logged.get(f);
      const approved =
        (guarded && entry?.approval === guarded.approval) ||
        signed ||
        (isDependencyFile(f) && entry?.approval === 'dependency');
      if (!owns({ kind: 'lead' }, f, config) && !approved)
        found.ownership.push(
          `${f}: changed by a commit on the lead's branch, but the lead doesn't own it (owner: ${ownerOf(f, config) ?? 'nobody'}). Lane work comes in by merging the lane's reviewed branch.`,
        );
    } else if (lane) {
      const { paths, exclude } = config.lanes[lane];
      const own = matchesAny(f, paths) && !matchesAny(f, exclude);
      const entry = logged.get(f);
      // A manifest or lockfile no other lane owns, logged under a person's dependency approval.
      const dependency =
        isDependencyFile(f) &&
        entry?.approval === 'dependency' &&
        [null, lane].includes(laneOf(f, config));
      const approved = (guarded && entry?.approval === guarded.approval) || signed || dependency;
      if (!own && !approved)
        found.ownership.push(
          `${f}: the ${lane} lane doesn't own it (owner: ${ownerOf(f, config) ?? 'nobody'}).`,
        );
    } else if (!ownerOf(f, config)) {
      found.ownership.push(`${f}: nobody owns it, so nobody may change it.`);
    }
  }

  const baseline = loadBaseline(root);
  for (const f of present) {
    found.layers.push(
      ...newProblems(
        f,
        layerProblems(f, readFileSync(join(root, f), 'utf8'), config, { root }),
        baseline,
      ),
    );
    // HAND-13: a screen the branch moved has the design approved for it where it was.
    const screen = screenProblem(f, root, config, was);
    if (screen) found.design.push(screen.split('\n')[0]);
  }

  // PROM-4: with promote.coreClones at refuse, module code the branch adds that repeats core is refused.
  if (hasStreams(config) && config.harness.promote.coreClones === 'refuse' && present.length) {
    const { clones } = scanForPromotions(root, config, {
      files: present,
      ref: 'HEAD',
      record: false,
    });
    for (const c of clones.map(cloneCandidate))
      if (c.signal === 'core-clone')
        found.layers.push(`${c.what}: use core's instead of a copy (harness.promote.coreClones).`);
  }

  // HAND-2: each register entry the branch adds or changes, and each approved design whose files it
  // changed, names the approved files with their hashes, every state the spec lists. HAND-11: an entry
  // the base already holds (where the branch left it, as it is now, or the first protected branch's,
  // which a lane may have merged in) is the base's, not the branch's.
  const register = config.designGate?.register;
  let evidenceUnchecked = false;
  let previewNote = null;
  if (register) {
    const at = (ref) => readRegister(root, config, showAt(root, ref, register) ?? '{}').entries;
    const entries = readRegister(root, config).entries;
    const protectedBase = config.branches?.protected?.[0];
    const fresh = new Set(
      freshEntries(entries, at(from), at(base), protectedBase ? at(protectedBase) : []),
    );
    const touched = new Set(changed);
    for (const e of entries) {
      const files = (e.states ?? []).flatMap((st) => [st?.image, st?.code]).filter(Boolean);
      if (fresh.has(e) || files.some((f) => touched.has(f)))
        found.design.push(...entryProblems(root, e, config.docs?.specs));
    }
    // HAND-13: the register follows a screen the branch moves, so the next branch finds its design.
    for (const { entry, to } of strandedEntries(entries, movedTo))
      found.design.push(
        `${register} names ${entry.file}${entry.screen ? ` (${entry.screen})` : ''}, which this branch moved to ${to}: run \`code-kit designs moved\` and commit the register with it, so the approved design stays with its screen.`,
      );
    // HAND-7: a lane's branch that builds screens has the review's screenshot of each approved state.
    const name = branch ?? currentBranchOf(root);
    if (lane && lane !== 'lead' && name) {
      const records = evidenceRecords(root, name);
      if (records === null) evidenceUnchecked = true;
      else {
        // Unchanged since the screenshot: the same content, at the path it had then and the one it has now.
        const current = (r, file) =>
          Boolean(r.sha) &&
          spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', r.sha, 'HEAD']).status ===
            0 &&
          (r.file === file
            ? spawnSync('git', [
                '-C',
                root,
                'diff',
                '--quiet',
                r.sha,
                'HEAD',
                '--',
                literalPath(r.file),
              ]).status === 0
            : blobAt(root, r.sha, r.file) !== null &&
              blobAt(root, r.sha, r.file) === blobAt(root, 'HEAD', file));
        const story = storyOfBranch(name) ?? name;
        for (const { entry, state } of statesWithoutEvidence(
          entries,
          present,
          records,
          current,
          was,
        ))
          found.evidence.push(
            `${entry.screen ?? entry.file}'s ${state.name} state (${entry.file}) has no screenshot from the review beside its design (${state.image}). The review takes one of the built state at ${state.viewport ?? "the design's viewport"} and records it: code-kit designs evidence ${story} ${entry.file} ${state.name} <screenshot.png>.`,
          );
      }
    }
  }

  // PREV-3 to PREV-5: a lane's branch that builds register screens has an entry for each state, each
  // importing only its own screen, and none shipping in the production build.
  if (register && config.preview && lane && lane !== 'lead') {
    const all = readRegister(root, config).entries;
    const stories = config.docs?.plan ? readStories(root, config.docs.plan) : [];
    const id = storyOfBranch(branch ?? currentBranchOf(root));
    const building = id
      ? designsFor(all, id, stories)
      : all.filter((e) => present.includes(e.file));
    if (building.length) {
      found.preview.push(...previewEntryProblems(root, config, config.docs?.specs, building));
      if (config.preview.build && checks)
        found.preview.push(...shippingProblems(root, config, config.docs?.specs, building));
      else
        previewNote = config.preview.build
          ? 'Not checked: whether the preview entries stay out of the production build (PREV-5): the checks were left out of this run, and the build is one.'
          : UNPROVEN_SHIPPING;
    }
  }

  // The baseline only shrinks once the kit is adopted (the adopting change may record it).
  let beforeRaw = {};
  try {
    beforeRaw = JSON.parse(showAt(root, from, previous.baseline) ?? '{}');
  } catch {
    // an unreadable baseline excused nothing
  }
  const breachesBefore = breachesOf(beforeRaw);
  if (showAt(root, from, previous.config) !== null) {
    const before = beforeRaw.layers ?? {};
    // CONF-8: the layers this branch adopts (new, or with a changed rule) may record their violations.
    let layersBefore = [];
    let layersAfter = [];
    try {
      layersBefore = JSON.parse(showAt(root, from, previous.config)).layers ?? [];
      layersAfter = JSON.parse(showAt(root, 'HEAD', CONFIG_FILE) ?? '{}').layers ?? [];
    } catch {
      // an unreadable config adopts nothing
    }
    const adopted = adoptedLayers(layersBefore, layersAfter);
    // A language the base's baseline wasn't taken for is recorded the once, by the branch taking it.
    const baseLanguages = languagesOf(
      showAt(root, from, previous.baseline) === null ? null : beforeRaw,
    );
    const newLanguage = (f) => baseLanguages && !baseLanguages.includes(languageOf(f));
    for (const [f, problems] of Object.entries(baseline.layers))
      for (const p of problems)
        if (!(before[f] ?? []).includes(p) && !adoptedProblem(p, adopted) && !newLanguage(f))
          found.baseline.push(`${BASELINE_FILE} gained ${p}; it only shrinks.`);
    // CONF-2: a standard's breaches are recorded only on the branch that adopts it.
    const stdText = (ref) => showAt(root, ref, standardsFile(config)) ?? '';
    found.baseline.push(
      ...breachesGained(
        breachesBefore,
        baseline.standards,
        adoptedStandards(stdText(from), stdText('HEAD')),
        BASELINE_FILE,
        was,
      ),
    );
  }

  // CONF-10: a breach stays with the file the branch moves, under its new path.
  const stranded = new Map(
    strandedBreaches(baseline.standards, movedTo).map((b) => [`${b.id}\0${b.file}`, b]),
  );
  for (const b of stranded.values()) found.standards.push(strandedWords(b, BASELINE_FILE));

  // CONF-5: a branch that changes a file the baseline records breaking a standard fixes it too.
  for (const b of touchedBreaches(breachesBefore, baseline.standards, present))
    found.standards.push(touchedWords(b));
  // CONF-4: a refactor story's branch brings every file it names to the standards it conforms to.
  const storyId = storyOfBranch(branch ?? currentBranchOf(root));
  const story =
    storyId && config.docs?.plan
      ? readStories(root, config.docs.plan).find((s) => s.id === storyId)
      : null;
  if (story?.conforms?.length) {
    const touched = new Set(present);
    const recorded = { ...baseline.standards, [LAYER_RULES.id]: baseline.layers };
    for (const b of storyLeft(story, recorded, config))
      if (b.id === LAYER_RULES.id)
        found.standards.push(
          `${story.id} brings ${b.file} to the layer rules, but the baseline still records ${b.breach} Fix the import, then run \`code-kit baseline --write\`.`,
        );
      else if (!touched.has(b.file))
        found.standards.push(
          `${story.id} brings ${b.file} to ${b.id}, but the baseline still records its breach (${b.breach}): fix it, then run \`code-kit conform fixed ${b.id} ${b.file}\`.`,
        );
  }

  // REG-2: a test weakened on the branch needs the person's `tests` approval, logged by the commit. A
  // test the branch moved is logged under the path it had at that commit, with the base's (`movedFrom`).
  for (const w of branchWeakenings(root, from, config)) {
    const paths = [w.file, w.from].filter(Boolean);
    const approved = entries.some(
      (e) =>
        e.approval === TESTS_APPROVAL && (paths.includes(e.file) || paths.includes(e.movedFrom)),
    );
    if (!approved)
      found.tests.push(
        `${w.file} ${w.reasons.join(', and ')}. A weakened test can hide a regression, so it needs the person's tests approval, which the commit records in ${APPROVAL_LOG}. Restore the test and fix the code, or ask the person.`,
      );
  }

  // STD-5: removing a standard, or weakening a required one, needs the person's standards approval,
  // which the commit records in the log (the lead's own, delegated or not, doesn't count).
  const stdFile = standardsFile(config);
  if (changed.includes(stdFile)) {
    const weakened = standardsWeakenings(
      showAt(root, from, stdFile) ?? '',
      showAt(root, 'HEAD', stdFile) ?? '',
    );
    const approved = entries.some(
      (e) =>
        e.file === stdFile &&
        e.approval === STANDARDS_APPROVAL &&
        !String(e.reason ?? '').includes('approved by the lead within the delegated rules'),
    );
    if (weakened.length && !approved)
      found.standards.push(
        `${stdFile}: ${weakened.join('; ')}. Removing a standard, or weakening a required one, needs the person's standards approval, which the commit records in ${APPROVAL_LOG}. Restore it, or ask the person.`,
      );
  }

  // COST-4: a branch that changes the infrastructure says in the register what that costs. COST-5: one
  // that takes an environment past its budget carries the person's cost approval, which the commit logs.
  if (config.cost) {
    const register = registerFile(config);
    const infra = changed.filter((f) => matchesAny(f, config.cost.paths));
    if (infra.length && !changed.includes(register))
      found.cost.push(
        `${infra.slice(0, 3).join(', ')}${infra.length > 3 ? `, and ${infra.length - 3} more,` : ''} changed the infrastructure, but ${register} didn't change. Say there what the change costs a month: a new or changed row for each paid thing it adds or resizes, or a Basis saying why the cost didn't move.`,
      );
    if (changed.includes(register)) {
      const over = overBudget(
        showAt(root, from, register),
        showAt(root, 'HEAD', register),
        config.cost,
      );
      const approved = entries.some((e) => e.file === register && e.approval === COST_APPROVAL);
      if (over.length && !approved)
        found.cost.push(
          `${register}: ${overWords(over, config.cost.currency)}. Going past the budget is the person's call: bring them options that fit, each with what it gives up, and the cost of this one; their cost approval is recorded in ${APPROVAL_LOG} by the commit.`,
        );
    }
  }

  // REG-1: a fix's tests fail without it, as the bug.
  const fix = fixes ? fixOf(root, branch ?? currentBranchOf(root), config) : null;
  // What couldn't run or finish says nothing against the branch (a fix check without its installs, a
  // check out of time): counted, so a merge keeps the branch in its place when that's all there is.
  let unrun = 0;
  if (fix) {
    const proved = proveFix({ root, from, base, changed, config, fix, installsFrom });
    found.regression.push(...proved);
    if (proved.unrun) unrun += proved.length;
  }

  let skipped = [];
  if (checks || ownersOnly) {
    const actor = lane
      ? { kind: 'lane', lane, label: `${lane} lane branch` }
      : { kind: 'lead', label: 'lead' };
    const ran = runChecks(config, changed, root, actor, { ownersOnly });
    skipped = ran.skipped;
    const { failure } = ran;
    if (failure) {
      found.checks.push(`${failure.title}\n${failureOutput(failure.output)}`.trim());
      if (failure.timedOut) unrun++;
    }
  }
  // Whether every problem found is one that couldn't run or finish.
  const total = Object.values(found).reduce((n, list) => n + list.length, 0);
  const unfinished = unrun > 0 && total === unrun;
  return { changed, found, skipped, unfinished, unrun, evidenceUnchecked, previewNote };
}
