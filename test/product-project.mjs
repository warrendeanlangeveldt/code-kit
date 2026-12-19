// A real Git repository shared by the contract tests and the validation timing comparison.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maintain } from '../hooks/lib/record.mjs';
import { keptCheckoutOf } from '../hooks/lib/checkout.mjs';

export const cli = fileURLToPath(new URL('../bin/code-kit.mjs', import.meta.url));
export async function withRepository(temp, name, body) {
  const root = join(temp, name);
  mkdirSync(root);
  const log = join(temp, name + '.log');
  writeFileSync(log, '');
  const env = {
    ...process.env,
    LOG: log,
    GIT_AUTHOR_NAME: 'Builder',
    GIT_AUTHOR_EMAIL: 'builder@example.org',
    GIT_COMMITTER_NAME: 'Builder',
    GIT_COMMITTER_EMAIL: 'builder@example.org',
  };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CLAUDE_PROJECT_DIR;
  delete env.CODE_KIT_RUN;
  const git = (...args) => execFileSync('git', args, { env, cwd: root, encoding: 'utf8' }).trim();
  const put = (file, data) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), typeof data === 'string' ? data : JSON.stringify(data));
  };
  const run = (args, code = 0) => {
    const r = spawnSync(process.execPath, [cli, ...args], { env, cwd: root, encoding: 'utf8' });
    assert.equal(r.status, code, args.join(' ') + '\n' + r.stdout + r.stderr);
    return code ? r.stdout + r.stderr : r.stdout;
  };
  const json = (...args) => JSON.parse(run([...args, '--json']));
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-qm', message);
  };
  const branch = (b, files) => {
    git('switch', '-qc', b, 'main');
    for (const [file, data] of Object.entries(files)) put(file, data);
    commit(b);
    git('switch', '-q', 'main');
  };
  git('init', '-q', '-b', 'main');
  maintain(root);
  put('.gitignore', '.code-kit/state/\n.code-kit/approvals/\n');
  put('spec/lookup.md', '### LOOKUP-1 Retrieve a value\n### LOOKUP-2 List values\n');
  put('spec/plan.md', '## A usable lookup\n');
  const config = {
    version: 1,
    setup: 3,
    lead: { paths: ['spec/**', 'scripts/**'] },
    docs: { specs: 'spec', plan: 'spec/plan.md' },
    lanes: {
      data: { paths: ['lib/**'], agent: 'storage' },
      tools: { paths: ['cli/**'], agent: 'shell' },
    },
    branches: { protected: ['main'] },
    approvals: { delegate: { merge: true } },
    product: { mode: 'enforce', sources: ['spec/model.json'] },
    checks: [],
  };
  const module = {
    dsl: { type: 'module', version: 1 },
    id: 'db',
    owner: 'data',
    files: ['lib/**'],
    provides: [
      {
        id: 'lookup@1',
        kind: 'contract',
        files: ['lib/lookup.mjs'],
        guarantees: [{ id: 'absent', expect: 'An unknown key returns null.', proof: ['absent'] }],
      },
      { id: 'read', kind: 'action', uses: ['lookup@1'] },
    ],
  };
  const feature = {
    dsl: { type: 'feature', version: 1 },
    id: 'find',
    status: 'approved',
    outcome: 'Find an empty value.',
    owner: 'tools',
    requirements: ['LOOKUP-1'],
    through: ['read'],
    files: ['cli/**'],
    scenarios: [{ id: 'stored', expect: 'An empty string survives.', proof: ['empty'] }],
  };
  const listing = {
    ...feature,
    id: 'list',
    outcome: 'List all keys.',
    through: ['lookup@1'],
    requirements: ['LOOKUP-2'],
    files: ['report/**'],
    scenarios: [{ id: 'keys', expect: 'The key appears.', proof: ['list'] }],
  };
  const model = [module, feature, listing];
  const save = () => {
    put('.code-kit/config.json', config);
    put('spec/model.json', model);
  };
  const story = (id, lane, extra = '') =>
    '### ST-' +
    id +
    ' Retrieve the key\n**Lane:** ' +
    lane +
    '\n**Epic:** retrieval\n**Scenarios:** find/stored\n**Requirements:** LOOKUP-1\n**Status:** todo\n' +
    extra +
    '\n';
  try {
    await body({
      root,
      env,
      log,
      git,
      put,
      run,
      json,
      commit,
      branch,
      config,
      model,
      save,
      story,
      count: (what) =>
        readFileSync(log, 'utf8')
          .split('\n')
          .filter((x) => x === what).length,
    });
  } finally {
    for (const prefix of ['merge', 'impact', 'fix', 'handoff', 'providers', 'branch-impact']) {
      const kept = keptCheckoutOf(root, 'code-kit-' + prefix + '-');
      for (const path of [kept, kept + '.installs.json', kept + '.installs.count', kept + '.lock'])
        if (existsSync(path)) rmSync(path, { recursive: true, force: true });
    }
  }
}
