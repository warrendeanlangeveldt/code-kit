// ONB-8: the parts of a project's instructions that are code-kit's own: the lead's section of CLAUDE.md
// and the "Always:" rules of each lane agent. Each is rendered from code-kit's templates and the
// project's config, and kept between markers, so a newer code-kit can tell they're out of date and bring
// them up to date exactly, leaving everything the project wrote around them as it is.
import { spawnSync } from 'node:child_process';
import { record, LAYOUTS } from './record.mjs';
import { skillStates } from './skills.mjs';
import { hookState, processTool } from './adapters/agents.mjs';
import { lstatSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appliesTo,
  laneLayers,
  projectStandards,
  standardLine,
  standardsFile,
} from './standards.mjs';
import { registerFile } from './costs.mjs';
import { platformOf, sharedLanes, streamsOf } from './streams.mjs';
import { hasEpicChecks } from './productconfig.mjs';

/** The version of code-kit's instructions: raised whenever the templates' rules change. */
export const INSTRUCTIONS_VERSION = 24;

const TEMPLATES = fileURLToPath(new URL('../../templates/', import.meta.url));
const BEGIN = (v) => `<!-- code-kit:begin v${v} -->`;
const END = '<!-- code-kit:end -->';
const MARKED = /<!-- code-kit:begin v(\d+) -->\n[\s\S]*?<!-- code-kit:end -->/;
const CI_WORKFLOW = '.github/workflows/code-kit.yml';

/** `{{if key}}…{{end}}` kept where `facts[key]`, dropped otherwise; `{{key}}` replaced by `facts[key]`. */
function fill(text, facts) {
  return text
    .replace(/^([ \t]*- )?\{\{if ([\w.]+)\}\}([\s\S]*?)\{\{end\}\}\n?/gm, (_, item, key, body) =>
      facts[key] ? `${item ?? ''}${body}\n` : '',
    )
    .replace(/\{\{([\w.]+)\}\}/g, (whole, key) => (key in facts ? String(facts[key]) : whole))
    .replace(/\n{3,}/g, '\n\n');
}

/** The standards that apply (spec 22), or none when the file can't be read. */
function standardsOf(root, config) {
  try {
    return projectStandards(root, config).standards;
  } catch {
    return [];
  }
}

/**
 * What the templates need from the project: everything the config and the repository say. With `lane`,
 * the standards are the ones for that lane's layers (STD-3).
 */
function factsOf(root, config, lane = null) {
  const delegated = new Set(config.approvals?.delegate?.protected ?? []);
  const kept = [];
  for (const p of config.protected ?? []) {
    if (p.approval === 'kit' || delegated.has(p.approval)) continue;
    if (!kept.some((k) => k.approval === p.approval)) kept.push(p);
  }
  return {
    interactive: true,
    process: false,
    epicChecks: hasEpicChecks(config),
    storyChecks: !hasEpicChecks(config),
    'tool.check': 'Start every task with the spec-check skill',
    'tool.report': 'as the skill writes it',
    'tool.suite': 'Then run the full suite once, before you commit.',
    'tool.stage': 'commit, ',
    'record.config': record(root).config,
    'record.log': record(root).approvalLog,
    'record.state': record(root).state,
    'record.write':
      record(root) === LAYOUTS.new
        ? 'Use code-kit save-report spec-check or code-kit save-report report from your branch with the Markdown on stdin. The command writes in the main checkout.'
        : '',
    'record.change':
      record(root) === LAYOUTS.new
        ? 'reviewing a draft with the person and running code-kit init as lead'
        : 'editing ' +
          String.fromCharCode(96) +
          record(root).config +
          String.fromCharCode(96) +
          ' (the lead only)',
    layers: (config.layers ?? []).map((l) => l.name).join(', ') || 'none set',
    // Spec 35: a project that previews its screens asks its screen lanes for an entry per state.
    preview: Boolean(config.preview),
    designGate: config.designGate ? '; designs approved before screens' : '',
    personKeeps: kept.length
      ? kept.map((p) => `\`${p.approval}\` (${p.why})`).join(', ')
      : 'changes to the rules themselves',
    'approvals.lead': Boolean(config.approvals?.lead),
    // VIBE-1: under vibe the lead is the product owner too.
    vibe: config.harness?.autonomy === 'vibe',
    notVibe: config.harness?.autonomy !== 'vibe',
    'harness.report.on': Boolean(config.harness?.report?.on),
    ci: existsSync(join(root, CI_WORKFLOW)),
    'docs.specs': config.docs?.specs ?? 'the specs',
    'docs.plan': config.docs?.plan ?? 'the plan',
    'docs.principles': config.docs?.principles ?? "the project's principles",
    'docs.standards': standardsFile(config),
    // Spec 31: the streams, and who owns core.
    streams: streamsOf(config)
      .map((st) => `${st.name} (${st.lanes.join(', ') || 'no lanes'})`)
      .join('; '),
    platform: platformOf(config)
      ? `, owned by the ${platformOf(config).name} stream: a stream that needs core changed asks it with \`code-kit core ask "<what>" --story ST-n\`, and its story waits on the decision`
      : sharedLanes(config).length
        ? `, built on core's lanes (${sharedLanes(config).join(', ')}), which the streams take in turns`
        : '',
    // Spec 29: the running budget and its register.
    cost: Boolean(config.cost),
    'docs.costs': registerFile(config),
    standards: laneStandards(root, config, lane),
    'standards.all': standardsOf(root, config)
      .map((s) => `${s.id} ${s.title}`)
      .join('; '),
  };
}

