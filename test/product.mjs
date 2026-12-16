// MODEL-1..3 and EPIC-1..5. Every invocation is a new lead process in a disposable repository.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  mkdtempSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { maintain } from '../hooks/lib/record.mjs';
import { keptCheckoutOf } from '../hooks/lib/checkout.mjs';
import { reporter } from './proofs.mjs';

const proof = reporter('product');

const cli = fileURLToPath(new URL('../bin/code-kit.mjs', import.meta.url));
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-product-')));
const repository = async (name, body) => {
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
  proof.pass(name, 'product ' + name);
};
const fingerprint = 'node scripts/inputs.mjs';
const suite = {
  name: 'Lookup journey',
  id: 'journey',
  phase: 'epic',
  files: ['**'],
  proofs: ['empty', 'absent', 'list'],
  run: ['node scripts/journey.mjs'],
  fingerprint,
};
const initJourney = ({ config, put, save, story, commit, branch }, beforeTools = null) => {
  config.checks.push(
    { name: 'syntax', files: ['lib/lookup.mjs'], run: ['node --check lib/lookup.mjs'] },
    suite,
  );
  save();
  put(
    'spec/plan.md',
    '## Lookup\n' +
      story(1, 'data') +
      story(2, 'tools', '**Depends on:** ST-1\n') +
      story(3, 'tools'),
  );
  put(
    'scripts/inputs.mjs',
    "console.log(JSON.stringify({dependencies:'builtins',tools:process.version,fixtures:'v1',environment:process.argv[2]??process.env.INPUT??'local'}))",
  );
  put(
    'scripts/journey.mjs',
    `import {appendFileSync} from 'node:fs';
    import assert from 'node:assert/strict';
    import {get} from '../cli/get.mjs';
    import {list} from '../cli/list.mjs';
    appendFileSync(process.env.LOG,'journey\\n');
    assert.equal(get('a'),'');assert.equal(get('x'),null);assert.deepEqual(list(),['a']);
    if(process.env.PAUSE){
      const {existsSync,writeFileSync}=await import('node:fs');
      writeFileSync(process.env.PAUSE,'running');
      const until=Date.now()+120000;
      while(existsSync(process.env.PAUSE)&&Date.now()<until)await new Promise(done=>setTimeout(done,50));
    }
    if(process.env.ADVANCE){
      const {execFileSync}=await import('node:child_process');
      execFileSync('git',['-C',process.env.ADVANCE,'commit','-qm','Concurrent change','--allow-empty']);
    }
    if(process.env.BAD)throw Error('private output');
    console.log(JSON.stringify({passed:process.env.EMPTY?[]:['absent','list','empty']}));`,
  );
  commit('Agree scope');
  branch('data/st-1', { 'lib/lookup.mjs': "export const values=new Map([['a','']]);" });
  beforeTools?.();
  branch('tools/st-2', {
    'cli/get.mjs':
      "import {values} from '../lib/lookup.mjs'; export const get=k=>values.get(k)??null;",
  });
  branch('tools/st-3', {
    'cli/list.mjs':
      "import {values} from '../lib/lookup.mjs'; export const list=()=>[...values.keys()];",
  });
};
const queueAll = (run) => {
  for (const b of ['data/st-1', 'tools/st-2', 'tools/st-3']) run(['queue', 'add', b]);
};
try {
  await repository('model', ({ config, model, put, save, commit, json, run, story }) => {
    config.product.mode = 'preview';
    save();
    commit('Define product');
    const initial = json('impact');
    assert.equal(initial.proposals.length, 2);
    assert.equal(initial.obligations.length, 3);
    assert.equal(initial.gaps.length, 3);
    assert.deepEqual(json('status').product.gaps, initial.gaps);
    assert.match(run(['queue', 'validate'], 1), /queue is empty/i);
    model[1].requirements = ['LOOKUP-9'];
    save();
    assert.match(run(['impact'], 1), /missing or removed requirement LOOKUP-9/);
    model[1].requirements = ['LOOKUP-1'];
    model[1].through = ['lookup@2'];
    save();
    assert.match(run(['impact'], 1), /invalid surface dependency/);
    model[1].through = ['read'];
    put('spec/plan.md', story(1, 'data'));
    config.product = { mode: 'preview', map: 'node scripts/map.mjs' };
    put(
      'scripts/map.mjs',
      "import fs from 'node:fs';console.log(JSON.stringify(JSON.parse(fs.readFileSync('schema.json')).inventory))",
    );
    put('schema.json', { inventory: model });
    save();
    commit('Adopt inventory');
    put('spec/plan.md', story(1, 'tools'));
    assert.equal(json('impact', '--story', 'ST-1').proposals[0].stories[0].branch, 'tools/st-1');
    model[0].provides[0].guarantees[0].expect = 'Missing keys return undefined.';
    put('schema.json', { inventory: model });
    const after = json('impact');
    assert(after.drift.includes('lookup@1'));
    assert.deepEqual(
      after.features.map((f) => f.id),
      ['find', 'list'],
    );
    assert.equal(json('impact', '--for', 'lib/lookup.mjs').features.length, 2);
    put('lib/key.py', 'def key(value): return value');
    put('cli/find.py', 'from lib.key import key');
    commit('ST-1 link imports');
    assert(
      json('impact', '--for', 'lib/key.py')
        .features.find((f) => f.id === 'find')
        .path.includes('cli/find.py'),
    );
    assert.deepEqual(json('impact', '--for', 'other.rs').unmapped, ['other.rs']);
  });
  await repository('landing', (ctx) => {
    const { git, run, json, count } = ctx;
    initJourney(ctx, () => {
      assert.equal(json('status').stories[1].state, 'blocked');
      const planned = json('epic', 'retrieval');
      assert.equal(planned.action, 'develop');
      assert(planned.checks.some((c) => c.id === 'journey' && c.phase === 'epic'));
      assert(planned.obligations.some((o) => o.id === 'find/stored'));
      run(['queue', 'add', 'data/st-1']);
      const dependent = json('status').stories[1];
      assert.equal(dependent.state, 'ready');
      assert.equal(dependent.provisional[0].commit, git('rev-parse', 'data/st-1'));
    });
    const original = git('rev-parse', 'main');
    git('switch', '-q', 'tools/st-2');
    git('merge', '--no-edit', '-q', 'data/st-1');
    run(['verify', '--base', 'main']);
    git('switch', '-q', 'main');
    assert.match(run(['queue', 'validate'], 1), /incomplete/);
    assert.match(run(['merge', 'data/st-1', '--delegated'], 1), /queue every branch/);
    for (const b of ['tools/st-2', 'tools/st-3']) run(['queue', 'add', b]);
    assert.equal(count('journey'), 0);
    run(['queue', 'validate']);
    assert.equal(git('rev-parse', 'main'), original);
    const review = json('epic', 'retrieval');
    assert.equal(review.coverage.passed, 3);
    assert.deepEqual(review.runs[0].stories, ['ST-1', 'ST-2', 'ST-3']);
    assert.equal(json('next').epics[0].action, 'merge');
    assert.equal(json('board').next.epics[0].coverage.passed, 3);
    run(['queue', 'validate']);
    run(['queue', 'merge', '--delegated']);
    assert.equal(count('journey'), 1);
    assert.equal(git('rev-parse', 'main^{tree}'), review.candidate);
    assert.equal(json('epic', 'retrieval').metrics.reused, 2);
    assert.equal(json('epic', 'retrieval').action, 'integrated');
    assert(json('queue').every((e) => e.state === 'merged'));
  });
  await repository('recovery', (ctx) => {
    const { run, json, config, env, count, commit, put } = ctx;
    config.checks.push({
      name: 'Integrity',
      files: ['**'],
      id: 'integrity',
      phase: 'epic',
      run: ['node --check cli/get.mjs'],
      fingerprint: 'node scripts/inputs.mjs stable',
    });
    initJourney(ctx);
    queueAll(run);
    env.BAD = '1';
    assert.match(run(['queue', 'validate'], 1), /journey failed/);
    assert(!JSON.stringify(json('epic', 'retrieval')).includes('private output'));
    assert.equal(json('next').epics[0].action, 'fix');
    delete env.BAD;
    env.EMPTY = '1';
    assert.match(run(['queue', 'validate'], 1), /journey incomplete/);
    delete env.EMPTY;
    run(['queue', 'validate']);
    assert.equal(json('epic', 'retrieval').metrics.executions, 4);
    env.INPUT = 'different';
    run(['queue', 'validate']);
    assert.equal(count('journey'), 4);
    assert.equal(json('epic', 'retrieval').metrics.executions, 5);
    put('spec/heading.md', '# Revision');
    commit('Advance base');
    assert.equal(json('epic', 'retrieval').action, 'reassess');
    run(['queue', 'validate']);
    assert.equal(count('journey'), 5);
  });
  await repository('interruption', async (ctx) => {
    const { run, json, root, env, config, count, git } = ctx;
    config.checks.push({
      name: 'Syntax',
      id: 'syntax',
      phase: 'epic',
      files: ['**'],
      run: ['node --check cli/get.mjs'],
      fingerprint,
    });
    initJourney(ctx);
    queueAll(run);
    const marker = join(temp, 'running');
    const child = spawn(process.execPath, [cli, 'queue', 'validate'], {
      cwd: root,
      env: { ...env, PAUSE: marker },
      stdio: 'ignore',
    });
    const stopped = once(child, 'exit');
    try {
      const until = Date.now() + 180000;
      while (!existsSync(marker) && child.exitCode === null && Date.now() < until) await delay(100);
      assert(existsSync(marker), 'The integrated test must start before interrupting it.');
      assert.match(run(['queue', 'validate'], 1), /being merged now|just started/);
    } finally {
      child.kill('SIGKILL');
      await stopped;
      rmSync(marker, { force: true });
    }
    assert.equal(count('journey'), 1);
    run(['queue', 'validate']);
    const recovered = json('epic', 'retrieval');
    assert.equal(recovered.runs.filter((r) => r.check === 'syntax').length, 1);
    assert.equal(recovered.runs.filter((r) => r.outcome === 'interrupted').length, 1);
    assert.equal(recovered.action, 'merge');
    env.ADVANCE = root;
    env.INPUT = 'changed';
    assert.match(run(['queue', 'merge', '--delegated'], 1), /changed during validation/);
    assert.equal(git('log', '-1', '--format=%s', 'main'), 'Concurrent change');
    assert.equal(json('epic', 'retrieval').action, 'reassess');
  });
  await repository('ownership', (ctx) => {
    const { run, config, count } = ctx;
    config.checks.push({
      name: 'Restricted',
      id: 'restricted',
      phase: 'epic',
      files: ['cli/list.mjs'],
      owners: ['data'],
      run: ['node --check cli/list.mjs'],
    });
    initJourney(ctx);
    queueAll(run);
    assert.match(run(['queue', 'merge', '--delegated'], 1), /does not own/);
    assert.equal(count('journey'), 0);
  });
  await repository('binding', (ctx) => {
    const { config, run, save, commit, count } = ctx;
    initJourney(ctx);
    config.checks = config.checks.filter((k) => k.id !== 'journey');
    save();
    commit('Remove binding');
    queueAll(run);
    assert.match(run(['queue', 'merge', '--delegated'], 1), /Bind empty/);
    assert.equal(count('journey'), 0);
  });
  await repository('review', (ctx) => {
    const { config, run, json, count } = ctx;
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const email = 'reviewer@example.org';
    config.product.reviewer = email;
    config.product.manual = { usable: email };
    ctx.model[1].scenarios[0].proof.push('usable');
    config.product.keys = { [email]: publicKey.export({ type: 'spki', format: 'pem' }) };
    initJourney(ctx);
    queueAll(run);
    assert.match(run(['queue', 'merge', '--delegated'], 1), /Request acceptance/);
    const { challenge } = json('epic', 'retrieval').decisions[0];
    const signature = sign(null, Buffer.from(challenge), privateKey).toString('base64');
    assert.match(
      run(['queue', 'accept', 'retrieval', challenge, 'bad', '--person'], 1),
      /signature/,
    );
    run(['queue', 'accept', 'retrieval', challenge, signature, '--person']);
    assert.equal(json('epic', 'retrieval').coverage.passed, 4);
    run(['queue', 'merge', '--delegated']);
    assert.equal(count('journey'), 1);
  });
  await repository('fix', ({ config, put, save, story, commit, git, run, env, count }) => {
    config.checks = [
      suite,
      {
        name: 'Empty strings',
        id: 'empty-fix',
        phase: 'regression',
        assertion: 'empty',
        files: ['cli/*.test.mjs'],
        run: ['node cli/get.test.mjs'],
      },
    ];
    save();
    put(
      'spec/plan.md',
      story(1, 'tools', '**Fixes:** empty strings disappear\n**Regression:** empty-fix\n'),
    );
    put('cli/get.mjs', 'export const read=v=>v||null;');
    commit('Original');
    git('switch', '-qc', 'tools/st-1');
    put('cli/get.mjs', 'export const read=v=>v??null;');
    put(
      'cli/get.test.mjs',
      `import {read} from './get.mjs';import {appendFileSync} from 'node:fs';import assert from 'node:assert/strict';
    appendFileSync(process.env.LOG,'focused\\n');
    let outcome='passed';
    if(process.env.CRASH && read('')===null)throw Error('startup');
    try{assert.equal(read(''),'')}catch(e){if(e.code!=='ERR_ASSERTION')throw e;outcome='assertion-failed';process.exitCode=1}
    console.log(JSON.stringify({assertion:'empty',selected:1,file:'cli/get.test.mjs',outcome}));`,
    );
    commit('Fix empty values');
    run(['verify', '--base', 'main']);
    assert.equal(count('focused'), 2);
    env.CRASH = '1';
    assert.match(run(['verify', '--base', 'main', '--no-checks'], 1), /Reproduce assertion/);
    assert.equal(count('journey'), 0);
  });
  proof.finish();
} finally {
  rmSync(temp, { recursive: true, force: true });
}
