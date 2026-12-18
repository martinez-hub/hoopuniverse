// Bundle the vendored three.js r170 (MIT) and the few add-ons the home arena uses into one classic
// <script> that defines `THREE` and `THREE_ADDONS` (adapted from our game-preview renderer's bundler).
//
// Each ES module is wrapped in a function. `import {a, b as c} from 'three'` becomes
// `const {a, b: c} = THREE`, relative imports read the registry, and `export {...}` /
// `export function` become the function's return value. This covers exactly the import/export
// forms the vendored files use; anything else throws so a new file can't slip through half-transformed.
//
// Usage: node tools/bundle_three.mjs <three-0.170.0 vendor folder> <output folder>
//   writes <output>/three-r170.js and <output>/LICENSE-three.txt (the vendor LICENSE, unchanged).
// The vendor folder is an argument, never a path written into the repo.
import { readFileSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Only what site/assets/arena/arena-core.js and arena-home.js use:
//   mergeGeometries (BufferGeometryUtils), FullScreenQuad (Pass), Reflector, RoomEnvironment, OrbitControls.
export const ADDONS = [
  "utils/BufferGeometryUtils.js",
  "postprocessing/Pass.js",
  "objects/Reflector.js",
  "environments/RoomEnvironment.js",
  "controls/OrbitControls.js",
];

const specToObj = s => s.split(",").map(x => x.trim()).filter(Boolean)
  .map(x => { const m = x.split(/\s+as\s+/); return m.length === 2 ? `${m[0]}: ${m[1]}` : m[0]; }).join(", ");

function wrapCore(vendor) {
  let src = readFileSync(join(vendor, "build/three.module.min.js"), "utf8");
  const m = src.match(/export\s*\{([^}]*)\}\s*;?\s*$/);
  if (!m) throw new Error("three.module.min.js: final export list not found");
  src = src.slice(0, m.index);
  if (/^\s*(import|export)\s/m.test(src)) throw new Error("three.module.min.js: unexpected extra import/export");
  const ret = m[1].split(",").map(x => x.trim()).filter(Boolean)
    .map(x => { const p = x.split(/\s+as\s+/); return p.length === 2 ? `${p[1]}:${p[0]}` : x; }).join(",");
  return `const THREE = (function () {\n${src}\nreturn {${ret}};\n})();\n`;
}

function wrapAddon(vendor, rel) {
  const jsm = join(vendor, "examples/jsm");
  let src = readFileSync(join(jsm, rel), "utf8");
  const exportsList = [];
  src = src.replace(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]\s*;?/g, (_, names, from) => {
    if (from === "three") return `const { ${specToObj(names)} } = THREE;`;
    if (!from.startsWith(".")) throw new Error(`${rel}: unsupported import from ${from}`);
    const key = relative(jsm, resolve(join(jsm, dirname(rel)), from));
    if (!ADDONS.includes(key)) throw new Error(`${rel}: imports ${key}, which is not in ADDONS`);
    return `const { ${specToObj(names)} } = __THREE_ADDONS[${JSON.stringify(key)}];`;
  });
  src = src.replace(/export\s*\{([^}]*)\}\s*;?/g, (_, names) => { exportsList.push(specToObj(names)); return ""; });
  src = src.replace(/^export\s+(function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm, (_, kw, name) => { exportsList.push(name); return `${kw} ${name}`; });
  if (/^\s*(import|export)\s/m.test(src)) throw new Error(`${rel}: unhandled import/export left`);
  return `__THREE_ADDONS[${JSON.stringify(rel)}] = (function () {\n${src}\nreturn { ${exportsList.join(", ")} };\n})();\n`;
}

// JS text defining `THREE` and `THREE_ADDONS` (all add-on exports merged into one object).
export function bundleThree(vendor) {
  let out = "/* three.js r170, MIT licence, Copyright 2010-2024 three.js authors (see LICENSE-three.txt beside this file).\n" +
    `   Core plus add-ons: ${ADDONS.join(", ")}. Built by tools/bundle_three.mjs. */\n`;
  out += wrapCore(vendor);
  out += "const __THREE_ADDONS = {};\n";
  for (const rel of ADDONS) out += wrapAddon(vendor, rel);
  out += "const THREE_ADDONS = Object.assign({}, ...Object.values(__THREE_ADDONS));\n";
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [vendorArg, outArg] = process.argv.slice(2);
  if (!vendorArg || !outArg) {
    console.error("usage: node tools/bundle_three.mjs <three-0.170.0 vendor folder> <output folder>");
    process.exit(2);
  }
  const vendor = resolve(vendorArg), outDir = resolve(outArg);
  for (const need of ["build/three.module.min.js", "LICENSE"]) {
    if (!existsSync(join(vendor, need))) { console.error(`bundle_three: missing ${need} in the vendor folder`); process.exit(1); }
  }
  const js = bundleThree(vendor);
  writeFileSync(join(outDir, "three-r170.js"), js);
  copyFileSync(join(vendor, "LICENSE"), join(outDir, "LICENSE-three.txt"));
  console.log(`bundle: three-r170.js ${js.length} bytes (${(js.length / 1024).toFixed(0)} KB), LICENSE-three.txt copied`);
}