/** A lane's standards as the lines of a nested list, or '' when none apply. */
function laneStandards(root, config, lane) {
  if (!lane) return '';
  const layers = (config.layers ?? []).length ? laneLayers(config.lanes?.[lane], config) : null;
  const lines = standardsOf(root, config)
    .filter((s) => appliesTo(s, layers))
    .map((s) => `\n  - ${standardLine(s)}`);
  return lines.join('');
}

// With a blank line inside each marker, as Prettier writes markdown, so a project's format check passes (#77).
const continuity = (config) =>
  fill(readFileSync(join(TEMPLATES, 'lead.md'), 'utf8'), {
    epicChecks: hasEpicChecks(config),
  }).trim() + '\n\n';
const marked = (body) => `${BEGIN(INSTRUCTIONS_VERSION)}\n\n${body.trim()}\n\n${END}`;

/** The lead's section of CLAUDE.md, between its markers. */
export function leadSection(root, config) {
  return marked(
    (record(root) === LAYOUTS.new ? continuity(config) : '') +
      fill(readFileSync(join(TEMPLATES, 'claude-md.md'), 'utf8'), factsOf(root, config)),
  );
}

/** A lane agent's "Always:" rules, between their markers: with `lane`, its layers' standards too. */
const managedFacts = {
  interactive: false,
  process: true,
  'tool.check': 'Check each requirement against its spec',
  'tool.report': 'using code-kit save-report spec-check',
  'tool.suite':
    'If the full suite is a configured project check, the runner will run the full suite once after you finish. Leave it to the runner. Otherwise run it once before handing back.',
  'tool.stage': '',
  'record.write':
    'Run code-kit save-report spec-check and code-kit save-report report with Markdown on stdin. The runner collects both reports in the main checkout.',
};
function laneInstructions(text, config, lane) {
  const own = lane
    ? 'You own the ' + lane + ' lane. Work only in ' + config.lanes[lane].paths.join(', ') + '.'
    : 'The following rules are for managed lanes only. An interactive lead follows the lead instructions above.';
  return [
    '## Code-Kit lane instructions',
    own,
    'Use the specs in ' +
      (config.docs?.specs ?? 'the project documentation') +
      ' and the plan in ' +
      (config.docs?.plan ?? 'the project documentation') +
      '. If the hooks are missing or untrusted, stop and tell the lead.',
    text,
  ].join('\n\n');
}
export function processRules(root, config, lane = null, adapter = processTool) {
  const template = readFileSync(join(TEMPLATES, 'agent.md'), 'utf8');
  const section = template.slice(template.indexOf('Always:'));
  return marked(
    (lane ? '' : continuity(config)) +
      laneInstructions(
        fill(section, { ...factsOf(root, config, lane), ...managedFacts, ...adapter.processFacts }),
        config,
        lane,
      ),
  );
}
export function agentRules(root, config, lane = null) {
  const template = readFileSync(join(TEMPLATES, 'agent.md'), 'utf8');
  return marked(fill(template.slice(template.indexOf('Always:')), factsOf(root, config, lane)));
}

/** Whether two renderings say the same, whatever their whitespace and list indentation. */
const same = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

const LEAD_LEGACY = /^## Enforced, not advised\s*$/;
const AGENT_LEGACY = /^Always:\s*$/;

/**
 * Where a file's code-kit part stands: `current`; `stale` (marked, from an older code-kit or an older
 * config); `ahead` (marked by a newer code-kit than this one, as when a teammate has updated: never
 * written back to this one's older rules); `legacy` (written before the markers, often tailored by hand, so merged once by the lead, not
 * overwritten); or `missing` (none yet).
 */
