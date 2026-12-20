// A process owns one claim until its checked hand-back or exit. Never reuse a dirty lane.
import { randomUUID, createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { join, dirname, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import {
  existsSync,
  realpathSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  mkdtempSync,
  symlinkSync,
} from 'node:fs';
import { tools, toolOf } from './adapters/agents.mjs';
import { enforce } from './adapters/enforce.mjs';
import { loadConfig } from './config.mjs';
import { readAgent } from './recordreads.mjs';
import { allRequirements, traceProblems, readStories, storyStates } from './plan.mjs';
import { activeDeferrals } from './deferrals.mjs';
import { baseRefs } from './worktrees.mjs';
import { instructionsState, processRules } from './instructions.mjs';
import { laneTree, laneTreePath } from './lanetrees.mjs';
import { laneClaim, releaseLane } from './laneclaims.mjs';
import { readSession, endSession, noteTurn } from './sessions.mjs';
import { agentFileModel } from './schedule.mjs';
import { plannedModel, recordDispatch } from './dispatches.mjs';
import { readEvents, recordNote, headOf } from './events.mjs';
import { CLI, currentBranch, realPath } from './rules.mjs';
import { record, statePath, recordStatus, reportFile, specCheckFile } from './record.mjs';
import { runChecks } from './checks.mjs';
import { auditProblems } from '../lane-audit.mjs';

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const pathFor = (root, id) => join(root, statePath(root, 'runs', id + '.json'));
const atPath = (file, body) => {
  mkdirSync(dirname(file), { recursive: true });
  if (realpathSync(dirname(file)) !== dirname(file))
    throw Error('Remove links in the project record.');
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, body, { flag: 'wx' });
  renameSync(tmp, file);
};
const save = (job) => atPath(pathFor(job.root, job.id), JSON.stringify(job));
function owned(job) {
  const claim = laneClaim(job.root, job.lane);
  if (
    !claim ||
    claim.stale ||
    claim.session !== job.id ||
    claim.story !== job.story ||
    currentBranch(job.cwd) !== job.branch ||
    headOf(job.cwd) !== job.head
  )
    throw Error('The lane claim, branch or head changed. Stop and inspect the worktree.');
}
export function liveRun(root, cwd) {
  if (cwd === root) return null;
  const { config } = loadConfig(root);
  const lane = Object.keys(config?.lanes ?? {}).find((name) => laneTreePath(root, name) === cwd);
  if (!lane) return null;
  const id = laneClaim(root, lane)?.session;
  if (!/^run-[a-f0-9-]{36}$/.test(id ?? '')) return null;
  const job = JSON.parse(readFileSync(pathFor(root, id), 'utf8'));
  if (job.root !== root || job.cwd !== cwd || job.lane !== lane || job.id !== id)
    throw Error('Invalid lane record.');
  owned(job);
  return job;
}

export function bind(act, root) {
  const job = liveRun(root, act.cwd);
  if (!job) {
    if (process.env.CODE_KIT_RUN || act.cwd.startsWith(dirname(laneTreePath(root, 'any')) + '/'))
      throw Error('This lane has no matching process claim. Start it with code-kit run.');
    return null;
  }
  if (
    act.tool !== job.tool ||
    process.env.CODE_KIT_RUN !== job.id ||
    act.agent ||
    (job.session && act.session !== job.session)
  )
    throw Error('Another process owns this worktree. Start one process per lane.');
  if (!job.session) {
    if (act.event !== 'session-start')
      throw Error('Missing session start. Check the project hooks.');
    job.session = act.session;
    job.model = act.model;
    recordDispatch(root, { ...job, tool: act.tool, why: 'selected for the lane by the lead' });
    save(job);
  }
  act.managed = true;
  act.leadStream = job.leadStream ?? null;
  act.agent = { id: job.id, type: job.type };
  return job;
}
const files = (job) => [specCheckFile(job.root, job.branch), reportFile(job.root, job.branch)];
export function collect(job) {
  for (const rel of files(job)) {
    const path = join(job.cwd, rel);
    if (!existsSync(path) || lstatSync(path).mtimeMs < job.started - 1) continue;
    if (realpathSync(path) !== path || !lstatSync(path).isFile())
      throw Error('A report must be a plain file.');
    const body = readFileSync(path, 'utf8');
    if (!body.trim() || (rel === files(job)[0] && !/\|\s*Requirement\s*\|/i.test(body)))
      throw Error('Check the requirement table and full report.');
    atPath(join(job.root, rel), body);
  }
}
function changed(job) {
  const out = git(job.cwd, 'status', '--porcelain', '-z', '--no-renames', '-uall');
  return out
    .split('\0')
    .filter(Boolean)
    .map((l) => {
      const rel = l.slice(3);
      const file = join(job.cwd, rel);
      if (
        !rel ||
        /[\n\r"\\]/.test(rel) ||
        realPath(file) !== file ||
        lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()
      )
        throw Error('Review the unsupported path ' + rel + ' with the lead.');
      return rel;
    })
    .sort();
}
function fingerprint(job, paths) {
  const hash = createHash('sha256');
  for (const rel of paths) {
    const file = join(job.cwd, rel);
    hash.update(JSON.stringify([rel, lstatSync(file, { throwIfNoEntry: false })?.mode ?? null]));
    if (existsSync(file)) hash.update(readFileSync(file));
  }
  return hash.digest('hex');
}
function validate(job, act) {
  owned(job);
  const { config, error } = loadConfig(job.root);
  if (!config) throw Error(error || 'Restore the project config.');
  const paths = changed(job);
  const digest = fingerprint(job, paths);
  const status = String(act.message ?? '').trim();
  if (!status || status.length > 1200 || status.split('\n').filter((l) => l.trim()).length > 10)
    throw Error('Return a hand-back of one to ten short lines, at most 1200 characters.');
  const unfinished = /^Not finished:/i.test(status);
  if (!paths.length && !unfinished)
    throw Error('No changes to hand back. Explain unfinished work with "Not finished:".');
  const required = files(job);
  if (!paths.length) required.shift();
  for (const rel of required) {
    const file = join(job.cwd, rel);
    if (!existsSync(file) || lstatSync(file).mtimeMs < job.started - 1)
      throw Error(
        'Run code-kit save-report ' +
          (rel === files(job)[0] ? 'spec-check' : 'report') +
          ' on this branch before finishing.',
      );
  }
  const problems = auditProblems(act, config);
  if (problems.length) throw Error(problems.join('\n'));
  if (paths.length) {
    enforce(
      {
        ...act,
        event: 'before',
        call: { kind: 'write', paths: paths.map((p) => join(job.cwd, p)), edits: [] },
      },
      'guard-paths',
    );
    for (const rel of paths)
      enforce(
        { ...act, event: 'after', call: { kind: 'write', paths: [join(job.cwd, rel)] } },
        'post-edit-check',
      );
  }
  if (fingerprint(job, changed(job)) !== digest)
    throw Error('The files changed during validation. Inspect the lane before finishing.');
  return unfinished ? null : { paths, digest, checks: checksDigest(config) };
}
const checksDigest = (config) =>
  createHash('sha256')
    .update(JSON.stringify([config.checks, config.product]))
    .digest('hex');
export function prepareFinish(job, act) {
  collect(job);
  const proof = validate(job, act);
  if (!proof) {
    // Let the worker exit. The runner records the stop and releases its claim
    // without running project checks, staging partial work or handing it back.
    refusedFinish(job, act.message.trim());
    return;
  }
  delete job.refusal;
  job.proof = { ...proof, message: act.message };
  save(job);
}
export function markRun(job, event) {
  if (event === 'prompt') {
    job.prompt = true;
    delete job.proof;
  }
  if (event === 'before') {
    job.before = true;
    delete job.proof;
  }
  if (event === 'after') job.after = true;
  if (event === 'session-end') job.ended = true;
  save(job);
}
export function refusedFinish(job, reason) {
  delete job.proof;
  const attempts = job.refusal?.reason === reason ? job.refusal.attempts + 1 : 1;
  job.refusal = { reason, attempts };
  save(job);
  return attempts > 3;
}
function finish(job) {
  if (!job.session || !job.prompt || !job.before || !job.after || !job.ended || !job.proof)
    throw Error(
      job.refusal?.reason ||
        'Incomplete hook sequence. Review the lane, its session and the trusted hooks. No hand-back recorded.',
    );
  const { paths, message, digest } = job.proof;
  const act = {
    tool: job.tool,
    project: job.root,
    cwd: job.cwd,
    session: job.session,
    managed: true,
    agent: { type: job.type, id: job.id },
    message,
  };
  owned(job);
  if (fingerprint(job, changed(job)) !== digest)
    throw Error('The files changed after the worker stopped. Inspect the lane.');
  if (paths.length) {
    // Project checks can outlast the tool's Stop hook. Keep the claim while
    // the runner executes them under their own timeouts, before staging.
    const { config, error } = loadConfig(job.root);
    if (!config) throw Error(error || 'Restore the project config.');
    if (checksDigest(config) !== job.proof.checks)
      throw Error('The project checks changed. Review the configuration and rerun the lane.');
    const { failure } = runChecks(config, paths, job.cwd, {
      kind: 'lane',
      lane: job.lane,
      label: job.type,
    });
    if (failure) throw Error([failure.title, failure.output].filter(Boolean).join('\n'));
    owned(job);
    if (fingerprint(job, changed(job)) !== digest)
      throw Error('A check changed files. Review them and run the checks again.');
    const before = (command, id) => {
      const a = {
        ...act,
        event: 'before',
        id: job.id + '-' + id,
        call: { kind: 'shell', name: 'Bash', command, raw: { command }, paths: [] },
      };
      enforce(a, 'guard-bash');
      return a;
    };
    const title = job.story + ' ' + job.title.replace(/[^\w .-]/g, ' ').slice(0, 96);
    const quoted = paths.map((p) => "'" + p.replaceAll("'", "'\\''") + "'").join(' ');
    before('git add -- ' + quoted, 'stage');
    if (
      paths.some(
        (p) =>
          p === record(job.root).approvalLog ||
          p === record(job.root).config ||
          p.startsWith(record(job.root).state + '/'),
      )
    )
      throw Error('The lane must leave the project record to Code-Kit.');
    git(job.cwd, '--literal-pathspecs', 'add', '--', ...paths);
    if (fingerprint(job, changed(job)) !== digest)
      throw Error('The staged files changed during review. Inspect the lane.');
    const commit = before("git commit -m '" + title + "'", 'commit');
    const staged = git(job.cwd, 'diff', '--cached', '--name-only', '--no-renames', '-z')
      .split('\0')
      .filter(Boolean);
    if (
      paths.some((p) => !staged.includes(p)) ||
      staged.some((p) => !paths.includes(p) && p !== record(job.root).approvalLog)
    )
      throw Error('The index differs from the reviewed files. Inspect the lane.');
    const dirty = git(job.cwd, 'diff', '--name-only', '-z');
    if (dirty || fingerprint(job, paths) !== digest)
      throw Error('The checked files changed. Inspect the index before committing.');
    enforce(commit, 'act', 'start');
    try {
      git(job.cwd, 'commit', '-qm', title);
    } catch (e) {
      enforce({ ...commit, event: 'failed', error: e.message }, 'act', 'fail');
      throw e;
    }
    enforce({ ...commit, event: 'after' }, 'act', 'end');
  }
  if (changed(job).length || currentBranch(job.cwd) !== job.branch)
    throw Error('The lane did not finish cleanly.');
  enforce({ ...act, event: 'stop' }, 'stop-check');
  enforce({ ...act, event: 'agent-stop' }, 'act', 'handback');
  if (
    !readEvents(job.root, job.story).some(
      (e) => e.agent === job.id && e.kind === 'handback' && e.tool === job.tool,
    )
  )
    throw Error('The hand-back was not recorded. Inspect the branch and its event log.');
  return {
    story: job.story,
    branch: job.branch,
    tool: job.tool,
    session: job.session,
    head: headOf(job.cwd),
    message,
    report: files(job)[1],
  };
}

function execute(job, prompt) {
  const {
    command,
    args,
    env: inherited,
  } = toolOf(job.tool).launch(job.cwd, { model: job.planned });
  const bin = mkdtempSync(join(tmpdir(), 'code-kit-bin-'));
  symlinkSync(CLI, join(bin, 'code-kit'));
  const env = { ...inherited, PATH: bin + delimiter + process.env.PATH, CODE_KIT_RUN: job.id };
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: job.cwd, env, stdio: ['pipe', 'ignore', 'inherit'] });
    const interrupt = () => child.kill('SIGTERM');
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    child.on('error', reject);
    child.on('close', (code, signal) => {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
      rmSync(bin, { recursive: true, force: true });
      if (code !== 0)
        reject(Error('Lane process stopped (' + (signal ?? code) + '). Inspect ' + job.cwd + '.'));
      else resolve();
    });
  });
}
/**
 * The worker's model, as the person or lead chose it, checked before anything else reads the
 * project: a model name that could pass as a flag is refused, never passed on as text.
 */
