#!/usr/bin/env node
// UserPromptSubmit (docs/specs/15-decisions-and-journal.md, ASK-6): the session that asked a question hears
// its answer when it was given anywhere but its own conversation (another tool that shares the project,
// or chat recorded by another session), once, at the start of its next turn, in the words the pane's
// prompt uses. A message that already carries those words (the other tool typed them in) gets nothing
// added. Nothing here ever stops the message.
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { answerWords, markHeard, unheardAnswers } from './lib/questions.mjs';
import { projectDir } from './lib/rules.mjs';

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const session = input.session_id ?? null;
  const project = projectDir();
  if (session && loadConfig(project).config) {
    const prompt = String(input.prompt ?? '');
    const told = [];
    for (const q of unheardAnswers(project, session)) {
      const words = answerWords(q);
      if (!prompt.includes(words)) told.push(words);
      markHeard(project, q.id);
    }
    if (told.length)
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'UserPromptSubmit',
            additionalContext: `code-kit: answered outside this conversation since your last turn:\n${told.join('\n')}`,
          },
        }),
      );
  }
} catch {
  // A record code-kit can't read tells nothing; the message goes on.
}
