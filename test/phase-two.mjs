import assert from 'node:assert/strict';
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  rmSync,
  mkdirSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { patchFiles, preview } from '../hooks/lib/adapters/codex-patch.mjs';
import { readEvents } from '../hooks/lib/events.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '../bin/code-kit.mjs');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'Codex-kit-events-')));
const path = (rel) => join(root, rel);
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.org',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.org',
};
delete env.CLAUDE_PROJECT_DIR;
delete env.CODE_KIT_RUN;
delete env.CLAUDE_CODE_SESSION_ID;
const put = (rel, data) => {
  mkdirSync(dirname(path(rel)), { recursive: true });
  writeFileSync(path(rel), data);
};
const read = (rel) => readFileSync(path(rel), 'utf8');
const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim();
const kit = (args, input = '', status = 0) => {
  const r = spawnSync(process.execPath, [cli, ...args], {
    env,
    cwd: root,
    input,
    encoding: 'utf8',
  });
  assert.equal(r.status, status, args.join(' ') + ': ' + r.stdout + r.stderr);
  return r.stdout + r.stderr;
};
const event = (kind, data = {}, status = 0) =>
  kit(
    ['hook', 'codex', kind],
    typeof data === 'string'
      ? data
      : JSON.stringify({ cwd: root, session_id: 'session-2', hook_event_name: kind, ...data }),
    status,
  );
const patch = (text) => '*** Begin Patch\n' + text + '\n*** End Patch';
const edit = (text, status = 0, eventName = 'PreToolUse') =>
  event(
    eventName,
    { tool_name: 'apply_patch', tool_input: { command: patch(text) }, tool_use_id: 'batch' },
    status,
  );
