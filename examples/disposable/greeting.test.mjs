import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('greeting matches the ticket', () => {
  const greeting = readFileSync(new URL('./greeting.txt', import.meta.url), 'utf8');
  assert.equal(greeting, 'Hello, Code Foundry!\n');
});
