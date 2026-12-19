#!/usr/bin/env node
// UserPromptSubmit (docs/specs/34-a-read-for-another-tool.md, READ-5): a message sent to the session
// starts its turn, so the session is working from now until a Stop that really ends it (stop-check.mjs).
// A tool beside the sessions reads that from `read --json`, and never from the screen. Nothing here
// ever stops the message or adds to it.
import { hookAct, answer } from './lib/hook.mjs';

import { loadConfig } from './lib/config.mjs';

import { noteTurn } from './lib/sessions.mjs';

try {
  const input = hookAct('prompt');
  const project = input.project;
  if (input.session && loadConfig(project).config) noteTurn(project, input.session, 'working');
} catch {
  // A read-only checkout, or nothing to read: the turn goes unrecorded, the message goes on.
}
