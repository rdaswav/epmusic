import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildImages } from '../../scripts/build-images.mjs';
import { createImageLookup, type GeneratedSizes } from '../../src/lib/files';
import { pictureModel } from '../../src/lib/picture';

type Result = { made: number; skipped: number; total: number; scanned: number; passthrough: string[]; warnings: { file: string; reason: string }[]; sizes: GeneratedSizes };

// Every test builds its own temp site root (public/uploads + the generated output), so nothing is written to the repo.
const roots: string[] = [];
let root = '';
let uploads = '';
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'epmusic-scan-'));
  roots.push(root);
  uploads = path.join(root, 'public/uploads');
  mkdirSync(uploads, { recursive: true });
});
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const run = (): Promise<Result> => buildImages(root, { warn: () => {} });
const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 120, g: 60, b: 200 } } });
const put = (name: string, data: Buffer | string) => {
  mkdirSync(path.dirname(path.join(uploads, name)), { recursive: true });
  writeFileSync(path.join(uploads, name), data);
};
const generated = (): GeneratedSizes => JSON.parse(readFileSync(path.join(root, 'src/generated/image-sizes.json'), 'utf8'));
const variant = (file: string) => path.join(root, 'public/uploads/_img', file);

describe('scanning uploads that are not in the manifest', () => {
  it('gives a new PNG and JPEG their real size and WebP variants', async () => {
    put('studio-photo.png', await solid(1000, 500).png().toBuffer());
    put('Elisa Portrait (1).jpg', await solid(2400, 1800).jpeg().toBuffer());
    const r = await run();

    expect(r.warnings).toEqual([]);
    expect(r.scanned).toBe(2);
    expect(generated()['/uploads/studio-photo.png']).toEqual({ width: 1000, height: 500, variants: true });
    expect(generated()['/uploads/Elisa Portrait (1).jpg']).toEqual({ width: 2400, height: 1800, variants: true });
    // 1000px wide: standard widths below it plus its own width, never upscaled.
    for (const w of [400, 640, 800, 1000]) expect(existsSync(variant(`studio-photo-${w}.webp`)), `${w}`).toBe(true);
    expect((await sharp(variant('studio-photo-800.webp')).metadata()).width).toBe(800);
    // A name with spaces and brackets gets a srcset-safe variant name.
    for (const w of [400, 640, 800, 1200, 1600]) expect(existsSync(variant(`Elisa_Portrait__1_-${w}.webp`)), `${w}`).toBe(true);
    expect((await sharp(variant('Elisa_Portrait__1_-1600.webp')).metadata()).format).toBe('webp');
  });

  it('finds images in sub-folders but ignores _img, files and non-images', async () => {
    put('gallery/a.webp', await solid(500, 300).webp().toBuffer());
    put('files/not-an-image.png', 'ignored');
    put('_img/old-400.webp', 'stale');
    put('notes.pdf', '%PDF-1.4');
    const r = await run();
    expect(Object.keys(generated())).toEqual(['/uploads/gallery/a.webp']);
    expect(r.warnings).toEqual([]);
    expect(existsSync(variant('old-400.webp'))).toBe(false); // stale derivative cleaned up
  });

  it('reads the upright size of a phone photo with an EXIF rotation and rotates the variants', async () => {
    put('phone.jpg', await solid(800, 400).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    await run();
    expect(generated()['/uploads/phone.jpg']).toMatchObject({ width: 400, height: 800 });
    const m = await sharp(variant('phone-400.webp')).metadata();
    expect([m.width, m.height]).toEqual([400, 800]);
  });

  it('caps the decode of an extremely large image but keeps its real size', async () => {
    put('huge.png', await solid(6500, 60).png().toBuffer());
    const r = await run();
    expect(r.warnings).toEqual([]);
    expect(generated()['/uploads/huge.png']).toEqual({ width: 6500, height: 60, variants: true });
    expect((await sharp(variant('huge-1600.webp')).metadata()).width).toBe(1600);
  });

  it('skips a corrupt file with a warning (file name and reason) and does not fail', async () => {
    put('broken.png', 'this is not a png');
    put('empty.jpg', '');
    put('truncated.jpg', (await solid(300, 300).jpeg().toBuffer()).subarray(0, 40));
    put('fine.png', await solid(300, 200).png().toBuffer());
    const seen: string[] = [];
    const r: Result = await buildImages(root, { warn: (m: string) => seen.push(m) });

    expect(r.warnings.map((w) => w.file).sort()).toEqual(['/uploads/broken.png', '/uploads/empty.jpg', '/uploads/truncated.jpg']);
    for (const w of r.warnings) expect(w.reason.length).toBeGreaterThan(0);
    expect(seen.some((m) => m.includes('/uploads/broken.png') && /not a readable image/.test(m))).toBe(true);
    expect(Object.keys(generated())).toEqual(['/uploads/fine.png']); // the good one still works
    expect(existsSync(variant('broken-400.webp'))).toBe(false);
  });

  it('warns for an image type it cannot convert', async () => {
    put('scan.tiff', 'II*\0');
    put('photo.heic', 'x');
    const r = await run();
    expect(r.warnings.map((w) => w.file)).toEqual(['/uploads/photo.heic', '/uploads/scan.tiff']);
    expect(r.warnings[0].reason).toMatch(/unsupported image type \.heic/);
  });

  it('passes an SVG through as it is, with no size and no variants', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>';
    put('logo.svg', svg);
    const r = await run();
    expect(r.passthrough).toEqual(['/uploads/logo.svg']);
    expect(r.warnings).toEqual([]);
    expect(generated()).toEqual({});
    expect(readFileSync(path.join(uploads, 'logo.svg'), 'utf8')).toBe(svg);
    expect(existsSync(variant('logo-40.webp'))).toBe(false);
    // The page renders the plain original <img>.
    const m = pictureModel({ src: '/uploads/logo.svg', sizes: '100vw' }, createImageLookup([], generated()), 'production');
    expect(m).toMatchObject({ picture: false, img: { src: '/uploads/logo.svg' } });
  });

  it('keeps a single-frame GIF convertible but leaves an animated one alone', async () => {
    put('still.gif', await solid(300, 200).gif().toBuffer());
    const frames = await sharp(
      Buffer.concat([Buffer.alloc(20 * 20 * 3, 0), Buffer.alloc(20 * 20 * 3, 255)]),
      { raw: { width: 20, height: 40, channels: 3, pageHeight: 20 } },
    ).gif({ delay: [100, 100], loop: 0 }).toBuffer();
    put('moving.gif', frames);
    await run();
    expect(generated()['/uploads/still.gif']).toMatchObject({ width: 300, variants: true });
    expect(generated()['/uploads/moving.gif']).toMatchObject({ width: 20, height: 20, variants: false });
  });

  it('does not fail when two uploads would share a variant name; the second keeps its original', async () => {
    put('a.png', await solid(300, 300).png().toBuffer());
    put('a.jpg', await solid(300, 300).jpeg().toBuffer());
    const r = await run();
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].reason).toMatch(/already used/);
    expect(generated()['/uploads/a.jpg'].variants).toBe(true);
    expect(generated()['/uploads/a.png']).toMatchObject({ width: 300, variants: false });
  });
});

