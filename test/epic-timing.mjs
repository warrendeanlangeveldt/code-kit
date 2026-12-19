// EPIC-6. Compare three reviews and one grouped landing with identical files,
// assertions and focused checks. Only the timing policy changes. No sleeps.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withRepository } from './product-project.mjs';

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'code-kit-timing-')));
const results = [];
const withUnits = process.argv.includes('--with-units');
try {
  await withRepository(
    temp,
    'adoption',
    ({ config, put, save, story, commit, run, json, git, count }) => {
      const product = config.product;
      delete config.product;
      config.checks = [{ name: 'Existing suite', files: ['**'], run: ['npm test'] }];
      save();
      put('spec/plan.md', story(1, 'tools').replace(/^\*\*(Epic|Scenarios):.*\n/gm, ''));
      put('lib/lookup.mjs', "export const values=new Map([['a','']]);");
      put(
        'cli/lookup.test.mjs',
        "import assert from 'node:assert/strict'; import {values} from '../lib/lookup.mjs'; assert.equal(values.get('a'),'');",
      );
      put(
        '.github/workflows/tests.yml',
        'on: pull_request\njobs:\n  test:\n    steps:\n      - run: npm test\n',
      );
      commit('Start with story checks');
      const live = json('init', '--dry-run');
      assert.equal(live.mode, 'off');
      assert.equal(live.checks[0].candidate, true);
      assert.equal(live.testFiles, 1);
      assert.deepEqual(live.unlinked, ['ST-1']);
      assert(live.ci.some((c) => c.kind === 'every-pr'));
      const draft = '.code-kit/config.draft.json';
      put(
        'scripts/marker.mjs',
        "import fs from 'node:fs';fs.appendFileSync(process.env.LOG,'ran\\n');",
      );
      config.product = { mode: 'preview', map: 'node scripts/marker.mjs' };
      Object.assign(config.checks[0], {
        phase: 'epic',
        id: 'lookup',
        fingerprint: 'node scripts/marker.mjs',
      });
      put(draft, config);
      const before = git('status', '--porcelain');
      const plan = json('init', '--dry-run', '--config', draft);
      assert.equal(plan.mode, 'preview');
      assert.equal(plan.baseMode, 'off');
      assert.equal(plan.checks[0].phase, 'immediate');
      assert.equal(plan.checks[0].configured, 'epic');
      assert.equal(plan.checks[0].reuse, 'matching inputs');
      assert(plan.problems.some((p) => p.includes('mapper')));
      assert.match(run(['init', '--dry-run']), /epic after adoption/);
      assert.match(run(['diff', '--config', draft]), /phase .*epic/);
      assert.equal(count('ran'), 0);
      assert.equal(git('status', '--porcelain'), before);
      config.product = product;
      put(draft, config);
      assert(json('init', '--dry-run').problems.some((p) => p.includes('Bind empty')));
    },
  );
  for (const mode of ['preview', 'enforce']) {
    await withRepository(
      temp,
      mode,
      ({ config, put, git, run, json, story, branch, save, commit, count, env, root }) => {
        const initial = json('init', '--dry-run');
        assert.equal(initial.mode, 'off');
        assert.equal(initial.base, 'main');
        assert(!existsSync(join(root, '.code-kit/config.json')));
        assert(!existsSync(join(root, 'AGENTS.md')));
        config.product.mode = mode;
        config.checks = [
          { name: 'Focused lookup', files: ['**'], run: ['node scripts/focused.mjs'] },
          {
            name: 'Lookup journey',
            id: 'journey',
            phase: 'epic',
            files: ['**'],
            proofs: ['absent', 'empty', 'list'],
            run: ['node scripts/journey.mjs'],
            fresh: 'Compare actual executions on each candidate.',
          },
        ];
        save();
        const branches = ['data/st-1', 'tools/st-2', 'tools/st-3'];
        put('spec/plan.md', story(1, 'data') + story(2, 'tools') + story(3, 'tools'));
        put('lib/lookup.mjs', "export const values=new Map([['a','']]);");
        put(
          'cli/get.mjs',
          "import {values} from '../lib/lookup.mjs'; export const get=k=>values.has(k)?values.get(k):null;",
        );
        put(
          'cli/list.mjs',
          "import {values} from '../lib/lookup.mjs'; export const list=()=>Array.from(values.keys());",
        );
        put(
          'scripts/focused.mjs',
          `
        import {appendFileSync} from 'node:fs';
        import assert from 'node:assert/strict';
        import {get} from '../cli/get.mjs';
        assert.equal(get('a'),'');
        appendFileSync(process.env.LOG,'focused\\n');`,
        );
        put(
          'scripts/journey.mjs',
          `
        import {execFileSync} from 'node:child_process';
        import {appendFileSync} from 'node:fs';
        import assert from 'node:assert/strict';
        import {get} from '../cli/get.mjs';
        import {list} from '../cli/list.mjs';
        assert.equal(get('missing'),null);
        assert.equal(get('a'),'');
        assert.deepEqual(list(),['a']);
        if (process.env.UNIT_ROOT) execFileSync(process.execPath,
          ['--test','test/units.test.mjs','test/recordreads.test.mjs'],{cwd:process.env.UNIT_ROOT});
        appendFileSync(process.env.LOG,'broad\\n');
        console.log(JSON.stringify({passed:['absent','empty','list']}));`,
        );
        if (withUnits) env.UNIT_ROOT = fileURLToPath(new URL('../', import.meta.url));
        else delete env.UNIT_ROOT;
        commit('Agree on the lookup behaviour');
        const schedule = json('init', '--dry-run');
        assert.deepEqual(schedule.problems, []);
        assert.equal(schedule.obligations, 3);
        assert.deepEqual(schedule.epics, [{ id: 'retrieval', stories: ['ST-1', 'ST-2', 'ST-3'] }]);
        assert.equal(schedule.baseMode, mode);
        const integrated = mode === 'enforce';
        assert.deepEqual(
          schedule.checks.map((c) => c.phase),
          ['immediate', integrated ? 'epic' : 'immediate'],
        );
        const lane = run(['instructions', 'show', 'lane', 'data']);
        assert.equal(lane.includes('run the full suite once'), !integrated);
        assert.equal(lane.includes('Leave epic checks to the queue'), integrated);
        assert.equal(run(['instructions', 'show', 'lead']).includes('queue validate'), integrated);
        assert.equal(count('broad'), 0);
        branch(branches[0], {
          'lib/lookup.mjs': "export const values=new Map(Object.entries({a:''}));",
        });
        branch(branches[1], {
          'cli/get.mjs':
            "import {values} from '../lib/lookup.mjs'; export const get=k=>values.get(k)??null;",
        });
        branch(branches[2], {
          'cli/list.mjs':
            "import {values} from '../lib/lookup.mjs'; export const list=()=>[...values.keys()];",
        });
        const start = performance.now();
        for (const b of branches) {
          git('switch', '-q', b);
          run(['verify', '--base', 'main']);
          git('switch', '-q', 'main');
          run([
            'queue',
            'add',
            b,
            ...(!integrated && b === branches[0] ? ['--with', branches.slice(1).join(',')] : []),
          ]);
        }
        assert.equal(count('broad'), integrated ? 0 : 3);
        assert.equal(count('focused'), 3);
        run(['queue', 'merge', '--delegated']);
        const elapsedMs = Math.round(performance.now() - start);
        const broad = count('broad'),
          focused = count('focused');
        assert.equal(broad, integrated ? 1 : 4);
        assert.equal(focused, 4);
        assert.deepEqual(
          json('queue').map((e) => e.state),
          ['merged', 'merged', 'merged'],
        );
        results.push({
          mode,
          broad,
          focused,
          elapsedMs,
          lib: git('rev-parse', 'main:lib'),
          cli: git('rev-parse', 'main:cli'),
        });
      },
    );
  }
  assert.equal(results[0].lib, results[1].lib);
  assert.equal(results[0].cli, results[1].cli);
  console.log(
    'ok   EPIC-6 ' +
      results
        .map(
          (r) =>
            r.mode + ' ' + r.broad + ' broad, ' + r.focused + ' focused in ' + r.elapsedMs + ' ms',
        )
        .join(' / '),
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
