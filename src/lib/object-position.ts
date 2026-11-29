// Focal point for a photo (CSS object-position). Editor-owned text, so only plain percentages or
// keywords are let through to a style attribute; anything else gives null (the CSS default applies).
const SAFE = /^((\d{1,3}(\.\d+)?%|left|center|right|top|bottom)\s*){1,2}$/;

export function safeObjectPosition(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  return v && SAFE.test(v) ? v : null;
}

/** Zoom for a team photo in its circle (optional team field, 1 to 3). Anything else, or 1, gives null (no zoom). */
export function safePhotoZoom(value: number | string | null | undefined): number | null {
  const n = typeof value === 'number' ? value : Number((value ?? '').toString().trim());
  if (!Number.isFinite(n) || n <= 1) return null;
  return Math.min(n, 3);
}

/**
 * Inline style for a circle photo: the focal point (object-position) and the zoom. The zoom scales the
 * image about the same focal point, and the circle wrapper clips it, so the focal point stays in place.
 */
export function photoCircleStyle(position: string | null | undefined, zoom: number | string | null | undefined): string | undefined {
  const parts: string[] = [];
  const p = safeObjectPosition(position);
  if (p) parts.push(`--photo-position: ${p}`);
  const z = safePhotoZoom(zoom);
  if (z) parts.push(`--photo-zoom: ${z}`);
  return parts.length ? parts.join('; ') : undefined;
}

/** The `sizes` attribute for a circle photo of `base` px, scaled by its zoom, so the browser picks a large enough file. */
export function circleSizes(base: number, zoom: number | string | null | undefined): string {
  return `${Math.ceil(base * (safePhotoZoom(zoom) ?? 1))}px`;
}
