import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// click_check.mjs starts Chrome when it is imported, so its IGNORED list is read from the source and evaluated alone.
const SRC = readFileSync(new URL('../tools/click_check.mjs', import.meta.url), 'utf8');

function ignored(text) {
  const m = SRC.match(/^const IGNORED = (\[[\s\S]*?\n\]);/m);
  assert.ok(m, 'click_check.mjs has a top-level `const IGNORED = [...];`');
  return new Function(`return ${m[1]};`)().some(([rx]) => rx.test(text));
}

test('click_check lets through only the browser asking for /favicon.ico', () => {
  const failed = 'Failed to load resource: the server responded with a status of 404 (Not Found) http://127.0.0.1:5000';
  assert.equal(ignored(`${failed}/favicon.ico`), true);
  assert.equal(ignored(`${failed}/hoopuniverse/assets/favicon.svg`), false);
  assert.equal(ignored('Uncaught TypeError: x is undefined'), false);
});