function stateOf(text, block, legacy) {
  const m = MARKED.exec(text);
  // A formatter that rewraps the project's markdown doesn't make code-kit's part out of date.
  if (m && Number(m[1]) > INSTRUCTIONS_VERSION) return { state: 'ahead', version: Number(m[1]) };
  if (m) return { state: same(m[0], block) ? 'current' : 'stale', version: Number(m[1]) };
  if (legacy && text.split('\n').some((l) => legacy.test(l)))
    return { state: 'legacy', version: 0 };
  return { state: 'missing', version: null };
}

/**
 * Each file holding code-kit's instructions: `{ file, kind, state, version, block, next }`, `next` being
 * the file brought up to date (null for a legacy one, which the lead merges). The lead's CLAUDE.md, and
 * the agent file of every lane whose agent file exists.
 */
export function instructionsState(
  root,
  config,
  { restore = false, tools = record(root) === LAYOUTS.new } = {},
) {
  if (tools) {
    for (const file of [
      processTool.instructionsFile,
      dirname(processTool.hooksFile),
      processTool.hooksFile,
    ]) {
      if (lstatSync(join(root, file), { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('Remove the symbolic link at ' + file + ' before refreshing instructions.');
    }
  }
  const lead = leadSection(root, config);
  const files = [
    ...(tools
      ? [
          {
            file: processTool.instructionsFile,
            kind: 'process',
            block: processRules(root, config),
            legacy: null,
          },
        ]
      : []),
    { file: 'CLAUDE.md', kind: 'lead', block: lead, legacy: LEAD_LEGACY },
    ...Object.entries(config.lanes ?? {})
      .filter(([, l]) => restore || existsSync(join(root, `.claude/agents/${l.agent}.md`)))
      .map(([name, l]) => ({
        file: `.claude/agents/${l.agent}.md`,
        kind: 'lane',
        block: agentRules(root, config, name),
        legacy: AGENT_LEGACY,
      })),
  ];
  const states = files.map(({ file, kind, block, legacy }) => {
    const path = join(root, file);
    const lane = Object.entries(config.lanes ?? {}).find(
      ([, l]) => file === '.claude/agents/' + l.agent + '.md',
    );
    const missing = !existsSync(path);
    // Recover the project's hand-written lane brief (including its skills and tools) from
    // Git before filling the current managed block. A new agent has no committed brief.
    const committed =
      missing && restore && lane
        ? spawnSync('git', ['-C', root, 'show', 'HEAD:' + file], { encoding: 'utf8' })
        : null;
    const text =
      committed?.status === 0
        ? committed.stdout
        : !missing
          ? readFileSync(path, 'utf8')
          : lane && restore
            ? agentHeader(lane[0], lane[1], config)
            : '';
    if (
      kind === 'process' &&
      (text.includes('<!-- code-kit:begin') || text.includes(END)) &&
      (!MARKED.test(text) ||
        text.split(END).length !== 2 ||
        text.split('<!-- code-kit:begin').length !== 2)
    )
      throw Error('Repair the Code-Kit markers in ' + file + ' before refreshing instructions.');
    const { state, version } = stateOf(text, block, legacy);
    const next =
      state === 'stale'
        ? text.replace(MARKED, block)
        : state === 'missing'
          ? `${text.replace(/\s*$/, '')}${text.trim() ? '\n\n' : ''}${block}\n`
          : missing && committed?.status === 0
            ? text
            : null;
    return { file, kind, state, version, block, next };
  });
  if (tools) states.push(hookState(root), ...skillStates(root, INSTRUCTIONS_VERSION));
  return states;
}

/** Brings every marked or missing part of code-kit's instructions up to date; the files it changed. */
export function writeInstructions(root, config, options) {
  const changed = [];
  for (const f of instructionsState(root, config, options)) {
    if (!f.next) continue;
    mkdirSync(dirname(join(root, f.file)), { recursive: true });
    writeFileSync(join(root, f.file), f.next);
    changed.push(f.file);
  }
  return changed;
}

function agentHeader(name, lane, config) {
  const owned = lane.paths.join(', ');
  return [
    '---',
    'name: ' + lane.agent,
    'description: ' +
      JSON.stringify('Build and verify the ' + name + ' lane. Use for ' + owned + '.'),
    'tools: Read, Grep, Glob, Edit, Write, Bash',
    '---',
    '',
    'You own the ' + name + ' lane.',
    'Owned paths are ' + owned + '.',
    'Follow ' +
      (config.docs?.specs ?? 'the project specifications') +
      ' and run the spec-check skill before editing.',
  ].join('\n');
}