export function laneRoute({ model = null } = {}) {
  if (model !== null && (model.length > 128 || !/^[\w.][\w.:/\[\]-]*$/.test(model)))
    throw Error(
      'Use a model name of letters, numbers, dots, dashes, colons or slashes, such as gpt-5.5, not ' +
        JSON.stringify(model) +
        '.',
    );
  return { model };
}
export async function runLane({ root, session, story, tool, brief, dryRun, route: chosen }) {
  const adapter = toolOf(tool);
  if (!adapter?.capabilities.process || !/^ST-\d+$/.test(story ?? ''))
    throw Error(
      'Usage: code-kit run ST-n --tool ' +
        tools
          .filter((t) => t.capabilities.process)
          .map((t) => t.capabilities.name)
          .join('|') +
        ' [--model name] [--dry-run] [-- text]',
    );
  const route = laneRoute(chosen);
  const state = recordStatus(root);
  if (state.blocked || state.layout !== 'new' || root !== process.cwd())
    throw Error('Run from the main checkout after code-kit init or migration.');
  const { config, error } = loadConfig(root);
  if (!config?.docs?.plan) throw Error(error || 'Configure the story plan first.');
  const member = session && readSession(root, session);
  if ((session && (member?.role !== 'lead' || member.ended)) || process.env.CODE_KIT_RUN)
    throw Error('Only the lead or person starts a lane.');
  const planned = readStories(root, config.docs.plan);
  // A lane can contain the lead's setup commit without having landed on the project base.
  const states = storyStates(root, planned, baseRefs(root, config)[0] ?? 'HEAD');
  const s = states.find((s) => s.id === story);
  if (
    !s ||
    !config.lanes[s.lane] ||
    !['ready', 'sent back'].includes(s.state) ||
    activeDeferrals(root).some((h) => h.story === story)
  )
    throw Error('Choose a ready lane story or a sent-back branch from code-kit next.');
  const requirements = config.docs.specs
    ? allRequirements(root, config.docs.specs, config.docs.plan, planned)
    : [];
  const problems = traceProblems(requirements, planned, Object.keys(config.lanes), config).filter(
    (p) => p.startsWith(story + ' ') || s.requirements.some((r) => p.startsWith(r + ' ')),
  );
  if (problems.length) throw Error(problems.join('\n'));
  const lane = s.lane;
  const claim = laneClaim(root, lane);
  if (claim && !claim.stale)
    throw Error('The ' + lane + ' lane is already running ' + (claim.story ?? 'a story') + '.');
  if (!/^[\w-]+$/.test(lane))
    throw Error('Use a lane name with letters, numbers, dashes or underscores.');
  const sources = requirements.filter((r) => s.requirements.includes(r.id)).map((r) => r.file);
  const id = 'run-' + randomUUID();
  const type = config.lanes[lane].agent;
  const job = {
    root,
    story,
    tool,
    lane,
    type,
    id,
    branch: s.branch,
    leadStream: member?.stream ?? null,
    title: s.title,
    cwd: laneTreePath(root, lane),
  };
  const wiring = [
    ...adapter.wiring,
    ...(adapter.skillFile
      ? instructionsState(root, config)
          .filter((f) => f.kind === 'skill')
          .map((f) => f.file)
      : []),
  ];
  const setting = config.harness.agents.lanes.model;
  const agentFile = join(root, '.claude/agents', type + '.md');
  const ownModel = existsSync(agentFile) ? agentFileModel(readFileSync(agentFile, 'utf8')) : null;
  if (route.model) job.planned = route.model;
  else if (adapter.supportsLaneModel)
    job.planned =
      ownModel && ownModel !== 'inherit'
        ? ownModel
        : setting === 'story'
          ? plannedModel(root, config, story)?.model
          : setting;
  if (job.planned && !route.model && !/^[\w.\[\]-]+$/.test(job.planned))
    throw Error('Invalid model in the lane settings.');
  const check = (dir) => {
    const states = instructionsState(dir, config);
    if (wiring.some((file) => !states.some((f) => f.file === file && f.state === 'current')))
      throw Error('Refresh the project wiring with code-kit init and commit it first.');
  };
  check(root);
  if (
    git(
      root,
      'status',
      '--porcelain',
      '--',
      ...wiring,
      record(root).config,
      s.file,
      ...sources,
    ).trim()
  )
    throw Error('Commit the project wiring, config and story first.');
  // Check the same CLI that execute() links into the worker's private bin.
  // The tool may also settle the model on the first pass.
  const preflight = async (cwd) => {
    const checked = await adapter.preflight(cwd, root, { model: job.planned ?? null, cli: CLI });
    if (checked) job.planned = laneRoute({ model: checked }).model;
  };
  await preflight(root);
  if (dryRun) {
    // The worker exactly as a launch would start it, built by the same adapter call, so the dry run
    // shows what would run rather than what was asked for.
    const { command, args } = adapter.launch(job.cwd, { model: job.planned });
    return {
      story,
      lane,
      tool,
      branch: s.branch,
      model: job.planned ?? null,
      worker: { command, args, cwd: job.cwd },
      launched: false,
      message:
        'Nothing launched. The ' +
        tool +
        ' worker would run: ' +
        [command, ...args].join(' ') +
        '\nTool, routing and project wiring checked. At launch the lane claim, the agent rules (the model cap included), the lane checkout and its hooks are checked again.',
    };
  }
  enforce(
    {
      event: 'before',
      tool: member?.tool ?? tool,
      project: root,
      cwd: root,
      session,
      claimId: id,
      call: { kind: 'agent', agent: { type, description: story, model: job.planned } },
    },
    'guard-agent',
  );
  const file = pathFor(root, id);
  try {
    if (
      existsSync(job.cwd) &&
      (!git(root, 'worktree', 'list', '--porcelain')
        .split('\n')
        .includes('worktree ' + job.cwd) ||
        git(job.cwd, 'status', '--porcelain').trim())
    )
      throw Error('Keep the existing work at ' + job.cwd + ' and finish or recover it first.');
    if (!laneTree(root, lane, config)) throw Error('Cannot prepare the lane worktree.');
    const switchArgs = ['switch', ...(s.branchExists ? [] : ['-c']), s.branch];
    const command = 'git ' + switchArgs.join(' ');
    enforce(
      {
        tool: member?.tool ?? tool,
        event: 'before',
        project: root,
        cwd: job.cwd,
        session,
        agent: { type, id },
        call: { kind: 'shell', name: 'Bash', command, paths: [], raw: { command } },
      },
      'guard-bash',
    );
    git(job.cwd, ...switchArgs);
    for (const dependency of s.provisional ?? []) {
      if (git(root, 'rev-parse', 'refs/heads/' + dependency.branch).trim() !== dependency.commit)
        throw Error('Review ' + dependency.branch + ' again before starting dependent work.');
      try {
        git(job.cwd, 'merge', '--no-edit', dependency.commit);
      } catch {
        throw Error(
          'Resolve the reviewed dependency ' +
            dependency.branch +
            ' in the lane worktree before retrying.',
        );
      }
    }
    check(job.cwd);
    await preflight(job.cwd);
    job.started = Date.now();
    job.head = headOf(job.cwd);
    save(job);
    const agent = readAgent(root, type);
    const prompt = [
      processRules(root, config, lane, adapter),
      story + ' ' + s.title,
      s.summary,
      s.file,
      'Requirements: ' + (s.requirements.join(', ') || 'none'),
      ...new Set(sources),
      ...(agent?.rules?.map((r) => r.text) ?? []),
      agent?.proves && 'Prove with ' + agent.proves,
      agent?.skills?.length
        ? 'Use the project skills for this lane: ' + agent.skills.join(', ')
        : '',
      'Work in ' +
        job.cwd +
        ' on ' +
        job.branch +
        '. Use code-kit save-report spec-check and code-kit save-report report with Markdown on stdin. The runner commits the verified files and records the hand-back. Do not stage or commit anything yourself.',
      brief,
    ]
      .filter(Boolean)
      .join('\n\n');
    await execute(job, prompt);
    return finish(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : job;
    recordNote(root, {
      ...saved,
      actor: lane,
      agent: id,
      kind: 'stopped',
      result: { error: e.message },
    });
    throw e;
  } finally {
    releaseLane(root, lane, { session: id });
    if (existsSync(file)) {
      const { session: child } = JSON.parse(readFileSync(file, 'utf8'));
      if (child) {
        endSession(root, child);
        noteTurn(root, child, 'ended');
      }
      rmSync(file);
    }
  }
}
