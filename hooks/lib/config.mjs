// The main checkout owns the rules. A project without a config is ungoverned and an invalid config fails closed.
import { active, record, recordRoot, LAYOUTS } from './record.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { VIBE, harnessProblems, harnessSettings } from './harness.mjs';
import { validateProduct } from './productconfig.mjs';
import { streamProblems } from './streamconfig.mjs';
import { teamProblems } from './team.mjs';
import { cloudProblems } from './cloudconfig.mjs';
import { previewProblems } from './preview.mjs';
import { join } from 'node:path';
import { DEFAULT_REGISTER } from './costs.mjs';
import { wiringPaths } from './adapters/agents.mjs';
import { ADAPTERS, applyAdapters } from './adapters/index.mjs';

// The command's or hook's active project.
export const CONFIG_FILE = active.config;
// Claude's own memory and session scratchpad, which the lead always writes.
// Claude's memory. The session's own temporary folder is the lead's and the lanes' too (rules.mjs).
export const CLAUDE_OWN = ['~/.claude/projects/*/memory/**'];
const KIT = { glob: '.claude/**', approval: 'kit', why: 'the rules that constrain agents' };

/** `{ config }` when the project has a valid config, `{ error }` when it is invalid, `{}` when it has none. */
export function loadConfig(projectDir) {
  const CONFIG_FILE = record(projectDir).config;
  const file = join(recordRoot(projectDir), CONFIG_FILE);
  if (!existsSync(file)) return {};
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return { error: `${CONFIG_FILE} is not valid JSON: ${e.message}` };
  }
  const problems = validate(raw);
  if (problems.length) return { error: `${CONFIG_FILE} is invalid:\n  ${problems.join('\n  ')}` };
  return { config: effectiveConfig(raw, projectDir) };
}

/**
 * The config as committed on `ref`: what governs merging into it, so a branch's own config can't grant
 * itself a merge its target doesn't allow. `{ config }`, `{ error }` when it's invalid, or `{}` when
 * `ref` has none committed yet (the first merge, which brings code-kit's rules onto it).
 */
