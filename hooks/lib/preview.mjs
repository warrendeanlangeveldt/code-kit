// Previews of every state (docs/specs/35-previews-of-every-state.md). The config's `preview` says how a
// project's dev server starts and where each state's preview entry is, so a tool beside the sessions can
// draw every state of every register screen from the main checkout or a lane's worktree (PREV-1, PREV-7).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import { designsFor, screenStates } from './designs.mjs';
import { freshCheckout } from './checkout.mjs';
import { importsOf, targetOf } from './layers.mjs';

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
      '"preview" must be an object: { start, port, platforms, entries, address, devScreen?, current?, build?, ios? }',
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
  const dev = preview.ios;
  if (dev !== undefined) {
    need(ios, '"preview.ios" requires "ios" in preview.platforms.');
    need(
      isObj(dev) &&
        isStr(dev.deviceType) &&
        !dev.deviceType.includes('\0') &&
        isStr(dev.build) &&
        !dev.build.includes('\0') &&
        isStr(dev.app) &&
        !isAbsolute(dev.app) &&
        !/^[a-z]:|[\\\0]/i.test(dev.app) &&
        !dev.app.split('/').includes('..') &&
        /[^/]\.app$/.test(dev.app) &&
        isStr(dev.bundleId) &&
        /^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*$/.test(dev.bundleId),
      '"preview.ios" needs a deviceType, a development build command (build), the path to its .app inside the project (app) and its bundleId.',
    );
  }
  need(
    ios ? isStr(preview.devScreen) : preview.devScreen === undefined || isStr(preview.devScreen),
    ios
      ? '"preview.devScreen" must be the dev-only screen\'s file: an iOS development build asks its dev server through it which entry to show'
      : '"preview.devScreen" must be a file in the repository, the dev-only screen an iOS development build uses',
  );
  const current = preview.current;
  const currentOk =
    isObj(current) &&
    isStr(current.file) &&
    !isAbsolute(current.file) &&
    !current.file.split(/[\\/]/).includes('..') &&
    isStr(current.address) &&
    current.address.startsWith('/') &&
    !current.address.includes('{');
  need(
    current === undefined ? !isStr(preview.devScreen) : currentOk,
    '"preview.current" must be { file, address }: file is a path in the repository, in a folder the dev server already serves, where the tool writes the current entry as JSON, such as "public/__preview.json"; address is the path the dev-only screen fetches it from, starting with /, such as "/__preview.json". Required with "devScreen"',
  );
  const build = preview.build;
  need(
    build === undefined ||
      (isObj(build) &&
        isStr(build.run) &&
        isStr(build.output) &&
        !isAbsolute(build.output) &&
        !build.output.split(/[\\/]/).includes('..')),
    '"preview.build" must be { run, output }: the command that builds the production app, and the folder in the repository it writes, which is searched for the preview entries',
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
    current: preview.current ?? null,
    ios: preview.ios
      ? {
          deviceType: preview.ios.deviceType,
          build: preview.ios.build,
          app: preview.ios.app,
          bundleId: preview.ios.bundleId,
        }
      : null,
    build: preview.build ?? null,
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

/** A pattern as a regular expression for the paths it gives, `{screen}` and `{state}` each one path segment. */
const patternOf = (pattern) =>
  new RegExp(
    `^${pattern
      .split(/(\{screen\}|\{state\})/)
      .map((part) =>
        part === '{screen}' || part === '{state}'
          ? '[^/]+'
          : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      )
      .join('')}$`,
  );

/**
 * PREV-3: whether `rel` is a preview entry or the dev-only screen. The design gate lets these through: an
 * entry draws a register screen, with its own design, and is no screen of its own.
 */
export function isPreviewFile(config, rel) {
  const preview = config?.preview;
  if (!isObj(preview) || !isStr(preview.entries)) return false;
  return (
    patternOf(preview.entries).test(rel) || (isStr(preview.devScreen) && rel === preview.devScreen)
  );
}

const SOURCE = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** The repository file an import of `spec` from `rel` is, or null for a package or a file not there. */
function resolveImport(root, config, rel, spec) {
  const target = targetOf(spec, rel, config.importAliases ?? {});
  if (!target) return null;
  const bare = target.replace(/\.(js|jsx|mjs|cjs)$/, '');
  for (const c of [
    ...SOURCE.map((e) => `${target}${e}`),
    ...SOURCE.slice(1).map((e) => `${bare}${e}`),
    ...SOURCE.slice(1).map((e) => `${target}/index${e}`),
  ])
    try {
      if (statSync(join(root, c)).isFile()) return c;
    } catch {
      // not this one
    }
  return null;
}

/**
 * PREV-3, PREV-4: what's wrong with the preview entries of `screens` (register entries) in `root`: a state
 * with no entry file, an entry importing another register screen, or a module that imports more than one
 * (a registry, through which a save reloads every screen). Sentences naming the screen, state and file.
 */
export function previewEntryProblems(root, config, specs, screens) {
  const preview = config.preview;
  const registerFiles = new Set(readRegisterFiles(root, config));
  const problems = [];
  for (const entry of screens) {
    const { entries, problem } = screenEntries(root, specs, preview, entry);
    const screen = screenNameOf(entry);
    if (problem) {
      problems.push(problem);
      continue;
    }
    for (const e of entries) {
      if (!e.exists) {
        problems.push(
          `${screen}'s ${e.state} state has no preview entry: write it at ${e.file}, so a tool can draw the state from the project's own fixtures.`,
        );
        continue;
      }
      let source = '';
      try {
        source = readFileSync(join(root, e.file), 'utf8');
      } catch {
        continue;
      }
      for (const spec of importsOf(source, e.file)) {
        const file = resolveImport(root, config, e.file, spec);
        if (!file) continue;
        if (registerFiles.has(file) && file !== entry.file) {
          problems.push(
            `${e.file} (${screen}'s ${e.state} preview) imports ${file}, another screen: an entry imports only its own screen, fixtures and providers.`,
          );
          continue;
        }
        if (registerFiles.has(file) || file === e.file) continue;
        let inner = '';
        try {
          inner = readFileSync(join(root, file), 'utf8');
        } catch {
          continue;
        }
        const all = new Set(
          importsOf(inner, file)
            .map((s) => resolveImport(root, config, file, s))
            .filter((f) => f && registerFiles.has(f)),
        );
        if (all.size > 1)
          problems.push(
            `${e.file} (${screen}'s ${e.state} preview) imports ${file}, which imports ${all.size} screens: a registry reloads every screen when one is saved. Import ${entry.file} directly.`,
          );
      }
    }
  }
  return problems;
}

function readRegisterFiles(root, config) {
  try {
    const raw = JSON.parse(readFileSync(join(root, config.designGate.register), 'utf8'));
    return (Array.isArray(raw.screens) ? raw.screens : []).map((s) => s?.file).filter(isStr);
  } catch {
    return [];
  }
}

/** The text of every file under `dir`, with its path relative to it; files over 5 MB are skipped. */
function* filesUnder(dir, at = dir) {
  for (const d of readdirSync(at, { withFileTypes: true })) {
    const p = join(at, d.name);
    if (d.isDirectory()) yield* filesUnder(dir, p);
    else if (d.isFile() && statSync(p).size <= 5_000_000) yield [relative(dir, p), p];
  }
}

/** What the production build must not hold: each entry's address and file, the entries' folder, the dev-only screen, the current-entry file. */
export function shippedTokens(config, specs, root, screens) {
  const preview = config.preview;
  const tokens = new Set();
  const prefixOf = (pattern) => pattern.split('{')[0];
  const folder = prefixOf(preview.address);
  if (folder.replace(/\//g, '').length >= 3) tokens.add(folder);
  for (const entry of screens)
    for (const e of screenEntries(root, specs, preview, entry).entries) {
      tokens.add(e.address);
      tokens.add(e.file.replace(/\.[a-z]+$/, ''));
    }
  if (preview.devScreen) tokens.add(preview.devScreen.replace(/\.[a-z]+$/, ''));
  if (preview.current) {
    tokens.add(preview.current.address);
    tokens.add(preview.current.file);
  }
  return [...tokens];
}

/**
 * PREV-5: build the project's production app in a fresh checkout of HEAD and search what it wrote for the
 * preview entries and the dev-only screen. Problems naming what ships; also when the build fails or
 * writes no output (nothing is then proved).
 */
export function shippingProblems(root, config, specs, screens) {
  const { run, output } = config.preview.build;
  let checkout;
  try {
    checkout = freshCheckout(root, 'HEAD', { prefix: 'code-kit-preview-' });
  } catch (e) {
    return [`preview.build couldn't start: no fresh checkout of the branch (${e.message}).`];
  }
  try {
    const built = spawnSync(run, {
      cwd: checkout.dir,
      shell: true,
      encoding: 'utf8',
      timeout: 600_000,
    });
    if (built.status !== 0)
      return [
        `preview.build.run (${run}) failed in a fresh checkout, so it can't be proved the entries don't ship:\n${`${built.stdout ?? ''}${built.stderr ?? ''}`.trim().split('\n').slice(-15).join('\n')}`,
      ];
    const out = join(checkout.dir, output);
    if (!existsSync(out))
      return [
        `preview.build.run (${run}) wrote nothing at ${output}, so it can't be proved the entries don't ship. Set preview.build.output to the folder it writes.`,
      ];
    const tokens = shippedTokens(config, specs, root, screens);
    const found = new Map();
    for (const [name, path] of filesUnder(out)) {
      let text = '';
      try {
        text = readFileSync(path, 'utf8');
      } catch {
        // unreadable: nothing to search
      }
      for (const token of tokens)
        if (!found.has(token) && (name.includes(token.replace(/^\//, '')) || text.includes(token)))
          found.set(token, name);
    }
    // The entries' folder is named only when no more specific entry was found in the output.
    const folder = config.preview.address.split('{')[0];
    const specific = [...found.keys()].filter((t) => t !== folder);
    return [...found]
      .filter(([token]) => token !== folder || !specific.some((t) => t.startsWith(folder)))
      .map(
        ([token, name]) =>
          `The production build ships ${token} (found in ${join(output, name)}): preview entries and the dev-only screen are served by the development build only. Leave them out of the production build's routes.`,
      );
  } finally {
    checkout.remove();
  }
}

/** PREV-5: said plainly when verify can't prove the entries don't ship, for want of `preview.build`. */
export const UNPROVEN_SHIPPING =
  "Can't prove: that the preview entries and the dev-only screen stay out of the production build (PREV-5). The config's preview has no build, and only the built output proves it. Add preview.build { run, output } (the production build's command, and the folder it writes) and verify builds in a fresh checkout and searches the output.";
