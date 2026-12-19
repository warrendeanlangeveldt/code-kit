// Spec 37. Plan and preflight are read-only. Only the apply path opens the journal.
// File moves are rename operations on one volume so approval times and permissions survive.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  LAYOUTS,
  laneInventory,
  reportFile,
  specCheckFile,
  recordStatus,
  legacyLines,
  journalFile,
  managed,
  maintain,
} from './record.mjs';
import { instructionsState, writeInstructions } from './instructions.mjs';
import { migrationChecks } from './migration-checks.mjs';
import { isNamedTest } from './testfiles.mjs';
import { loadConfig } from './config.mjs';
import { queueProblems, restoreQueue, laneReports } from './paused.mjs';
import { carryLaneState, describeLaneState, laneState, laneStateCount } from './lanestate.mjs';
import { claimLane, laneClaims, releaseLane } from './laneclaims.mjs';
import { readSession, sessions } from './sessions.mjs';
import { readQueue, running, waiting } from './queue.mjs';
import { LANE_FILE, owns, protectedEntry } from './rules.mjs';

const { old, new: current } = LAYOUTS;
const title = "Move code-kit's record to " + current.dir + '/';
const tracked = ['config', 'approvalLog', 'baseline'];
const personal = ['draft', 'approvals', 'state'];
const present = (file) => !!lstatSync(file, { throwIfNoEntry: false });
const text = (file) => readFileSync(file, 'utf8');
const digest = (file) =>
  present(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
const snapshot = (root, files) => Object.fromEntries(files.map((f) => [f, digest(join(root, f))]));
function changes(root) {
  return [
    ...new Set(
      ['--cached', '--no-ext-diff'].flatMap((mode) =>
        git(root, 'diff', mode, '--no-renames', '--name-only', '-z').split('\0').filter(Boolean),
      ),
    ),
  ];
}

function git(root, ...args) {
  return readGit(root, args).replace(/\n$/, '');
}
function readGit(root, args, { input, noMatch = false } = {}) {
  const result = spawnSync('git', ['--no-optional-locks', '-C', root, ...args], {
    input,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (noMatch && result.status === 1 && !result.stderr) return '';
  if (result.status !== 0)
    throw Error(result.stderr?.trim() || result.error?.message || 'Git failed to ' + args[0]);
  return result.stdout;
}
function cleanLines(root, file) {
  const path = join(root, file);
  const lines = present(path) ? (text(path).match(/[^\n]*\n|[^\n]+$/g) ?? []) : [];
  const removed = [];
  const kept = lines.filter((line) => {
    const value = line.replace(/\r?\n$/, '');
    if (!legacyLines[file].includes(value)) return true;
    removed.push(value);
    return false;
  });
  return { removed, body: kept.join('') };
}
const inventory = (root) => laneInventory(root, git(root, 'worktree', 'list', '--porcelain', '-z'));
const trees = (root) => inventory(root).lanes;
// MIG-11: the old state each lane's checkout still holds, wherever the worktree is now.
const leftState = (root, paused = false, only = null) =>
  laneState(
    root,
    trees(root)
      .filter((w) => !only || w.lane === only)
      .map((w) => ({ lane: w.lane, dir: w.from, branch: w.branch })),
    safePaths,
    paused,
  );

// Some projects have already committed reports inside otherwise private
// state. Only paths from the original commit may enter the migration commit.
const evidenceFolders = new Set(['reports', 'spec-check']);

// HAND-7 stores the screenshot relative to the checkout. Only its directory moved.
// Preserve the original log, including older captures of the same screen and send-backs.
const reviewLog = join(current.state, 'reviews.jsonl');
const reviewBackup = join(current.state, 'before-migration', 'reviews.jsonl');
function reviewLinks(root, state) {
  const rel = join(state, 'reviews.jsonl');
  safePaths(root, [rel]);
  const path = join(root, rel);
  if (!present(path)) return null;
  if (!lstatSync(path).isFile()) throw Error('Expected a review file at ' + rel);
  const before = text(path);
  const prefix = old.state + '/reviews/';
  if (!before.includes(prefix)) return null;
  let count = 0;
  const after = before.replace(/[^\r\n]+/g, (line) => {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      return line;
    }
    if (r?.verdict !== 'evidence' || typeof r.image !== 'string' || !r.image.startsWith(prefix))
      return line;
    const suffix = r.image.slice(prefix.length);
    if (!suffix.split('/').every((s) => /^[\w.-]+$/.test(s) && s !== '.' && s !== '..'))
      return line;
    const image = current.state + '/reviews/' + suffix;
    const updated = line.replace(
      /("image"\s*:\s*)"(?:[^"\\]|\\.)*"/,
      (_, key) => key + JSON.stringify(image),
    );
    if (JSON.parse(updated).image !== image) throw Error('Check the screenshot path in ' + rel);
    count++;
    return updated;
  });
  if (!count) return null;
  safePaths(root, [reviewBackup]);
  const backup = join(root, reviewBackup);
  if (present(backup) && (!lstatSync(backup).isFile() || text(backup) !== before))
    throw Error('Keep the earlier review log at ' + reviewBackup + ' safe before migrating.');
  if (git(root, 'ls-files', '--', rel, reviewBackup))
    throw Error('Review the tracked local review log before migrating ' + rel);
  return { before, after, count };
}

