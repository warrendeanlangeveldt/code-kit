// The harness's settings (docs/specs/12-settings.md): the `harness` section of .claude/code-kit.json,
// what the mod's loop, hold, reviewer and usage read. Defaults fill what the section leaves out; a value
// out of range is a config problem like any other.

export const AUTONOMY = ['autonomous', 'propose', 'off', 'vibe'];
/**
 * VIBE-1: vibe is autonomous, and more: the lead decides everything the person would (the specs, the
 * designs, CI, the kit, the standards, every test, merges and pushes), and the person is asked only for
 * what nobody else can give: an account, a key, a payment, an act outside the repository.
 */
export const VIBE = 'vibe';
/** Whether the loop acts on its own: autonomous, or vibe. */
export const actsAlone = (autonomy) => autonomy === 'autonomous' || autonomy === VIBE;
/** VIBE-4: what a question for the person under vibe may be for: only what the lead can't give itself. */
export const VIBE_ASKS = ['account', 'key', 'payment', 'outside'];
export const MODELS = ['haiku', 'sonnet', 'opus'];

/** Each setting by its dotted key: its default, and why a value is wrong (or null when it's right). */
/** LEAN-3: what the loop does with the lead's context when a milestone finishes. */
export const COMPACT = ['ask', 'auto', 'off'];
/** UI-12: whether the mod's characters and clocks move while work flows, or stay still. */
export const MOTION = ['while-active', 'off'];

export const SETTINGS = {
  autonomy: {
    default: 'autonomous',
    problem: (v) => (AUTONOMY.includes(v) ? null : `must be one of ${AUTONOMY.join(', ')}`),
    about:
      "How the lead loop acts: on its own, by proposing each step, or not at all; vibe is on its own with every decision the lead's, and you only asked for accounts, keys and payments",
  },
  'loop.quietMinutes': {
    default: 10,
    problem: (v) =>
      Number.isFinite(v) && v >= 0 && v <= 120
        ? null
        : 'must be a number of minutes from 0 (off) to 120',
    about:
      "How long the loop waits after you last spoke, while you're talking with the lead about something other than the build; 0 for not at all",
  },
  'loop.check': {
    default: true,
    problem: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    about:
      "Check each step against the project as it is now (git, the queue, the agents at work, the lead's last replies) before the lead is prompted with it",
  },
  'hold.minutes': {
    default: 2,
    problem: (v) =>
      Number.isFinite(v) && v >= 0 && v <= 10
        ? null
        : 'must be a number of minutes from 0 (off) to 10',
    about: 'How long a call waiting on your approval is held before it is refused',
  },
  'stall.nudgeMinutes': {
    default: 5,
    problem: (v) =>
      Number.isFinite(v) && v >= 1 ? null : 'must be a number of minutes, at least 1',
    about: 'Minutes without a tool call before a lane agent is nudged',
  },
  'stall.restartMinutes': {
    default: 10,
    problem: (v) =>
      Number.isFinite(v) && v >= 1 ? null : 'must be a number of minutes, at least 1',
    about: 'Minutes without a tool call before a lane agent is restarted',
  },
  'stall.maxRestarts': {
    default: 2,
    problem: (v) =>
      Number.isInteger(v) && v >= 0 && v <= 10 ? null : 'must be a whole number from 0 to 10',
    about: 'Restarts on one story before the lane is flagged for you',
  },
  'agents.reviewer.on': {
    default: false,
    problem: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    about: 'A background reviewer for each finished branch',
  },
  'agents.reviewer.model': {
    default: 'sonnet',
    problem: (v) =>
      v === null || (typeof v === 'string' && v.length > 0)
        ? null
        : `must be a model (${MODELS.join(', ')}, or an id), or null for the session's`,
    about:
      "The reviewers' model (code-kit's reviewer and the security reviewer); none means the session's",
  },
  'agents.lanes.model': {
    default: 'story',
    problem: (v) =>
      v === null || (typeof v === 'string' && v.length > 0)
        ? null
        : `must be a model (${MODELS.join(', ')}, or an id), story for each story's size, or null for the session's`,
    about:
      "The lane agents' model, set as each is dispatched: story picks it from each story's size; none means the session's. A lane's agent file with its own model keeps it",
  },
  'agents.lanes.contextLimit': {
    default: 120000,
    problem: (v) =>
      Number.isInteger(v) && v >= 0 ? null : 'must be a whole number of tokens, 0 for no limit',
    about:
      "The context a lane agent may reach before it's asked to wrap up and hand its story to a fresh agent; 0 for no limit",
  },
  'slices.open': {
    default: 1,
    problem: (v) =>
      Number.isInteger(v) && v >= 1 && v <= 10 ? null : 'must be a whole number from 1 to 10',
    about:
      "How many slices are in focus at once: a free lane builds an open slice's stories first, and may start the next slice only while fewer are open",
  },
  'promote.tokens': {
    default: 100,
    problem: (v) =>
      Number.isInteger(v) && v >= 20 && v <= 1000 ? null : 'must be a whole number from 20 to 1000',
    about:
      'How many tokens of code alike, names aside, make a clone a candidate for core, in a project built as streams',
  },
  'promote.coreClones': {
    default: 'note',
    problem: (v) => (['note', 'refuse'].includes(v) ? null : 'must be note or refuse'),
    about:
      "What verify does with a branch whose module code repeats core's: note it for the review, or refuse it",
  },
  'background.pauseAtPercent': {
    default: 80,
    problem: (v) =>
      Number.isFinite(v) && v > 0 && v <= 100 ? null : 'must be a percentage from 1 to 100',
    about: "The plan's 5-hour use at which background agents pause",
  },
  'compact.at': {
    default: 40,
    problem: (v) =>
      Number.isFinite(v) && v >= 0 && v <= 100 ? null : 'must be a percentage from 0 (off) to 100',
    about:
      "How full the lead's context may get, as a share of its window, before it's compacted between turns; 0 for never",
  },
  'compact.tokens': {
    default: 150000,
    problem: (v) =>
      Number.isInteger(v) && v >= 0 ? null : 'must be a whole number of tokens, 0 for never',
    about:
      "How many tokens of context the lead may carry before it's compacted between turns, whatever its window; 0 for never",
  },
  'agents.forks': {
    default: 'refuse',
    problem: (v) => (['refuse', 'allow'].includes(v) ? null : 'must be refuse or allow'),
    about:
      "Whether the lead may fork itself: a fork copies its whole conversation and model into an agent, so code-kit's lead engineer does the lead's work from a brief instead",
  },
  'compact.milestone': {
    default: 'ask',
    problem: (v) => (COMPACT.includes(v) ? null : `must be one of ${COMPACT.join(', ')}`),
    about:
      "When a milestone finishes, compact the lead's context before the next: ask you, do it, or leave it",
  },
  'notify.on': {
    default: true,
    problem: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    about:
      'A system notification when something new needs you: an approval, a question, a stalled lane',
  },
  motion: {
    default: 'while-active',
    problem: (v) => (MOTION.includes(v) ? null : `must be one of ${MOTION.join(', ')}`),
    about:
      "Whether the pane's characters, clocks and the lead's rail move while work flows, or stay still",
  },
  'report.on': {
    default: false,
    problem: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    about:
      "Agents draft a bug report for code-kit's GitHub when code-kit itself gets in their way; you read each one and send it, or not",
  },
};

