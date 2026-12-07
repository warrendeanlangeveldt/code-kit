#!/usr/bin/env node
// UserPromptSubmit (docs/specs/33-pointing-from-another-tool.md, POINT-2 to POINT-4): what the person
// points at in this session, from their own tool, goes with the message they just sent, once.
// Only ids are read from the pointing file; each title comes from code-kit's own record, quoted as data.
// A message queued while a turn runs is told the same way: Claude Code runs this hook as it's sent.
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { describePointing, pointingNote, takePointing } from './lib/pointing.mjs';
import { projectDir } from './lib/rules.mjs';

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8') || '{}');
} catch {
  // no input: nothing to do
}
const session = input.session_id ?? null;
if (!session) process.exit(0);
const project = projectDir();
const items = takePointing(project, session);
if (!items.length) process.exit(0);
const { config } = loadConfig(project);
const note = pointingNote(describePointing(project, config ?? {}, items));
process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: note },
  }),
);
