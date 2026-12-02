// Pre-build guard, wired into wrangler.toml [build].command so every deploy
// (local or Cloudflare Workers Builds) fails fast with a readable message
// instead of a bundler stack trace.
//
// Two checks:
//   1. every src/**/*.js parses
//   2. every relative import/export points at a file that actually exists
//
// Check 2 exists because a commit once imported ./db_stage.js before that file
// was pushed; wrangler failed to bundle and production silently stayed on the
// previous version.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const SRC = resolve(process.cwd(), 'src');
const files = [];

function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) files.push(p);
  }
}

walk(SRC);

// 1. syntax
const syntax = [];
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    syntax.push(`${file.replace(process.cwd() + '/', '')}\n${String(err.stderr || err.message).trim()}`);
  }
}

// 2. relative imports
const RE = /(?:import|export)\s+(?:[^'"]*?\sfrom\s*)?['"](\.[^'"]+)['"]/g;
const missing = [];

for (const file of files) {
  const code = readFileSync(file, 'utf8');
  for (const m of code.matchAll(RE)) {
    const target = resolve(dirname(file), m[1]);
    if (!existsSync(target)) {
      missing.push(`${file.replace(process.cwd() + '/', '')} -> ${m[1]}`);
    }
  }
}

let bad = false;

if (syntax.length) {
  bad = true;
  console.error('Syntax errors:\n' + syntax.map(s => '  ' + s.replace(/\n/g, '\n  ')).join('\n'));
}

if (missing.length) {
  bad = true;
  console.error('Missing relative imports (file not committed?):\n' + missing.map(x => '  ' + x).join('\n'));
}

if (bad) process.exit(1);

console.log(`OK: ${files.length} files under src/, syntax valid, all relative imports resolve.`);