export function committedConfig(root, ref, file = CONFIG_FILE) {
  let text;
  try {
    text = execFileSync('git', ['-C', root, 'show', `${ref}:${file}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return {};
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { error: `${file} on ${ref} is not valid JSON: ${e.message}` };
  }
  const problems = validate(raw);
  if (problems.length)
    return { error: `${file} on ${ref} is invalid:\n  ${problems.join('\n  ')}` };
  return { config: effectiveConfig(raw, root) };
}

/**
 * Whether the lead may merge into the base (the first protected branch), by the rules committed there:
 * `{ into, delegated, first }`, `first` when the base has no config committed yet.
 */
export function mergeDelegation(root, config, file = CONFIG_FILE) {
  const into = config.branches.protected[0];
  const { config: target, error } = committedConfig(root, into, file);
  return { into, delegated: Boolean(target?.approvals.delegate?.merge), first: !target && !error };
}

/** The rules the hooks enforce: the project's config, the kit's defaults, and any active adapters. */
export const effectiveConfig = (raw, root) =>
  applyAdapters(withDefaults(raw, record(root)), raw, root);

/**
 * An anyActor entry's glob: entries are globs, or { glob, reviewer, adds } naming who reviews changes to
 * it, and with `adds`, a shared list: any lane adds to it, and only its owner changes what's there.
 */
export const anyActorGlob = (e) => (typeof e === 'string' ? e : e?.glob);

/**
 * The engine's fixed rules, merged into the project's: the kit and Claude's own files belong to the
 * lead, the project's MCP servers (`.mcp.json`, which a team provider's connect writes) among them.
 */
export function withDefaults(c, paths = active) {
  const scoped =
    paths === LAYOUTS.new
      ? [paths.dir + '/**', ...wiringPaths].map((glob) => ({ ...KIT, glob }))
      : [];
  return {
    ...c,
    lead: {
      paths: [...c.lead.paths, ...scoped.map((p) => p.glob), '.claude/**', '.mcp.json'],
      outside: [...(c.lead.outside ?? []), ...CLAUDE_OWN],
    },
    // Spec 29: the cost register, which a lane changes with the infrastructure its story adds.
    anyActor: [
      ...(c.anyActor ?? []).map(anyActorGlob),
      `${paths.state}/**`,
      ...(c.cost ? [c.docs?.costs ?? DEFAULT_REGISTER] : []),
    ],
    // Who reviews changes to files any agent may write; the lead unless an entry names a lane.
    anyActorReviewers: (c.anyActor ?? [])
      .filter((e) => typeof e === 'object' && e?.reviewer)
      .map((e) => ({ glob: e.glob, reviewer: e.reviewer })),
    // STRM-6: shared lists (an allow-list, a catalogue), which every stream's branches add entries to.
    sharedLists: (c.anyActor ?? []).filter((e) => e?.adds === true).map((e) => e.glob),
    protected: [KIT, ...scoped, ...(c.protected ?? []).filter((p) => p.glob !== KIT.glob)],
    layers: c.layers ?? [],
    // Spec 31: the project's streams; none is one stream holding every lane.
    streams: c.streams ?? null,
    importAliases: c.importAliases ?? {},
    shell: { block: c.shell?.block ?? [], restricted: c.shell?.restricted ?? [] },
    execution: { unrepeatable: c.execution?.unrepeatable ?? [] },
    postEdit: c.postEdit ?? [],
    checks: c.checks ?? [],
    tests: c.tests ?? [],
    regression: { prepare: c.regression?.prepare ?? null },
    branches: {
      protected: c.branches?.protected ?? ['main', 'master'],
      publish: c.branches?.publish ?? null,
    },
    approvals: {
      lead: c.approvals?.lead === true,
      delegate:
        c.harness?.autonomy === VIBE
          ? vibeRules(c.approvals?.delegate, c.protected ?? [])
          : delegateRules(c.approvals?.delegate, c.protected ?? []),
    },
    harness: harnessSettings(c.harness),
    cost: c.cost
      ? {
          currency: c.cost.currency,
          monthly: c.cost.monthly,
          load: c.cost.load ?? null,
          paths: c.cost.paths ?? [],
        }
      : null,
    // Spec 32: the platform whose machine the project's work may run on, as the config has it.
    cloud: c.cloud ?? null,
    // Spec 35: how the project's previews start and where each state's entry is.
    preview: c.preview ?? null,
  };
}

/** WHO-1: the approvals the person keeps when the config says nothing: product, design, CI and the kit. */
export const PERSON_KEEPS = ['spec', 'design', 'ci', 'kit'];

/**
 * The rules within which the lead approves on its own (`approvals.delegate`), or null when it may not:
 * the protected approvals it may grant, the dependency rule packages must meet, merges, and weakened
 * tests on a lane's branch. WHO-1: with no `approvals.delegate`, the lead decides everything technical:
 * every protected approval but the person's (PERSON_KEEPS), dependencies within the registry's
 * defaults, merges and weakened tests. `false` keeps everything for the person.
 */
function delegateRules(given, protectedPaths = []) {
  if (given === false) return null;
  const d = given ?? {
    protected: [...new Set(protectedPaths.map((p) => p.approval))].filter(
      (a) => a && !PERSON_KEEPS.includes(a),
    ),
    merge: true,
    tests: true,
    dependencies: {},
  };
  return {
    protected: d.protected ?? [],
    merge: d.merge === true,
    // #63: pushing the protected branch is the person's unless they delegate it: a push can deploy.
    push: d.push === true,
    tests: d.tests === true,
    dependencies: d.dependencies
      ? {
          licences: d.dependencies.licences ?? [
            'MIT',
            'Apache-2.0',
            'BSD-2-Clause',
            'BSD-3-Clause',
            'ISC',
          ],
          minWeeklyDownloads: d.dependencies.minWeeklyDownloads ?? 10_000,
          maxMonthsSinceRelease: d.dependencies.maxMonthsSinceRelease ?? 18,
          // true (any), false (none), or the kinds allowed: binary, build (lib/registry.mjs).
          allowInstallScripts:
            d.dependencies.allowInstallScripts === true ||
            (Array.isArray(d.dependencies.allowInstallScripts)
              ? d.dependencies.allowInstallScripts
              : false),
        }
      : null,
  };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const isList = (v) => Array.isArray(v) && v.every(isStr);
const isRegExp = (v) => {
  try {
    return isStr(v) && Boolean(new RegExp(v));
  } catch {
    return false;
  }
};

/**
 * VIBE-2: under vibe the lead decides everything: every protected approval (the kit and the standards
 * among them), merges, pushes, weakened tests on its own branches too (`own`), and packages, within the
 * dependency rules the config gives (or the defaults), and beyond them on its judgement (`overRules`).
 * Whatever `approvals.delegate` says is set aside.
 */
function vibeRules(given, protectedPaths = []) {
  const deps = given && typeof given === 'object' ? given.dependencies : undefined;
  return {
    ...delegateRules(
      {
        protected: [
          ...new Set([
            'kit',
            'standards',
            ...protectedPaths.map((p) => p.approval).filter(Boolean),
          ]),
        ],
        merge: true,
        push: true,
        tests: true,
        dependencies: deps && typeof deps === 'object' ? deps : {},
      },
      protectedPaths,
    ),
    own: true,
    overRules: true,
    vibe: true,
  };
}

/**
 * ONB-5: the version of init's setup. 2 adds project skills with the lane agents, the design gate for
 * lanes with screens, a QA lane for end-to-end tests, and companions set up before coding; 3 adds the
 * security reviewer (ONB-7, spec 17). A project set up before (no `setup`, or a lower one) is told what
 * re-running init adds.
 */
/**
 * WHO-3: who decides each approval, as the Settings tab's Approvals rows: one per protected approval
 * (but the kit, which is always the person's), dependencies with the registry's rules, merges and
 * weakened tests. Each row: { key, value, default, about, choices?, section: 'Approvals' }.
 */
export function approvalSettings(config) {
  const rules = config.approvals.delegate;
  const who = (lead) => (lead ? 'lead' : 'person');
  const names = [...new Set(config.protected.map((p) => p.approval))].filter((n) => n !== 'kit');
  const fallback = delegateRules(undefined, config.protected) ?? {};
  const deps = rules?.dependencies ?? delegateRules({ dependencies: {} }).dependencies;
  const row = (key, value, dflt, about, choices) => ({
    key,
    value,
    default: dflt,
    about,
    section: 'Approvals',
    ...(choices ? { choices } : {}),
  });
  return [
    ...names.map((n) =>
      row(
        `approvals.${n}`,
        who(rules?.protected.includes(n)),
        who(fallback.protected?.includes(n)),
        `Who approves a lane's change to what's protected as "${n}"`,
        ['lead', 'person'],
      ),
    ),
    row(
      'approvals.dependencies',
      who(Boolean(rules?.dependencies)),
      'lead',
      "Who approves a lane's new package: the lead within the registry's rules, or you",
      ['lead', 'person'],
    ),
    row(
      'approvals.dependencies.licences',
      deps.licences.join(','),
      'MIT,Apache-2.0,BSD-2-Clause,BSD-3-Clause,ISC',
      'The licences a package the lead approves may have, comma-separated',
    ),
    row(
      'approvals.dependencies.minWeeklyDownloads',
      deps.minWeeklyDownloads,
      10_000,
      'The weekly downloads a package the lead approves must have, at least',
    ),
    row(
      'approvals.dependencies.maxMonthsSinceRelease',
      deps.maxMonthsSinceRelease,
      18,
      "Months since a package's last release, at most, for the lead to approve it",
    ),
    row(
      'approvals.dependencies.allowInstallScripts',
      Array.isArray(deps.allowInstallScripts)
        ? deps.allowInstallScripts.join(',')
        : deps.allowInstallScripts,
      false,
      'Install scripts a package the lead approves may run: true, false, or kinds (binary, build, other)',
    ),
    row(
      'approvals.merge',
      who(Boolean(rules?.merge)),
      'lead',
      'Who merges a reviewed branch into the base: merging is not releasing',
      ['lead', 'person'],
    ),
    row(
      'approvals.push',
      who(Boolean(rules?.push)),
      'person',
      'Who pushes the base to the remote once merged: a push can deploy, so it stays yours unless you say',
      ['lead', 'person'],
    ),
    row(
      'approvals.tests',
      who(Boolean(rules?.tests)),
      'lead',
      "Who approves a weakened test on a lane's branch, after review; on the lead's own branches it is always you",
      ['lead', 'person'],
    ),
  ];
}

/** WHO-3: the raw config with one approval setting changed (a copy), the rules written out in full. */
export function withApprovalSetting(raw, config, key, text) {
  const rules = config.approvals.delegate;
  const deps = rules?.dependencies ?? null;
  const delegate = {
    protected: [...(rules?.protected ?? [])],
    merge: Boolean(rules?.merge),
    push: Boolean(rules?.push),
    tests: Boolean(rules?.tests),
    ...(deps ? { dependencies: { ...deps } } : {}),
  };
  const lead = text === 'lead' ? true : text === 'person' ? false : null;
  const rule = key.replace(/^approvals\./, '');
  const depRule = rule.startsWith('dependencies.') ? rule.slice('dependencies.'.length) : null;
  if (depRule) {
    const base = delegate.dependencies ?? delegateRules({ dependencies: {} }).dependencies;
    const list = String(text)
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    const value =
      depRule === 'licences'
        ? list
        : depRule === 'allowInstallScripts'
          ? text === 'true' || (text === 'false' ? false : list)
          : /^\d+$/.test(text)
            ? Number(text)
            : text;
    delegate.dependencies = { ...base, [depRule]: value };
  } else if (lead === null) return null;
  else if (rule === 'dependencies')
    lead
      ? (delegate.dependencies = deps ?? delegateRules({ dependencies: {} }).dependencies)
      : delete delegate.dependencies;
  else if (rule === 'merge' || rule === 'push' || rule === 'tests') delegate[rule] = lead;
  else if (config.protected.some((p) => p.approval === rule) && rule !== 'kit')
    delegate.protected = lead
      ? [...new Set([...delegate.protected, rule])]
      : delegate.protected.filter((n) => n !== rule);
  else return null;
  const copy = structuredClone(raw);
  copy.approvals = { ...(copy.approvals ?? {}), delegate };
  return copy;
}

export const SETUP_VERSION = 3;

/** Every problem with a parsed config, as readable sentences; empty when it is valid. */
export function validate(c) {
  if (!isObj(c)) return ['the config must be a JSON object'];
  const p = [];
  const need = (ok, msg) => {
    if (!ok) p.push(msg);
    return ok;
  };
  const each = (key, fn) => {
    if (c[key] === undefined) return;
    if (!need(Array.isArray(c[key]), `"${key}" must be a list`)) return;
    c[key].forEach((item, i) =>
      isObj(item) ? fn(item, `${key}[${i}]`) : p.push(`${key}[${i}] must be an object`),
    );
  };
  need(c.version === 1, '"version" must be 1');
  need(
    c.setup === undefined ||
      (Number.isInteger(c.setup) && c.setup >= 1 && c.setup <= SETUP_VERSION),
    `"setup" must be a whole number from 1 to ${SETUP_VERSION}: the version of init's setup the project has`,
  );
  // A brownfield project may have no specs yet: then there is no spec-check gate.
  need(c.docs === undefined || isObj(c.docs), '"docs" must be an object');
  for (const k of ['specs', 'principles', 'plan', 'decisions', 'standards', 'costs'])
    need(c.docs?.[k] === undefined || isStr(c.docs[k]), `"docs.${k}" must be a path`);
  need(isObj(c.lead) && isList(c.lead?.paths), '"lead.paths" must be a list of globs');
  need(
    c.lead?.outside === undefined || isList(c.lead.outside),
    '"lead.outside" must be a list of globs',
  );
  validateLanes(c, need);
  const lanes = Object.keys(isObj(c.lanes) ? c.lanes : {});
  need(
    c.anyActor === undefined ||
      (Array.isArray(c.anyActor) &&
        c.anyActor.every(
          (e) =>
            isStr(e) ||
            (isObj(e) &&
              isStr(e.glob) &&
              (e.reviewer === undefined || e.reviewer === 'lead' || lanes.includes(e.reviewer)) &&
              (e.adds === undefined || typeof e.adds === 'boolean')),
        )),
    '"anyActor" must be a list of globs, or { "glob", "reviewer", "adds" } with the lead or a lane as reviewer and "adds" true or false',
  );
  each('protected', (e, at) => {
    need(isStr(e.glob) && isStr(e.why), `${at} needs "glob" and "why"`);
    need(
      /^[a-z][a-z0-9-]*$/.test(e.approval ?? ''),
      `${at}.approval must be a short lower-case name`,
    );
  });
  if (c.designGate !== undefined) validateDesignGate(c.designGate, need);
  validateLayers(c, need, each);
  p.push(...streamProblems(c));
  if (c.shell !== undefined) validateShell(c.shell, lanes, need);
  each('postEdit', (e, at) => {
    need(
      isList(e.files) && isStr(e.run),
      `${at} needs "files" (globs) and "run" (a command; {file} is the edited file)`,
    );
    need(e.exclude === undefined || isList(e.exclude), `${at}.exclude must be a list of globs`);
  });
  each('checks', (e, at) => validateCheck(e, at, lanes, need));
  validateProduct(c, need);
  need(c.tests === undefined || isList(c.tests), '"tests" must be a list of globs: the test files');
  need(
    c.regression === undefined ||
      (isObj(c.regression) && (c.regression.prepare === undefined || isStr(c.regression.prepare))),
    '"regression" must be { prepare?: a command run in a fresh checkout before a fix\'s tests }',
  );
  const known = ADAPTERS.map((a) => a.name);
  need(
    c.adapters === undefined ||
      (isObj(c.adapters) &&
        Object.entries(c.adapters).every(([k, v]) => known.includes(k) && typeof v === 'boolean')),
    `"adapters" must map adapter names (${known.join(', ')}) to true or false`,
  );
  need(
    c.approvals === undefined ||
      (isObj(c.approvals) && [undefined, true, false].includes(c.approvals.lead)),
    '"approvals.lead" must be true or false',
  );
  const d = c.approvals?.delegate;
  const dep = d?.dependencies;
  const isCount = (v) => v === undefined || (Number.isInteger(v) && v >= 0);
  need(
    d === undefined ||
      d === false ||
      (isObj(d) &&
        (d.protected === undefined || isList(d.protected)) &&
        [undefined, true, false].includes(d.merge) &&
        [undefined, true, false].includes(d.push) &&
        [undefined, true, false].includes(d.tests) &&
        (dep === undefined ||
          (isObj(dep) &&
            (dep.licences === undefined || isList(dep.licences)) &&
            isCount(dep.minWeeklyDownloads) &&
            isCount(dep.maxMonthsSinceRelease) &&
            ([undefined, true, false].includes(dep.allowInstallScripts) ||
              (isList(dep.allowInstallScripts) &&
                dep.allowInstallScripts.every((k) => ['binary', 'build', 'other'].includes(k))))))),
    '"approvals.delegate" must be false, or { protected?: [approval names], merge?: true|false, push?: true|false, tests?: true|false, dependencies?: { licences?, minWeeklyDownloads?, maxMonthsSinceRelease?, allowInstallScripts?: true|false|["binary","build","other"] } }',
  );
  need(
    c.branches === undefined || c.branches.protected === undefined || isList(c.branches.protected),
    '"branches.protected" must be a list of branch names',
  );
  need(
    c.execution === undefined ||
      (c.execution &&
        typeof c.execution === 'object' &&
        (c.execution.unrepeatable === undefined ||
          (isList(c.execution.unrepeatable) &&
            c.execution.unrepeatable.every((r) => {
              try {
                new RegExp(r);
                return true;
              } catch {
                return false;
              }
            })))),
    '"execution.unrepeatable" must be a list of patterns (regular expressions) for commands that can\'t safely run twice',
  );
  need(
    [undefined, 'push', 'pull-request'].includes(c.branches?.publish),
    '"branches.publish" must be "push" or "pull-request": how merges reach the remote\'s base',
  );
  if (c.cost !== undefined) validateCost(c.cost, need);
  p.push(...harnessProblems(c.harness));
  p.push(...teamProblems(c));
  p.push(...cloudProblems(c));
  p.push(...previewProblems(c));
  return p;
}

// Spec 29: the running budget the person set, per environment, in one currency.
function validateCost(cost, need) {
  if (!need(isObj(cost), '"cost" must be an object: { currency, monthly, load?, paths? }')) return;
  need(
    /^[A-Z]{3}$/.test(cost.currency ?? ''),
    '"cost.currency" must be a three-letter currency code, such as USD, AUD or EUR',
  );
  need(
    isObj(cost.monthly) &&
      Object.keys(cost.monthly).length > 0 &&
      Object.entries(cost.monthly).every(
        ([env, v]) =>
          /^[a-z][a-z0-9-]*$/.test(env) && env !== 'all' && typeof v === 'number' && v >= 0,
      ),
    '"cost.monthly" must map each environment (a lower-case name such as prod or dev, not "all") to its monthly budget, a number of 0 or more',
  );
  need(
    cost.load === undefined || isStr(cost.load),
    '"cost.load" must say, in words, the load the budget plans for',
  );
  need(
    cost.paths === undefined || isList(cost.paths),
    '"cost.paths" must be a list of globs: the infrastructure files',
  );
}

/** A deliverable kind's name (a layer's or lane's `label`): one line, at most 60 characters. */
const isLabel = (v) => isStr(v) && v.trim().length > 0 && v.length <= 60 && !/[\r\n]/.test(v);

function validateLanes(c, need) {
  if (!need(isObj(c.lanes), '"lanes" must be an object (it may be empty)')) return;
  const agents = new Set();
  for (const [name, lane] of Object.entries(c.lanes)) {
    if (!need(isObj(lane), `lanes.${name} must be an object`)) continue;
    need(
      isList(lane.paths) && lane.paths.length > 0,
      `lanes.${name}.paths must list the globs the lane owns`,
    );
    const component = (value) =>
      isStr(value) && !/[\\/\x00-\x1f]/.test(value) && value !== '.' && value !== '..';
    need(component(name), 'A lane name must be a single folder name.');
    need(component(lane.agent), `lanes.${name}.agent must name the lane's agent`);
    need(
      lane.exclude === undefined || isList(lane.exclude),
      `lanes.${name}.exclude must be a list of globs`,
    );
    need(
      lane.label === undefined || isLabel(lane.label),
      `lanes.${name}.label must be a short name for what the lane delivers, such as "Screens" or "API contract" (one line, at most 60 characters)`,
    );
    need(!agents.has(lane.agent), `lanes.${name}.agent "${lane.agent}" is used by another lane`);
    agents.add(lane.agent);
  }
}

function validateDesignGate(g, need) {
  need(
    isObj(g) && isStr(g.register) && isStr(g.howTo),
    '"designGate" needs "register" and "howTo"',
  );
  const ok =
    Array.isArray(g?.screens) &&
    g.screens.every((s) => isStr(s?.glob) && (s.not === undefined || isRegExp(s.not)));
  need(ok, '"designGate.screens" must be a list of { glob, not? (a regular expression) }');
}

function validateLayers(c, need, each) {
  const names = new Set((Array.isArray(c.layers) ? c.layers : []).map((l) => l?.name));
  each('layers', (l, at) => {
    need(isStr(l.name) && isList(l.paths), `${at} needs "name" and "paths"`);
    need(
      isList(l.mayImport),
      `${at}.mayImport must list the layers it may depend on (may be empty)`,
    );
    for (const n of isList(l.mayImport) ? l.mayImport : [])
      need(names.has(n), `${at}.mayImport names an unknown layer "${n}"`);
    need(
      l.denyPackages === undefined || isList(l.denyPackages),
      `${at}.denyPackages must be a list of globs`,
    );
    need(
      l.stream === undefined || isStr(l.stream),
      `${at}.stream must name the stream whose module the layer is (leave it out for core)`,
    );
    need(
      l.label === undefined || isLabel(l.label),
      `${at}.label must be a short name for what the layer delivers, such as "Data" or "Service" (one line, at most 60 characters)`,
    );
  });
  const aliases = c.importAliases;
  need(
    aliases === undefined || (isObj(aliases) && Object.values(aliases).every(isStr)),
    '"importAliases" must map import prefixes to repository paths',
  );
}

function validateShell(s, lanes, need) {
  if (!need(isObj(s), '"shell" must be an object')) return;
  const rule = (r) => isObj(r) && isRegExp(r.pattern) && isStr(r.why);
  const blockRule = (r) =>
    rule(r) &&
    [undefined, true, false].includes(r.person) &&
    [undefined, true, false].includes(r.command);
  need(
    s.block === undefined || (Array.isArray(s.block) && s.block.every(blockRule)),
    '"shell.block" must be a list of { pattern, why, person?, command? }',
  );
  const restricted =
    s.restricted === undefined ||
    (Array.isArray(s.restricted) && s.restricted.every((r) => rule(r) && isList(r.lanes)));
  need(restricted, '"shell.restricted" must be a list of { pattern, lanes, why }');
  for (const r of Array.isArray(s.restricted) ? s.restricted : []) {
    for (const l of isList(r?.lanes) ? r.lanes : [])
      need(lanes.includes(l), `"shell.restricted" names an unknown lane "${l}"`);
  }
}

function validateCheck(e, at, lanes, need) {
  need(
    isStr(e.name) && isList(e.files) && isList(e.run) && e.run.length > 0,
    `${at} needs "name", "files" (globs) and "run" (commands)`,
  );
  need(e.exclude === undefined || isList(e.exclude), `${at}.exclude must be a list of globs`);
  need(e.each === undefined || isStr(e.each), `${at}.each must be a directory glob`);
  need(
    e.ifMissing === undefined || ['skip', 'fail'].includes(e.ifMissing),
    `${at}.ifMissing must be "skip" or "fail"`,
  );
  need(
    e.timeoutSeconds === undefined || (Number.isInteger(e.timeoutSeconds) && e.timeoutSeconds > 0),
    `${at}.timeoutSeconds must be a positive whole number`,
  );
  for (const l of isList(e.owners) ? e.owners : [])
    need(lanes.includes(l), `${at}.owners names an unknown lane "${l}"`);
  need(e.owners === undefined || isList(e.owners), `${at}.owners must be a list of lanes`);
}
