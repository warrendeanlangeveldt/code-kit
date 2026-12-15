#!/usr/bin/env node
// UserPromptSubmit (docs/specs/33-pointing-from-another-tool.md, POINT-2 to POINT-4): what the person
// points at in this session, from their own tool, goes with the message they just sent, once.
// Only ids are read from the pointing file; each title comes from code-kit's own record, quoted as data.
// A message queued while a turn runs is told the same way: Claude Code runs this hook as it's sent.
import { hookAct, answer } from './lib/hook.mjs';

import { loadConfig } from './lib/config.mjs';
import { describePointing, pointingNote, takePointing } from './lib/pointing.mjs';

const input = hookAct('prompt');
const session = input.session ?? null;
if (!session) process.exit(0);
const project = input.project;
const items = takePointing(project, session);
if (!items.length) process.exit(0);
const { config } = loadConfig(project);
const note = pointingNote(describePointing(project, config ?? {}, items));
answer('context', note);
