// A virtual authenticator for the passkey tests: makes real WebAuthn registration and sign-in responses
// (ES256, attestation "none") with WebCrypto, the way a browser and a fingerprint reader would.
import { b64urlEncode } from '../../../src/lib/links';

const enc = new TextEncoder();
const sha256 = async (d: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', d as BufferSource));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

// ---- the smallest CBOR writer the attestation needs: integers, byte strings, text and maps
type Cbor = number | Uint8Array | string | Map<Cbor, Cbor>;
function head(major: number, n: number): Uint8Array {
  if (n < 24) return Uint8Array.of((major << 5) | n);
  if (n < 256) return Uint8Array.of((major << 5) | 24, n);
  return Uint8Array.of((major << 5) | 25, n >> 8, n & 255);
}
function cbor(v: Cbor): Uint8Array {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') { const b = enc.encode(v); return concat(head(3, b.length), b); }
  if (v instanceof Uint8Array) return concat(head(2, v.length), v);
  return concat(head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)]));
}

/** WebCrypto gives r||s; WebAuthn wants an ASN.1 DER signature. */
function derSignature(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    let v = b.slice(i);
    if (v[0]! & 0x80) v = concat(Uint8Array.of(0), v);
    return concat(Uint8Array.of(0x02, v.length), v);
  };
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return concat(Uint8Array.of(0x30, body.length), body);
}

export interface VirtualPasskey {
  credentialId: string;
  /** Signs a sign-in challenge. Pass `counter` to set the authenticator counter; `userVerified: false` leaves the fingerprint out. */
  assert(opts: { challenge: string; origin: string; rpID: string; counter?: number; userVerified?: boolean; type?: string }): Promise<unknown>;
}

/** A new passkey: its registration response for `challenge`, and an authenticator that can sign in later. */
export async function createPasskey(opts: { challenge: string; origin: string; rpID: string; userVerified?: boolean }): Promise<{ registration: unknown; passkey: VirtualPasskey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const x = Uint8Array.from(atob(jwk.x!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const y = Uint8Array.from(atob(jwk.y!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const credId = crypto.getRandomValues(new Uint8Array(32));
  const credentialId = b64urlEncode(credId);
  const rpHash = await sha256(enc.encode(opts.rpID));
  const cose = cbor(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, x], [-3, y]]));
  const flags = 0x01 | (opts.userVerified === false ? 0 : 0x04) | 0x40; // user present, user verified, attested data
  const authData = concat(rpHash, Uint8Array.of(flags), new Uint8Array(4), new Uint8Array(16), Uint8Array.of(0, credId.length), credId, cose);
  const clientData = enc.encode(JSON.stringify({ type: 'webauthn.create', challenge: opts.challenge, origin: opts.origin, crossOrigin: false }));
  const attestationObject = cbor(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  const registration = {
    id: credentialId, rawId: credentialId, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
    response: { clientDataJSON: b64urlEncode(clientData), attestationObject: b64urlEncode(attestationObject), transports: ['internal'] },
  };
  const passkey: VirtualPasskey = {
    credentialId,
    async assert(a) {
      const rp = await sha256(enc.encode(a.rpID));
      const counter = a.counter ?? 0;
      const auth = concat(rp, Uint8Array.of(0x01 | (a.userVerified === false ? 0 : 0x04)), Uint8Array.of(counter >>> 24, (counter >>> 16) & 255, (counter >>> 8) & 255, counter & 255));
      const cd = enc.encode(JSON.stringify({ type: a.type ?? 'webauthn.get', challenge: a.challenge, origin: a.origin, crossOrigin: false }));
      const signed = concat(auth, await sha256(cd));
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed as BufferSource));
      return {
        id: credentialId, rawId: credentialId, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
        response: { clientDataJSON: b64urlEncode(cd), authenticatorData: b64urlEncode(auth), signature: b64urlEncode(derSignature(raw)), userHandle: null },
      };
    },
  };
  return { registration, passkey };
}
