import { describe, expect, it } from 'vitest';
import { formatBytes, formatDate, youtubeUrls } from '../../src/lib/format';
import { fileBytes } from '../../src/lib/files';

describe('formatDate', () => {
  it('formats en-AU long dates without shifting the day', () => {
    expect(formatDate('2024-07-16T00:00:00.000Z')).toBe('16 July 2024');
    expect(formatDate('2024-12-31T23:59:00.000Z')).toBe('31 December 2024');
  });
  it('returns empty for missing or invalid input', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDate('')).toBe('');
    expect(formatDate('not a date')).toBe('');
  });
});

describe('formatBytes', () => {
  it('scales units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(53 * 1024)).toBe('53 KB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
  it('returns empty when unknown', () => {
    expect(formatBytes(null)).toBe('');
    expect(formatBytes(0)).toBe('');
    expect(formatBytes(Number.NaN)).toBe('');
  });
});

describe('youtubeUrls', () => {
  it('builds poster, nocookie embed and watch URLs', () => {
    expect(youtubeUrls('xDxx-8CAUl0')).toEqual({
      poster: 'https://i.ytimg.com/vi/xDxx-8CAUl0/hqdefault.jpg',
      embed: 'https://www.youtube-nocookie.com/embed/xDxx-8CAUl0?autoplay=1',
      watch: 'https://www.youtube.com/watch?v=xDxx-8CAUl0',
    });
  });
  it('rejects empty or unsafe ids', () => {
    expect(youtubeUrls('')).toBeNull();
    expect(youtubeUrls(undefined)).toBeNull();
    expect(youtubeUrls('a"><script>')).toBeNull();
  });
});

describe('fileBytes', () => {
  it('reads sizes from the uploads manifest', () => {
    expect(fileBytes('/uploads/files/04d64a_8e7717701e4a420d8ccfa714de9c405b.pdf')).toBeGreaterThan(0);
    expect(fileBytes('/uploads/files/missing.pdf')).toBeNull();
    expect(fileBytes('')).toBeNull();
  });
});
