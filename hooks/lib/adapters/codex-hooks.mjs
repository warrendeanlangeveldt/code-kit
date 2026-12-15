// Query the same local hook registry Codex shows in /hooks. Never write the user's trust settings.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export async function installedHooks(cwd, env = process.env) {
  const child = spawn('codex', ['app-server', '--stdio'], {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(Error('Timed out checking the local Codex hooks.')), 15000);
    const lines = createInterface({ input: child.stdout });
    let finished = false;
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
    child.on('error', done);
    child.stdin.on('error', done);
    child.on('exit', () =>
      done(Error('Could not read Codex hooks. Check the installed Codex CLI.')),
    );
    lines.on('line', (line) => {
      try {
        const data = JSON.parse(line);
        if (data.error) return done(Error(data.error.message));
        if (data.id === 1) {
          send({ method: 'initialized', params: {} });
          send({ method: 'hooks/list', id: 2, params: { cwds: [cwd] } });
        } else if (data.id === 2) {
          const entry = data.result?.data?.[0];
          if (!Array.isArray(entry?.hooks) || entry.errors?.length)
            return done(Error('Codex could not load the project hooks. Check /hooks.'));
          done(null, entry.hooks);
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
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
export async function checkHooks(cwd, main) {
  const rows = await installedHooks(cwd);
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
}
