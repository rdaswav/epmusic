// Build-time lookup of uploaded file sizes from public/uploads/manifest.json (bundled, so it also works on workerd).
import manifest from '../../public/uploads/manifest.json';

const sizes = new Map<string, number>(
  ((manifest as { files?: { path: string; bytes?: number }[] }).files ?? []).flatMap((f) =>
    typeof f.bytes === 'number' ? [[f.path, f.bytes] as [string, number]] : [],
  ),
);

export const fileBytes = (path: string | null | undefined): number | null => (path ? (sizes.get(path) ?? null) : null);

const dimensions = new Map<string, { width: number; height: number }>(
  ((manifest as { files?: { path: string; width?: number; height?: number }[] }).files ?? []).flatMap((f) =>
    typeof f.width === 'number' && typeof f.height === 'number' ? [[f.path, { width: f.width, height: f.height }] as [string, { width: number; height: number }]] : [],
  ),
);

/** Intrinsic pixel size of an uploaded image, for width/height attributes (no layout shift). Null when unknown. */
export const imageSize = (path: string | null | undefined): { width: number; height: number } | null => (path ? (dimensions.get(path) ?? null) : null);
