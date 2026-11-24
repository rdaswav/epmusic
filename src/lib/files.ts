// Build-time lookup of uploaded file sizes from public/uploads/manifest.json (bundled, so it also works on workerd).
import manifest from '../../public/uploads/manifest.json';

const sizes = new Map<string, number>(
  ((manifest as { files?: { path: string; bytes?: number }[] }).files ?? []).flatMap((f) =>
    typeof f.bytes === 'number' ? [[f.path, f.bytes] as [string, number]] : [],
  ),
);

export const fileBytes = (path: string | null | undefined): number | null => (path ? (sizes.get(path) ?? null) : null);
