// Build-time lookup of uploaded file sizes from public/uploads/manifest.json (bundled, so it also works on workerd).
import manifest from '../../public/uploads/manifest.json';
import { canonicalUpload } from './image-variants.mjs';

const sizes = new Map<string, number>(
  ((manifest as { files?: { path: string; bytes?: number }[] }).files ?? []).flatMap((f) =>
    typeof f.bytes === 'number' ? [[f.path, f.bytes] as [string, number]] : [],
  ),
);

export const fileBytes = (path: string | null | undefined): number | null => (path ? (sizes.get(path) ?? null) : null);

export type Size = { width: number; height: number };
/** Shape of src/generated/image-sizes.json (written by scripts/build-images.mjs). */
export type GeneratedSizes = Record<string, Size & { variants?: boolean }>;
type ManifestFile = { path: string; width?: number; height?: number };

/**
 * Size and variant lookup over the manifest plus the build-time scan. Manifest entries are authoritative;
 * the scan only adds files that are not in the manifest. Exported so tests can point it at a temp folder's output.
 */
export function createImageLookup(manifestFiles: ManifestFile[], generated: GeneratedSizes) {
  const images = manifestFiles.filter((f): f is Required<ManifestFile> => typeof f.width === 'number' && typeof f.height === 'number');
  const dimensions = new Map<string, Size>([
    ...Object.entries(generated).map(([path, g]) => [path, { width: g.width, height: g.height }] as [string, Size]),
    ...images.map((f) => [f.path, { width: f.width, height: f.height }] as [string, Size]),
  ]);
  // Which images have WebP variants on disk: the build script's answer, else (no generated file) the manifest's images.
  const derivatives = new Set<string>(
    Object.keys(generated).length ? Object.entries(generated).filter(([, g]) => g.variants).map(([p]) => p) : images.map((f) => f.path),
  );
  // An editor URL can be percent-encoded (`My%20Photo.jpg`) while the file on disk is `My Photo.jpg`.
  const keys = (path: string): string[] => [path, canonicalUpload(path)];
  return {
    /** Intrinsic pixel size of an uploaded image, for width/height attributes (no layout shift). Null when unknown. */
    imageSize: (path: string | null | undefined): Size | null => (path ? (keys(path).map((k) => dimensions.get(k)).find(Boolean) ?? null) : null),
    /** True when scripts/build-images.mjs wrote WebP variants for this upload. */
    hasDerivatives: (path: string | null | undefined): boolean => Boolean(path && keys(path).some((k) => derivatives.has(k))),
  };
}
export type ImageLookup = ReturnType<typeof createImageLookup>;

// Merged sizes written by `pnpm build` (git-ignored; absent before the first build, in unit tests and in a fresh `astro dev`).
// import.meta.glob keeps a missing file from being an error.
const generated: GeneratedSizes = Object.values(import.meta.glob<GeneratedSizes>('../generated/image-sizes.json', { eager: true, import: 'default' }))[0] ?? {};
const lookup = createImageLookup((manifest as { files?: ManifestFile[] }).files ?? [], generated);
export const { imageSize, hasDerivatives } = lookup;
