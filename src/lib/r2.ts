// Minimal structural subset of Cloudflare's R2 binding type (binding
// DELIVERABLES, a private bucket). Declared here, like D1Database in db.ts,
// because @cloudflare/workers-types is not installed; the real binding and
// Miniflare's satisfy it.
export interface R2HTTPMetadata {
  contentType?: string;
  contentDisposition?: string;
}

export type R2Range = { offset: number; length?: number } | { suffix: number };

export interface R2Object {
  key: string;
  size: number;
  etag: string;
  httpEtag: string;
  uploaded: Date;
  httpMetadata?: R2HTTPMetadata;
}

export interface R2ObjectBody extends R2Object {
  body: ReadableStream;
}

export interface R2GetOptions {
  range?: R2Range;
  onlyIf?: { etagMatches?: string };
}

export interface R2Bucket {
  head(key: string): Promise<R2Object | null>;
  /** Returns an R2Object without `body` when an `onlyIf` condition fails. */
  get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | R2Object | null>;
}

export const hasBody = (o: R2Object | R2ObjectBody): o is R2ObjectBody =>
  'body' in o && (o as R2ObjectBody).body != null;

/** The write side of the binding, used by /api/report (C-13) to store screenshots. The bucket stays private. */
export interface R2PutOptions { httpMetadata?: R2HTTPMetadata }
export interface R2WritableBucket extends R2Bucket {
  put(key: string, value: ArrayBuffer | Uint8Array, options?: R2PutOptions): Promise<unknown>;
  delete(key: string): Promise<void>;
}
