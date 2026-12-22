// Regression (docs/specs/18-regression.md). REG-1: a fix comes with a test that fails without it, as the
// bug, and passes with it. REG-2: a test isn't weakened (deleted, skipped, cut down, its snapshot
// rewritten) without a `tests` approval: the lead's on a lane's branch where tests are delegated (spec 23,
// WHO-2), the person's otherwise and always on the lead's own. The commit hook
// refuses a weakening commit; verify finds what a branch weakened, from git.
import { execFileSync } from 'node:child_process';
import { runTree } from './processtree.mjs';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshCheckout, matchInstalls } from './checkout.mjs';
import { runChecks, runCommand } from './checks.mjs';
import { enforcing } from './productconfig.mjs';
import { isDependencyFile } from './dependencies.mjs';
import { literalPath, matchesAny } from './glob.mjs';
import { changesBetween, movesIn } from './moves.mjs';
import { readStories } from './plan.mjs';
import { isNamedTest, isTestFile } from './testfiles.mjs';

/** The approval that lets a test be weakened: the person's only. */
export const TESTS_APPROVAL = 'tests';

export const SNAPSHOT = /(^|\/)__snapshots__\/|\.snap$/;

// A case's name: it('…') / test('…') in JavaScript, def test_… in Python, func Test… in Go, @Test in JVM.
const JS_CASE =
  /\b(?:it|test)(?:\.(?:each\s*\([^)]*\)|concurrent|serial|skip|only|todo|fixme|fails))*\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const PY_CASE = /^\s*(?:async\s+)?def\s+(test_\w+)/gm;
