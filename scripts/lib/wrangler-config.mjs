// Text-level edits of wrangler.jsonc that keep every comment and the existing layout.
// We never parse and re-serialise the file (that would drop the comments); we scan it as JSONC
// (strings, // and /* */ comments) to find positions, then splice text in.
//
//   patchWranglerConfig(text, { d1Id, kvId })  ->  { text, changes: string[] }
//
// - D1: the `database_id` of the DB binding is set to d1Id (replaces the local placeholder).
// - KV: the SESSION binding is pinned with its id. The Astro Cloudflare adapter adds an unpinned
//   `{ "binding": "SESSION" }` when the config has none; unpinned, wrangler would auto-provision a
//   new namespace on every fresh deploy, which breaks sessions (see F-build-plan §1).
// A second run with the same ids changes nothing.

export const D1_PLACEHOLDER = 'local-placeholder-replace-at-H1-01';

const CODE = 0;
const STRING = 1;
const COMMENT = 2;

/** Classifies every character as code, string or comment. */
function codeMask(text) {
  const mask = new Array(text.length).fill(CODE);
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i++;
      for (let k = start; k < Math.min(i, text.length); k++) mask[k] = STRING;
    } else if (c === '/' && text[i + 1] === '/') {
      const start = i;
      while (i < text.length && text[i] !== '\n') i++;
      for (let k = start; k < i; k++) mask[k] = COMMENT;
    } else if (c === '/' && text[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
      for (let k = start; k < Math.min(i, text.length); k++) mask[k] = COMMENT;
    } else i++;
  }
  return mask;
}

/** Removes comments and trailing commas so JSON.parse can check the result. */
export function parseJsonc(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i++;
      out += text.slice(start, i);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** Index of the matching close bracket for the open bracket at `open`, ignoring strings and comments. */
function matchClose(text, mask, open) {
  const pair = { '{': '}', '[': ']' };
  const stack = [];
  for (let i = open; i < text.length; i++) {
    if (mask[i] !== CODE) continue;
    const c = text[i];
    if (c === '{' || c === '[') stack.push(pair[c]);
    else if (c === '}' || c === ']') {
      if (stack.pop() !== c) throw new Error('wrangler.jsonc: unbalanced brackets');
      if (!stack.length) return i;
    }
  }
  throw new Error('wrangler.jsonc: unbalanced brackets');
}

/** Finds `"key"` (a property name) in code position, starting the search at `from`. Returns {keyStart, valueStart}. */
function findKey(text, mask, key, from = 0, to = text.length) {
  const needle = `"${key}"`;
  let i = from;
  while ((i = text.indexOf(needle, i)) !== -1 && i < to) {
    // A property name is a string followed (ignoring space and comments) by a colon.
    let j = i + needle.length;
    if (mask[i] === STRING) {
      while (j < to && (/\s/.test(text[j]) || mask[j] === COMMENT)) j++;
      if (text[j] === ':' && mask[j] === CODE) {
        j++;
        while (j < to && (/\s/.test(text[j]) || mask[j] === COMMENT)) j++;
        return { keyStart: i, valueStart: j };
      }
    }
    i += needle.length;
  }
  return null;
}

function indentOf(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart, index))?.[0] ?? '';
}

function stringValueRange(text, valueStart) {
  if (text[valueStart] !== '"') throw new Error('wrangler.jsonc: expected a string value');
  let i = valueStart + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
  return { start: valueStart + 1, end: i };
}

function patchD1(text, d1Id, changes) {
  let mask = codeMask(text);
  const arr = findKey(text, mask, 'd1_databases');
  if (!arr) throw new Error('wrangler.jsonc has no d1_databases');
  const arrClose = matchClose(text, mask, arr.valueStart);
  // Find the entry with binding "DB".
  let from = arr.valueStart;
  for (;;) {
    const b = findKey(text, mask, 'binding', from, arrClose);
    if (!b) throw new Error('wrangler.jsonc: no d1_databases entry with binding "DB"');
    const r = stringValueRange(text, b.valueStart);
    if (text.slice(r.start, r.end) === 'DB') {
      // Bound the search to this entry's object.
      const objOpen = text.lastIndexOf('{', b.keyStart);
      const objClose = matchClose(text, mask, objOpen);
      const id = findKey(text, mask, 'database_id', objOpen, objClose);
      if (!id) throw new Error('wrangler.jsonc: the DB entry has no database_id');
      const range = stringValueRange(text, id.valueStart);
      const current = text.slice(range.start, range.end);
      if (current === d1Id) return text;
      changes.push(current === D1_PLACEHOLDER ? 'D1 database_id: placeholder replaced' : 'D1 database_id: updated');
      return text.slice(0, range.start) + d1Id + text.slice(range.end);
    }
    from = r.end;
  }
}

