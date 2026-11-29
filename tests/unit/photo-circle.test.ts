// A-25: the focal point and zoom of a team photo in its circle (src/lib/object-position.ts).
import { describe, expect, it } from 'vitest';
import { circleSizes, photoCircleStyle, safePhotoZoom } from '../../src/lib/object-position';

describe('safePhotoZoom', () => {
  it('keeps a zoom between 1 and 3 and caps it at 3', () => {
    expect(safePhotoZoom(1.8)).toBe(1.8);
    expect(safePhotoZoom('2')).toBe(2);
    expect(safePhotoZoom(7)).toBe(3);
  });

  it('gives no zoom for 1, blanks, negatives and text', () => {
    expect(safePhotoZoom(1)).toBeNull();
    expect(safePhotoZoom(0.5)).toBeNull();
    expect(safePhotoZoom(null)).toBeNull();
    expect(safePhotoZoom('')).toBeNull();
    expect(safePhotoZoom('big')).toBeNull();
    expect(safePhotoZoom(Number.NaN)).toBeNull();
  });
});

describe('photoCircleStyle', () => {
  it('sets the focal point and the zoom', () => {
    expect(photoCircleStyle('87% 44%', 1.8)).toBe('--photo-position: 87% 44%; --photo-zoom: 1.8');
  });

  it('sets only the focal point when there is no zoom', () => {
    expect(photoCircleStyle('50% 63%', null)).toBe('--photo-position: 50% 63%');
    expect(photoCircleStyle('50% 63%', 1)).toBe('--photo-position: 50% 63%');
  });

  it('gives nothing for an unsafe focal point with no zoom', () => {
    expect(photoCircleStyle('url(x)', undefined)).toBeUndefined();
  });
});

describe('circleSizes', () => {
  it('asks for a file as wide as the zoomed circle', () => {
    expect(circleSizes(84, 1.8)).toBe('152px');
    expect(circleSizes(96, null)).toBe('96px');
  });
});
