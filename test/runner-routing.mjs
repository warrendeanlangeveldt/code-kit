// PROC-3. The managed runner's model choice, end to end through the CLI in a
// disposable Git project. A stand-in `codex` on PATH answers the hook registry, the model
// configuration, the model list and the worker launch the way the real CLI's surfaces do, so the routing is checked on every host,
// with no model, account or network. The worker records what it was started with and stops.
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { laneClaims } from '../hooks/lib/laneclaims.mjs';
import { readEvents } from '../hooks/lib/events.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '../bin/code-kit.mjs');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-routing-')));
const install = join(root, 'Local Code Kit');
const target = join(install, 'bin/code-kit.mjs');
const home = join(root, 'home');
const bin = join(root, 'bin');
const cwd = join(root, 'project');
const log = join(root, 'worker.json');
for (const dir of [home, bin, cwd]) mkdirSync(dir);
const env = {
  HOME: home,
  CODEX_HOME: home,
  PATH: bin + delimiter + process.env.PATH,
  FAKE_CODEX_LOG: log,
  GIT_AUTHOR_NAME: 'Code-Kit',
  GIT_AUTHOR_EMAIL: 'test@example.org',
  GIT_COMMITTER_NAME: 'Code-Kit',
  GIT_COMMITTER_EMAIL: 'test@example.org',
};
const adapter = pathToFileURL(join(here, '../hooks/lib/adapters/codex.mjs')).href;
// The stand-in reads the hook commands and file from the adapter, as `codex app-server` reports
// a trusted project's hooks. It lists gpt-5.4 (the default) and gpt-5.5, over two pages as the
// real list can be; FAKE_CODEX_MODEL is the model in its configuration.
writeFileSync(
  join(bin, 'codex'),
  `#!${process.execPath}
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chmodSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { events, command, hooksFile } from ${JSON.stringify(adapter)};
const argv = process.argv.slice(2);
if (argv[0] === '--version') console.log('codex-cli 0.174.0');
else if (argv[0] === 'app-server') {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    const m = JSON.parse(line);
    const reply = (result) => console.log(JSON.stringify({ id: m.id, result }));
    if (m.method === 'initialize') reply({});
    if (m.method === 'config/read')
      reply({ config: { model: process.env.FAKE_CODEX_MODEL ?? null } });
    if (m.method === 'model/list')
      reply(
        m.params.cursor === 'page-2'
          ? { data: [{ id: 'gpt-5.5', model: 'gpt-5.5', isDefault: false }], nextCursor: null }
          : {
              data: [
                { id: 'gpt-5.4', model: 'gpt-5.4', isDefault: true },
                { id: 'old', model: 'gpt-4', hidden: true },
              ],
              nextCursor: 'page-2',
            },
      );
    if (m.method === 'hooks/list') {
      const dir = m.params.cwds[0];
      if (process.env.FAKE_CODEX_DISABLE_KIT && dir === ${JSON.stringify(cwd)})
        chmodSync(${JSON.stringify(target)}, 0o644);
      const hooks = Object.keys(events).map((e) => ({
        eventName: e[0].toLowerCase() + e.slice(1),
        command: command(e),
        sourcePath: join(dir, hooksFile),
        matcher: null,
        enabled: true,
        async: false,
        handlerType: 'command',
        trustStatus: 'trusted',
      }));
      reply({ data: [{ cwd: dir, hooks, errors: [] }] });
    }
  });
} else if (argv[0] === 'exec') {
  const link = readlinkSync(join(process.env.PATH.split(delimiter)[0], 'code-kit'));
  // Exercise the real hooks while this process owns the lane. No host tool runs.
  const hook = (hook_event_name, tool_name, status = 0) => {
    const result = spawnSync('code-kit', ['hook', 'codex', hook_event_name], {
      input: JSON.stringify({
        cwd: process.cwd(), session_id: 'worker', hook_event_name, tool_name, tool_input: {},
      }),
      encoding: 'utf8',
    });
    assert.equal(result.status, status, (tool_name ?? hook_event_name) + ': ' + result.stderr);
    return result.stderr;
  };
  hook('SessionStart');
  for (const name of ['request_user_input', 'request_user_input_async', 'send_message_to_user_async'])
    assert.match(hook('PreToolUse', name, 2), /assigned lane tools/);
  hook('PreToolUse', 'list_agent_models');
  hook('PostToolUse', 'list_agent_models');
  writeFileSync(
    process.env.FAKE_CODEX_LOG,
    JSON.stringify({ argv, stdin: readFileSync(0, 'utf8'), cwd: process.cwd(), link }),
  );
  process.exit(1);
} else process.exit(64);
`,
);
chmodSync(join(bin, 'codex'), 0o755);
const git = (...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim();
const node = (...args) =>
  spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 60000 });