const KV_COMMENT =
  '// Pinned so the Astro adapter does not add an unpinned SESSION binding, which wrangler would\n' +
  '  // auto-provision anew on every fresh deploy. Created by scripts/cf-setup.mjs (id is not a secret).';

function patchKv(text, kvId, changes) {
  const mask = codeMask(text);
  const kv = findKey(text, mask, 'kv_namespaces');
  if (!kv) {
    // Append a new top-level property before the final closing brace.
    const rootClose = text.lastIndexOf('}');
    let last = rootClose - 1;
    while (last >= 0 && (mask[last] === COMMENT || /\s/.test(text[last]))) last--;
    const needsComma = text[last] !== ',' && text[last] !== '{';
    const insertAt = last + 1;
    const ind = '  ';
    const block =
      `${needsComma ? ',' : ''}\n${ind}${KV_COMMENT}\n` +
      `${ind}"kv_namespaces": [\n${ind}  { "binding": "SESSION", "id": "${kvId}" }\n${ind}]`;
    changes.push('KV: SESSION binding added with its id');
    return text.slice(0, insertAt) + block + text.slice(insertAt);
  }
  const arrClose = matchClose(text, mask, kv.valueStart);
  let from = kv.valueStart;
  for (;;) {
    const b = findKey(text, mask, 'binding', from, arrClose);
    if (!b) break;
    const r = stringValueRange(text, b.valueStart);
    if (text.slice(r.start, r.end) === 'SESSION') {
      const objOpen = text.lastIndexOf('{', b.keyStart);
      const objClose = matchClose(text, mask, objOpen);
      const id = findKey(text, mask, 'id', objOpen, objClose);
      if (id) {
        const range = stringValueRange(text, id.valueStart);
        if (text.slice(range.start, range.end) === kvId) return text;
        changes.push('KV: SESSION id updated');
        return text.slice(0, range.start) + kvId + text.slice(range.end);
      }
      // Entry without an id: add one after the binding value.
      changes.push('KV: SESSION id added');
      return text.slice(0, r.end + 1) + `, "id": "${kvId}"` + text.slice(r.end + 1);
    }
    from = r.end;
  }
  // Array exists without SESSION: add an entry first.
  changes.push('KV: SESSION binding added with its id');
  const afterOpen = kv.valueStart + 1;
  const ind = indentOf(text, kv.keyStart) + '  ';
  return `${text.slice(0, afterOpen)}\n${ind}{ "binding": "SESSION", "id": "${kvId}" },${text.slice(afterOpen)}`;
}

export function patchWranglerConfig(text, { d1Id, kvId }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d1Id ?? '')) throw new Error('d1Id must be a UUID');
  if (!/^[0-9a-f]{32}$/i.test(kvId ?? '')) throw new Error('kvId must be 32 hex characters');
  const changes = [];
  let next = patchD1(text, d1Id, changes);
  next = patchKv(next, kvId, changes);
  // The result must still be valid JSONC with the intended values.
  const parsed = parseJsonc(next);
  const db = parsed.d1_databases?.find((d) => d.binding === 'DB');
  const session = parsed.kv_namespaces?.find((k) => k.binding === 'SESSION');
  if (db?.database_id !== d1Id || session?.id !== kvId) throw new Error('wrangler.jsonc patch did not produce the expected config');
  return { text: next, changes };
}

/** True when the config still holds the local placeholder (or has no pinned SESSION id). */
export function wranglerConfigState(text) {
  const parsed = parseJsonc(text);
  const db = parsed.d1_databases?.find((d) => d.binding === 'DB');
  const session = parsed.kv_namespaces?.find((k) => k.binding === 'SESSION');
  return { d1Id: db?.database_id ?? null, kvId: session?.id ?? null, placeholder: db?.database_id === D1_PLACEHOLDER };
}
