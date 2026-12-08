// Passkey sign-in on /manage/ (src/components/ManageConsole.astro): the wording and the pure helpers for the browser
// script (no DOM, no Cloudflare imports, so the unit tests can run them). The routes are in admin-passkeys.ts and
// deliverables/H-manage-api.md; the server checks everything again.
//
// Wording: NEW WORDING, approved by the owner on 2026-12-08 (no client sign-off needed; logged in golden/allowlist.json
// and DECISIONS.md [passkeys]). It is the code default, not editable in the editor (no schema change).
export const PASSKEY_PAGE_TEXT = {
  signIn: {
    button: 'Sign in with a passkey',
    hint: 'Use your fingerprint, face or device PIN. No email needed.',
    or: 'Or sign in with an emailed code',
    working: 'Waiting for your device…',
    cancelled: 'That was cancelled. You can try again, or use an emailed code.',
    notFound: 'No passkey was found on this device. Sign in with an emailed code, then add a passkey.',
    failed: 'Something went wrong with the passkey. Please use an emailed code instead.',
    trust: 'Keep me signed in on this device for 30 days',
  },
  home: {
    heading: 'Passkeys',
    intro: 'A passkey lets you sign in with your fingerprint, face or device PIN, with no emailed code. Add one on each computer or phone you use.',
    add: 'Add a passkey on this device',
    adding: 'Waiting for your device…',
    none: 'You have no passkeys yet.',
    added: 'Added',
    lastUsed: 'Last used',
    neverUsed: 'Not used yet',
    remove: 'Remove',
    confirmRemove: 'Remove this passkey? It will stop working straight away.',
    yesRemove: 'Yes, remove it',
    keep: 'Keep it',
    cancelled: 'That was cancelled. You can try again.',
    alreadyHere: 'This device already has a passkey for this site.',
    failed: 'The passkey could not be added. Please try again.',
    loadFailed: 'Your passkeys could not be loaded.',
    promptHeading: 'Sign in faster next time',
    promptText: 'Add a passkey to this device and you can sign in with your fingerprint, face or device PIN instead of an emailed code.',
    promptAdd: 'Add a passkey',
    promptLater: 'Not now',
  },
} as const;

export type PasskeyPageText = typeof PASSKEY_PAGE_TEXT;

// ---------------------------------------------------------------- base64url and the WebAuthn JSON shapes

/** base64url text to bytes (the browser wants an ArrayBuffer for every id and challenge). Throws on bad text. */
export function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Bytes (an ArrayBuffer or a view) to base64url text without padding. */
export function bytesToB64url(buf: ArrayBuffer | ArrayBufferView): string {
  const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

type Json = Record<string, any>;
const withId = (d: Json): Json => ({ ...d, id: b64urlToBytes(String(d.id)) });

/** The server's registration options (JSON) as navigator.credentials.create wants them (binary ids and challenge). */
export function creationOptionsFromJSON(o: Json): Json {
  return {
    ...o,
    challenge: b64urlToBytes(String(o.challenge)),
    user: { ...o.user, id: b64urlToBytes(String(o.user.id)) },
    excludeCredentials: Array.isArray(o.excludeCredentials) ? o.excludeCredentials.map(withId) : [],
  };
}

/** The server's sign-in options (JSON) as navigator.credentials.get wants them. */
export function requestOptionsFromJSON(o: Json): Json {
  return {
    ...o,
    challenge: b64urlToBytes(String(o.challenge)),
    allowCredentials: Array.isArray(o.allowCredentials) ? o.allowCredentials.map(withId) : [],
  };
}

/** What the browser made (a registration or a sign-in answer) as the JSON the server checks. */
export function credentialToJSON(cred: Json): Json {
  const r = cred.response as Json;
  const base: Json = {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    clientExtensionResults: typeof cred.getClientExtensionResults === 'function' ? cred.getClientExtensionResults() : {},
  };
  if (cred.authenticatorAttachment) base.authenticatorAttachment = cred.authenticatorAttachment;
  if ('attestationObject' in r) {
    return {
      ...base,
      response: {
        clientDataJSON: bytesToB64url(r.clientDataJSON),
        attestationObject: bytesToB64url(r.attestationObject),
        transports: typeof r.getTransports === 'function' ? r.getTransports() : [],
      },
    };
  }
  return {
    ...base,
    response: {
      clientDataJSON: bytesToB64url(r.clientDataJSON),
      authenticatorData: bytesToB64url(r.authenticatorData),
      signature: bytesToB64url(r.signature),
      userHandle: r.userHandle ? bytesToB64url(r.userHandle) : null,
    },
  };
}

// ---------------------------------------------------------------- what the page does with the browser

/** True when this browser can make and use passkeys (a secure page and the WebAuthn API). */
export function passkeysSupported(w: { PublicKeyCredential?: unknown; isSecureContext?: boolean; navigator?: { credentials?: unknown } }): boolean {
  return w.isSecureContext !== false && typeof w.PublicKeyCredential === 'function' && !!w.navigator?.credentials;
}

export type PasskeyOutcome = 'cancelled' | 'already-here' | 'failed';

/**
 * How a browser error from navigator.credentials.create/get reads to the person. NotAllowedError is "the person closed
 * the prompt, or it timed out"; InvalidStateError on create is "this device already has one of the listed passkeys".
 */
export function passkeyOutcome(err: unknown): PasskeyOutcome {
  const name = (err as { name?: unknown } | null)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return 'cancelled';
  if (name === 'InvalidStateError') return 'already-here';
  return 'failed';
}

/** A passkey's last-used line: "Last used <date>" or "Not used yet". `format` turns an ISO time into the page's date text. */
export function lastUsedLine(lastUsedAt: string | null, format: (iso: string) => string, text: Pick<PasskeyPageText['home'], 'lastUsed' | 'neverUsed'> = PASSKEY_PAGE_TEXT.home): string {
  return lastUsedAt ? `${text.lastUsed} ${format(lastUsedAt)}` : text.neverUsed;
}

/** localStorage keys: this browser has a passkey (so sign-in offers it first), the person said "not now", the last "keep me signed in" choice. */
export const PASSKEY_STORAGE = { has: 'epm-manage-passkey', later: 'epm-manage-passkey-later', trust: 'epm-manage-trust' } as const;
