// Passkey sign-in on /manage/: the page helpers (base64url, the WebAuthn JSON shapes, error reading) and the wording log.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  b64urlToBytes, bytesToB64url, credentialToJSON, creationOptionsFromJSON, lastUsedLine, passkeyOutcome, PASSKEY_PAGE_TEXT, passkeysSupported,
  requestOptionsFromJSON,
} from '../../src/lib/manage-passkey-page';
import { MANAGE_TEXT } from '../../src/lib/admin-auth';

const bytes = (...n: number[]) => Uint8Array.from(n);

describe('base64url', () => {
  it('round-trips every byte value, without padding or + and /', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const text = bytesToB64url(all);
    expect(text).not.toMatch(/[+/=]/);
    expect([...b64urlToBytes(text)]).toEqual([...all]);
    expect(bytesToB64url(new ArrayBuffer(0))).toBe('');
    expect(bytesToB64url(bytes(251, 255))).toBe('-_8');
  });
  it('reads views with an offset, and throws on bad text', () => {
    const view = new Uint8Array([9, 9, 1, 2, 3]).subarray(2);
    expect(bytesToB64url(view)).toBe('AQID');
    expect(() => b64urlToBytes('***')).toThrow();
  });
});

describe('options from the server', () => {
  it('registration: challenge, user id and excluded ids become bytes; the rest is kept', () => {
    const o = creationOptionsFromJSON({
      challenge: 'AQID', rp: { id: 'x.test', name: 'EPmusic' }, user: { id: 'BAUG', name: 'a@b.test', displayName: 'a@b.test' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], excludeCredentials: [{ id: 'BwgJ', type: 'public-key', transports: ['internal'] }],
      authenticatorSelection: { userVerification: 'required' }, attestation: 'none',
    });
    expect([...o.challenge]).toEqual([1, 2, 3]);
    expect([...o.user.id]).toEqual([4, 5, 6]);
    expect([...o.excludeCredentials[0].id]).toEqual([7, 8, 9]);
    expect(o.excludeCredentials[0].transports).toEqual(['internal']);
    expect(o.rp).toEqual({ id: 'x.test', name: 'EPmusic' });
    expect(o.authenticatorSelection).toEqual({ userVerification: 'required' });
  });
  it('registration without a list of excluded passkeys gets an empty one', () => {
    expect(creationOptionsFromJSON({ challenge: 'AQID', user: { id: 'BAUG' } }).excludeCredentials).toEqual([]);
  });
  it('sign-in: the challenge becomes bytes and no passkey is named (the device picks)', () => {
    const o = requestOptionsFromJSON({ challenge: 'AQID', rpId: 'x.test', userVerification: 'required', allowCredentials: [] });
    expect([...o.challenge]).toEqual([1, 2, 3]);
    expect(o.allowCredentials).toEqual([]);
    expect(o.rpId).toBe('x.test');
    expect(requestOptionsFromJSON({ challenge: 'AQID' }).allowCredentials).toEqual([]);
  });
});

describe('credentialToJSON', () => {
  const buf = (...n: number[]) => bytes(...n).buffer;
  it('a new passkey: attestation object, client data and transports as base64url', () => {
    const j = credentialToJSON({
      id: 'abc', rawId: buf(1, 2), type: 'public-key', authenticatorAttachment: 'platform', getClientExtensionResults: () => ({ credProps: { rk: true } }),
      response: { clientDataJSON: buf(3), attestationObject: buf(4, 5), getTransports: () => ['internal', 'hybrid'] },
    });
    expect(j).toEqual({
      id: 'abc', rawId: 'AQI', type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: { credProps: { rk: true } },
      response: { clientDataJSON: 'Aw', attestationObject: 'BAU', transports: ['internal', 'hybrid'] },
    });
  });
  it('a sign-in answer: authenticator data, signature and user handle; a missing user handle is null', () => {
    const base = { id: 'abc', rawId: buf(1), type: 'public-key', response: { clientDataJSON: buf(2), authenticatorData: buf(3), signature: buf(4), userHandle: buf(5) } };
    expect(credentialToJSON(base).response).toEqual({ clientDataJSON: 'Ag', authenticatorData: 'Aw', signature: 'BA', userHandle: 'BQ' });
    expect(credentialToJSON({ ...base, response: { ...base.response, userHandle: null } }).response.userHandle).toBeNull();
    expect(credentialToJSON(base).clientExtensionResults).toEqual({});
    expect('authenticatorAttachment' in credentialToJSON(base)).toBe(false);
  });
  it('an older browser without getTransports gives an empty list', () => {
    const j = credentialToJSON({ id: 'a', rawId: buf(1), type: 'public-key', response: { clientDataJSON: buf(1), attestationObject: buf(1) } });
    expect(j.response.transports).toEqual([]);
  });
});

describe('what the browser can do and says', () => {
  it('needs a secure page, the PublicKeyCredential API and navigator.credentials', () => {
    const ok = { PublicKeyCredential: function () {}, isSecureContext: true, navigator: { credentials: {} } };
    expect(passkeysSupported(ok)).toBe(true);
    expect(passkeysSupported({ ...ok, isSecureContext: false })).toBe(false);
    expect(passkeysSupported({ ...ok, PublicKeyCredential: undefined })).toBe(false);
    expect(passkeysSupported({ ...ok, navigator: {} })).toBe(false);
    expect(passkeysSupported({})).toBe(false);
  });
  it('reads a closed or timed-out prompt as cancelled, an existing passkey as already here, anything else as failed', () => {
    expect(passkeyOutcome({ name: 'NotAllowedError' })).toBe('cancelled');
    expect(passkeyOutcome({ name: 'AbortError' })).toBe('cancelled');
    expect(passkeyOutcome({ name: 'InvalidStateError' })).toBe('already-here');
    expect(passkeyOutcome({ name: 'SecurityError' })).toBe('failed');
    expect(passkeyOutcome(null)).toBe('failed');
    expect(passkeyOutcome('x')).toBe('failed');
  });
  it('the last-used line says "Not used yet" or the date', () => {
    expect(lastUsedLine(null, () => 'x')).toBe(PASSKEY_PAGE_TEXT.home.neverUsed);
    expect(lastUsedLine('2026-12-01T00:00:00Z', () => '1 Dec 2026')).toBe(`${PASSKEY_PAGE_TEXT.home.lastUsed} 1 Dec 2026`);
  });
});

describe('new wording is logged', () => {
  const allowlist = JSON.parse(readFileSync('golden/allowlist.json', 'utf8')) as { entries: { text: string; reason: string }[] };
  const flat = (o: unknown): string[] => (typeof o === 'string' ? [o] : Object.values(o as object).flatMap(flat));
  const listed = new Map(allowlist.entries.map((e) => [e.text, e.reason]));
  it('every string the passkey page adds, and every passkey message from the API, is in golden/allowlist.json as NEW WORDING', () => {
    const api = [MANAGE_TEXT.passkeyFailed, MANAGE_TEXT.passkeyAdded, MANAGE_TEXT.passkeyRemoved, MANAGE_TEXT.passkeyLimit];
    for (const text of [...flat(PASSKEY_PAGE_TEXT), ...api]) {
      expect(listed.has(text), text).toBe(true);
      expect(listed.get(text), text).toMatch(/NEW WORDING/);
    }
  });
  it('is plain words: no jargon', () => {
    for (const text of flat(PASSKEY_PAGE_TEXT)) expect(text, text).not.toMatch(/webauthn|fido|credential|cryptograph|biometric|token|api\b|cookie|session/i);
  });
});
