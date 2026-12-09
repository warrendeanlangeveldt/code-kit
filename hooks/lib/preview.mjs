// Previews of every state (docs/specs/35-previews-of-every-state.md). The config's `preview` says how a
// project's dev server starts and where each state's preview entry is, so a tool beside the sessions can
// draw every state of every register screen from the main checkout or a lane's worktree (PREV-1, PREV-7).
import { existsSync } from 'node:fs';
import { basename, extname, isAbsolute, join } from 'node:path';
import { designsFor, screenStates } from './designs.mjs';

/** The platforms a preview draws: a dev server's page, Expo's web target, or an iOS simulator. */
export const PLATFORMS = ['web', 'expo-web', 'ios'];

/** The story states in which a lane's worktree holds work under way: its preview is worth drawing. */
const UNDER_WAY = new Set(['in progress', 'review', 'sent back', 'waiting on you']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const both = (v) => v.includes('{screen}') && v.includes('{state}');

/** PREV-1: every problem with the config's `preview`, as sentences naming the field; empty when it's fine. */
export function previewProblems(c) {
  const preview = c?.preview;
  if (preview === undefined) return [];
  if (!isObj(preview))
    return [
      '"preview" must be an object: { start, port, platforms, entries, address, devScreen? }',
    ];
  const p = [];
  const need = (ok, msg) => ok || p.push(msg);
  need(
    isStr(preview.start) && preview.start.includes('{port}'),
    '"preview.start" must be the command that starts the dev server, with {port} where the port goes: a tool runs several previews at once, each on a port of its own',
  );
  need(
    Number.isInteger(preview.port) && preview.port >= 1 && preview.port <= 65535,
    '"preview.port" must be the port the dev server takes when nothing chooses one, a whole number from 1 to 65535',
  );
  const platforms = preview.platforms;
  need(
    Array.isArray(platforms) &&
      platforms.length > 0 &&
      platforms.every((x) => PLATFORMS.includes(x)) &&
      new Set(platforms).size === platforms.length,
    `"preview.platforms" must list the platforms previewed, each once: ${PLATFORMS.join(', ')}`,
  );
  need(
    isStr(preview.entries) &&
      both(preview.entries) &&
      !isAbsolute(preview.entries) &&
      !preview.entries.split(/[\\/]/).includes('..'),
    '"preview.entries" must be where each preview entry\'s file is, a path in the repository with {screen} and {state}, such as "app/__preview/{screen}/{state}.tsx"',
  );
  need(
    isStr(preview.address) && preview.address.startsWith('/') && both(preview.address),
    '"preview.address" must be the path the dev server serves each entry at, starting with / and with {screen} and {state}, such as "/__preview/{screen}/{state}"',
  );
  const ios = Array.isArray(platforms) && platforms.includes('ios');
  need(
    ios ? isStr(preview.devScreen) : preview.devScreen === undefined || isStr(preview.devScreen),
    ios
      ? '"preview.devScreen" must be the dev-only screen\'s file: an iOS development build asks its dev server through it which entry to show'
      : '"preview.devScreen" must be a file in the repository, the dev-only screen an iOS development build uses',
  );
  need(
    isStr(c.designGate?.register),
    '"preview" needs "designGate" with its "register": previews are of the design register\'s screens',
  );
  return p;
}

/** A screen's or state's name as it goes into an entry's path: lower case, dashes between words. */
export const slugOf = (name) =>
  String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** A register entry's screen name: the one it gives, or else its file's name without the extension. */
export const screenNameOf = (entry) =>
  isStr(entry?.screen)
    ? entry.screen
    : basename(String(entry?.file ?? ''), extname(String(entry?.file ?? '')));

const fill = (pattern, screen, state) =>
  pattern.replaceAll('{screen}', slugOf(screen)).replaceAll('{state}', slugOf(state));

/**
 * PREV-3: the states a register screen's entries are for: those its spec's `## Screens` lists, or else
 * the register's approved states. Null when neither names any (PAT-2: said, never guessed).
 */
export function previewStates(root, specs, entry) {
  const fromSpec = isStr(entry?.screen) ? screenStates(root, specs, entry.screen) : null;
  if (fromSpec?.length) return fromSpec;
  const fromRegister = (Array.isArray(entry?.states) ? entry.states : [])
    .map((s) => s?.name)
    .filter(isStr);
  return fromRegister.length ? fromRegister : null;
}

/**
 * PREV-3, PREV-7: a register screen's preview entries, each state's file and address, and whether the
 * file is there in `folder` (the main checkout, or a lane's worktree).
 */
export function screenEntries(root, specs, preview, entry, folder = root) {
  const screen = screenNameOf(entry);
  const states = previewStates(root, specs, entry);
  if (!states)
    return {
      entries: [],
      problem: `${screen}: neither its spec's ## Screens nor its register entry names its states, so which preview entries it needs can't be told.`,
    };
  return {
    entries: states.map((state) => {
      const file = fill(preview.entries, screen, state);
      return {
        state,
        file,
        address: fill(preview.address, screen, state),
        exists: existsSync(join(folder, file)),
      };
    }),
    problem: null,
  };
}

/**
 * PREV-7: the read's `preview`: null with none in the config; otherwise its fields, each register
 * screen's entries as `root` holds them, and each lane whose story is under way in a worktree, with the
 * screens its story builds and their entries as that worktree holds them (the config's lanes only, not
 * the lead's or a design story's branch). `entries` is the register's, `stories` the status's.
 */
export function previewRead(root, config, entries, stories, specs) {
  const preview = config.preview;
  if (!preview) return null;
  const screenOf = (entry, folder) => {
    const { entries: own, problem } = screenEntries(root, specs, preview, entry, folder);
    return {
      file: entry.file ?? null,
      screen: screenNameOf(entry),
      story: entry.story ?? null,
      entries: own,
      problem,
    };
  };
  return {
    start: preview.start,
    port: preview.port,
    platforms: preview.platforms,
    entries: preview.entries,
    address: preview.address,
    devScreen: preview.devScreen ?? null,
    screens: entries.map((e) => screenOf(e, root)),
    lanes: stories
      .filter((s) => config.lanes?.[s.lane] && s.worktree && UNDER_WAY.has(s.state))
      .map((s) => ({
        lane: s.lane,
        story: s.id,
        branch: s.branch,
        worktree: s.worktree,
        screens: designsFor(entries, s.id, stories).map((e) => screenOf(e, s.worktree)),
      })),
  };
}
