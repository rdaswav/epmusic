// Pure functions for the verbatim-copy checker (scripts/check-copy.mjs).
import { parse as parseYaml } from 'yaml';
// Kept free of I/O so tests/unit/check-copy.test.ts can import them directly.

// Keys whose string values are not visitor-facing copy (see CLAUDE.md / A-03 spec).
const EXCLUDED_KEYS = new Set([
  'imageAlt',
  'href',
  'link',
  'file',
  'files',
  'youtubeId',
  'playlistUrl', // C-19: a link (paid content for the buyer email), not copy
  'kitFormId',
  'phoneHref',
  'instagram',
  'facebook',
  'youtube',
  'image',
  'poster',
  'photo',
  'heroImage',
  'secondImage', // A-25: the optional second photo beside the first on the workshops page (a file path)
  'signature',
  'musical',
  'package',
  'product',
  'writers', // A-23: references to team documents (not copy)
  'review', // A-23: reference to a review document (not copy)
  'kind',
  'season',
  'copyFlags',
  'date',
  'updated',
]);

/**
 * NFC, NBSP -> space, zero-width (U+200B, U+FEFF) removed, whitespace runs -> one space, trimmed.
 * Quotes, apostrophes, dashes and case are NOT changed.
 */
export function normalise(input) {
  return String(input)
    .normalize('NFC')
    .replace(/ /g, ' ')
    .replace(/[​﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when a JSON key (or the last segment of a dotted path) must not be checked. */
export function isExcludedKey(key, parentKey = '') {
  if (typeof key !== 'string') return false;
  // Keys starting with "_" are Tina's own bookkeeping (e.g. _template, _sys), never visitor copy.
  if (key.startsWith('_')) return true;
  if (key.endsWith('Alt') || EXCLUDED_KEYS.has(key)) return true;
  // SEO titles follow the new SEO pattern, so they are not checked.
  if (key === 'title' && parentKey === 'seo') return true;
  return false;
}

/**
 * Walk a parsed JSON value and return every visitor-facing string as { key, path, text }.
 * Numbers and booleans are ignored; empty strings are ignored.
 */
export function collectStrings(value, path = [], out = []) {
  if (typeof value === 'string') {
    const key = path.length ? String(path[path.length - 1]) : '';
    const parentKey = path.length > 1 ? String(path[path.length - 2]) : '';
    if (key && !isExcludedKey(key, parentKey)) {
      // A multi-paragraph value is checked one paragraph (line) at a time.
      for (const part of value.split(/\r?\n+/)) {
        // A page body is Markdown (the editor's rich text): bold and italics are syntax, not copy.
        const text = key === 'body' ? stripInlineMarkdown(part) : part;
        if (normalise(text) !== '') out.push({ key, path: path.join('.'), text });
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => collectStrings(v, [...path, i], out));
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (isExcludedKey(k, path.length ? String(path[path.length - 1]) : '')) continue;
      collectStrings(v, [...path, k], out);
    }
    return out;
  }
  return out; // number, boolean, null
}

/**
 * True when a parsed JSON content file is a draft: its top-level `draft` is exactly true.
 * Draft files (e.g. the DRAFT privacy and terms pages) are not checked against golden.
 */
export function isDraftContent(data) {
  return !!data && typeof data === 'object' && !Array.isArray(data) && data.draft === true;
}

/** Strip inline Markdown syntax, keeping visible text. */
export function stripInlineMarkdown(line) {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images (alt is excluded)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [text](url) -> text
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w])\*(?!\s)(.+?)\*(?=[^\w]|$)/g, '$1$2')
    .replace(/(^|[^\w])_(?!\s)(.+?)_(?=[^\w]|$)/g, '$1$2')
    .replace(/\\([\\`*_{}\[\]()#+\-.!>])/g, '$1'); // backslash escapes show the character
}

/**
 * Split a Markdown body into checkable strings: each heading, list item and blockquote line is
 * one string; consecutive plain lines form one paragraph. Syntax is stripped first.
 */
export function markdownStrings(body) {
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) {
      out.push(stripInlineMarkdown(para.join(' ')).trim());
      para = [];
    }
  };
  for (const raw of String(body).split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      flush();
      continue;
    }
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.*)$/);
    const listItem = line.match(/^\s*(?:[-*+]|\d+\.)\s+(.*)$/);
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (heading || listItem || quote) {
      flush();
      const text = (heading || listItem || quote)[1];
      out.push(stripInlineMarkdown(text).trim());
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out.filter((s) => normalise(s) !== '');
}

/**
 * Split a Markdown file into { frontMatter, body }. Front matter is parsed as full YAML, so
 * nested objects and lists (facts, song lists, reviews, ...) are checked like JSON content.
 */
export function splitFrontMatter(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { frontMatter: {}, body: String(text) };
  return { frontMatter: parseYaml(m[1]) ?? {}, body: m[2] };
}

/**
 * Build the golden corpus from parsed page files. Returns { entries, text }, where text is every
 * entry normalised and joined with '\n' (the string that content must be a substring of).
 */
export function buildCorpus(pages) {
  const raw = [];
  for (const page of pages) {
    raw.push(page.title, page.metaDescription);
    for (const b of page.blocks || []) raw.push(b.text);
    for (const i of page.inputs || []) {
      raw.push(i.placeholder, i.label, i.ariaLabel, i.text);
    }
    for (const l of page.links || []) raw.push(l.text);
    for (const img of page.images || []) raw.push(img.alt);
  }
  const entries = raw
    .filter((s) => typeof s === 'string')
    .map(normalise)
    .filter((s) => s !== '');
  return { entries, text: entries.join('\n') };
}

/** Allowlist entries are normalised so that a copy of the same text matches. */
export function allowlistSet(allowlist) {
  const entries = (allowlist && Array.isArray(allowlist.entries)) ? allowlist.entries : [];
  return new Set(entries.map((e) => normalise(e.text || '')).filter(Boolean));
}

/**
 * Check candidate strings against the corpus.
 * items: [{ file, key, text }]. Returns { checked, failures: [{ file, key, text }] }.
 * @param {{ file?: string, key?: string, text: string }[]} items
 * @param {string} corpusText
 * @param {{ entries: { text: string, reason?: string }[] }} [allowlist]
 */
export function checkStrings(items, corpusText, allowlist = { entries: [] }) {
  const allowed = allowlistSet(allowlist);
  const failures = [];
  for (const item of items) {
    const n = normalise(item.text);
    if (n === '') continue;
    if (corpusText.includes(n)) continue;
    if (allowed.has(n)) continue;
    failures.push(item);
  }
  return { checked: items.filter((i) => normalise(i.text) !== '').length, failures };
}
