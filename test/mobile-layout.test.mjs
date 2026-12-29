import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('the speed label and whole timer can share a narrow timeline without overflowing it', async () => {
  const css = await readFile(new URL('../public/style.css', import.meta.url), 'utf8');
  const rule = css.split('.times {')[1]?.split('}')[0];
  assert.ok(rule, 'the timeline must have its own sizing rule');
  assert.match(rule, /flex-wrap:\s*wrap/);
});