function moveReviewLinks(root) {
  const change = reviewLinks(root, current.state);
  if (!change) return;
  const file = join(root, reviewLog);
  const backup = join(root, reviewBackup);
  mkdirSync(dirname(backup), { recursive: true });
  if (!present(backup)) writeFileSync(backup, change.before, { flag: 'wx', mode: 0o600 });
  if (text(file) !== change.before) throw Error('The review log changed. Check ' + reviewLog);
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, change.after, { flag: 'wx', mode: lstatSync(file).mode & 0o777 });
  renameSync(tmp, file);
}

function trackedRecords(root, head) {
  if (!/^[a-f0-9]{40,64}$/.test(head)) throw Error('Invalid migration commit.');
  const paths = git(
    root,
    'ls-tree',
    '-r',
    '--name-only',
    '-z',
    head,
    '--',
    ...personal.map((k) => old[k]),
  )
    .split('\0')
    .filter(Boolean);
  const evidence = [],
    unexpected = [];
  for (const from of paths) {
    const rel = relative(old.state, from);
    if (evidenceFolders.has(rel.split('/')[0]))
      evidence.push({ from, to: join(current.state, rel) });
    else unexpected.push(from);
  }
  return { evidence, unexpected };
}
function transferState(a, b, move, combine = false) {
  if (!present(a)) return;
  if (!present(b)) {
    if (move) move(a, b);
    return;
  }
  if (combine && lstatSync(a).isDirectory() && lstatSync(b).isDirectory()) {
    for (const entry of readdirSync(a)) transferState(join(a, entry), join(b, entry), move, true);
    if (move) rmdirSync(a);
    return;
  }
  throw Error('Resolve the duplicate state entry ' + b + ' before migrating.');
}
function moveEvidence(root, evidence) {
  // One git mv per directory. Never stage untracked reports beside them.
  const groups = new Map();
  for (const { from, to } of evidence) {
    if (!present(join(root, from))) continue;
    const dest = dirname(to);
    if (!groups.has(dest)) groups.set(dest, []);
    groups.get(dest).push(from);
  }
  for (const [dest, sources] of groups) {
    mkdirSync(join(root, dest), { recursive: true });
    git(root, '--literal-pathspecs', 'mv', '--', ...sources, dest + '/');
  }
}
// Only literal screenshot destinations in explicitly named, clean, tracked tests.
// Check the starting blob on resume too, so the journal never authorises arbitrary edits.
function writerChange(root, head, config, file) {
  if (
    !file ||
    file.startsWith('.') ||
    file !== relative(root, resolve(root, file)) ||
    file.includes('..') ||
    !isNamedTest(file, config) ||
    protectedEntry(file, config, current)
  )
    throw Error('Expected an unprotected, tracked evidence test: ' + file);
  safePaths(root, [file]);
  if (!git(root, '--literal-pathspecs', 'ls-tree', head, '--', file).startsWith('100644 blob '))
    throw Error('Expected a tracked evidence test: ' + file);
  const result = spawnSync('git', ['-C', root, 'show', head + ':' + file], {
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.status !== 0 || result.stdout.includes(0))
    throw Error('Cannot read the original test ' + file);
  const before = result.stdout.toString('utf8');
  if (!Buffer.from(before).equals(result.stdout)) throw Error('Expected a UTF-8 test: ' + file);
  let after = before;
  for (const suffix of ['/evidence/', '/reports/evidence/'])
    after = after.replaceAll(old.state + suffix, current.state + suffix);
  if (after === before) throw Error('No old evidence output path in ' + file);
  return { before, after };
}
function plan(root, local, config, version, evidence, paused, writers, reviews) {
  const steps = [];
  const add = (step, description) => steps.push({ step, description, done: false });
  const files = [];
  const moves = (keys) => keys.filter((k) => present(join(root, old[k])));
  const names = (keys) => keys.map((k) => old[k] + ' → ' + current[k]).join(', ');
  const lanes = trees(root).filter((w) => w.from !== w.to);
  const left = leftState(root, paused).lanes.map(describeLaneState);
  const committed = moves(tracked);
  const ignored = moves(personal);
  if (!local) {
    add(1, 'Check the main checkout, lanes, sessions, queue and branches.');
    add(2, 'Write ' + Object.keys(managed).join(' and '));
    files.push(...Object.keys(managed));
    add(3, 'Move ' + names(committed));
    for (const k of committed) files.push(old[k], current[k]);
    for (const { from, to } of evidence) files.push(from, to);
  }
  add(
    4,
    (ignored.length ? 'Move ' + names(ignored) : 'No local files to move.') +
      (evidence.length ? ' Preserve ' + evidence.length + ' tracked evidence files in Git.' : '') +
      (reviews
        ? ' Relocate ' + reviews + ' review screenshot paths. Keep ' + reviewBackup + '.'
        : ''),
  );
  add(
    5,
    [
      lanes.length
        ? lanes
            .map((w) => 'Move ' + w.lane + ' (' + w.branch + ') ' + w.from + ' → ' + w.to)
            .join(', ')
        : 'No lane worktrees to move',
      ...left,
    ].join('. '),
  );
  if (!local) {
    const lines = [];
    for (const file of Object.keys(legacyLines)) {
      const { removed } = cleanLines(root, file);
      if (removed.length) files.push(file);
      for (const line of removed) lines.push(file + '  ' + line);
    }
    add(6, lines.length ? 'Remove ' + lines.join(', ') : 'No old Git rules to remove.');
    const wiring = instructionsState(root, config, { restore: true, tools: paused })
      .filter((f) => !['ahead', 'legacy'].includes(f.state))
      .map((f) => f.file);
    add(
      7,
      'Render ' +
        wiring.join(', ') +
        (writers.length ? '. Update evidence output paths in ' + writers.join(', ') : ''),
    );
    files.push(...writers);
    files.push(...wiring);
    if (!committed.includes('approvalLog')) files.push(current.approvalLog);
    add(8, title + ' (code-kit ' + version + ')  ' + files.join(', '));
  }
  return {
    steps,
    files,
    lanes,
    committed,
    ignored,
    local,
    paused,
    writers,
    head: git(root, 'rev-parse', 'HEAD'),
    version,
  };
}

function blockers(root, session, job, resuming, config, { evidence, unexpected }, carry) {
  const issues = unexpected.map((f) => 'Review tracked local state before migrating. ' + f);
  const now = Date.now();
  if (job.paused && !job.local) {
    const base = config.branches.protected[0];
    if (!base || git(root, 'rev-parse', 'refs/heads/' + base) !== job.head)
      issues.push(
        'Start the paused migration at the current local ' +
          base +
          ' commit. Keep the other branches intact.',
      );
  }
  // After a pull or an interruption, live state can still be in the old folder.
  for (const paths of [old, current]) {
    const dir = join(root, paths.state);
    if (!present(dir)) continue;
    for (const c of laneClaims(root, now, join(dir, 'lanes')))
      issues.push(
        'Finish ' +
          (c.story ?? 'the story') +
          ' or run code-kit lanes release ' +
          c.lane +
          ' for the ' +
          c.lane +
          ' lane.',
      );
    for (const s of sessions(root, now, join(dir, 'sessions')))
      if (s.live && s.id !== session) issues.push('End session ' + s.id + ' before migrating.');
    if (job.paused) issues.push(...queueProblems(root, dir, git, carry));
    else
      for (const item of waiting(readQueue(root, join(dir, 'merge-queue.json'))))
        issues.push('Merge or drop ' + item.branch + ' from the queue.');
    const lock = join(dir, 'merge-queue.lock');
    if (present(lock) && (!Number(text(lock)) || running(Number(text(lock)))))
      issues.push('Wait for the merge queue lock to be released.');
  }
  const edits = (path, files, label) => {
    if (!job.paused) return files;
    const conflicts = [];
    for (const f of files) {
      if (
        job.files.includes(f) ||
        [old.dir, current.dir].some((folder) => f.startsWith(folder + '/'))
      )
        conflicts.push(f);
      else carry.push('Uncommitted ' + label + f);
    }
    for (const f of git(path, 'ls-files', '--others', '--exclude-standard', '-z')
      .split('\0')
      .filter(Boolean))
      carry.push('Untracked ' + label + f);
    if (git(path, 'ls-files', '--unmerged', '-z'))
      issues.push('Finish the unresolved Git merge in ' + path + ' first.');
    return conflicts;
  };
  const dirty = edits(
    root,
    changes(root).filter((p) => !resuming || !job.files.includes(p)),
    '',
  );
  if (resuming && job.snapshot) {
    const next = job.steps.find((s) => !s.done)?.step;
    const expected =
      next === 2
        ? Object.keys(managed)
        : next === 3
          ? tracked.flatMap((k) => [old[k], current[k]])
          : next === 6
            ? Object.keys(legacyLines)
            : next === 7
              ? instructionsState(root, config, { restore: true, tools: !!job.paused }).map(
                  (f) => f.file,
                )
              : [];
    if (next === 7)
      for (const file of job.writers ?? []) {
        if (text(join(root, file)) === writerChange(root, job.head, config, file).after)
          expected.push(file);
      }
    if (next === 4)
      for (const { from, to } of evidence) {
        if (
          !present(join(root, from)) &&
          job.snapshot[from] &&
          job.snapshot[from] === digest(join(root, to))
        )
          expected.push(from, to);
      }
    if (next === 8 && job.logDigest && job.logDigest === digest(join(root, current.approvalLog)))
      expected.push(current.approvalLog);
    for (const f of job.files)
      if (!expected.includes(f) && job.snapshot[f] !== digest(join(root, f))) dirty.push(f);
  }
  if (dirty.length)
    issues.push('Commit or stash tracked changes in the main checkout first. ' + dirty.join(', '));
  const upstream = git(
    root,
    'for-each-ref',
    '--format=%(upstream)',
    'refs/heads/' + git(root, 'branch', '--show-current'),
  );
  if (upstream && Number(git(root, 'rev-list', '--count', upstream + '..HEAD')) > 0)
    issues.push('Push the main checkout to its upstream first.');
  for (const branch of git(
    root,
    'for-each-ref',
    '--no-merged=HEAD',
    '--format=%(refname)',
    'refs/heads',
    'refs/remotes',
  )
    .split('\n')
    .filter(Boolean)) {
    const base = git(root, 'merge-base', 'HEAD', branch);
    const touched = git(
      root,
      'diff',
      '--name-only',
      '-z',
      base,
      branch,
      '--',
      old.config,
      old.approvalLog,
      current.config,
      current.approvalLog,
      ...(job.paused ? [old.state, old.baseline] : []),
    );
    if (touched) {
      if (job.paused)
        carry.push(
          branch +
            ' at ' +
            git(root, 'rev-parse', '--short', branch) +
            ' (preserve ' +
            touched.split('\0').filter(Boolean).length +
            ' branch record changes for merge verification)',
        );
      else
        issues.push(
          'Resolve the config or approval log changes on ' + branch + ' before migrating.',
        );
    }
  }
  const { lanes: list, unregistered } = inventory(root);
  if (job.paused) issues.push(...laneReports(root, list, evidence, safePaths, carry));
  issues.push(...leftState(root, job.paused).problems);
  for (const tree of list) {
    if (!existsSync(join(root, tree.from, '.git')))
      issues.push('Restore the missing worktree ' + tree.from + ' first.');
    else if (edits(join(root, tree.from), changes(join(root, tree.from)), tree.from + '/').length)
      issues.push('Commit or stash tracked changes in ' + tree.from + ' first.');
    if (tree.from !== tree.to && present(join(root, tree.to)))
      issues.push('Move the existing destination ' + tree.to + ' aside first.');
  }
  for (const t of job.lanes) {
    if (!list.some((w) => w.to === t.to && w.branch === t.branch && w.head === t.head))
      issues.push('Restore the lane worktree and commit for ' + t.lane + ' first.');
  }
  for (const n of unregistered)
    issues.push('Check the unregistered worktree ' + n + ' and move it aside first.');
  for (const k of [...tracked, ...personal]) {
    const a = join(root, old[k]),
      b = join(root, current[k]);
    if (!present(a)) continue;
    if (k === 'state') {
      for (const n of readdirSync(a)) {
        try {
          transferState(join(a, n), join(b, n), null, evidenceFolders.has(n));
        } catch (e) {
          issues.push(e.message);
        }
      }
    } else if (present(b))
      issues.push(
        'Resolve the two copies of ' + old[k] + ' and ' + current[k] + ' before migrating.',
      );
    if (!job.local && tracked.includes(k) && !git(root, 'ls-files', '--', old[k]))
      issues.push('Commit ' + old[k] + ' before migrating.');
  }
  if (!job.local) {
    for (const file of Object.keys(legacyLines)) {
      if (job.files.includes(file) && !owns({ kind: 'lead' }, file, config))
        issues.push(
          'Resolve ownership of ' +
            file +
            ' first. Removing the old Git rules requires the lead to own it.',
        );
    }
    for (const f of instructionsState(root, config, { restore: true, tools: !!job.paused }))
      if (['legacy', 'ahead'].includes(f.state))
        issues.push(
          'Review ' +
            f.file +
            ' with code-kit instructions first. Its instructions are ' +
            f.state +
            '.',
        );
    const indexed = new Set(
      git(
        root,
        'ls-files',
        '-z',
        '--',
        old.dir,
        current.dir,
        ...Object.keys(legacyLines),
        ...job.files.filter(
          (f) => !f.startsWith(old.dir + '/') && !f.startsWith(current.dir + '/'),
        ),
        'CLAUDE.md',
      ).split('\0'),
    );
    for (const file of job.files)
      if (!resuming && present(join(root, file)) && !indexed.has(file))
        issues.push('Commit or set aside the untracked file ' + file + ' first.');
  }
  return issues;
}

function safePaths(root, files) {
  for (const rel of files) {
    let path = resolve(root, rel);
    if (!path.startsWith(root + '/')) throw Error('Invalid migration path ' + rel);
    while (path !== root) {
      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('Remove the symbolic link at ' + relative(root, path) + ' first.');
      path = dirname(path);
    }
  }
}
// MIG-3: this commit is made by the CLI, so no shell commit hook sees it.
// Record only the lead's kit changes. Never manufacture a person's grant.
function logKitChanges(root, job, save) {
  const path = join(root, current.approvalLog);
  if (job.logDigest && digest(path) === job.logDigest) return;
  const { config, error } = loadConfig(root);
  if (!config) throw Error(error ?? 'The moved config is missing.');
  const staged = new Set(
    git(root, 'diff', '--cached', '--name-only', '--no-renames', '-z').split('\0'),
  );
  const branch = git(root, 'branch', '--show-current');
  const lines = job.files
    .filter((file) => staged.has(file) && protectedEntry(file, config, current)?.approval === 'kit')
    .map((file) =>
      JSON.stringify({
        at: job.started,
        approval: 'lead',
        reason: title,
        grantedAt: null,
        file,
        branch,
        actor: 'code-kit migrate',
        tool: 'cli',
        session: job.by === 'person' ? null : job.by,
      }),
    );
  const previous = present(path) ? text(path) : '';
  const body =
    previous + (previous && !previous.endsWith('\n') ? '\n' : '') + lines.join('\n') + '\n';
  // Record the expected hash before replacing the log. Retrying a failed Git commit
  // may reuse exactly this log, but never a hand-edited one or a duplicate set of lines.
  job.logDigest = createHash('sha256').update(body).digest('hex');
  save();
  const temp = path + '.' + randomUUID();
  writeFileSync(temp, body, { flag: 'wx' });
  renameSync(temp, path);
}
function runStep(root, job, step, evidence, save) {
  const move = (a, b) => {
    if (!present(a)) return;
    if (present(b)) throw Error('Destination already exists at ' + b);
    renameSync(a, b);
  };
  switch (step) {
    case 1:
      break;
    case 2:
      maintain(root);
      break;
    case 3:
      for (const k of job.committed)
        if (present(join(root, old[k]))) git(root, 'mv', '--', old[k], current[k]);
      break;
    case 4:
      moveEvidence(root, evidence);
      for (const k of job.ignored) {
        const a = join(root, old[k]),
          b = join(root, current[k]);
        if (!present(a)) continue;
        if (k !== 'state') move(a, b);
        else {
          for (const n of readdirSync(a))
            transferState(join(a, n), join(b, n), move, evidenceFolders.has(n));
          rmdirSync(a);
        }
      }
      moveReviewLinks(root);
      break;
    case 5:
      if (job.paused) {
        restoreQueue(root, git);
        const issues = laneReports(root, trees(root), evidence, safePaths, [], true);
        if (issues.length) throw Error(issues.join(' '));
      }
      for (const w of trees(root))
        if (w.from !== w.to) {
          mkdirSync(join(root, current.worktrees), { recursive: true });
          git(root, 'worktree', 'move', w.from, w.to);
        }
      {
        // After the paused copy above, so the active branch's report is in the record first.
        const left = leftState(root);
        if (left.problems.length) throw Error(left.problems.join(' '));
        for (const lane of left.lanes) carryLaneState(root, lane);
      }
      break;
    case 6:
      for (const file of Object.keys(legacyLines)) {
        const { removed, body } = cleanLines(root, file);
        if (removed.length) writeFileSync(join(root, file), body);
      }
      break;
    case 7: {
      const { config, error } = loadConfig(root);
      if (!config) throw Error(error ?? 'The moved config is missing.');
      writeInstructions(root, config, { restore: true, tools: !!job.paused });
      for (const file of job.writers ?? []) {
        const { before, after } = writerChange(root, job.head, config, file);
        const path = join(root, file);
        if (text(path) === after) continue;
        if (text(path) !== before) throw Error('The test changed during migration: ' + file);
        const temp = path + '.' + randomUUID();
        writeFileSync(temp, after, { flag: 'wx', mode: lstatSync(path).mode });
        renameSync(temp, path);
      }
      break;
    }
    case 8: {
      // git mv already staged the evidence under the ignored state folder.
      // Reject missing or edited files rather than staging the private folder.
      const moved = new Set(evidence.map((e) => e.to));
      if (moved.size) {
        const index = new Set(git(root, 'ls-files', '-z', '--', current.state).split('\0'));
        if (
          [...moved].some((f) => !index.has(f)) ||
          git(root, 'diff', '--name-only', '--', current.state)
        )
          throw Error('Check the tracked evidence in the index before committing the migration.');
      }
      const files = job.files.filter((p) => !moved.has(p) && present(join(root, p)));
      git(root, '--literal-pathspecs', 'add', '--', ...files);
      logKitChanges(root, job, save);
      git(root, 'add', '--', current.approvalLog);
      git(
        root,
        '--literal-pathspecs',
        'commit',
        '--only',
        '-m',
        title,
        '-m',
        'code-kit ' + job.version,
        '--',
        ...new Set([...job.files, current.approvalLog]),
      );
      break;
    }
  }
}
// A lane may have merged a migrated base after saving its own reports in Git.
// Only release branch-local evidence copied unchanged from the old layout.
// The old blobs remain in the merge commit. Archive the newly collected bytes
// before the next save-report replaces them in both checkouts.
function migrateStoryReports(root, story, session, apply) {
  const member = session && readSession(root, session);
  if (
    !/^ST-\d+$/.test(story) ||
    resolve('.') !== root ||
    process.env.CODE_KIT_RUN ||
    present(join(root, LANE_FILE)) ||
    (session && (member?.role !== 'lead' || member.ended))
  )
    throw Error('Run the report migration as the lead or person in the main checkout.');
  const { config, error } = loadConfig(root);
  if (!config) throw Error(error || 'Restore the config first.');
  const matches = trees(root).filter((w) => w.branch === w.lane + '/' + story.toLowerCase());
  const w = matches[0];
  if (matches.length !== 1 || !Object.hasOwn(config.lanes, w.lane) || w.from !== w.to)
    throw Error('Select one checked-out story in its registered lane.');
  const cwd = join(root, w.from);
  const base = config.branches.protected[0];
  if (
    !base ||
    git(root, 'branch', '--show-current') !== base ||
    git(cwd, 'branch', '--show-current') !== w.branch ||
    config.branches.protected.includes(w.branch)
  )
    throw Error('Check the base and lane branches before migrating reports.');
  const files = [reportFile(root, w.branch), specCheckFile(root, w.branch)];
  const archives = files.map((p) =>
    join(current.state, 'before-migration', w.head, relative(current.state, p)),
  );
  const result = {
    files,
    archives,
    steps: [],
    problems: [],
    message: 'No tracked lane reports to migrate.',
  };
  const check = () => {
    safePaths(root, [...files, ...archives, ...files.map((p) => join(w.from, p))]);
    if (waiting(readQueue(root)).some((e) => e.branch === w.branch))
      throw Error('Do not change a queued branch.');
    if (
      git(cwd, 'rev-parse', 'HEAD') !== w.head ||
      git(cwd, 'branch', '--show-current') !== w.branch
    )
      throw Error('The lane moved. Inspect it first.');
    if (
      git(cwd, 'diff', '--cached', '--name-only', '-z') ||
      git(cwd, 'status', '--porcelain', '--no-renames', '-zuall')
        .split('\0')
        .some((line) => line && (!line.startsWith(' M ') || !files.includes(line.slice(3))))
    )
      throw Error('Keep all other lane work intact. Review the staged or unrelated changes first.');
    const tracked = git(cwd, 'ls-tree', '--name-only', '-z', w.head, '--', ...files);
    if (!tracked) return false;
    if (
      !git(cwd, 'ls-tree', w.head + '^1', '--', old.config) ||
      !git(cwd, 'ls-tree', w.head + '^2', '--', current.config)
    )
      throw Error('Expected the merge of the migrated base into a legacy story.');
    for (const [i, p] of files.entries()) {
      const oldPath = join(old.state, relative(current.state, p));
      const blob = git(cwd, 'ls-tree', w.head, '--', p);
      if (
        !blob.startsWith('100644 blob ') ||
        blob !==
          git(cwd, 'ls-tree', w.head + '^1', '--', oldPath).replace('\t' + oldPath, '\t' + p) ||
        git(cwd, 'ls-tree', w.head + '^2', '--', p) ||
        git(root, 'ls-tree', 'HEAD', '--', p, archives[i]) ||
        git(root, 'ls-files', '--', p, archives[i]) ||
        git(cwd, 'check-ignore', '--no-index', '--', p) !== p ||
        git(root, 'check-ignore', '--no-index', '--', archives[i]) !== archives[i]
      )
        throw Error('Expected an unchanged, branch-only migrated report at ' + p);
      const a = join(cwd, p),
        b = join(root, p),
        backup = join(root, archives[i]);
      if (
        ![a, b].every((f) => present(f) && lstatSync(f).isFile()) ||
        !text(a).trim() ||
        (i === 1 && !/\|\s*Requirement\s*\|/i.test(text(a))) ||
        digest(a) !== digest(b) ||
        (present(backup) && (!lstatSync(backup).isFile() || digest(a) !== digest(backup)))
      )
        throw Error('Review missing or different report copies for ' + p);
    }
    return true;
  };
  if (laneClaims(root).some((c) => c.lane === w.lane)) throw Error('The lane has a claim.');
  if (!check()) return result;
  result.message =
    'Archive both collected reports and stop tracking these branch-only copies on ' +
    w.branch +
    '.';
  result.steps.push({ description: result.message, done: false });
  if (!apply) return result;
  const claim = { lane: w.lane, story, session: 'migration-' + randomUUID() };
  if (!claimLane(root, claim).ok) throw Error('The lane has a claim.');
  try {
    if (!check()) throw Error('The reports changed. Preview again.');
    for (const [i, p] of files.entries()) {
      const backup = join(root, archives[i]);
      mkdirSync(dirname(backup), { recursive: true });
      if (!present(backup))
        writeFileSync(backup, readFileSync(join(root, p)), { flag: 'wx', mode: 0o600 });
    }
    if (!check()) throw Error('The reports changed. Preview again.');
    git(cwd, '--literal-pathspecs', 'rm', '--cached', '--', ...files);
    try {
      const staged = git(cwd, 'diff', '--cached', '--no-renames', '--name-status', '-z');
      if (
        staged !== files.map((p) => 'D\0' + p + '\0').join('') ||
        git(cwd, 'rev-parse', 'HEAD') !== w.head
      )
        throw Error('The index or lane changed. Inspect it first.');
      git(cwd, 'commit', '-qm', story + ' keep migrated lane reports in private Code-Kit state');
    } catch (e) {
      if (git(cwd, 'rev-parse', 'HEAD') === w.head && !git(cwd, 'ls-files', '--', ...files))
        git(cwd, 'restore', '--staged', '--', ...files);
      throw e;
    }
    result.commit = git(cwd, 'rev-parse', 'HEAD');
    result.steps[0].done = true;
    return result;
  } finally {
    releaseLane(root, w.lane, { session: claim.session });
  }
}

// One migration or carry at a time in this checkout. The lock survives worktree moves and can be
// reclaimed after its owning process ends.
function takeLock(root) {
  const lock = git(
    root,
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'code-kit-migration.lock',
  );
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST' || !lstatSync(lock).isFile()) throw e;
    const owner = Number(text(lock));
    if (!owner || running(owner))
      throw Error('Another migration holds the lock. Wait for it to finish.');
    unlinkSync(lock);
    writeFileSync(lock, String(process.pid), { flag: 'wx' });
  }
  return lock;
}
const onlyLead = (root) => {
  if (resolve('.') !== root || existsSync(join(root, LANE_FILE)) || process.env.CODE_KIT_RUN)
    throw Error(
      'Only the lead or person can migrate. Run code-kit migrate --apply in the main checkout.',
    );
};