describe('manifest entries stay authoritative', () => {
  it('uses the manifest size for a listed file, and the scan only for the rest', async () => {
    put('listed.png', await solid(100, 100).png().toBuffer()); // really 100px
    put('new.png', await solid(700, 350).png().toBuffer());
    const manifest = { files: [{ path: '/uploads/listed.png', kind: 'image', width: 900, height: 450 }] };
    const text = JSON.stringify(manifest, null, 2);
    put('manifest.json', text);
    const r = await run();

    expect(r.scanned).toBe(1);
    expect(generated()['/uploads/listed.png']).toEqual({ width: 900, height: 450, variants: true });
    expect(generated()['/uploads/new.png']).toEqual({ width: 700, height: 350, variants: true });
    expect(existsSync(variant('listed-900.webp'))).toBe(true); // variant list comes from the manifest width
    expect(readFileSync(path.join(uploads, 'manifest.json'), 'utf8')).toBe(text); // never rewritten

    // The runtime lookup agrees, even if a generated file disagreed.
    const lookup = createImageLookup(manifest.files, { ...generated(), '/uploads/listed.png': { width: 5, height: 5, variants: true } });
    expect(lookup.imageSize('/uploads/listed.png')).toEqual({ width: 900, height: 450 });
    expect(lookup.imageSize('/uploads/new.png')).toEqual({ width: 700, height: 350 });
  });

  it('marks a manifest image whose file is missing as having no variants', async () => {
    put('manifest.json', JSON.stringify({ files: [{ path: '/uploads/gone.png', kind: 'image', width: 900, height: 450 }] }));
    const r = await run();
    expect(r.warnings).toEqual([]);
    expect(generated()['/uploads/gone.png']).toEqual({ width: 900, height: 450, variants: false });
  });
});

