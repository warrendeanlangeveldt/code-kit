// Ask the same CLI and account about its trusted hooks, and the model a lane would run on, in
// the actual checkout. A probe never starts a thread, runs a prompt or changes the user's
// configuration or trust settings.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// `chosen` is the model the person or lead named; without it, the lane runs on the model Codex
// is configured with, or its default. `false` reads the hooks only.
async function inspectCodex(cwd, env, chosen) {
  const child = spawn('codex', ['app-server', '--stdio'], {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  return new Promise((resolve, reject) => {
    let checking = 'hooks';
    const timer = setTimeout(
      () => done(Error('Timed out checking Codex ' + checking + '.')),
      15000,
    );
    const lines = createInterface({ input: child.stdout });
    let finished = false;
    let hooks, configured;
    let id = 1;
    const models = [];
    const cursors = new Set();
    function done(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(result);
    }
    const listModels = () => {
      checking = 'available models';
      send({ method: 'model/list', id: ++id, params: {} });
    };
    child.on('error', done);
    child.stdin.on('error', done);
    child.on('exit', () =>
      done(Error('Could not read Codex ' + checking + '. Check the installed Codex CLI.')),
    );
    lines.on('line', (line) => {
      try {
        const data = JSON.parse(line);
        if (finished || data.id !== id) return;
        if (data.error)
          return done(Error('Could not read Codex ' + checking + ': ' + data.error.message));
        if (checking === 'hooks' && id === 1) {
          send({ method: 'initialized', params: {} });
          send({ method: 'hooks/list', id: ++id, params: { cwds: [cwd] } });
        } else if (checking === 'hooks') {
          const entry = data.result?.data?.[0];
          if (!Array.isArray(entry?.hooks) || entry.errors?.length)
            return done(Error('Codex could not load the project hooks. Check /hooks.'));
          hooks = entry.hooks;
          if (chosen === false) return done(null, { hooks });
          if (chosen) return listModels();
          checking = 'model configuration';
          send({ method: 'config/read', id: ++id, params: { cwd, includeLayers: false } });
        } else if (checking === 'model configuration') {
          const config = data.result?.config;
          if (!config || typeof config !== 'object' || Array.isArray(config))
            return done(Error('Codex returned an unreadable model configuration.'));
          configured = config.model ?? null;
          listModels();
        } else {
          const { data: page, nextCursor } = data.result ?? {};
          if (!Array.isArray(page)) return done(Error('Codex returned an unreadable model list.'));
          models.push(...page);
          if (nextCursor != null) {
            if (typeof nextCursor !== 'string' || !nextCursor || cursors.has(nextCursor))
              return done(Error('Codex returned an invalid model list cursor.'));
            cursors.add(nextCursor);
            send({ method: 'model/list', id: ++id, params: { cursor: nextCursor } });
          } else {
            done(null, { hooks, model: availableModel({ chosen, configured }, models) });
          }
        }
      } catch (e) {
        done(e);
      }
    });
    send({
      method: 'initialize',
      id: 1,
      params: {
        clientInfo: { name: 'code-kit', title: 'Code-Kit', version: '1' },
        capabilities: { experimentalApi: true },
      },
    });
  });
}
/**
 * The model a Codex lane runs on, from the models this CLI and account list: the one chosen with
 * --model, else the configured one, else the default. A model the CLI can't run is refused before
 * anything starts, naming the ones it can, so an outdated CLI never falls back silently.
 */
export function availableModel({ chosen = null, configured = null } = {}, models) {
  const visible = models.filter((m) => !m?.hidden && typeof m?.model === 'string' && m.model);
  if (!visible.length)
    throw Error('Codex listed no available models. Check the CLI sign-in and try again.');
  const selected = chosen || configured || visible.find((m) => m.isDefault)?.model;
  if (typeof selected !== 'string' || !selected.trim())
    throw Error(
      'Codex has no selected or default model. Choose one with --model, or in .codex/config.toml.',
    );
  const match = visible.find((m) => m.model === selected || m.id === selected);
  if (match) return match.model;
  throw Error(
    'Codex model ' +
      JSON.stringify(selected) +
      ' is not available to this CLI account, so nothing was started. ' +
      (chosen ? 'Choose one of these with --model' : 'Choose one of these in .codex/config.toml') +
      ', or update Codex if the model is new. Available models: ' +
      visible.map((m) => m.model).join(', ') +
      '.',
  );
}

export async function installedHooks(cwd, env = process.env) {
  return (await inspectCodex(cwd, env, false)).hooks;
}
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { events, command, hooksFile } from './codex.mjs';

export function hookState(root) {
  const path = join(root, hooksFile);
  const missing = !existsSync(path);
  const doc = missing ? {} : JSON.parse(readFileSync(path, 'utf8'));
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!object(doc) || ('hooks' in doc && !object(doc.hooks)))
    throw Error('Check the hooks object in ' + hooksFile + '.');
  const hooks = (doc.hooks ??= {});
  let changed = false;
  for (const name of Object.keys(events)) {
    const groups = (hooks[name] ??= []);
    if (!Array.isArray(groups) || groups.some((g) => !Array.isArray(g?.hooks)))
      throw Error('Check ' + name + ' in ' + hooksFile + '.');
    const want = {
      type: 'command',
      command: command(name),
      timeout: name === 'Stop' ? 600 : name === 'PostToolUse' ? 120 : 30,
    };
    const ours = groups.flatMap((g) =>
      g.hooks.filter((h) => h?.command?.startsWith('code-kit hook codex ')).map((h) => ({ g, h })),
    );
    if (ours.length === 0) {
      groups.push({ hooks: [want] });
      changed = true;
    } else if (
      ours.length > 1 ||
      ours[0].g.matcher != null ||
      ours[0].h.command !== want.command ||
      ours[0].h.async ||
      ours[0].h.type !== 'command' ||
      ours[0].h.timeout !== want.timeout
    ) {
      throw Error(
        'Conflicting Code-Kit hook for ' +
          name +
          ' in ' +
          hooksFile +
          '. Review and remove that entry before running code-kit init.',
      );
    }
  }
  return {
    file: hooksFile,
    kind: 'hooks',
    state: missing ? 'missing' : changed ? 'stale' : 'current',
    version: null,
    next: changed ? JSON.stringify(doc, null, 2) + '\n' : null,
  };
}

// Inspect files without executing them. Node must also be able to read the CLI script.
function executable(file, script = false) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || (script && !(stat.mode & 0o444))) return false;
    accessSync(file, script ? constants.R_OK | constants.X_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Relative entries can resolve differently in the lane checkout.
function executableOnPath(name) {
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((dir) => isAbsolute(dir) && executable(join(dir, name)));
}

// The hooks Codex will run in the checkout, and the model the lane will run on, which it returns.
export async function checkHooks(cwd, main, { model: chosen = null, cli } = {}) {
  if (cli !== undefined && (!isAbsolute(cli) || !executable(cli, true)))
    throw Error(
      'Codex hooks need a readable and executable Code-Kit CLI at ' +
        cli +
        '. Restore the file and its permissions, then retry.',
    );
  const commands = cli === undefined ? ['code-kit', 'node'] : ['node'];
  const unavailable = commands.filter((name) => !executableOnPath(name));
  if (unavailable.length)
    throw Error(
      'Codex hooks cannot find ' +
        unavailable.join(' or ') +
        ' on PATH. Add the absolute directory of each missing executable to the PATH of the app or shell starting the lane, then restart it and retry.',
    );
  const { hooks: rows, model } = await inspectCodex(cwd, process.env, chosen);
  const missing = Object.keys(events).filter((e) => {
    const found = rows.filter(
      (row) => row.eventName === e[0].toLowerCase() + e.slice(1) && row.command === command(e),
    );
    if (found.length !== 1) return true;
    const [h] = found;
    return (
      ![join(cwd, hooksFile), join(main, hooksFile)].includes(h.sourcePath) ||
      h.matcher != null ||
      !h.enabled ||
      h.async !== false ||
      h.handlerType !== 'command' ||
      !['trusted', 'managed'].includes(h.trustStatus)
    );
  });
  if (missing.length)
    throw Error(
      'Codex will not run every Code-Kit hook in ' +
        cwd +
        '. Check project trust and review /hooks there. Missing, disabled, duplicated or untrusted: ' +
        missing.join(', ') +
        '.',
    );
  return model;
}
