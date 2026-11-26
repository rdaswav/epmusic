// Minimal typing for the Worker env module (workers-types is not installed).
declare module 'cloudflare:workers' {
  export const env: Record<string, unknown>;
}
