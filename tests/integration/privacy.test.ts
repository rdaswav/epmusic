// C-19 privacy: the choreography playlists are PAID content. They reach the buyer only in the order email; they must not
// appear anywhere in what the site serves to a browser. The suite's global setup builds the site (or reuses dist/ with
// INTEGRATION_REUSE_BUILD=1), so this scans the real build output.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const CLIENT = join(ROOT, 'dist/client');

/** The four playlist ids the client supplied (the part after list=). */
const IDS = [
  'PLT-x63ZLzZDJceE9OoJ2GUaBfr2NEoUZR', // When I Grow Up
  'PLT-x63ZLzZDLYKzRqLenHPIa4z8IqCIEm', // The Talent Show
  'PLT-x63ZLzZDJRXzF73TBcJL2G64_V3Bi7', // The Prize
  'PLT-x63ZLzZDLZgO52mQd4Xozzk5KmmWDb', // It's A Jungle Out There
];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

/** Every file under `dir` that holds one of the four ids or a real playlist link. */
function leaks(dir: string): string[] {
  // The editor's admin bundle legitimately names the field and shows an example address ("...playlist?list=..." in the
  // field's help text), so what is refused is any real playlist link (an id after list=) and the four ids themselves.
  const link = /youtube\.com(?:\\?\/|\/)playlist\?list=[A-Za-z0-9_-]{10,}/;
  const needles = IDS.map((n) => [n, Buffer.from(n)] as const);
  const hits: string[] = [];
  for (const f of walk(dir)) {
    const bytes = readFileSync(f);
    for (const [n, b] of needles) if (bytes.includes(b)) hits.push(`${f.slice(dir.length)}: ${n}`);
    if (link.test(bytes.toString('latin1'))) hits.push(`${f.slice(dir.length)}: a playlist link`);
  }
  return hits;
}

describe('choreography playlists stay private', () => {
  it('the content really holds these four playlists (so the scan below is meaningful)', () => {
    const catalogue = JSON.parse(readFileSync(join(ROOT, 'src/generated/catalogue.json'), 'utf8'));
    const urls = Object.values<any>(catalogue.products).map((p) => p.playlistUrl).filter(Boolean);
    expect(urls.map((u: string) => u.split('list=')[1]).sort()).toEqual([...IDS].sort());
  });

  it('none of the four playlist ids, and no playlist link, appears anywhere under dist/client', () => {
    expect([...walk(CLIENT)].length).toBeGreaterThan(50); // the built site, including the Tina admin and island data
    expect(leaks(CLIENT)).toEqual([]);
  });

  it('the scan itself catches a leak (so an empty result means something)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'leak-'));
    try {
      writeFileSync(join(dir, 'page.html'), `<a href="https://www.youtube.com/playlist?list=${IDS[2]}">x</a>`);
      writeFileSync(join(dir, 'data.json'), JSON.stringify({ id: IDS[0] }));
      writeFileSync(join(dir, 'ok.js'), 'help: https://www.youtube.com/playlist?list=...');
      expect(leaks(dir).sort()).toEqual([`/data.json: ${IDS[0]}`, `/page.html: ${IDS[2]}`, '/page.html: a playlist link']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