try {
  git('init', '-q', '-b', 'main');
  git('commit', '-qm', 'Start', '--allow-empty');
  put('AGENTS.md', '# Project\n\nFollow the project guide.\n');
  const hookFile = '.codex/hooks.json';
  const custom = { type: 'command', command: 'echo existing' };
  put(hookFile, JSON.stringify({ description: 'User', hooks: { Stop: [{ hooks: [custom] }] } }));
  put('.code-kit/config.draft.json', readFileSync(join(here, 'fixture.json')));
  kit(['init']);
  const names = JSON.parse(kit(['skill', '--json']));
  assert.deepEqual(names, [
    'check',
    'conform',
    'contract-design',
    'decide',
    'design',
    'dispatch',
    'init',
    'lead',
    'next',
    'promote',
    'review',
    'spec-check',
    'spec-design',
    'status',
    'team-init',
  ]);
  for (const name of names) {
    const body = read('.agents/skills/code-kit-' + name + '/SKILL.md');
    assert.ok(body.startsWith('---\nname: code-kit-' + name + '\n'));
    assert.doesNotMatch(
      body,
      /CLAUDE_PLUGIN_ROOT|lead[- ]engineer|Agent tool|Skill tool|\/code-kit:|EnterWorktree/,
    );
  }
  const skill = '.agents/skills/code-kit-review/SKILL.md';
  const review = read(skill);
  assert.ok(review.startsWith(kit(['skill', 'review', '--tool', 'codex']).trim()));
  assert.equal(
    kit(['skill', 'review', '--tool', 'claude']).trim(),
    readFileSync(join(here, '../skills/review/SKILL.md'), 'utf8').trim(),
  );
  assert.match(kit(['skill', 'resource', '../package.json'], '', 1), /packaged template/);
  assert.match(kit(['skill', 'resource', 'templates/lead.md']), /code-kit lead step/);
  put(skill, review + 'Personal instructions\n');
  assert.match(kit(['init'], '', 1), /would be overwritten/);
  assert.equal(read(skill), review + 'Personal instructions\n');
  put(skill, review);
  console.log(
    'ok   SKILL-1 SKILL-2 all portable skills, packaged resources and local change protection',
  );
  const original = read('AGENTS.md');
  assert.ok(original.startsWith('# Project\n\nFollow the project guide.\n\n'));
  assert.match(original, /apply_patch/);
  assert.doesNotMatch(original, /Claude Code|Edit and Write|\\n\\n/);
  const wired = JSON.parse(read(hookFile));
  assert.equal(wired.description, 'User');
  assert.deepEqual(wired.hooks.Stop[0].hooks, [custom]);
  assert.equal(wired.hooks.Stop.length, 2);
  assert.equal(Object.keys(wired.hooks).length, 6);
  kit(['init']);
  assert.equal(read('AGENTS.md'), original);
  assert.deepEqual(JSON.parse(read(hookFile)), wired);
  const tools = JSON.parse(kit(['adapters', 'agents', '--json']));
  assert.deepEqual(
    tools.map((t) => t.name),
    ['claude', 'codex'],
  );
  git('add', '-A');
  git('commit', '-qm', 'Setup');
  event('SessionStart', { model: 'test', source: 'startup' });
  event('UserPromptSubmit', { prompt: 'Read the guide.' });
  for (const [tool_name, tool_input] of [
    ['request_user_input', { questions: [{ question: 'Which file?' }] }],
    ['request_user_input_async', { questions: [{ title: 'Which file?' }] }],
    ['send_message_to_user_async', { message: 'The guide is ready.' }],
    ['list_agent_models', {}],
  ]) {
    const call = { tool_name, tool_input, tool_use_id: tool_name };
    event('PreToolUse', call);
    event('PostToolUse', call);
    assert.deepEqual(
      readEvents(root)
        .filter((e) => e.act === tool_name && e.tool === 'codex' && e.actor === 'lead')
        .map((e) => e.phase),
      ['start', 'end'],
      tool_name,
    );
  }
  console.log('ok   ADPT-1 Codex lead questions, messages and model catalogue reach both hooks');
  // The exact config activated by init survives subsequent tool audits until commit.
  const live = '.code-kit/config.json';
  const initial = read(live);
  const audit = (status) =>
    event(
      'PostToolUse',
      {
        tool_name: 'Bash',
        tool_input: { command: 'git status' },
        tool_use_id: 'audit-init',
        tool_response: { output: '' },
      },
      status,
    );
  put('.code-kit/config.draft.json', initial + '\n');
  kit(['init', '--session', 'session-2']);
  audit(0);
  put(live, initial + '\n\n');
  assert.match(audit(2), /project record/);
  kit(['init', '--session', 'session-2']);
  assert.match(audit(2), /project record/);
  put(live, initial);
  assert.match(event('PreToolUse', '{', 2), /adapter couldn't read/);
  event('PostToolUse', '{');
  assert.match(read('.code-kit/state/events/lead.jsonl'), /unreadable/);
  event('PreToolUse', { tool_name: 'unsafe_edit', tool_input: {} }, 2);
  for (const tool_name of ['unsafe_edit_async', 'send_message_to_user', 'list_agent_models_v2'])
    assert.match(event('PreToolUse', { tool_name, tool_input: {} }, 2), /Unsupported tool/);
  assert.match(
    event('PreToolUse', { tool_name: 'write_stdin', tool_input: { chars: 'pwd' } }, 2),
    /Interactive input is unavailable/,
  );
  for (const command of [
    'git push --force',
    'code-kit hook codex SessionStart',
    'node hooks/lib/adapters/codex.mjs',
  ])
    event('PreToolUse', { tool_name: 'Bash', tool_input: { command } }, 2);
  edit('*** Add File: docs/yes.md\n+doc\n*** Delete File: .code-kit/config.json', 2);
  edit('*** Update File: docs/page.md\n*** Move to: .code-kit/config.json\n@@\n-before\n+after', 2);
  edit('*** Update File: .code-kit/config.json\n*** Move to: docs/page.md\n@@\n-before\n+after', 2);
  edit('*** Add File: docs/new.md\n+ok\n*** Bad File: docs/missing.md', 2);
  edit('*** Add File: docs/bad.md\n+a\n*** Delete File: docs/bad.md', 2);
  edit('*** Add File: ../outside\n+bad', 2);
  put('packages/schemas/item.ts', 'export const unit = 1;\n');
  assert.match(
    edit(
      "*** Add File: docs/ok.md\n+ok\n*** Update File: packages/schemas/item.ts\n@@\n-export const unit = 1;\n+import x from '../domain/a';",
      2,
    ),
    /layer rule/,
  );
  edit(
    '*** Update File: packages/schemas/item.ts\n@@\n-export const unit = 1;\n+export const unit = 2;',
  );
  put('docs/one.lint', 'good');
  put('docs/two.lint', 'bad');
  assert.match(
    edit('*** Add File: docs/one.lint\n+good\n*** Add File: docs/two.lint\n+bad', 2, 'PostToolUse'),
    /two.lint/,
  );
  put('workers/missing', 'fail');
  assert.equal(JSON.parse(event('Stop', { last_assistant_message: 'done' })).decision, 'block');
  event('SessionEnd');
  const chunks = patchFiles(
    patch(
      '*** Update File: docs/file\n@@\n alpha\n-beta\n+new\n@@ end\n-last\n+updated\n*** End of File',
    ),
    root,
  );
  assert.equal(preview(chunks[0], 'alpha\nbeta\nend\nlast\n'), 'alpha\nnew\nend\nupdated\n');
  assert.throws(() => preview(chunks[0], 'alpha\nmismatch\n'), /match/);
  assert.equal(existsSync(path('docs/yes.md')), false);
  const newer = original.replace(/code-kit:begin v\d+/, 'code-kit:begin v999');
  put('AGENTS.md', newer);
  kit(['instructions', '--write']);
  assert.equal(read('AGENTS.md'), newer);
  put('AGENTS.md', original);
  const invalid = structuredClone(wired);
  invalid.hooks.PreToolUse[0].hooks[0].async = true;
  put(hookFile, JSON.stringify(invalid));
  assert.match(kit(['init'], '', 1), /Conflicting/);
  assert.deepEqual(JSON.parse(read(hookFile)), invalid);
  rmSync(path(hookFile));
  symlinkSync(path('AGENTS.md'), path(hookFile));
  assert.match(kit(['init'], '', 1), /symbolic link/);
  assert.equal(read('AGENTS.md'), original);
  console.log(
    'ok   CODEX and WIRE multi-file guards, shell, event errors, continuation and safe refresh',
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
