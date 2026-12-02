// Guards against the failure mode where a commit imports a module that was
// never pushed: `wrangler deploy` on CI then fails and production silently
// keeps the previous version. Scans every file under src/ and verifies that
// each relative import resolves on disk.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const ROOT = resolve(process.cwd(), 'src');
const files = [];

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) files.push(p);
  }
}

walk(ROOT);

const RE = /(?:import|export)\s+(?:[^'"]*?\sfrom\s*)?['"](\.[^'"]+)['"]/g;
const missing = [];

for (const file of files) {
  const code = readFileSync(file, 'utf8');
  for (const m of code.matchAll(RE)) {
    const spec = m[1];
    const target = resolve(dirname(file), spec);
    if (!existsSync(target)) {
      missing.push(`${file.replace(process.cwd() + '/', '')} -> ${spec}`);
    }
  }
}

if (missing.length) {
  console.error('Missing relative imports:\n' + missing.map(x => '  ' + x).join('\n'));
  process.exit(1);
}

console.log(`OK: ${files.length} files under src/, all relative imports resolve.`);