const get = (obj, key) =>
  key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
const set = (obj, key, value) => {
  const parts = key.split('.');
  let o = obj;
  for (const k of parts.slice(0, -1)) o = o[k] && typeof o[k] === 'object' ? o[k] : (o[k] = {});
  o[parts.at(-1)] = value;
  return obj;
};

/** Every key the section holds, as dotted keys: `stall.nudgeMinutes`, `agents.reviewer.on`… */
function keysOf(obj, prefix = '') {
  return Object.entries(obj ?? {}).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) && !(`${prefix}${k}` in SETTINGS)
      ? keysOf(v, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  );
}

/** The settings in force: the section's values over the defaults, as a nested object. A value that's
 * wrong (reported by `harnessProblems`) gives way to the default. */
export function harnessSettings(section) {
  const out = {};
  for (const [key, s] of Object.entries(SETTINGS)) {
    const v = section && typeof section === 'object' ? get(section, key) : undefined;
    set(out, key, v === undefined || s.problem(v) ? s.default : v);
  }
  return out;
}

/** The section's problems, in the config's words. */
export function harnessProblems(section) {
  if (section === undefined) return [];
  if (!section || typeof section !== 'object' || Array.isArray(section))
    return ['"harness" must be an object'];
  const p = [];
  for (const key of keysOf(section)) {
    if (!(key in SETTINGS)) {
      p.push(
        `"harness.${key}" isn't a harness setting (they are ${Object.keys(SETTINGS).join(', ')})`,
      );
      continue;
    }
    const why = SETTINGS[key].problem(get(section, key));
    if (why) p.push(`"harness.${key}" ${why}`);
  }
  const h = harnessSettings(section);
  if (h.stall.restartMinutes <= h.stall.nudgeMinutes)
    p.push('"harness.stall.restartMinutes" must be more than "harness.stall.nudgeMinutes"');
  return p;
}

/** A value typed on the command line, as the setting's type: numbers, true and false, null, or text. */
export function parseSetting(key, text) {
  const d = SETTINGS[key]?.default;
  if (text === 'null') return null;
  if (typeof d === 'boolean' || text === 'true' || text === 'false')
    return text === 'true' ? true : text === 'false' ? false : text;
  if (typeof d === 'number' && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return text;
}

/** The raw config with one harness setting changed (a copy). */
export function withSetting(raw, key, value) {
  const copy = structuredClone(raw);
  copy.harness = set(copy.harness ?? {}, key, value);
  return copy;
}

export { get as settingOf };
