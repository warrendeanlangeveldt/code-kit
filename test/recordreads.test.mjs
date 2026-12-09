// READ-7 to READ-11: what the read gives a tool's Team, Design and Review views.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as lib from '../hooks/lib/recordreads.mjs';

const jl = (...rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

test('READ-7 to READ-11 the read carries lanes, the reviewer, evidence, spec-check plans and design approvals', () => {
  const dir = mkdtempSync(join(tmpdir(), 'code-kit-recordreads-'));
  const put = (rel, body) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  };
  try {
    execFileSync('git', ['-C', dir, 'init', '-q', '-b', 'main']);
    put(
      '.claude/agents/web-engineer.md',
      [
        '---',
        'name: web-engineer',
        'description: Builds the web app. Use for apps/web.',
        '---',
        '',
        '**Skills to use:** spec-check, new-view',
        '**Prove your work with:** `npm run typecheck && npm test -- apps/web`',
        '',
        'Lane rules:',
        '- Read only through the CLI (PRI-2) and check JSON (PAT-1, BOOK-2).',
        '  A second line of the same rule.',
        '- A rule that cites nothing.',
        '',
        '<!-- code-kit:begin v18 -->',
        '',
        'Always:',
        '',
        '- Not a lane rule (PRI-1).',
      ].join('\n'),
    );
    put(
      '.claude/agents/security-reviewer.md',
      '---\nname: security-reviewer\ndescription: Attacks a change.\n---\n',
    );
    const config = {
      lanes: {
        web: { agent: 'web-engineer', label: 'Web', paths: ['apps/web/**'] },
        ops: { paths: ['ops/**'] },
      },
      layers: [
        { name: 'ui', paths: ['apps/web/ui/**'], mayImport: ['core'], denyPackages: ['fs'] },
        { name: 'core', paths: ['packages/core/**'], mayImport: [] },
      ],
      checks: [
        { name: 'unit', files: ['apps/web/**'], run: ['npm test'] },
        { name: 'ops', files: ['ops/**'], run: [] },
      ],
    };
    put(
      '.claude/approval-log.jsonl',
      jl(
        {
          at: '2026-01-01T00:00:00Z',
          approval: 'kit',
          reason: 'Setup.',
          setup: true,
          file: '.claude/agents/web-engineer.md',
          branch: 'main',
        },
        {
          at: '2026-01-02T00:00:00Z',
          approval: 'lead',
          reason: 'Later edit.',
          file: '.claude/agents/web-engineer.md',
          branch: 'x',
        },
        {
          at: '2026-01-03T00:00:01Z',
          approval: 'design',
          reason: 'Warren: "yep" on ST-7',
          grantedAt: '2026-01-03T00:00:00Z',
          file: 'design/register.json',
          branch: 'design/st-7',
        },
        {
          at: '2026-01-04T00:00:00Z',
          approval: 'design',
          reason: 'Setup.',
          setup: true,
          file: 'design/register.json',
          branch: 'main',
        },
      ),
    );
    put(
      '.claude/state/reviews.jsonl',
      jl(
        { at: 't1', verdict: 'merge', branch: 'web/st-7' },
        {
          at: 't2',
          verdict: 'evidence',
          branch: 'web/st-7',
          sha: 'abc',
          story: 'ST-7',
          file: 'apps/web/Tab.tsx',
          screen: 'Tab',
          state: 'default',
          design: 'design/tab.png',
          image: '.claude/state/reviews/x.png',
          sha256: 'zz',
        },
      ),
    );
    put(
      '.claude/state/spec-check/web_st-7.md',
      '# x\n\n| Requirement | Status | Where | Note |\n| --- | --- | --- | --- |\n| TAB-1 Tabs | done | `Tab.tsx` | ok |\n| TAB-2 Drag | missing | | later |\n',
    );
    const log = lib.approvalLog(dir);
    const [web, ops] = lib.laneFacts(dir, config, log);
    assert.equal(web.line, 'Builds the web app. Use for apps/web.', 'READ-7 the line');
    assert.deepEqual(web.skills, ['spec-check', 'new-view'], 'READ-7 the skills');
    assert.deepEqual(
      web.layers,
      [{ name: 'ui', paths: ['apps/web/ui/**'], mayImport: ['core'], mustNot: ['fs'] }],
      'READ-7 the layers in the lane paths only',
    );
    assert.equal(
      web.proves,
      'npm run typecheck && npm test -- apps/web',
      "READ-7 the agent file's own proving command",
    );
    put(
      '.claude/agents/web-engineer.md',
      '---\ndescription: x\n---\n**Skills to use:** spec-check\n',
    );
    assert.equal(
      lib.laneFacts(dir, config, log)[0].proves,
      'npm test',
      'READ-7 without a Prove line, the commands of the checks covering the lane',
    );
    assert.deepEqual(
      web.rules,
      [
        {
          text: 'Read only through the CLI (PRI-2) and check JSON (PAT-1, BOOK-2). A second line of the same rule.',
          requirements: ['PRI-2', 'PAT-1', 'BOOK-2'],
        },
        { text: 'A rule that cites nothing.', requirements: [] },
      ],
      'READ-7 the lane rules and the ids each cites, not the Always section',
    );
    assert.deepEqual(
      web.approval,
      { words: 'Setup.', at: '2026-01-01T00:00:00Z' },
      'READ-7 the first approval of the lane agent file',
    );
    assert.deepEqual(
      [ops.line, ops.layers, ops.skills, ops.proves, ops.rules, ops.approval],
      [null, [], [], null, [], null],
      'READ-7 a lane with no agent file has nulls and empty lists, never guesses',
    );
    assert.deepEqual(
      lib.reviewerFact(dir),
      { agent: 'security-reviewer', line: 'Attacks a change.' },
      'READ-8 the reviewer',
    );
    rmSync(join(dir, '.claude/agents/security-reviewer.md'));
    assert.equal(lib.reviewerFact(dir), null, 'READ-8 null without the agent');
    assert.deepEqual(
      lib.evidenceFacts(dir),
      [
        {
          at: 't2',
          branch: 'web/st-7',
          sha: 'abc',
          story: 'ST-7',
          file: 'apps/web/Tab.tsx',
          screen: 'Tab',
          state: 'default',
          design: 'design/tab.png',
          image: '.claude/state/reviews/x.png',
        },
      ],
      'READ-9 only the evidence lines, with the recorded paths',
    );
    const check = lib.specCheckFact(dir, { branch: 'web/st-7' });
    assert.equal(check.path, '.claude/state/spec-check/web_st-7.md', 'READ-10 the report path');
    assert.deepEqual(
      check.rows.map((r) => [r.requirement, r.status, r.where, r.note]),
      [
        ['TAB-1', 'done', '`Tab.tsx`', 'ok'],
        ['TAB-2', 'missing', '', 'later'],
      ],
      'READ-10 the report table rows',
    );
    assert.equal(lib.specCheckFact(dir, { branch: 'web/st-9' }), null, 'READ-10 null without one');
    assert.deepEqual(
      lib.designFacts(log, { story: 'ST-7' }),
      { approval: { words: 'Warren: "yep" on ST-7', at: '2026-01-03T00:00:00Z' }, feedback: [] },
      'READ-11 the approval for the story, and no feedback',
    );
    assert.deepEqual(
      lib.designFacts(log, { story: 'ST-8' }),
      { approval: null, feedback: [] },
      'READ-11 none for a story never approved',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
