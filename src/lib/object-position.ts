// Focal point for a photo (CSS object-position). Editor-owned text, so only plain percentages or
// keywords are let through to a style attribute; anything else gives null (the CSS default applies).
const SAFE = /^((\d{1,3}(\.\d+)?%|left|center|right|top|bottom)\s*){1,2}$/;

export function safeObjectPosition(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  return v && SAFE.test(v) ? v : null;
}
