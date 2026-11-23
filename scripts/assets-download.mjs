// Downloads every /uploads/ file that content/ references into public/uploads/ and
// writes public/uploads/manifest.json. Idempotent: existing files are kept.
// Usage: node scripts/assets-download.mjs   (exit 1 if any download failed)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectReferences, sourceUrlsFor, UPLOADS_DIR, ROOT } from './assets-inventory.mjs';

const RETRIES = 3; // retries after the first attempt
const BACKOFF_MS = [1000, 2000, 4000];
const USER_AGENT = 'epmusic-asset-sync/1.0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Magic-byte check so an HTML error page is never saved as an image or PDF.
function looksLike(kind, buf, ext) {
  if (kind === 'file') return buf.subarray(0, 5).toString('latin1') === '%PDF-';
  if (kind === 'audio') return buf.length > 2;
  if (ext === 'png') return buf.subarray(0, 4).toString('hex') === '89504e47';
  if (ext === 'jpg' || ext === 'jpeg') return buf.subarray(0, 3).toString('hex') === 'ffd8ff';
  if (ext === 'webp') return buf.subarray(0, 4).toString('latin1') === 'RIFF';
  if (ext === 'gif') return buf.subarray(0, 3).toString('latin1') === 'GIF';
  return buf.length > 0;
}

async function fetchOnce(url) {
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Tries each candidate URL in order; each gets 1 + RETRIES attempts with backoff.
async function download(urls, kind, ext) {
  const errors = [];
  for (const url of urls) {
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (attempt > 0) await sleep(BACKOFF_MS[attempt - 1]);
      try {
        const buf = await fetchOnce(url);
        if (!looksLike(kind, buf, ext)) throw new Error('response is not the expected file type');
        return { buf, url };
      } catch (err) {
        errors.push(`${url} attempt ${attempt + 1}: ${err.message}`);
      }
    }
  }
  const error = new Error(errors.join('; '));
  error.errors = errors;
  throw error;
}

// Width/height from image headers (PNG IHDR, GIF, JPEG SOF). Returns {} if unknown.
export function imageSize(buf) {
  if (buf.length > 24 && buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 10 && buf.subarray(0, 3).toString('latin1') === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  if (buf.length > 30 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    const chunk = buf.subarray(12, 16).toString('latin1');
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xff) { i++; continue; }
      const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isSof) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return {};
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export async function syncAssets() {
  const refs = collectReferences();
  const failures = [];
  const entries = [];
  for (const [uploadPath, { referencedBy }] of [...refs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const { kind, urls } = sourceUrlsFor(uploadPath);
    const localPath = join(ROOT, 'public', uploadPath);
    const ext = uploadPath.split('.').pop().toLowerCase();
    let source = urls[0];
    if (!existsSync(localPath)) {
      try {
        mkdirSync(dirname(localPath), { recursive: true });
        const { buf, url } = await download(urls, kind, ext);
        writeFileSync(localPath, buf);
        source = url;
        console.log(`downloaded ${uploadPath} (${buf.length} bytes)`);
      } catch (err) {
        failures.push({ path: uploadPath, referencedBy: [...referencedBy], error: err.message });
        console.error(`FAILED ${uploadPath}: ${err.message}`);
        continue;
      }
    }
    const buf = readFileSync(localPath);
    const entry = {
      path: uploadPath,
      source,
      kind,
      bytes: statSync(localPath).size,
      sha256: sha256(buf),
    };
    if (kind === 'image') Object.assign(entry, imageSize(buf));
    entry.referencedBy = [...referencedBy].sort();
    entries.push(entry);
  }
  const manifest = { generatedBy: 'scripts/assets-download.mjs', files: entries };
  mkdirSync(UPLOADS_DIR, { recursive: true });
  writeFileSync(join(UPLOADS_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { entries, failures };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { entries, failures } = await syncAssets();
  const total = entries.reduce((n, e) => n + e.bytes, 0);
  console.log(`manifest: ${entries.length} files, ${total} bytes, ${failures.length} failed`);
  if (failures.length) {
    console.error(JSON.stringify(failures, null, 2));
    process.exit(1);
  }
}
