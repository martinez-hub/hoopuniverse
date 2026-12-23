// The arena's classic scripts: three-r170.js must define THREE (r170) and every add-on arena-core.js and
// arena-home.js use, and arena-core.js must evaluate on top of it and expose the hooks the home page calls.
// Both are evaluated in one Node vm context, the way a page shares top-level consts between classic scripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import vm from 'node:vm';

const dir = new URL('../site/assets/arena/', import.meta.url);
const read = name => readFileSync(new URL(name, dir), 'utf8');

function loadArena() {
  const ctx = vm.createContext({ console });
  vm.runInContext(read('three-r170.js'), ctx, { filename: 'three-r170.js' });
  vm.runInContext(read('arena-core.js'), ctx, { filename: 'arena-core.js' });
  return vm.runInContext('({ THREE, THREE_ADDONS, R3A })', ctx);
}

test('the three.js bundle is r170 with the add-ons the arena uses', () => {
  const { THREE, THREE_ADDONS } = loadArena();
  assert.equal(THREE.REVISION, '170');
  for (const name of ['mergeGeometries', 'FullScreenQuad', 'Reflector', 'RoomEnvironment', 'OrbitControls']) {
    assert.equal(typeof THREE_ADDONS[name], 'function', name);
  }
});

test('arena-core uses only bundled add-ons and exposes the home page hooks', () => {
  const { THREE_ADDONS, R3A } = loadArena();
  const used = new Set([...read('arena-core.js').matchAll(/\bAD\.(\w+)/g)].map(m => m[1]));
  for (const name of used) assert.ok(name in THREE_ADDONS, `AD.${name} is not in the bundle`);
  for (const fn of ['init', 'render', 'frame', 'updateNets', 'setDof', 'resize', 'setBoardCanvas', 'pixelsPerFoot', 'W3']) {
    assert.equal(typeof R3A[fn], 'function', fn);
  }
  // getters read after init(): arena-home.js and the Kobe page use these three
  for (const name of ['camera', 'scene', 'canvas']) assert.ok(name in R3A, name);
});

test('the three.js licence ships beside the bundle', () => {
  assert.match(read('LICENSE-three.txt'), /The MIT License[\s\S]*three\.js authors/);
});

test('the arena assets stay within the 1.5 MB budget', () => {
  const total = readdirSync(dir).reduce((sum, f) => sum + statSync(new URL(f, dir)).size, 0);
  assert.ok(total <= 1.5 * 1024 * 1024, `site/assets/arena is ${total} bytes`);
});

test('the lit-house extras are drawn only for a page that asks for them (the Kobe page does not)', () => {
  const core = read('arena-core.js');
  for (const call of ['beams(grp, lampP)', 'phones(grp, seats.upper)', 'grp.add(ledMesh(suites', 'runBloom();']) {
    const lines = core.split('\n').filter(l => l.includes(call) && !/function /.test(l));
    assert.ok(lines.length === 1 && /\bif \(SHOW\)/.test(lines[0]), call);
  }
  assert.match(read('arena-home.js'), /show: !slowGL/);
  assert.doesNotMatch(readFileSync(new URL('../site/projects/kobe/app.js', import.meta.url), 'utf8'), /\bshow:/);
});
