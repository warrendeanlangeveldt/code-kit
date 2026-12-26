// Product identity outlives the plan. Only project-owned mappings understand external formats.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { allRequirements, readStories, storyBranch } from './plan.mjs';
import { importsOf, languageOf } from './layers.mjs';
import { resolveIn, laneOfFile, namedFiles } from './storymap.mjs';
import { matchesAny } from './glob.mjs';
import { identifier, many, word } from './productconfig.mjs';

const unique = (items) => [...new Set(items)];
const need = (ok, message) => {
  if (!ok) throw Error(message);
};
const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
export function changedPaths(root, base) {
  const [from] = git(root, 'merge-base', base, 'HEAD');
  return unique([
    ...git(root, 'diff', '--no-renames', '--name-only', '-z', from.trim(), '--'),
    ...git(root, 'ls-files', '--others', '--exclude-standard', '-z'),
  ]);
}
function records(root, policy) {
  if (policy.map) {
    const r = spawnSync(policy.map, {
      cwd: root,
      shell: true,
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 32 * 1024 * 1024,
    });
    need(r.status === 0, 'The product mapping failed. Run product.map in the project and fix it.');
    try {
      return [JSON.parse(r.stdout)].flat();
    } catch {
      throw Error('Emit JSON records from product.map.');
    }
  }
  return policy.sources.flatMap((file) => {
    const path = join(root, file);
    need(
      !relative(realpathSync(root), realpathSync(path)).startsWith('..') &&
        lstatSync(path).isFile(),
      file + ' must be a project file.',
    );
    try {
      return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      throw Error('Read ' + file + ' as JSON. Check the manifest syntax.');
    }
  });
}
export function productModel(root, config) {
  const definitions = records(root, config.product);
  const nodes = new Map(),
    criteria = new Map();
  const owners = new Set([
    'lead',
    ...Object.keys(config.lanes),
    ...Object.keys(config.streams ?? {}),
  ]);
  function add(record, type, links, owner, parent = null) {
    const id = record?.id;
    need(identifier(id) && !nodes.has(id), 'Use a unique product ID. Check ' + id + '.');
    need(owners.has(owner), id + ' needs an owner from the project lanes or streams.');
    need(many(record.files ?? [], word), id + ' needs distinct file globs.');
    need(many(links), id + ' has invalid dependency IDs.');
    const node = { id, type, owner, parent, files: record.files ?? [], links, record };
    nodes.set(id, node);
    if (type === 'feature' || record.kind === 'contract' || record.guarantees !== undefined) {
      const cases = type === 'feature' ? record.scenarios : record.guarantees;
      need(Array.isArray(cases) && cases.length, id + ' needs observable scenarios or guarantees.');
      for (const item of cases) {
        const key = id + '/' + item?.id;
        need(
          identifier(item?.id) &&
            !criteria.has(key) &&
            word(item.expect) &&
            many(item.proof) &&
            item.proof.length,
          key + ' needs a unique ID, an expectation and proof IDs.',
        );
        criteria.set(key, {
          id: key,
          subject: id,
          owner,
          expect: item.expect,
          proof: item.proof,
          requirements: record.requirements ?? [],
        });
      }
    }
  }
  for (const d of definitions) {
    const type = d?.dsl?.type;
    need(
      d?.dsl?.version === 1 && ['module', 'feature'].includes(type),
      'Use feature or module DSL version 1.',
    );
    if (type === 'module') {
      add(d, type, d.uses ?? [], d.owner);
      need(Array.isArray(d.provides), d.id + ' needs a provides list.');
      for (const item of d.provides) {
        need(identifier(item?.kind), d.id + ' needs a kind for each provided surface.');
        if (item.kind === 'contract')
          need(
            /@[1-9]\d*$/.test(item.id),
            'Pin the contract version in ' + item.id + ' with @ followed by a positive integer.',
          );
        add(item, 'surface', item.uses ?? [], d.owner, d.id);
      }
    } else {
      need(
        word(d.outcome) && many(d.requirements, word) && d.requirements.length,
        d.id + ' needs an outcome and requirements.',
      );
      need(
        ['approved', 'proposed', 'unreviewed'].includes(d.status),
        d.id + ' needs status approved, proposed or unreviewed.',
      );
      need(
        many(d.depends_on ?? []) && many(d.through ?? []),
        d.id + ' needs lists of dependencies and surfaces.',
      );
      add(
        d,
        type,
        [
          ...(d.depends_on ?? []),
          ...(d.through ?? []),
          ...(d.module === undefined ? [] : [d.module]),
        ],
        d.owner,
      );
    }
  }
  const features = definitions.filter((d) => d.dsl.type === 'feature');
  need(features.length, 'Define at least one feature.');
  const requirements = allRequirements(root, config.docs.specs, config.docs.plan, features);
  const active = new Set(requirements.filter((r) => !r.removed).map((r) => r.id));
  for (const f of features)
    for (const id of f.requirements)
      need(
        active.has(id),
        f.id + ' names missing or removed requirement ' + id + '. Restore it in the specs.',
      );
  for (const n of nodes.values()) {
    for (const link of n.links) {
      const type =
        link === n.record.module
          ? 'module'
          : n.record.depends_on?.includes(link)
            ? 'feature'
            : 'surface';
      need(
        nodes.get(link)?.type === type && link !== n.id,
        n.id + ' names an invalid ' + type + ' dependency ' + link + '.',
      );
    }
    if (n.parent) n.links = unique([...n.links, ...nodes.get(n.parent).links]);
  }
  const stories = readStories(root, config.docs.plan);
  const ids = new Set();
  for (const s of stories) {
    need(!ids.has(s.id), 'Duplicate story ' + s.id + '.');
    ids.add(s.id);
    if (s.epic === undefined || s.status === 'dropped') continue;
    need(
      s.lane === 'lead' || Object.hasOwn(config.lanes, s.lane),
      s.id + ' needs a configured lane for delivery.',
    );
    need(
      identifier(s.epic) && many(s.scenarios, word) && s.scenarios.length,
      s.id + ' needs an Epic and distinct Scenarios links.',
    );
    for (const key of s.scenarios) {
      const c = criteria.get(key);
      need(
        c && nodes.get(c.subject).type === 'feature',
        s.id + ' needs a known feature/scenario. Check ' + key + '.',
      );
      need(
        c.requirements.some((id) => s.requirements.includes(id)),
        s.id + ' must cite a requirement of ' + key + '.',
      );
    }
  }
  return { definitions, nodes, criteria, features, stories };
}