// MIG-11 on a project that moved before lane state was carried. It makes no commit and changes no
// tracked file or live record, so the rest of the project keeps working. A lane at work keeps its
// turn: its state waits for the next run.
function carryLeftState(root, apply) {
  const { lanes, problems } = leftState(root);
  if (!lanes.length && !problems.length) return null;
  if (apply) onlyLead(root);
  const waits = (lane, claim) =>
    'lane-' +
    lane +
    ' waits. Finish ' +
    (claim?.story ?? 'the story') +
    ' or run code-kit lanes release ' +
    lane +
    ', then run code-kit migrate --apply again.';
  const claims = new Map(
    laneClaims(root)
      .filter((c) => !c.stale)
      .map((c) => [c.lane, c]),
  );
  const steps = lanes.map((plan) => ({
    lane: plan.lane,
    files: laneStateCount(plan),
    waiting: claims.has(plan.lane),
    description: claims.has(plan.lane)
      ? waits(plan.lane, claims.get(plan.lane))
      : describeLaneState(plan) + '.',
    done: false,
  }));
  const result = {
    message: 'Carry the old state left in lane worktrees. No commit is made.',
    steps,
    problems,
    left: lanes,
  };
  if (!apply || problems.length) return result;
  const lock = takeLock(root);
  try {
    for (const step of steps) {
      if (step.waiting) continue;
      const session = 'migration-' + randomUUID();
      const claim = claimLane(root, { lane: step.lane, session });
      if (!claim.ok) {
        step.waiting = true;
        step.description = waits(step.lane, claim.claim);
        continue;
      }
      try {
        // Read the lane again under its claim. Nothing may have changed since the preview.
        const now = leftState(root, false, step.lane);
        if (now.problems.length) throw Error(now.problems.join(' '));
        for (const plan of now.lanes) carryLaneState(root, plan);
        step.done = true;
      } finally {
        releaseLane(root, step.lane, { session });
      }
    }
  } finally {
    unlinkSync(lock);
  }
  return result;
}

