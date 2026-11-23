// After a build: every internal href/src in dist/ must resolve to a file
// or a page in the build. Exits 1 and lists broken links otherwise.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'dist/client';
const base = existsSync(ROOT) ? ROOT : 'dist';
const htmlFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.html')) htmlFiles.push(p);
  }
})(base);

// On-demand routes and the Tina admin are served by the Worker, not as files.
const dynamic = [/^\/api\//, /^\/dl\//, /^\/tina-island\//, /^\/admin(\/|$)/];
const resolves = (path) => {
  const clean = decodeURI(path.split(/[?#]/)[0]);
  if (dynamic.some((re) => re.test(clean))) return true;
  const target = join(base, clean);
  return existsSync(target) && statSync(target).isFile()
    || existsSync(join(target, 'index.html'))
    || existsSync(`${target}.html`);
};

const broken = [];
for (const file of htmlFiles) {
  const html = readFileSync(file, 'utf8');
  for (const m of html.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) {
    if (m[1].startsWith('//')) continue;
    if (!resolves(m[1])) broken.push(`${file}: ${m[1]}`);
  }
}
console.log(`[check:links] ${htmlFiles.length} pages checked, ${broken.length} broken`);
if (broken.length) { console.log(broken.join('\n')); process.exit(1); }