// Walk the same imports as the code map, at file granularity. An unreadable file
// cannot narrow the set of obligations. A project can add richer edges via its map.
function importers(root, config, paths) {
  const files = new Set(git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'));
  const reverse = new Map();
  const affected = new Map(paths.map((file) => [file, [file]]));
  for (const file of files) {
    if (!languageOf(file)) continue;
    let source;
    try {
      if (!lstatSync(join(root, file)).isFile()) continue;
      source = readFileSync(join(root, file), 'utf8');
    } catch {
      continue;
    }
    for (const spec of importsOf(source, file)) {
      const target = resolveIn(spec, file, config.importAliases, files);
      if (!target) continue;
      if (!reverse.has(target)) reverse.set(target, new Set());
      reverse.get(target).add(file);
    }
  }
  for (const [file, path] of affected)
    for (const target of reverse.get(file) ?? [])
      if (!affected.has(target)) affected.set(target, [...path, target]);
  return affected;
}
function impacts(root, config, model, paths, seed) {
  const affected = new Set(seed);
  const unmapped = new Set(paths);
  const routes = new Map();
  const touch = (id, path) => {
    affected.add(id);
    const current = routes.get(id);
    if (!current || path.length < current.length) routes.set(id, path);
  };
  if (paths.length) {
    const history = namedFiles(root);
    for (const [file, path] of importers(root, config, paths)) {
      for (const n of model.nodes.values())
        if (matchesAny(file, n.files)) {
          touch(n.id, [...path, n.id]);
          unmapped.delete(file);
        }
      for (const story of model.stories) {
        if (!history[story.id]?.has(file) && !matchesAny(file, story.files)) continue;
        for (const feature of model.features) {
          const req = feature.requirements.find((id) => story.requirements.includes(id));
          if (req) touch(feature.id, [...path, story.id, req, feature.id]);
        }
      }
    }
  }
  // Reverse closure first. Pulling upstream obligations in first would cause
  // every caller of a shared API to be selected for an edit private to one client.
  for (const id of affected)
    for (const n of model.nodes.values())
      if (n.links.includes(id) || n.parent === id) touch(n.id, [...(routes.get(id) ?? [id]), n.id]);
  return { affected, unmapped: [...unmapped], routes };
}
export function impact(
  root,
  config,
  model,
  { paths = [], stories = [], previous = null, all = false } = {},
) {
  const scoped = stories.filter((s) => s.status !== 'dropped');
  const seed = unique(scoped.flatMap((s) => (s.scenarios ?? []).map((k) => k.split('/')[0])));
  const drift = [];
  if (previous)
    for (const id of unique([...model.nodes.keys(), ...previous.model.nodes.keys()])) {
      if (
        JSON.stringify(model.nodes.get(id)?.record) !==
        JSON.stringify(previous.model.nodes.get(id)?.record)
      )
        drift.push(id);
    }
  const old = previous
    ? impacts(previous.root, config, previous.model, paths, [...seed, ...drift])
    : null;
  const { affected, unmapped, routes } = impacts(root, config, model, paths, [
    ...seed,
    ...drift,
    ...(old?.affected ?? []),
  ]);
  const unknown = unique([...unmapped, ...(old?.unmapped ?? [])]);
  if (all || unknown.length || !affected.size || !model.features.some((f) => affected.has(f.id)))
    for (const n of model.nodes.values()) affected.add(n.id);
  for (const id of affected)
    for (const link of model.nodes.get(id)?.links ?? []) affected.add(link);
  const features = model.features
    .filter((f) => affected.has(f.id))
    .map((f) => ({ ...f, path: routes.get(f.id) ?? old?.routes.get(f.id) ?? [f.id] }));
  const checks = config.checks;
  const obligations = [];
  for (const c of model.criteria.values())
    if (affected.has(c.subject)) {
      const direct = model.stories
        .filter((s) => s.status !== 'dropped' && s.scenarios?.includes(c.id))
        .map((s) => s.id);
      for (const proof of c.proof) {
        const binding = checks.find((k) => k.phase === 'epic' && k.proofs?.includes(proof));
        const reviewer = Object.hasOwn(config.product.manual ?? {}, proof)
          ? config.product.manual[proof]
          : null;
        obligations.push({
          ...c,
          proof,
          check: binding?.id ?? null,
          reviewer,
          stories: unique([...direct, ...scoped.map((s) => s.id)]),
        });
      }
    }
  const gaps = unique([
    ...features
      .filter((f) => f.status !== 'approved')
      .map((f) => 'Review ' + f.id + ' (' + f.status + ').'),
    ...obligations
      .filter((o) => !o.check && !o.reviewer)
      .map((o) => 'Bind ' + o.proof + ' for ' + o.id + '.'),
  ]);
  const plannedFiles = unique([
    ...paths,
    ...scoped.flatMap((s) => s.files),
    ...features.flatMap((f) => f.files ?? []),
  ]);
  const applicable = checks.filter(
    (k) =>
      k.proofs?.some((id) => obligations.some((o) => o.proof === id)) ||
      unknown.length ||
      all ||
      plannedFiles.some((f) => matchesAny(f, k.files) && !matchesAny(f, k.exclude)),
  );
  return {
    mode: config.product.mode,
    features,
    paths,
    owners: paths.map((file) => ({ file, lane: laneOfFile(file, config) })),
    dependencies: [...affected],
    unmapped: unknown,
    drift,
    removed: previous
      ? [...previous.model.criteria.keys()].filter((k) => !model.criteria.has(k))
      : [],
    proposals: features.map((f) => ({
      feature: f.id,
      owner: f.owner,
      outcome: f.outcome,
      requires: f.depends_on ?? [],
      scenarios: f.scenarios.map((s) => f.id + '/' + s.id),
      stories: model.stories
        .filter((s) => s.scenarios?.some((id) => id.startsWith(f.id + '/')))
        .map((s) => ({ id: s.id, branch: storyBranch(s), epic: s.epic })),
    })),
    obligations,
    gaps,
    checks: applicable.map((k) => ({
      id: k.id ?? k.name,
      phase: k.phase ?? 'immediate',
      proofs: k.proofs ?? [],
    })),
  };
}

/** MODEL-4: each story's requirements that no feature contract names, { story, requirements }. */
export function uncontracted(model, stories) {
  const named = new Set(model.features.flatMap((f) => f.requirements));
  return stories
    .map((s) => ({ story: s.id, requirements: s.requirements.filter((r) => !named.has(r)) }))
    .filter((g) => g.requirements.length);
}
