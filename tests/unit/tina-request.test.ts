import { describe, expect, it } from 'vitest';
import { localAsset, localAssets } from '../../src/lib/tina-request';

describe('TinaCloud asset URLs', () => {
  it('maps assets.tina.io URLs back to /uploads', () => {
    expect(localAsset('https://assets.tina.io/85601b39-a257-4bfa-9775-d129803b4a1e/04d64a_abc~mv2.png')).toBe('/uploads/04d64a_abc~mv2.png');
  });
  it('also drops the staging folders TinaCloud can put in the address', () => {
    expect(localAsset('https://assets.tina.io/85601b39-a257-4bfa-9775-d129803b4a1e/__staging/main/__file/04d64a_abc~mv2.png')).toBe('/uploads/04d64a_abc~mv2.png');
    expect(localAsset('https://assets.tina.io/x/__staging/some-branch/__file/files/script.pdf')).toBe('/uploads/files/script.pdf');
  });
  it('leaves local paths, PDFs paths and other URLs alone', () => {
    expect(localAsset('/uploads/04d64a_abc~mv2.png')).toBe('/uploads/04d64a_abc~mv2.png');
    expect(localAsset('/uploads/files/script.pdf')).toBe('/uploads/files/script.pdf');
    expect(localAsset('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(localAsset('Just text')).toBe('Just text');
  });
  it('maps nested objects and arrays without changing other values', () => {
    const input = { a: 'https://assets.tina.io/x/p.jpg', b: [{ c: 'https://assets.tina.io/x/q.png' }, 3, null], d: 'keep' };
    expect(localAssets(input)).toEqual({ a: '/uploads/p.jpg', b: [{ c: '/uploads/q.png' }, 3, null], d: 'keep' });
  });
});
