// A handler set with `on…=` that returns false cancels the browser's own action: a key is then
// never typed. So these handlers have a body in braces and return nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const folder = new URL('../public/', import.meta.url);

test('no key or input handler can swallow what a person types', async () => {
  for (const name of (await readdir(folder)).filter((n) => n.endsWith('.mjs'))) {
    const code = await readFile(new URL(name, folder), 'utf8');
    const bad = code.match(/\.on(key\w+|beforeinput|paste) = (async )?(\([^)]*\)|\w+) => [^{\s][^\n]*/g);
    assert.equal(bad, null, `${name}: ${bad}`);
  }
});
