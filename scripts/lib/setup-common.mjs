// Shared plumbing for the account-setup scripts (S-04p): logging that masks secrets, the live-key
// guards, a tiny dotenv reader/writer for the non-secret `.env.preview`, and the wrangler runner.
// Nothing here touches the network. Every function takes its collaborators as arguments so the unit
// tests can pass fakes (fetch, fs, runner).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WORKER_NAME = 'epmusic';
/** Non-secret values the scripts hand to each other (git-ignored through `.env.*`). */
export const PREVIEW_ENV_FILE = '.env.preview';

// ---- masking -----------------------------------------------------------------------------------

const KEY_SHAPES = [
  /\b(?:sk|rk|pk)_(?:test|live)_[A-Za-z0-9]{6,}/g,
  /\bwhsec_[A-Za-z0-9]{6,}/g,
  /\bre_[A-Za-z0-9_]{10,}/g,
  /\bcfut_[A-Za-z0-9]{10,}/g,
];

/**
 * Logger that masks every registered secret value and anything shaped like a known key.
 * @param {{ out?: (s: string) => void, err?: (s: string) => void, secrets?: (string | undefined)[] }} [opts]
 */
export function createLogger({ out = (s) => console.log(s), err = (s) => console.error(s), secrets = [] } = {}) {
  const values = new Set(secrets.filter((s) => typeof s === 'string' && s.length >= 6));
  const lines = [];
  const mask = (text) => {
    let t = String(text);
    // Longest first so a value containing another is fully replaced.
    for (const v of [...values].sort((a, b) => b.length - a.length)) t = t.split(v).join('***');
    for (const re of KEY_SHAPES) t = t.replace(re, '***');
    return t;
  };
  const emit = (fn) => (text = '') => {
    const m = mask(text);
    lines.push(m);
    fn(m);
  };
  return {
    log: emit(out),
    warn: emit(err),
    error: emit(err),
    mask,
    /** Register a value learned during the run (a generated key, a captured Turnstile secret). */
    addSecret(v) {
      if (typeof v === 'string' && v.length >= 6) values.add(v);
    },
    lines,
  };
}

/** "set, 107 chars" style description of a secret: never the value, only a known prefix. */
export function describeSecret(value) {
  if (!value) return 'not set';
  const m = /^(sk_test_|sk_live_|rk_test_|rk_live_|whsec_|re_test_|re_)/.exec(value);
  return `${m ? m[1] : ''}*** (${value.length} chars)`;
}

// ---- guards ------------------------------------------------------------------------------------

const LIVE_KEY_RE = /\b(?:sk|rk|pk)_live_[A-Za-z0-9]/;

/**
 * Problems that must stop any script before it touches an account: STRIPE_LIVE_ALLOWED set (to
 * anything), or a live Stripe key anywhere in the environment. Returns the list of messages (names
 * only; values are never echoed).
 */
export function liveModeProblems(env) {
  const problems = [];
  if (env.STRIPE_LIVE_ALLOWED !== undefined && env.STRIPE_LIVE_ALLOWED !== '') {
    problems.push('STRIPE_LIVE_ALLOWED is set. Live payments are not enabled before H3-01: unset it.');
  }
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === 'string' && LIVE_KEY_RE.test(value)) {
      problems.push(`${name} holds a live Stripe key (sk_live_/rk_live_/pk_live_). Test mode only until H3-01.`);
    }
  }
  return problems;
}

export const isTestSecretKey = (k) => typeof k === 'string' && k.startsWith('sk_test_');

// ---- dotenv (for .env.preview: non-secret values only) -----------------------------------------

/** @returns {Record<string, string>} */
export function parseDotenv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m || raw.trimStart().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** Sets KEY=value lines in `text`, keeping every other line (comments included). */
export function updateDotenv(text, updates) {
  const lines = text === '' ? [] : String(text).split('\n');
  const seen = new Set();
  const next = lines.map((line) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    if (m && m[1] in updates && !line.trimStart().startsWith('#')) {
      seen.add(m[1]);
      return `${m[1]}=${updates[m[1]]}`;
    }
    return line;
  });
  while (next.length && next[next.length - 1] === '') next.pop();
  for (const [k, v] of Object.entries(updates)) if (!seen.has(k)) next.push(`${k}=${v}`);
  return `${next.join('\n')}\n`;
}

/** Reads `.env.preview` (if any). Real environment variables always win over the file. */
export function loadPreviewEnv(env, { cwd = ROOT, fs = { existsSync, readFileSync } } = {}) {
  const file = path.join(cwd, PREVIEW_ENV_FILE);
  if (!fs.existsSync(file)) return { ...env };
  const fromFile = parseDotenv(fs.readFileSync(file, 'utf8'));
  const merged = { ...fromFile };
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') merged[k] = v;
  return merged;
}

/** Records non-secret values in `.env.preview` (no-op when nothing changed). Returns the changed keys. */
export function savePreviewEnv(updates, { cwd = ROOT, fs = { existsSync, readFileSync, writeFileSync } } = {}) {
  const file = path.join(cwd, PREVIEW_ENV_FILE);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const current = parseDotenv(before);
  const changed = Object.keys(updates).filter((k) => updates[k] && current[k] !== updates[k]);
  if (!changed.length) return [];
  const pick = Object.fromEntries(changed.map((k) => [k, updates[k]]));
  const header = before === '' ? '# Written by scripts/cf-setup.mjs and deploy-preview.mjs. Non-secret values only. Git-ignored.\n' : '';
  fs.writeFileSync(file, header + updateDotenv(before, pick));
  return changed;
}

// ---- wrangler runner ---------------------------------------------------------------------------

/** Names the wrangler child never needs; they are removed from its environment. */
const CHILD_ENV_DROP = /^(STRIPE_|RESEND_|TURNSTILE_|TINA_TOKEN$|DOWNLOAD_SIGNING_KEY$|KIT_)/;

export function childEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !CHILD_ENV_DROP.test(k)) out[k] = v;
  out.WRANGLER_SEND_METRICS = 'false';
  return out;
}

/**
 * The real wrangler runner: `node node_modules/wrangler/bin/wrangler.js <args>` with the secret
 * value (if any) on stdin, never in argv. Output is returned, not printed; callers log it through
 * the masking logger.
 */
export function createWranglerRunner({ cwd = ROOT, env = process.env, spawn = spawnSync } = {}) {
  const bin = path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  return {
    run(args, { input } = {}) {
      const res = spawn(process.execPath, [bin, ...args], {
        cwd,
        env: childEnv(env),
        input,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
      return { status: res.status ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? (res.error ? String(res.error.message) : '') };
    },
  };
}
