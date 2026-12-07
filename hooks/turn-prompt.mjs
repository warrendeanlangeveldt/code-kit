#!/usr/bin/env node
// UserPromptSubmit (docs/specs/34-a-read-for-another-tool.md, READ-5): a message sent to the session
// starts its turn, so the session is working from now until a Stop that really ends it (stop-check.mjs).
// A tool beside the sessions reads that from `read --json`, and never from the screen. Nothing here
// ever stops the message or adds to it.
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { projectDir } from './lib/rules.mjs';
import { noteTurn } from './lib/sessions.mjs';

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const project = projectDir();
  if (input.session_id && loadConfig(project).config)
    noteTurn(project, input.session_id, 'working');
} catch {
  // A read-only checkout, or nothing to read: the turn goes unrecorded, the message goes on.
}