describe('cache', () => {
  it('skips unchanged files on a rebuild and redoes a changed one', async () => {
    put('one.png', await solid(900, 600).png().toBuffer());
    put('two.jpg', await solid(500, 500).jpeg().toBuffer());
    const first = await run();
    expect([first.made, first.skipped]).toEqual([2, 0]);
    const stamp = statSync(variant('one-400.webp')).mtimeMs;
    const generatedStamp = statSync(path.join(root, 'src/generated/image-sizes.json')).mtimeMs;

    const second = await run();
    expect([second.made, second.skipped]).toEqual([0, 2]);
    expect(statSync(variant('one-400.webp')).mtimeMs).toBe(stamp);
    expect(statSync(path.join(root, 'src/generated/image-sizes.json')).mtimeMs).toBe(generatedStamp);

    put('one.png', await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer()); // same size, new content
    put('three.png', await solid(300, 300).png().toBuffer());
    const third = await run();
    expect([third.made, third.skipped]).toEqual([2, 1]);
  });

  it('regenerates a variant that was deleted', async () => {
    put('one.png', await solid(900, 600).png().toBuffer());
    await run();
    rmSync(variant('one-640.webp'));
    const r = await run();
    expect(r.made).toBe(1);
    expect(existsSync(variant('one-640.webp'))).toBe(true);
  });

  it('drops the size and variants of a file that is removed', async () => {
    put('one.png', await solid(900, 600).png().toBuffer());
    await run();
    rmSync(path.join(uploads, 'one.png'));
    await run();
    expect(generated()).toEqual({});
    expect(existsSync(variant('one-400.webp'))).toBe(false);
  });
});

describe('a page rendering a scanned-only image', () => {
  it('gets width, height, a WebP source and lazy loading unless it is the first image', async () => {
    put('new-show.jpg', await solid(1500, 1000).jpeg().toBuffer());
    await run();
    const lookup = createImageLookup([], generated()); // an image the manifest has never heard of
    const sizes = '(min-width: 60rem) 33vw, 100vw';

    const later = pictureModel({ src: '/uploads/new-show.jpg', alt: 'A show', sizes }, lookup, 'production');
    expect(later.picture).toBe(true);
    expect(later.srcset).toBe('/uploads/_img/new-show-400.webp 400w, /uploads/_img/new-show-640.webp 640w, /uploads/_img/new-show-800.webp 800w, /uploads/_img/new-show-1200.webp 1200w, /uploads/_img/new-show-1500.webp 1500w');
    expect(later.sizes).toBe(sizes);
    expect(later.img).toMatchObject({ src: '/uploads/_img/new-show-1200.webp', width: 1500, height: 1000, loading: 'lazy', alt: 'A show' });
    expect(later.img.fetchpriority).toBeUndefined();
    for (const u of later.srcset.split(', ')) expect(existsSync(path.join(root, 'public', u.split(' ')[0])), u).toBe(true);

    const first = pictureModel({ src: '/uploads/new-show.jpg', sizes, priority: true }, lookup, 'production');
    expect(first.img).toMatchObject({ loading: 'eager', fetchpriority: 'high', width: 1500, height: 1000 });
  });

  it('finds an image whose URL from the editor is percent-encoded', async () => {
    put('My Photo.jpg', await solid(900, 600).jpeg().toBuffer());
    await run();
    const m = pictureModel({ src: '/uploads/My%20Photo.jpg', sizes: '100vw' }, createImageLookup([], generated()), 'production');
    expect(m.picture).toBe(true);
    expect(m.srcset).toContain('/uploads/_img/My_Photo-400.webp 400w');
    for (const part of m.srcset.split(', ')) expect(part).toMatch(/^\S+ \d+w$/); // no space inside a URL
  });

  it('falls back to a plain <img> without an error when the file is missing, unlisted or in dev', async () => {
    put('new.jpg', await solid(900, 600).jpeg().toBuffer());
    await run();
    const lookup = createImageLookup([], generated());
    const missing = pictureModel({ src: '/uploads/never-uploaded.jpg', sizes: '100vw' }, lookup, 'production');
    expect(missing).toMatchObject({ picture: false, srcset: '', img: { src: '/uploads/never-uploaded.jpg', loading: 'lazy' } });
    expect(missing.img.width).toBeUndefined();
    const dev = pictureModel({ src: '/uploads/new.jpg', sizes: '100vw' }, lookup, 'development');
    expect(dev).toMatchObject({ picture: false, img: { src: '/uploads/new.jpg', width: 900, height: 600 } });
    // No generated file at all (fresh checkout): the manifest alone still works.
    const bare = createImageLookup([{ path: '/uploads/m.png', width: 800, height: 400 }], {});
    expect(pictureModel({ src: '/uploads/m.png', sizes: '100vw' }, bare, 'production').picture).toBe(true);
    expect(pictureModel({ src: '/uploads/other.png', sizes: '100vw' }, bare, 'production').picture).toBe(false);
  });
});
