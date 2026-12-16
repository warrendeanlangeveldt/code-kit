// EPIC-3/4. Only the holder of the queue lock runs a check or writes a receipt.
// Git's common directory keeps evidence out of candidate trees and shared across worktrees.
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { relative, resolve, dirname } from 'node:path';
import { directories, runCommand } from './checks.mjs';
import { matchesAny } from './glob.mjs';
import { word, many } from './productconfig.mjs';
import { revision } from './epics.mjs';
import { productModel, impact } from './product.mjs';
import { freshCheckout } from './checkout.mjs';

const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const unique = (a) => [...new Set(a)];
const pathOf = (root, id) =>
  resolve(
    root,
    execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim(),
    'code-kit',
    'epics',
    digest(id) + '.json',
  );
export function evidence(root, id) {
  try {
    return JSON.parse(readFileSync(pathOf(root, id), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw Error('Inspect the unreadable validation record for ' + id + '.');
  }
}
function save(root, record) {
  const path = pathOf(root, record.id);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(record) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(tmp, path);
}
function inputs(check, dir) {
  if (!check.fingerprint) return null;
  const r = runCommand(check.fingerprint, dir, (check.timeoutSeconds ?? 240) * 1000);
  if (r.status !== 0 || r.error) return null;
  try {
    const data = JSON.parse(r.output);
    if (['dependencies', 'environment', 'fixtures', 'tools'].every((key) => word(data?.[key])))
      return digest(data);
  } catch {
    /* No trustworthy comparison. */
  }
  return null;
}
function execute(task, cwd) {
  const { check, command } = task;
  const r = runCommand(command, cwd, (check.timeoutSeconds ?? 240) * 1000);
  if (r.error || r.status === null) return 'unfinished';
  if (r.status !== 0) return r.status === 127 ? 'missing' : 'failed';
  if (check.proofs) {
    try {
      const report = JSON.parse(r.output);
      if (
        !many(report.passed) ||
        !check.proofs.every((id) => report.passed.includes(id)) ||
        (report.failed !== undefined && (!Array.isArray(report.failed) || report.failed.length)) ||
        (report.skipped !== undefined && (!Array.isArray(report.skipped) || report.skipped.length))
      )
        return 'incomplete';
    } catch {
      return 'incomplete';
    }
  }
  return 'passed';
}
function tasksFor(config, scope, paths, dir) {
  const tasks = [];
  for (const check of config.checks.filter((k) => k.phase === 'epic')) {
    const matching = paths.filter(
      (f) => matchesAny(f, check.files) && !matchesAny(f, check.exclude),
    );
    const covers = scope.obligations.filter((o) => o.check === check.id);
    if (!matching.length && !covers.length && !scope.unmapped.length) continue;
    const dirs = directories(check, matching, dir);
    if (!dirs.length) scope.gaps.push('Resolve a working directory for ' + check.id + '.');
    for (const cwd of dirs)
      for (const [index, command] of check.run.entries()) {
        const where = relative(dir, cwd);
        tasks.push({
          key: JSON.stringify([check.id, where, index]),
          check,
          command,
          cwd,
          where,
          covers: unique(covers.map((o) => o.id)),
          proofs: check.proofs ?? [],
        });
      }
  }
  return tasks;
}
const signed = (config, d, signature) => {
  try {
    const key = createPublicKey(config.product.keys[d.reviewer]);
    return (
      key.asymmetricKeyType === 'ed25519' &&
      verify(null, Buffer.from(d.challenge), key, Buffer.from(signature, 'base64'))
    );
  } catch {
    return false;
  }
};
export function acceptProof(root, config, id, challenge, signature) {
  const record = evidence(root, id);
  if (record && (record.scope.gaps.length || record.results.some((r) => r.outcome !== 'passed')))
    throw Error('Complete the automated obligations before accepting this candidate.');
  const decision = record?.decisions.find((d) => d.challenge === challenge);
  if (!decision || !signed(config, decision, signature))
    throw Error(
      'Use the assigned reviewer’s Ed25519 signature over the current challenge from code-kit epic.',
    );
  decision.signature = signature;
  decision.at = new Date().toISOString();
  record.updated = decision.at;
  if (validationView(record).action === 'merge') record.firstComplete ??= decision.at;
  save(root, record);
  return decision.reviewer;
}

export function validationView(record) {
  const {
    id,
    scope,
    results,
    decisions,
    runs,
    started,
    firstComplete,
    reused,
    base,
    candidate,
    tips,
  } = record;
  const pending = decisions.filter((d) => !d.signature);
  const problems = results.filter((r) => r.outcome !== 'passed');
  const obligations = scope.obligations.map((o) => {
    const bound = results.filter((r) => r.check === o.check);
    const passed = o.check
      ? bound.length > 0 && bound.every((r) => r.outcome === 'passed')
      : decisions.some((d) => d.proofs.includes(o.proof) && d.signature);
    return { ...o, passed: Boolean(passed) };
  });
  const total = obligations.length;
  const passed = obligations.filter((o) => o.passed).length;
  const action = scope.gaps.length
    ? 'bind'
    : problems.length
      ? problems.some((r) => ['failed', 'incomplete', 'missing', 'stale'].includes(r.outcome))
        ? 'fix'
        : 'validate'
      : pending.length
        ? 'review'
        : passed === total && total
          ? 'merge'
          : 'bind';
  const reason =
    (scope.gaps.length ? scope.gaps.join(' ') : null) ??
    (problems.length
      ? problems[0].check +
        ' ' +
        problems[0].outcome +
        '. Run code-kit queue validate after correcting it.'
      : pending.length
        ? 'Request acceptance from ' + pending.map((d) => d.reviewer).join(', ') + '.'
        : 'Integrated evidence complete. Recheck inputs at merge.');
  return {
    id,
    base,
    candidate,
    tips,
    action,
    reason,
    features: scope.features,
    scenarios: unique(obligations.map((o) => o.id)),
    drift: scope.drift,
    removed: scope.removed,
    unmapped: scope.unmapped,
    dependencies: scope.dependencies,
    gaps: scope.gaps,
    obligations,
    results,
    decisions,
    checks: scope.checks,
    coverage: { total, passed, outstanding: total - passed },
    metrics: {
      executions: runs.length,
      reused,
      executionMs: runs.reduce((n, r) => n + (r.durationMs ?? 0), 0),
      elapsedMs: Date.parse(record.updated) - Date.parse(started),
      firstCompleteMs: firstComplete ? Date.parse(firstComplete) - Date.parse(started) : null,
    },
  };
}

export function validateEpic({ root, dir, config, base, group, ids, members, paths }) {
  const head = revision(dir, 'HEAD');
  const candidate = revision(dir, 'HEAD^{tree}');
  const clean = () =>
    head === revision(dir, 'HEAD') &&
    !execFileSync('git', ['-C', dir, 'diff', '--name-only', '-z', 'HEAD', '--']).length;
  const tips = group
    .map(({ branch, commit }) => ({ branch, commit }))
    .sort((a, b) => a.branch.localeCompare(b.branch));
  const [id] = ids;
  const prior = freshCheckout(root, base, { prefix: 'code-kit-impact-', installsFrom: null });
  let scope;
  try {
    const model = productModel(dir, config);
    const previous = { root: prior.dir, model: productModel(prior.dir, config) };
    scope = impact(dir, config, model, { paths, stories: members, previous });
    for (const s of members) {
      const after = model.stories.find((a) => a.id === s.id);
      if (
        !after ||
        after.epic !== s.epic ||
        after.lane !== s.lane ||
        after.status === 'dropped' ||
        digest(after.scenarios) !== digest(s.scenarios) ||
        after.fixes !== s.fixes ||
        after.regression !== s.regression
      )
        scope.gaps.push(
          'Plan changes to ' + s.id + ' separately on the protected base before implementation.',
        );
    }
  } finally {
    prior.remove();
  }
  if (!scope.obligations.length) scope.gaps.push('Define at least one acceptance obligation.');
  const tasks = tasksFor(config, scope, paths, dir);
  const previous = evidence(root, id);
  const now = () => new Date().toISOString();
  const started = previous?.started ?? now();
  const policy = digest([
    config.product,
    config.checks,
    config.regression,
    process.version,
    process.platform,
    process.arch,
  ]);
  const plan = digest([
    id,
    base,
    candidate,
    tips,
    policy,
    scope.obligations,
    scope.drift,
    scope.removed,
  ]);
  const record = {
    id,
    base,
    candidate,
    tips,
    policy,
    plan,
    scope,
    started,
    updated: now(),
    firstComplete: previous?.firstComplete ?? null,
    runs: previous?.runs ?? [],
    reused: previous?.reused ?? 0,
    results: [],
    decisions: [],
  };
  const decisions = new Map();
  for (const o of scope.obligations)
    if (o.reviewer) {
      if (!decisions.has(o.reviewer)) decisions.set(o.reviewer, new Set());
      decisions.get(o.reviewer).add(o.proof);
    }
  const reviewer = config.product.reviewer;
  if (reviewer && !decisions.has(reviewer)) decisions.set(reviewer, new Set());
  if (scope.drift.length && !reviewer)
    scope.gaps.push(
      'Assign product.reviewer on the base to approve changes to ' + scope.drift.join(', ') + '.',
    );
  const environments = scope.gaps.length ? [] : tasks.map((t) => inputs(t.check, t.cwd));
  for (const [reviewer, proofs] of decisions) {
    const challenge = digest([
      'code-kit epic acceptance v1',
      plan,
      environments,
      reviewer,
      [...proofs],
    ]);
    const past = previous?.decisions.find((d) => d.challenge === challenge);
    const decision = { reviewer, proofs: [...proofs], challenge };
    record.decisions.push(past && signed(config, decision, past.signature) ? past : decision);
  }
  for (const run of record.runs)
    if (run.outcome === 'running') {
      run.outcome = 'interrupted';
      run.ended = now();
    }
  record.results = tasks.map((t) => ({
    key: t.key,
    check: t.check.id,
    where: t.where,
    proofs: t.proofs,
    covers: t.covers,
    outcome: 'pending',
  }));
  const persist = () => {
    record.updated = now();
    save(root, record);
  };
  persist();
  if (scope.gaps.length) return validationView(record);
  for (const [i, t] of tasks.entries()) {
    const result = record.results[i];
    const environment = environments[i];
    const command = digest([t.command, t.check, t.where]);
    const fingerprint = digest([plan, command, environment]);
    const last = record.runs.findLast((r) => r.key === t.key);
    const reason =
      t.check.fresh ??
      (!environment
        ? 'No complete project fingerprint.'
        : !last
          ? 'First execution.'
          : last.base !== base
            ? 'Protected base changed.'
            : last.candidate !== candidate
              ? 'Candidate tree changed.'
              : last.environment !== environment
                ? 'Runtime inputs changed.'
                : last.fingerprint !== fingerprint
                  ? 'Policy, scope or selection changed.'
                  : last.outcome !== 'passed'
                    ? 'Prior result was ' + last.outcome + '.'
                    : null);
    if (!reason) {
      Object.assign(result, {
        outcome: 'passed',
        evidence: last.evidence,
        reason: 'Matching successful evidence.',
      });
      record.reused++;
      persist();
      continue;
    }
    const run = {
      ...result,
      id,
      stories: members.map((s) => s.id),
      criteria: scope.obligations
        .filter((o) => o.check === t.check.id)
        .map(({ id, owner, requirements, proof, stories }) => ({
          id,
          owner,
          requirements,
          proof,
          stories,
        })),
      tips,
      candidate,
      base,
      policy,
      environment,
      command,
      fingerprint,
      reason,
      started: now(),
      outcome: 'running',
      evidence: randomUUID(),
    };
    record.runs.push(run);
    Object.assign(result, { outcome: 'running', evidence: run.evidence, reason });
    persist();
    run.outcome = execute(t, t.cwd);
    if (!clean()) run.outcome = 'stale';
    run.ended = now();
    run.durationMs = Date.parse(run.ended) - Date.parse(run.started);
    result.outcome = run.outcome;
    persist();
  }
  for (const [i, t] of tasks.entries()) {
    const result = record.results[i];
    const run = record.runs.findLast((r) => r.evidence === result.evidence);
    if ((run.environment && inputs(t.check, t.cwd) !== run.environment) || !clean()) {
      run.outcome = result.outcome = 'stale';
      result.reason = 'Runtime inputs changed during validation.';
    }
  }
  if (validationView(record).action === 'merge') record.firstComplete ??= now();
  persist();
  return validationView(record);
}

// A read must never execute the project's mapper, fingerprint or test commands.
// For external models show the planned scenario links until validation records the resolved scope.
export function epicDecisions(root, config, stories, entries, base) {
  const views = [];
  const active = stories.filter((s) => s.epic && s.state !== 'dropped');
  const queued = entries.filter((e) => ['waiting', 'merging'].includes(e.state));
  const sha = revision(root, base);
  let model = null,
    problem = null;
  if (!config.product.map)
    try {
      model = productModel(root, config);
    } catch (e) {
      problem = e.message;
    }
  for (const id of unique(active.map((s) => s.epic))) {
    const members = active.filter((s) => s.epic === id);
    const tips = queued.filter((e) => members.some((s) => s.branch === e.branch));
    const missing = members.filter((s) => !tips.some((e) => e.branch === s.branch));
    if (!tips.length && members.every((s) => s.state === 'done')) continue;
    const record = evidence(root, id);
    const moved = tips.find(
      (t) =>
        !members.some((s) => s.branch === t.branch && s.ref && revision(root, s.ref) === t.commit),
    );
    const current =
      !moved &&
      record &&
      record.base === sha &&
      record.tips.length === tips.length &&
      tips.every((e) => record.tips.some((t) => t.branch === e.branch && t.commit === e.commit));
    const detail = current ? validationView(record) : null;
    const scope = model ? impact(root, config, model, { stories: members }) : null;
    const gap = problem ?? scope?.gaps[0];
    const scenarios =
      detail?.scenarios ??
      unique(scope?.obligations.map((o) => o.id) ?? members.flatMap((s) => s.scenarios));
    const features =
      (detail?.features ?? scope?.features)?.map((f) => f.id) ??
      unique(scenarios.map((s) => s.split('/')[0]));
    const action = moved
      ? 'review'
      : missing.length
        ? 'develop'
        : gap
          ? 'bind'
          : (detail?.action ?? 'validate');
    const reason = moved
      ? 'Review and requeue ' + moved.branch + ' at its current tip.'
      : missing.length
        ? 'Finish and review ' + missing.map((s) => s.id).join(', ') + '.'
        : (gap ??
          detail?.reason ??
          (record
            ? 'Inputs changed. Reassess the integrated candidate.'
            : 'Run code-kit queue validate on the reviewed group.'));
    const coverage = detail?.coverage ?? {
      total: scope?.obligations.length ?? null,
      passed: 0,
      outstanding: scope?.obligations.length ?? null,
    };
    views.push({
      id,
      features,
      scenarios,
      action,
      reason,
      coverage,
      obligations: detail?.obligations ?? scope?.obligations ?? [],
      checks: detail?.checks ?? scope?.checks ?? [],
      metrics: detail?.metrics ?? null,
    });
  }
  return views;
}