const GO_CASE = /^func\s+(Test\w+)\s*\(/gm;
const JVM_CASE = /@Test\b[^{;]*?\b(?:void|fun)\s+(\w+)\s*\(/g;
// Markers that skip or focus a test, so the rest stop running.
const SKIPS = [
  /\b(?:it|test|describe|suite|context)\.(?:skip|only|todo|fixme)\s*\(/,
  /\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(/,
  /@pytest\.mark\.(?:skip|skipif|xfail)\b/,
  /\bpytest\.skip\s*\(/,
  /\bunittest\.skip/,
  /\bt\.Skip(?:f|Now)?\s*\(/,
  /@(?:Disabled|Ignore)\b/,
];
// `expect(` and its retrying and soft forms (`expect.poll(`, `expect.soft(`), each one assertion.
// Python's and pytest's bare `assert x == y` statements count too, one per statement.
const ASSERTION =
  /\bexpect(?:\.(?:poll|soft))?\s*\(|\bassert\w*\s*[.(]|(?<=^|\n)[ \t]*assert[ \t]+(?=[^\s(.=])|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail)\b|\bshould\.\w/g;

const skipLines = (text) =>
  String(text ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => SKIPS.some((r) => r.test(l)));

/** What a test file holds: its cases' names, its skip and focus markers, and how many assertions. */
export function testShape(text) {
  const t = String(text ?? '');
  const cases = [
    ...[...t.matchAll(JS_CASE)].map((m) => m[2]),
    ...[...t.matchAll(PY_CASE)].map((m) => m[1]),
    ...[...t.matchAll(GO_CASE)].map((m) => m[1]),
    ...[...t.matchAll(JVM_CASE)].map((m) => m[1]),
  ];
  return { cases, skips: skipLines(t), assertions: (t.match(ASSERTION) ?? []).length };
}

const clip = (s, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const quoteList = (names) =>
  names
    .slice(0, 3)
    .map((n) => `"${clip(n, 50)}"`)
    .join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');

/** How `after` weakens `before`, in words; empty when it doesn't. */
export function weakenings(before, after) {
  const was = testShape(before);
  const now = testShape(after);
  const reasons = [];
  const old = new Set(was.skips);
  const added = now.skips.filter((l) => !old.has(l));
  if (added.length || now.skips.length > was.skips.length)
    reasons.push(
      `adds a skip or focus marker${
        added.length
          ? ` (${added
              .slice(0, 2)
              .map((l) => `\`${clip(l, 60)}\``)
              .join(', ')})`
          : ''
      }`,
    );
  if (now.cases.length < was.cases.length) {
    const left = new Set(now.cases);
    const gone = was.cases.filter((c) => !left.has(c));
    reasons.push(
      `has ${was.cases.length - now.cases.length} fewer test case${was.cases.length - now.cases.length === 1 ? '' : 's'}${gone.length ? ` (${quoteList(gone)} gone)` : ''}`,
    );
  } else if (now.assertions < was.assertions)
    reasons.push(
      `has ${was.assertions - now.assertions} fewer assertion${was.assertions - now.assertions === 1 ? '' : 's'} (${was.assertions} → ${now.assertions})`,
    );
  return reasons;
}

/**
 * Where each deleted file of `changes` went, when the same changes add it elsewhere: Map of the deleted
 * path to the added one. A test went to the added test that holds every one of its cases; a snapshot,
 * to the added snapshot with its content. git pairs most moves itself (moves.mjs); these are the rest,
 * which only a test's own content tells.
 */
function movedFiles(changes, before, after, config) {
  const moved = new Map();
  const added = changes.filter((c) => c.status === 'A');
  const tests = added.filter((a) => !SNAPSHOT.test(a.file) && isTestFile(a.file, config));
  const snapshots = added.filter((a) => SNAPSHOT.test(a.file));
  const cases = new Map();
  const casesIn = (file) => {
    if (!cases.has(file)) cases.set(file, new Set(testShape(after(file)).cases));
    return cases.get(file);
  };
  for (const c of changes) {
    if (c.status !== 'D') continue;
    const snapshot = SNAPSHOT.test(c.file);
    if (!snapshot && !isTestFile(c.file, config)) continue;
    const old = before(c.file);
    if (old === null) continue;
    const names = snapshot ? [] : testShape(old).cases;
    const to = snapshot
      ? snapshots.find((a) => after(a.file) === old)
      : names.length > 0 && tests.find((a) => names.every((n) => casesIn(a.file).has(n)));
    if (to) moved.set(c.file, to.file);
  }
  return moved;
}

/** `read` with what it read kept, since a moved file is looked for among every added one. */
const remembering = (read) => {
  const kept = new Map();
  return (rel) => {
    if (!kept.has(rel)) kept.set(rel, read(rel));
    return kept.get(rel);
  };
};

/**
 * REG-2: the tests a set of changes weakens: [{ file, from?, reasons }]. `changes` is [{ status:
 * 'A'|'M'|'D', file, from? }] (from: a rename's old path); `before(path)` and `after(path)` read the two
 * sides, null when the file isn't there. A test renamed, or deleted with all its cases in an added one,
 * was moved, not cut: it's judged where it went, and `from` is the path it had before.
 */
export function weakenedTests(changes, before, after, config) {
  before = remembering(before);
  after = remembering(after);
  const found = [];
  const moved = movedFiles(changes, before, after, config);
  for (const c of changes) {
    if (c.status === 'A') continue;
    const was = c.from ?? c.file;
    const now = c.status === 'D' ? (moved.get(c.file) ?? null) : c.file;
    const at = { file: now ?? c.file, ...(now && now !== was ? { from: was } : {}) };
    if (SNAPSHOT.test(was)) {
      if (now === null || before(was) !== after(now))
        found.push({
          ...at,
          reasons: [now === null ? 'deletes a snapshot' : 'rewrites a snapshot'],
        });
      continue;
    }
    if (!isTestFile(was, config)) continue;
    const old = before(was);
    if (old === null) continue;
    if (now === null) {
      const { cases } = testShape(old);
      found.push({
        ...at,
        reasons: [
          `deletes the test file${cases.length ? ` (${cases.length} case${cases.length === 1 ? '' : 's'})` : ''}`,
        ],
      });
      continue;
    }
    const reasons = weakenings(old, after(now));
    if (reasons.length) found.push({ ...at, reasons });
  }
  return found;
}

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });

const showAt = (root, ref, rel) => {
  try {
    return git(root, 'show', `${ref}:${rel}`);
  } catch {
    return null;
  }
};

/** REG-2 for a branch: what it weakened since `from` (where it left the base), judged from git. */
export function branchWeakenings(root, from, config) {
  return weakenedTests(
    changesBetween(root, from),
    (rel) => showAt(root, from, rel),
    (rel) => showAt(root, 'HEAD', rel),
    config,
  );
}

/**
 * The base's test each test the branch moved carries on: Map of its path at HEAD to its path at `from`
 * (where the branch left the base), paired as branchWeakenings pairs them, so the commit hook and
 * verify know a moved test as the same one.
 */
function carriedOn(root, from, config) {
  const changes = changesBetween(root, from);
  const tested = (rel) => SNAPSHOT.test(rel) || isTestFile(rel, config);
  const pairs = new Map([...movesIn(changes)].filter(([, was]) => tested(was)));
  const moved = movedFiles(
    changes,
    remembering((rel) => showAt(root, from, rel)),
    remembering((rel) => showAt(root, 'HEAD', rel)),
    config,
  );
  for (const [was, now] of moved) if (!pairs.has(now)) pairs.set(now, was);
  return pairs;
}

/**
 * REG-2 for a commit about to be made: `files` as the commit hook lists them, HEAD against the
 * working tree. `gone`: files the commit's own command takes away first (`git rm`, `git mv`), which
 * are still on disk as the hook runs. `base`: the branch the work merges into; a test the branch
 * added itself since it left it isn't the base's to lose, so moving or deleting it weakens nothing.
 * One the branch moved is still the base's where it went: each `from` is the path the base has it at.
 */
export function commitWeakenings(root, files, config, gone = new Set(), base = null) {
  let from = null;
  try {
    from = base ? git(root, 'merge-base', base, 'HEAD').trim() : null;
  } catch {
    // no common history with the base: every test counts
  }
  files = files.filter((f) => SNAPSHOT.test(f) || isTestFile(f, config));
  // The path the base has `rel` at: its own, the one the branch moved it from, or null (the branch's).
  let carried = null;
  const baseOf = (rel) => {
    if (!from || showAt(root, from, rel) !== null) return rel;
    carried ??= carriedOn(root, from, config);
    return carried.get(rel) ?? null;
  };
  // What this commit adds stays, to pair a moved test with where it went.
  if (from) files = files.filter((f) => showAt(root, 'HEAD', f) === null || baseOf(f) !== null);
  const read = (rel) => {
    if (gone.has(rel)) return null;
    try {
      return readFileSync(join(root, rel), 'utf8');
    } catch {
      return null;
    }
  };
  const changes = files.map((file) => {
    const was = showAt(root, 'HEAD', file) !== null;
    const is = !gone.has(file) && existsSync(join(root, file));
    return { status: !was ? 'A' : is ? 'M' : 'D', file };
  });
  return weakenedTests(changes, (rel) => showAt(root, 'HEAD', rel), read, config).map((w) => {
    const was = baseOf(w.from ?? w.file);
    return { file: w.file, ...(was && was !== w.file ? { from: was } : {}), reasons: w.reasons };
  });
}

/**
 * REG-1: what a branch fixes, or null when it isn't a fix: its plan story's `**Fixes:**` line (branch
 * `<lane>/st-<n>`), or a branch named `<lane>/fix-…`.
 */
export function fixOf(root, branch, config) {
  if (!branch) return null;
  const story = branch.match(/^[^/]+\/(st-\d+)$/i)?.[1]?.toUpperCase();
  if (story && config.docs?.plan) {
    const s = readStories(root, config.docs.plan).find((x) => x.id === story);
    if (s?.fixes)
      return { story: s.id, what: s.fixes, ...(s.regression ? { regression: s.regression } : {}) };
  }
  if (/^[^/]+\/fix-/.test(branch))
    return { story: null, what: branch.split('/').slice(1).join('/').slice(4).replace(/-/g, ' ') };
  return null;
}

// A failure that only says the test can't reach what it calls: the fix added it, so it proves nothing.
const UNREACHABLE =
  /Cannot find module|is not a function|does not provide an export named|is not exported|has no exported member|error TS2305|error TS2339|error TS2724|error TS2614|ImportError|ModuleNotFoundError|cannot import name|undefined: \w|\[build failed\]|ReferenceError: \w+ is not defined/;
// Signs a test ran and an assertion failed.
const ASSERTED =
  /AssertionError|AssertionFailedError|Expected:|Received:|expected .+ to |toBe|toEqual|assert\w* failed|^\s*--- FAIL|Error: expect\(/m;

// What a test file holds to break it: unbalanced, so no language's parser takes it.
const UNPARSEABLE = 'broken on purpose by code-kit, to see whether a check runs this test (\n';

/** The names a failure says can't be reached: quoted ones on its unreachable lines. */
function missingNames(output) {
  const names = new Set();
  for (const line of output.split('\n').filter((l) => UNREACHABLE.test(l)))
    for (const m of line.matchAll(
      /['"`‘’]([A-Za-z_$][\w$]*)['"`‘’]|ReferenceError: ([A-Za-z_$][\w$]*)|undefined: (\w+)|import name '?(\w+)/g,
    ))
      names.add(m[1] ?? m[2] ?? m[3] ?? m[4]);
  return names;
}

/** Whether a failure's output only shows the tests couldn't reach what the fix adds. */
export const onlyUnreachable = (output) =>
  UNREACHABLE.test(output) && !ASSERTED.test(output.replace(UNREACHABLE, ''));

// REG-1 runs in a separate checkout from the full integration check. Only
// forward paths to a known, unchanged npm script that takes file arguments.
// Leave custom commands, workspaces and ambiguous shell arguments alone.
function proofChecks(root, from, checks, tests, withoutFix) {
  const suite = (c) => !c.each && c.run.length === 1 && c.run[0] === 'npm test';
  if (!checks.some(suite)) return checks;
  const manifest = showAt(root, 'HEAD', 'package.json');
  if (!manifest || manifest !== showAt(root, from, 'package.json')) return checks;
  let pkg;
  try {
    pkg = JSON.parse(manifest);
  } catch {
    return checks;
  }
  const scripts = pkg?.scripts;
  if (!scripts || pkg.workspaces || scripts.pretest || scripts.posttest) return checks;
  const node = scripts.test === 'node --test';
  const vitest = scripts.test === 'vitest run';
  if (!node && !vitest) return checks;
  const named = node ? /\.test\.[cm]?js$/ : /\.(?:test|spec)\.[cm]?[jt]sx?$/;
  if (!tests.every((f) => named.test(f) && /^[\w.-]+(?:\/[\w.-]+)*$/.test(f))) return checks;
  const maxLength = 8000;
  return checks.map((c) => {
    if (!suite(c)) return c;
    const files = tests.filter((f) => matchesAny(f, c.files) && !matchesAny(f, c.exclude));
    if (!files.length) return c;
    const paths = files.map((f) => './' + f).join(' ');
    const command = 'npm test -- ' + paths;
    if (command.length > maxLength) return c;
    // Let Vitest finish after one failure on old code. Keep the file selection
    // even when the extra flag would put the command over the limit.
    const early = withoutFix && vitest ? 'npm test -- --bail=1 ' + paths : command;
    return { ...c, run: [early.length <= maxLength ? early : command] };
  });
}

/**
 * REG-1: whether a fix's tests prove its bug. In a fresh checkout of the branch (with its own copy of
 * the checkout's installs, after `regression.prepare`), the checks covering the tests it added
 * or changed must pass, and fail, as the bug, once every change outside the tests goes back to `from`.
 * Problems in words; empty when the tests prove it. Where the tests couldn't run at all (an install that
 * failed, a tool that isn't installed, a run out of time), the list is marked `unrun`: that says nothing
 * against the branch, so the queue keeps it in its place.
 */
export function proveFix({ root, from, base, changed, config, fix, installsFrom = root }) {
  const what = `This branch fixes ${fix.what}${fix.story ? ` (${fix.story})` : ''}`;
  // A test file, named as one or in a test folder (a smoke folder's scripts), brings the fix a test.
  const brought = changed.filter(
    (f) => isTestFile(f, config) && !SNAPSHOT.test(f) && showAt(root, 'HEAD', f) !== null,
  );
  if (!brought.length)
    return [
      `${what}, but it adds or changes no test. Add a test that fails without the fix: it's what stops the bug coming back.`,
    ];
  // Records a tool writes for everyone (files any actor may write, such as an adapter's, but not the
  // manifests and lockfiles, which can be a fix) are neither the fix's code nor its tests: they don't
  // make a fix more than its tests, and they don't go back.
  const shared = (f) => matchesAny(f, config.anyActor) && !isDependencyFile(f);
  changed = changed.filter((f) => !shared(f));
  // A fix made wholly in the tests (a flaky test, a broken helper) has no code to take back: its tests
  // are the fix. REG-2 still holds them, so it can't be made by weakening one.
  if (changed.every((f) => isTestFile(f, config) || SNAPSHOT.test(f))) return [];
  // The tests that prove it are the ones named as tests; a helper or harness module beside them is code
  // the fix may have changed, so it goes back with the rest. Only where the fix brings no named test do
  // the files in its test folders stand as its tests.
  const named = brought.filter((f) => isNamedTest(f, config));
  const tests = named.length ? named : brought;
  // What goes back: everything but those tests and the snapshots, except test code the branch adds,
  // which the code without the fix never had and its tests need to load.
  const revert = changed.filter(
    (f) =>
      !tests.includes(f) &&
      !SNAPSHOT.test(f) &&
      !(isTestFile(f, config) && showAt(root, from, f) === null),
  );
  const focused = enforcing(config);
  const covering = config.checks.filter(
    (c) =>
      (!focused || (c.phase === 'regression' && (!fix.regression || fix.regression === c.id))) &&
      tests.some((f) => matchesAny(f, c.files) && !matchesAny(f, c.exclude)),
  );
  if (focused && covering.length !== 1)
    return [
      what +
        '. Bind exactly one regression check to the changed test with **Regression:** in the plan.',
    ];
  if (!covering.length)
    return [
      `${what}, but no check runs its tests (${tests.join(', ')}), so code-kit can't show they fail without it. Add a check whose files match them.`,
    ];
  const strict = { ...config, checks: covering.map((c) => ({ ...c, ifMissing: 'fail' })) };
  const checkTests = (files, withoutFix = false) => {
    const checks = proofChecks(root, from, strict.checks, files, withoutFix);
    // All covering checks must pass with the fix. The old implementation can
    // have a different type signature. Only a test failure proves the bug.
    if (withoutFix) {
      const selected = checks.filter((c, i) => c !== strict.checks[i]);
      if (
        files.every((f) =>
          selected.some((c) => matchesAny(f, c.files) && !matchesAny(f, c.exclude)),
        )
      )
        return { ...strict, checks: selected };
    }
    return { ...strict, checks };
  };
  const actor = { kind: 'lead', label: 'lead' };
  const unrun = (text) => Object.assign([text], { unrun: true });
  // Record only the paths the proof edits, including any tests it breaks or sets aside.
  const restore = [];
  const edit = (files, change) => {
    for (const f of files) {
      change(f);
      restore.push(f);
    }
  };
  const { dir, remove } = freshCheckout(root, 'HEAD', { prefix: 'code-kit-fix-', installsFrom });
  try {
    const prepare = config.regression?.prepare;
    if (prepare) {
      const res = runTree(prepare, { cwd: dir, encoding: 'utf8', timeout: 900000 });
      if (res.status !== 0)
        return unrun(
          `regression.prepare (\`${prepare}\`) failed in a fresh checkout, so the fix's tests couldn't run:\n${`${res.stdout ?? ''}${res.stderr ?? ''}`.trim().split('\n').slice(-20).join('\n')}`,
        );
    } else {
      // As the queue's merged tree does (MQ-1): the installs copied in match this tree, or the
      // project's install runs here first.
      const installs = matchInstalls(dir, installsFrom);
      if (installs.failed)
        return unrun(
          `The fix's tests couldn't run: the fresh checkout's ${installs.differ.join(', ')} differ from the installs copied in, and \`${installs.command}\` ${installs.failed.missing ? "isn't installed here" : 'failed'} there${installs.failed.output ? `:\n${installs.failed.output}` : '.'}`,
        );
    }
    const drop = (f) => rmSync(join(dir, f), { force: true });
    const undo = () =>
      edit(revert, (f) => {
        if (showAt(root, from, f) !== null) git(dir, 'checkout', from, '--', literalPath(f));
        else drop(f);
      });
    if (focused) {
      const check = covering[0];
      // The runner attests to a single selected assertion and the changed test that ran.
      const proves = (expected, code) => {
        const res = runCommand(check.run[0], dir, (check.timeoutSeconds ?? 240) * 1000);
        if (res.error || res.status !== code) return false;
        try {
          const report = JSON.parse(res.output);
          return (
            report.assertion === check.assertion &&
            tests.includes(report.file) &&
            report.selected === 1 &&
            report.outcome === expected
          );
        } catch {
          return false;
        }
      };
      if (!proves('passed', 0))
        return [
          what +
            '. Run exactly ' +
            check.assertion +
            ' from a changed test and show that it passed with the fix.',
        ];
      undo();
      return proves('assertion-failed', 1)
        ? []
        : [
            what +
              '. Reproduce assertion ' +
              check.assertion +
              ' without the fix. A startup failure, skip or unrelated failure proves nothing.',
          ];
    }
    const proof = checkTests(tests);
    const { failure: withFix } = runChecks(proof, tests, dir, actor);
    if (withFix?.missing || withFix?.timedOut)
      return unrun(
        `${what}, but its tests couldn't run in a fresh checkout of the branch (${withFix.title.replace(/ Fix it:$/, '')}). That says nothing against the fix; if they need an install or a build first, set regression.prepare.`,
      );
    if (withFix)
      return [
        `${what}, but its tests don't pass in a fresh checkout of the branch (${withFix.title.replace(/ Fix it:$/, '')}), so code-kit can't tell whether they fail without it. If they need an install or a build first, set regression.prepare.${withFix.output ? `\n${String(withFix.output).trim().split('\n').slice(-20).join('\n')}` : ''}`,
      ];
    undo();
    const comparison = checkTests(tests, true);
    const { failure: without } = runChecks(comparison, tests, dir, actor);
    if (without?.timedOut || without?.missing)
      return unrun(
        what + '. The regression check could not finish without the fix. ' + without.title,
      );
    // Test code the branch adds was kept for the tests to load. Where they pass without the rest of
    // the fix, and fail without that code, the fix is the new test code itself: the base's code never
    // had it, so the tests can't show the bug there, like tests that call only what a fix adds.
    const added = changed.filter(
      (f) =>
        !tests.includes(f) &&
        !SNAPSHOT.test(f) &&
        isTestFile(f, config) &&
        showAt(root, from, f) === null,
    );
    if (!without && added.length) {
      edit(added, drop);
      const { failure: unloaded } = runChecks(comparison, tests, dir, actor);
      if (unloaded)
        return [
          `${what}, but its tests (${tests.join(', ')}) pass without the fix's other changes, and fail without it only because they load test code the fix adds (${added.join(', ')}), which the base never had. A test that goes through the code the fix changed fails on an assertion when the bug is there: write that one. If the fix is only in the tests and their helpers, keep the branch to test files.`,
        ];
    }
    if (!without) {
      // A check can pass without running a test at all (its runner's config leaves the file out). Broken
      // on purpose, a test it runs fails: one that still passes was never run, so it shows nothing.
      edit(tests, (f) => writeFileSync(join(dir, f), UNPARSEABLE));
      const { failure: broken } = runChecks(comparison, tests, dir, actor);
      if (!broken)
        return [
          `${what}, but the checks covering its tests (${covering.map((c) => c.name).join(', ')}) pass even with them broken, so they don't run them (${tests.join(', ')}), and code-kit can't tell whether they fail without the fix. Give the tests a check that runs them: where the test runner's default config leaves them out, a check that runs them with the config that includes them.`,
        ];
    }
    if (!without)
      return [
        `${what}, but its tests (${tests.join(', ')}) also pass without the fix, so they don't prove the bug and it can come back. Write a test that fails on ${base} and passes here.`,
      ];
    let output = `${without.title}\n${without.output ?? ''}`;
    // Tests that call what the fix adds can stop a whole run (a typecheck) before a test through the
    // existing code fails on its assertion: set them aside, and run the rest without the fix.
    if (onlyUnreachable(output)) {
      const missing = missingNames(output);
      const aside = tests.filter((f) => {
        const text = showAt(root, 'HEAD', f) ?? '';
        return [...missing].some((n) => new RegExp(String.raw`\b${n}\b`).test(text));
      });
      const rest = tests.filter((f) => !aside.includes(f));
      if (aside.length && rest.length) {
        edit(aside, drop);
        const { failure: again } = runChecks(checkTests(rest, true), rest, dir, actor);
        if (again?.timedOut || again?.missing)
          return unrun(what + '. The remaining tests could not finish. ' + again.title);
        if (again) output = `${again.title}\n${again.output ?? ''}`;
      }
    }
    if (onlyUnreachable(output)) {
      const line =
        output
          .split('\n')
          .find((l) => UNREACHABLE.test(l))
          ?.trim() ?? '';
      return [
        `${what}, but its tests fail without the fix only because they call what the fix adds (${clip(line, 120)}). A test that goes through the existing code fails on an assertion when the bug is there: write that one.`,
      ];
    }
    if (proof.checks.some((c, i) => c !== strict.checks[i]) && !ASSERTED.test(output))
      return [
        what +
          '. The selected tests failed without showing an assertion. Check the runner output.\n' +
          output.split('\n').slice(-20).join('\n'),
      ];
    return [];
  } finally {
    remove({ restore });
  }
}
