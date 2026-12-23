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
    assert.ok(lines.length === 1 && /\bif \(SHOW\b/.test(lines[0]), call);
  }
  assert.match(read('arena-home.js'), /show: !slowGL/);
  assert.doesNotMatch(readFileSync(new URL('../site/projects/kobe/app.js', import.meta.url), 'utf8'), /\bshow:/);
});

// init() and render() on a stand-in renderer that lists what each pass would draw.
function stage() {
  const g = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 50 }) : /Gradient|Pattern/.test(String(k)) ? () => ({ addColorStop() {} }) : /ImageData$/.test(String(k)) ? (x, y, w, h) => ({ data: new Uint8ClampedArray((w || x) * (h || y) * 4) }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const canvas = () => ({ width: 300, height: 150, style: {}, getContext: () => g, setAttribute() {}, addEventListener() {} }), passes = [];
  const ctx = vm.createContext({ console, performance, passes, document: { createElement: canvas, createElementNS: canvas }, R3X: { LOGOS: false, logo: () => null, nickname: () => 'X' } });
  vm.runInContext(read('three-r170.js'), ctx);
  vm.runInContext(`globalThis.STAND_IN = { ...THREE, PMREMGenerator: class { fromScene() { return { texture: new THREE.Texture() }; } dispose() {} }, WebGLRenderer: class {
    constructor(o) { this.domElement = o.canvas; this.shadowMap = {}; this.capabilities = { getMaxAnisotropy: () => 4, isWebGL2: true }; }
    setPixelRatio() {} setSize() {} setRenderTarget(t) { this.target = t; } getRenderTarget() { return this.target; } getClearColor(c) { return c; } setClearColor() {} getClearAlpha() { return 1; } clear() {}
    render(scene, camera) { if (!scene.isScene) return; scene.updateMatrixWorld(); const list = [], go = o => { if (!o.visible) return; if (o.layers.test(camera.layers) && (o.isMesh || o.isPoints) && o.material.visible) list.push(o); o.children.forEach(go); }; go(scene); passes.push(list); } } };`, ctx);
  vm.runInContext(read('arena-core.js').replace('const T3 = THREE,', 'const T3 = STAND_IN,'), ctx);
  return { ...vm.runInContext('({ THREE, R3A })', ctx), passes };
}
const isCrowd = o => o.material.uniforms && o.material.uniforms.uExcite;

test('without people the seats are drawn, empty, and no phone glints over them', () => {
  const { R3A, passes } = stage(); R3A.init({ w: 960, h: 600, home: { color: '#552583', abbr: 'A' }, away: { color: '#fdb927', abbr: 'B' }, show: true });
  R3A.frame(1, 0); R3A.render();
  const drawn = passes.flat(), parts = new Set(drawn.filter(isCrowd).flatMap(o => [...o.geometry.attributes.part.array]));
  assert.deepEqual([...parts], [0]);
  assert.ok(!drawn.some(o => o.isPoints && o.geometry.attributes.seed));
});

test('a page that hides the crowd (the Kobe page) keeps it hidden at every size', () => {
  const { R3A, passes } = stage(); R3A.init({ w: 960, h: 600, home: { color: '#552583', abbr: 'A' }, away: { color: '#fdb927', abbr: 'B' }, boardHeight: 64 });
  R3A.scene.traverse(o => { const m = o.material; if (m && m.uniforms && m.uniforms.uExcite) m.visible = false; });
  for (const [w, h] of [[320, 200], [640, 400], [960, 600], [1500, 940], [2400, 1500]]) {
    R3A.resize(w, h); const cam = R3A.camera; cam.fov = 37; cam.position.copy(R3A.W3(54, 25, 38)); cam.lookAt(R3A.W3(14, 25, 3)); cam.updateProjectionMatrix();
    passes.length = 0; R3A.frame(1, 0); R3A.render();
    assert.equal(passes.flat().filter(isCrowd).length, 0, `${w}x${h}`);
  }
});