export function migrate({
  root,
  session,
  version,
  story,
  apply = false,
  paused = false,
  writers = [],
}) {
  const state = recordStatus(root);
  if (story !== undefined) {
    if (state.blocked || state.local || state.layout !== 'new' || paused || writers.length)
      throw Error('Complete the main migration before using --story on its own.');
    return migrateStoryReports(root, story, session, apply);
  }
  const journal = join(root, journalFile);
  const idle = (message) => ({ message, steps: [], problems: [] });
  if (!state.moving && state.layout === 'none') return idle('No config. There is nothing to move.');
  const alreadyMoved = state.layout === 'new' && !state.local;
  const reviews = state.moving
    ? null
    : reviewLinks(root, state.layout === 'old' || state.local ? old.state : current.state);
  if (!state.moving && alreadyMoved && !reviews)
    return carryLeftState(root, apply) ?? idle('The record is already in ' + current.dir + '/.');
  if (apply && (resolve('.') !== root || existsSync(join(root, LANE_FILE))))
    throw Error(
      'Only the lead or person can migrate. Run code-kit migrate --apply in the main checkout.',
    );
  safePaths(root, [
    journalFile,
    ...Object.values(old),
    ...Object.values(current),
    ...Object.keys(legacyLines),
    'CLAUDE.md',
    '.claude/agents',
  ]);
  const { config, error } = loadConfig(root);
  if (!config) throw Error(error ?? 'Restore the project config before resuming.');
  safePaths(
    root,
    Object.values(config.lanes).map((l) => '.claude/agents/' + l.agent + '.md'),
  );
  const saved = state.moving ? JSON.parse(text(journal)) : null;
  const head = git(root, 'rev-parse', 'HEAD');
  const records = trackedRecords(root, saved?.head ?? head);
  const evidence = records.evidence;
  const selected = [...new Set(writers)];
  const job =
    saved ??
    plan(
      root,
      state.local || alreadyMoved,
      config,
      version,
      evidence,
      paused,
      selected,
      reviews?.count,
    );
  if (saved && selected.length && JSON.stringify(job.writers) !== JSON.stringify(selected))
    throw Error('Resume with the original evidence tests or omit --with.');
  if (job.writers?.length && (!job.paused || job.local))
    throw Error('Use --with only on a paused migration of the tracked project.');
  const rewritten = new Map();
  for (const file of job.writers ?? [])
    rewritten.set(file, writerChange(root, job.head, config, file).after);
  if ((job.paused ?? false) !== paused)
    throw Error(
      'Resume with the original migration options' +
        (job.paused ? ' including --paused.' : ' without --paused.'),
    );
  const evidencePaths = evidence.flatMap(({ from, to }) => [from, to]);
  const allowed = new Set([
    ...evidencePaths,
    ...(job.writers ?? []),
    ...(job.paused && !job.local
      ? instructionsState(root, config, { restore: true, tools: true }).map((f) => f.file)
      : []),
    ...Object.keys(managed),
    ...Object.keys(legacyLines),
    ...tracked.flatMap((k) => [old[k], current[k]]),
    'CLAUDE.md',
    ...Object.values(config.lanes).map((l) => '.claude/agents/' + l.agent + '.md'),
  ]);
  if (
    typeof job.local !== 'boolean' ||
    !job.files.every((p) => allowed.has(p)) ||
    !evidencePaths.every((p) => job.files.includes(p)) ||
    !job.committed.every((k) => tracked.includes(k)) ||
    !job.ignored.every((k) => personal.includes(k)) ||
    job.steps.map((s) => s.step).join() !== (job.local ? '4,5' : '1,2,3,4,5,6,7,8')
  )
    throw Error('Invalid migration journal. Inspect ' + journalFile + ' before continuing.');
  safePaths(root, [...allowed]);
  // A process may have stopped after Git committed but before the last journal update.
  const finished =
    !job.local &&
    head !== job.head &&
    git(root, 'log', '-1', '--format=%s') === title &&
    git(root, 'rev-parse', 'HEAD^') === job.head;
  if (!finished && job.head !== head)
    throw Error('The checkout changed during migration. Restore ' + job.head + ' before resuming.');
  const carry = [];
  const problems = finished
    ? []
    : blockers(root, session, job, state.moving, config, records, carry);
  // Only a new tracked move needs project changes. Never strand a journal that
  // already owns part of the move or prevent a second clone catching up.
  const preflight =
    !state.moving && !job.local ? migrationChecks(root, job, config, rewritten, readGit) : [];
  for (const finding of preflight) if (finding.blocking) problems.push(finding.message);
  const result = {
    ...job,
    ...(job.paused ? { carry } : {}),
    preflight,
    problems,
    message: state.moving
      ? 'Resume migration.'
      : job.local
        ? 'Move only this clone’s local records.'
        : 'Move the project record.',
  };
  if (!apply || problems.length) return result;
  // Keep concurrent invocations from running the same journal step.
  const lock = takeLock(root);
  try {
    if (state.moving !== present(journal) || git(root, 'rev-parse', 'HEAD') !== head)
      throw Error('The migration changed. Run code-kit migrate again.');

    mkdirSync(dirname(journal), { recursive: true });
    const save = () => {
      const temp = journal + '.' + randomUUID();
      writeFileSync(temp, JSON.stringify(job, null, 2) + '\n', { flag: 'wx' });
      renameSync(temp, journal);
    };
    if (!state.moving) {
      job.snapshot = snapshot(root, job.files);
      job.started = new Date().toISOString();
      job.by = session ?? 'person';
      writeFileSync(journal, JSON.stringify(job, null, 2) + '\n', { flag: 'wx' });
    }
    for (const step of job.steps) {
      if (step.done) continue;
      try {
        if (!finished) runStep(root, job, step.step, evidence, save);
        job.snapshot = snapshot(root, job.files);
        step.done = true;
        save();
      } catch (e) {
        throw Error(
          'Migration step ' +
            step.step +
            ' failed. ' +
            step.description +
            '  ' +
            e.message +
            ' Fix it and run code-kit migrate --apply again to continue.',
        );
      }
    }
    if (!job.local) result.commit = git(root, 'rev-parse', 'HEAD');
    unlinkSync(journal);
    return result;
  } finally {
    unlinkSync(lock);
  }
}
