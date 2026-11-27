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

// ---------------------------------------------------------------- C-16: listing and multipart

export interface R2ListOptions { prefix?: string; delimiter?: string; cursor?: string; limit?: number }
export interface R2Objects {
  objects: R2Object[];
  delimitedPrefixes: string[];
  truncated: boolean;
  cursor?: string;
}
/** The read side plus list(), for delivering product files from a bucket listing. */
export interface R2ListableBucket extends R2Bucket {
  list(options?: R2ListOptions): Promise<R2Objects>;
}

export interface R2UploadedPart { partNumber: number; etag: string }
export interface R2MultipartUpload {
  key: string;
  uploadId: string;
  uploadPart(partNumber: number, value: ArrayBuffer | Uint8Array): Promise<R2UploadedPart>;
  abort(): Promise<void>;
  complete(parts: R2UploadedPart[]): Promise<R2Object>;
}
/** Everything /api/manage/files needs: list, read, write, delete, multipart upload. */
export interface R2AdminBucket extends R2ListableBucket {
  put(key: string, value: ArrayBuffer | Uint8Array | ReadableStream, options?: R2PutOptions): Promise<R2Object | null>;
  delete(key: string | string[]): Promise<void>;
  createMultipartUpload(key: string, options?: R2PutOptions): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}