const kit = (...args) => node(cli, ...args);
const put = (rel, body) => {
  mkdirSync(dirname(join(cwd, rel)), { recursive: true });
  writeFileSync(join(cwd, rel), body);
};
const lane = join(cwd, '.code-kit/worktrees/lane-web');
const plain = ['exec', '--sandbox', 'workspace-write', '--model', 'gpt-5.4', '--cd', lane, '-'];
const routed = ['exec', '--sandbox', 'workspace-write', '--model', 'gpt-5.5', '--cd', lane, '-'];
const refused = (result, pattern, what) => {
  assert.equal(result.status, 1, what + ': ' + result.stdout + result.stderr);
  assert.match(result.stderr, pattern, what);
  assert.ok(!existsSync(log), what + ' started a worker');
  assert.deepEqual(laneClaims(cwd), [], what + ' left a claim');
};
try {
  git('init', '-q', '-b', 'main');
  git('commit', '--allow-empty', '-qm', 'start');
  put('apps/office/b.txt', 'Before\n');
  put('docs/spec/office.md', '### TEST-1 Office files\n\nWrite Hello and World to two files.\n');
  put(
    'docs/spec/plan.md',
    '### ST-1 Office files\n\n**Lane:** web\n**Requirements:** TEST-1\n**Depends on:** none\n**Status:** todo\n\nBuild both files.\n',
  );
  put('.code-kit/config.draft.json', readFileSync(join(here, 'fixture.json'), 'utf8'));
  const init = kit('init');
  assert.equal(init.status, 0, init.stderr);
  git('add', '-A');
  git('commit', '-qm', 'Setup');
  const base = git('rev-parse', 'HEAD');

  // WIRE-2. The launcher and registry driver use absolute Node paths. Control
  // hook command discovery independently of any global installs.
  const dry = (...extra) => kit('run', 'ST-1', '--tool', 'codex', ...extra, '--dry-run', '--json');
  const nodeBin = join(root, 'Node tools');
  const kitBin = join(root, 'Code Kit tools');
  mkdirSync(nodeBin);
  mkdirSync(kitBin);
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
  symlinkSync(process.execPath, join(nodeBin, 'node'));
  symlinkSync(cli, join(kitBin, 'code-kit'));
  const invalid = join(root, 'Invalid tools');
  mkdirSync(invalid);
  writeFileSync(join(invalid, 'code-kit'), '', { mode: 0o644 });
  mkdirSync(join(invalid, 'node'));

  // Without the runner's private link, preflight needs both commands on PATH.
  const bare = () =>
    node(
      '--input-type=module',
      '-e',
      `import { preflight } from ${JSON.stringify(adapter)};
       await preflight(process.cwd(), process.cwd());`,
    );
  for (const [dirs, missing] of [
    [[], 'code-kit or node'],
    [[nodeBin], 'code-kit'],
    [[kitBin], 'node'],
    [[invalid], 'code-kit or node'],
    [['../Node tools', '../Code Kit tools'], 'code-kit or node'],
  ]) {
    env.PATH = [bin, ...dirs].join(delimiter);
    refused(bare(), new RegExp('Codex hooks cannot find ' + missing + ' on PATH.*Add'), env.PATH);
  }
  env.PATH = [bin, invalid, nodeBin, kitBin].join(delimiter);
  const found = bare();
  assert.equal(found.status, 0, found.stderr);
  console.log('ok   WIRE-2 independent preflight requires both commands on absolute PATH entries');

  const args = ['run', 'ST-1', '--tool', 'codex'];
  const noClaim = (entry, pattern, what) => {
    refused(node(entry, ...args, '--dry-run'), pattern, what + ' at preview');
    refused(node(entry, ...args), pattern, what + ' at launch');
    assert.ok(!existsSync(lane), what + ' made the lane worktree');
    assert.ok(!existsSync(join(cwd, '.code-kit/state/lanes')), what + ' took a claim');
  };
  env.PATH = bin;
  noClaim(cli, /Codex hooks cannot find node on PATH.*Add/, 'missing node');
  env.PATH = [bin, invalid, '../Node tools'].join(delimiter);
  noClaim(cli, /Codex hooks cannot find node on PATH.*Add/, 'directory and relative node');

  // Use a second entry point so Node can start even when the actual private
  // link target is broken. An unrelated working code-kit on PATH cannot help.
  const entry = join(install, 'bin/launcher.mjs');
  mkdirSync(dirname(entry), { recursive: true });
  copyFileSync(cli, entry);
  cpSync(join(here, '../hooks'), join(install, 'hooks'), { recursive: true });
  for (const name of ['templates', 'skills', '.claude-plugin', 'package.json'])
    symlinkSync(join(here, '..', name), join(install, name));
  env.PATH = [bin, nodeBin, kitBin].join(delimiter);
  const broken = /Codex hooks.*readable and executable.*Local Code Kit\/bin\/code-kit\.mjs/;
  noClaim(entry, broken, 'missing CLI');
  mkdirSync(target);
  noClaim(entry, broken, 'CLI directory');
  rmSync(target, { recursive: true });
  copyFileSync(cli, target);
  chmodSync(target, 0o644);
  noClaim(entry, broken, 'non-executable CLI');
  chmodSync(target, 0o111);
  noClaim(entry, broken, 'unreadable CLI');
  chmodSync(target, 0o755);
  console.log('ok   WIRE-2 invalid managed hook commands stop preview and launch before a claim');

  // A dry run builds the worker as a launch would, and starts nothing. Without --model, the lane
  // runs on the default Codex lists, named outright rather than left to codex exec.
  // Only Git, Codex and Node are available for both preview and launch.
  env.PATH = [bin, nodeBin].join(delimiter);
  const unrouted = dry();
  assert.equal(unrouted.status, 0, unrouted.stderr);
  const shown = JSON.parse(unrouted.stdout);
  assert.deepEqual(shown.worker, { command: 'codex', args: plain, cwd: lane });
  assert.equal(shown.launched, false);
  assert.equal(shown.model, 'gpt-5.4');
  const preview = dry('--model', 'gpt-5.5');
  assert.equal(preview.status, 0, preview.stderr);
  const planned = JSON.parse(preview.stdout);
  assert.deepEqual(planned.worker.args, routed);
  assert.equal(planned.model, 'gpt-5.5');
  assert.ok(!('provider' in planned));
  assert.match(planned.message, /^Nothing launched\. The codex worker would run: codex exec /);
  assert.ok(!existsSync(log), 'a dry run started a worker');
  assert.ok(!existsSync(lane), 'a dry run made the lane worktree');
  assert.deepEqual(laneClaims(cwd), []);
  console.log('ok   PROC-3 a dry run shows the routed worker command, and launches nothing');

  // Every routing mistake is refused before anything starts, in the dry run as at launch.
  refused(dry('--provider', 'ollama'), /doesn't take --provider/, 'a provider');
  refused(
    kit('run', 'ST-1', '--tool', 'codex', '--provider=ollama', '--', 'brief'),
    /doesn't take --provider/,
    'a provider at launch',
  );
  refused(dry('--model', '-c'), /model name of letters/, 'a model that is a flag');
  refused(dry('--model', 'a b'), /model name of letters/, 'a model with a space');
  refused(dry('--oss', '--local-provider', 'ollama'), /doesn't take --oss --local-provider/, 'raw');
  refused(dry('-m', 'gpt-5.5'), /doesn't take -m/, 'short flag');
  refused(kit('run', 'ST-1', '--tool', 'codex', '--model'), /Give --model a value/, 'no value');
  refused(dry('--tool', 'claude'), /Give --tool once/, 'a repeated option');
  refused(
    dry('--model', 'gpt-6.3'),
    /"gpt-6\.3" is not available.*with --model.*Available models: gpt-5\.4, gpt-5\.5\./,
    'a model this CLI cannot run',
  );
  env.FAKE_CODEX_MODEL = 'gpt-6.3';
  refused(
    dry(),
    /"gpt-6\.3" is not available.*\.codex\/config\.toml/,
    'a configured model it cannot run',
  );
  const configured = dry('--model', 'gpt-5.5');
  assert.equal(configured.status, 0, configured.stderr);
  assert.equal(JSON.parse(configured.stdout).model, 'gpt-5.5', '--model beats the configuration');
  env.FAKE_CODEX_MODEL = 'gpt-5.5';
  assert.equal(JSON.parse(dry().stdout).model, 'gpt-5.5', 'the configured model is used');
  delete env.FAKE_CODEX_MODEL;
  console.log(
    'ok   PROC-3 a provider, a bad model, raw flags and a model Codex cannot run fail closed',
  );

  // At launch the route reaches `codex exec` itself, and only the brief reaches the worker's prompt.
  const run = kit(
    'run',
    'ST-1',
    '--tool',
    'codex',
    '--model',
    'gpt-5.5',
    '--',
    'Keep the office files short. --model is a word here.',
  );
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, /Lane process stopped \(1\)/);
  assert.ok(existsSync(log), run.stderr);
  const worker = JSON.parse(readFileSync(log, 'utf8'));
  assert.equal(worker.link, cli);
  assert.deepEqual(worker.argv, routed);
  assert.equal(worker.cwd, lane);
  assert.match(worker.stdin, /Keep the office files short\. --model is a word here\.$/);
  assert.ok(!worker.stdin.includes('gpt-5.5'), 'the model leaked into the prompt');
  assert.deepEqual(laneClaims(cwd), []);
  assert.equal(git('rev-parse', 'web/st-1'), base);
  assert.equal(git('-C', lane, 'status', '--porcelain'), '');
  const events = readEvents(cwd, 'ST-1');
  assert.ok(events.some((e) => e.kind === 'stopped' && e.tool === 'codex'));
  assert.ok(!events.some((e) => e.kind === 'handback'));
  console.log('ok   PROC-3 the model reaches codex exec, and the brief stays the brief');

  // A lane which picked up the lead's wiring can be level with the lead
  // while its reviewed head is still ahead of the protected base.
  git('switch', '-qc', 'lead/setup');
  put('docs/setup.md', 'Updated project instructions.\n');
  git('add', 'docs/setup.md');
  git('commit', '-qm', 'Refresh the project instructions');
  git('-C', lane, 'merge', '--ff-only', 'lead/setup');
  const back = kit('sent-back', 'web/st-1', '--reason', 'Restore the incomplete work');
  assert.equal(back.status, 0, back.stderr);
  // The first registry read removes execute permission after the initial check.
  // A working code-kit on PATH must not mask the change in the lane checkout.
  rmSync(log);
  env.PATH = [bin, nodeBin, kitBin].join(delimiter);
  env.FAKE_CODEX_DISABLE_KIT = '1';
  refused(node(entry, ...args), broken, 'CLI disabled between checks');
  delete env.FAKE_CODEX_DISABLE_KIT;
  env.PATH = [bin, nodeBin].join(delimiter);
  console.log('ok   WIRE-2 the private CLI is checked again before the worker starts');
  const replay = dry('--model', 'gpt-5.5');
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(JSON.parse(replay.stdout).branch, 'web/st-1');
  git('switch', '-q', 'main');
  git('merge', '--ff-only', 'lead/setup');
  assert.equal(dry('--model', 'gpt-5.5').status, 1, 'the head has now landed on main');
  assert.deepEqual(laneClaims(cwd), []);
  console.log('ok   PROC-1 sent-back lanes use the same protected base as status');
} finally {
  rmSync(root, { recursive: true, force: true });
}
