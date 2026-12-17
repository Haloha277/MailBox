import crypto from 'node:crypto';
import type {Request, Response} from 'express';
import {
  clearSecureCookie,
  decryptJsonPayload,
  encryptJsonPayload,
  parseCookies,
  setSecureCookie,
} from './sessionCookie.ts';

export const SECURITY_METHODS_COOKIE_NAME = 'mailbox_sec_methods';
export const WEBAUTHN_CHALLENGE_COOKIE_NAME = 'mailbox_wa_chal';
export const TOTP_SETUP_COOKIE_NAME = 'mailbox_totp_setup';

export interface StoredPasskeyCredential {
  credentialId: string;
  publicKeySpkiBase64: string;
  alg: number;
  label: string;
  createdAt: number;
}

export interface AccountSecurityRecord {
  totpSecretBase32?: string;
  totpEnabledAt?: number;
  passkeys: StoredPasskeyCredential[];
}

export type SecurityMethodsCookieMap = Record<string, AccountSecurityRecord>;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecretBase32(byteLength = 20): string {
  return base32Encode(crypto.randomBytes(byteLength));
}

export function generateTotpCode(secretBase32: string, timestampMs = Date.now(), stepSec = 30): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  submittedCode: string,
  windowSteps = 1,
  timestampMs = Date.now(),
): boolean {
  const cleaned = submittedCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) return false;

  const submittedBuf = Buffer.from(cleaned, 'utf8');
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidate = generateTotpCode(secretBase32, timestampMs + offset * 30_000, 30);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (
      submittedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(submittedBuf, candidateBuf)
    ) {
      return true;
    }
  }
  return false;
}

export function buildOtpAuthUri(email: string, secretBase32: string): string {
  const label = encodeURIComponent(`MailBox:${email.toLowerCase()}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer: 'MailBox',
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function readSecurityMethodsCookie(req: Request): SecurityMethodsCookieMap {
  const cookies = parseCookies(req);
  const raw = cookies[SECURITY_METHODS_COOKIE_NAME];
  if (!raw) return {};
  const parsed = decryptJsonPayload<SecurityMethodsCookieMap>(raw);
  if (!parsed || typeof parsed !== 'object') return {};
  return parsed;
}

export function writeSecurityMethodsCookie(
  req: Request,
  res: Response,
  map: SecurityMethodsCookieMap,
): void {
  setSecureCookie(
    req,
    res,
    SECURITY_METHODS_COOKIE_NAME,
    encryptJsonPayload(map),
    180 * 24 * 60 * 60,
  );
}

export function getAccountSecurityRecord(
  map: SecurityMethodsCookieMap,
  email: string,
): AccountSecurityRecord {
  const key = email.toLowerCase();
  const existing = map[key];
  if (!existing) {
    return {passkeys: []};
  }
  return {
    totpSecretBase32: existing.totpSecretBase32,
    totpEnabledAt: existing.totpEnabledAt,
    passkeys: Array.isArray(existing.passkeys) ? existing.passkeys : [],
  };
}

export function summarizeSecurityMethods(
  map: SecurityMethodsCookieMap,
  email: string,
): {
  hasTotp: boolean;
  totpEnabledAt?: number;
  passkeyCount: number;
  passkeys: Array<{credentialId: string; label: string; createdAt: number}>;
} {
  const record = getAccountSecurityRecord(map, email);
  return {
    hasTotp: Boolean(record.totpSecretBase32),
    totpEnabledAt: record.totpEnabledAt,
    passkeyCount: record.passkeys.length,
    passkeys: record.passkeys.map((p) => ({
      credentialId: p.credentialId,
      label: p.label,
      createdAt: p.createdAt,
    })),
  };
}

export function resolveRpId(req: Request): string {
  const origin = req.headers.origin;
  if (origin) {
    try {
      const hostname = new URL(origin).hostname;
      if (hostname && hostname !== 'localhost') return hostname;
      if (hostname === 'localhost') return 'localhost';
    } catch {
      // fallback
    }
  }
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const rawHost = forwardedHost || req.headers.host || 'localhost';
  return rawHost.split(':')[0];
}

function isAllowedWebAuthnOrigin(origin: string, rpId: string): boolean {
  if (!origin) return false;
  if (
    origin === 'capacitor://localhost' ||
    origin === 'ionic://localhost' ||
    origin.startsWith('android:apk-key-hash:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === rpId) return true;
    if (
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      (rpId === 'localhost' || rpId === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

// Lightweight CBOR decoder tailored for WebAuthn attestationObject & COSE keys
function decodeCbor(buf: Buffer, offset = 0): {value: unknown; nextOffset: number} {
  if (offset >= buf.length) throw new Error('Unexpected end of CBOR input.');
  const initial = buf[offset++];
  const majorType = initial >> 5;
  const additional = initial & 0x1f;

  const readLength = (): number => {
    if (additional < 24) return additional;
    if (additional === 24) return buf[offset++];
    if (additional === 25) {
      const v = buf.readUInt16BE(offset);
      offset += 2;
      return v;
    }
    if (additional === 26) {
      const v = buf.readUInt32BE(offset);
      offset += 4;
      return v;
    }
    throw new Error('Unsupported CBOR integer width.');
  };

  if (majorType === 0) return {value: readLength(), nextOffset: offset};
  if (majorType === 1) return {value: -1 - readLength(), nextOffset: offset};
  if (majorType === 2) {
    const len = readLength();
    const slice = buf.subarray(offset, offset + len);
    return {value: slice, nextOffset: offset + len};
  }
  if (majorType === 3) {
    const len = readLength();
    const text = buf.subarray(offset, offset + len).toString('utf8');
    return {value: text, nextOffset: offset + len};
  }
  if (majorType === 4) {
    const len = readLength();
    const arr: unknown[] = [];
    for (let i = 0; i < len; i++) {
      const item = decodeCbor(buf, offset);
      arr.push(item.value);
      offset = item.nextOffset;
    }
    return {value: arr, nextOffset: offset};
  }
  if (majorType === 5) {
    const len = readLength();
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < len; i++) {
      const k = decodeCbor(buf, offset);
      const v = decodeCbor(buf, k.nextOffset);
      map.set(k.value, v.value);
      offset = v.nextOffset;
    }
    return {value: map, nextOffset: offset};
  }
  if (majorType === 7) {
    if (additional === 20) return {value: false, nextOffset: offset};
    if (additional === 21) return {value: true, nextOffset: offset};
    if (additional === 22) return {value: null, nextOffset: offset};
    return {value: undefined, nextOffset: offset};
  }
  throw new Error(`Unsupported CBOR major type ${majorType}.`);
}

function encodeDerLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  if (len < 0x100) return Buffer.from([0x81, len]);
  return Buffer.from([0x82, len >> 8, len & 0xff]);
}

function encodeDerInteger(bytes: Buffer): Buffer {
  const needsPad = bytes[0] & 0x80;
  const payload = needsPad ? Buffer.concat([Buffer.from([0x00]), bytes]) : bytes;
  return Buffer.concat([Buffer.from([0x02]), encodeDerLength(payload.length), payload]);
}

function coseKeyToSpki(coseMap: Map<unknown, unknown>): {spkiBase64: string; alg: number} {
  const kty = coseMap.get(1);
  const alg = Number(coseMap.get(3) ?? -7);

  // EC2 P-256 (ES256, alg -7)
  if (kty === 2) {
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) {
      throw new Error('Invalid EC2 P-256 public key coordinates.');
    }
    const p256SpkiPrefix = Buffer.from(
      '3059301306072a8648ce3d020106082a8648ce3d030107034200',
      'hex',
    );
    const spki = Buffer.concat([p256SpkiPrefix, Buffer.from([0x04]), x, y]);
    return {spkiBase64: spki.toString('base64'), alg: -7};
  }

  // RSA (RS256, alg -257)
  if (kty === 3) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw new Error('Invalid RSA public key parameters.');
    }
    const seqInner = Buffer.concat([encodeDerInteger(n), encodeDerInteger(e)]);
    const rsaPubKey = Buffer.concat([
      Buffer.from([0x30]),
      encodeDerLength(seqInner.length),
      seqInner,
    ]);
    const bitString = Buffer.concat([
      Buffer.from([0x03]),
      encodeDerLength(rsaPubKey.length + 1),
      Buffer.from([0x00]),
      rsaPubKey,
    ]);
    const rsaAlgId = Buffer.from('300d06092a864886f70d0101010500', 'hex');
    const spkiInner = Buffer.concat([rsaAlgId, bitString]);
    const spki = Buffer.concat([Buffer.from([0x30]), encodeDerLength(spkiInner.length), spkiInner]);
    return {spkiBase64: spki.toString('base64'), alg: alg || -257};
  }

  throw new Error('Unsupported WebAuthn key type. Expected ES256 or RS256.');
}

export function verifyWebAuthnRegistration(params: {
  expectedChallenge: string;
  rpId: string;
  clientDataJSONB64Url: string;
  attestationObjectB64Url?: string;
  publicKeySpkiB64?: string;
  alg?: number;
  credentialIdB64Url: string;
}): {credentialId: string; publicKeySpkiBase64: string; alg: number} {
  const clientDataRaw = Buffer.from(params.clientDataJSONB64Url, 'base64url');
  const clientData = JSON.parse(clientDataRaw.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };

  if (clientData.type !== 'webauthn.create') {
    throw new Error('Invalid WebAuthn registration type.');
  }
  if (clientData.challenge !== params.expectedChallenge) {
    throw new Error('WebAuthn registration challenge mismatch.');
  }
  if (!clientData.origin || !isAllowedWebAuthnOrigin(clientData.origin, params.rpId)) {
    throw new Error('WebAuthn registration origin mismatch.');
  }

  if (params.attestationObjectB64Url) {
    const attBuf = Buffer.from(params.attestationObjectB64Url, 'base64url');
    const decoded = decodeCbor(attBuf).value;
    if (!(decoded instanceof Map)) {
      throw new Error('Invalid attestation object format.');
    }
    const authData = decoded.get('authData');
    if (!Buffer.isBuffer(authData) || authData.length < 55) {
      throw new Error('Invalid authenticator data in attestation.');
    }

    const rpIdHash = authData.subarray(0, 32);
    const expectedRpHash = crypto.createHash('sha256').update(params.rpId).digest();
    if (!crypto.timingSafeEqual(rpIdHash, expectedRpHash)) {
      throw new Error('WebAuthn RP ID hash mismatch.');
    }

    const flags = authData[32];
    const hasAttestedCredData = Boolean(flags & 0x40);
    if (!hasAttestedCredData) {
      throw new Error('Attested credential data missing.');
    }

    const credIdLen = authData.readUInt16BE(53);
    const credIdBuf = authData.subarray(55, 55 + credIdLen);
    const coseOffset = 55 + credIdLen;
    const coseDecoded = decodeCbor(authData, coseOffset).value;
    if (!(coseDecoded instanceof Map)) {
      throw new Error('Missing COSE public key in attestation.');
    }
    const {spkiBase64, alg} = coseKeyToSpki(coseDecoded);

    // Verify public key loads cleanly in Node crypto
    crypto.createPublicKey({
      key: Buffer.from(spkiBase64, 'base64'),
      format: 'der',
      type: 'spki',
    });

    return {
      credentialId: credIdBuf.toString('base64url'),
      publicKeySpkiBase64: spkiBase64,
      alg,
    };
  }

  if (!params.publicKeySpkiB64) {
    throw new Error('Missing WebAuthn public key material.');
  }

  crypto.createPublicKey({
    key: Buffer.from(params.publicKeySpkiB64, 'base64'),
    format: 'der',
    type: 'spki',
  });

  return {
    credentialId: params.credentialIdB64Url,
    publicKeySpkiBase64: params.publicKeySpkiB64,
    alg: params.alg || -7,
  };
}

export function verifyWebAuthnAssertion(params: {
  expectedChallenge: string;
  rpId: string;
  publicKeySpkiBase64: string;
  clientDataJSONB64Url: string;
  authenticatorDataB64Url: string;
  signatureB64Url: string;
}): void {
  const clientDataRaw = Buffer.from(params.clientDataJSONB64Url, 'base64url');
  const clientData = JSON.parse(clientDataRaw.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };

  if (clientData.type !== 'webauthn.get') {
    throw new Error('Invalid WebAuthn assertion type.');
  }
  if (clientData.challenge !== params.expectedChallenge) {
    throw new Error('WebAuthn challenge mismatch.');
  }
  if (!clientData.origin || !isAllowedWebAuthnOrigin(clientData.origin, params.rpId)) {
    throw new Error('WebAuthn origin mismatch.');
  }

  const authData = Buffer.from(params.authenticatorDataB64Url, 'base64url');
  if (authData.length < 37) {
    throw new Error('Invalid authenticatorData length.');
  }

  const rpIdHash = authData.subarray(0, 32);
  const expectedRpHash = crypto.createHash('sha256').update(params.rpId).digest();
  if (!crypto.timingSafeEqual(rpIdHash, expectedRpHash)) {
    throw new Error('WebAuthn RP ID hash mismatch.');
  }

  const flags = authData[32];
  const userPresent = Boolean(flags & 0x01);
  if (!userPresent) {
    throw new Error('Biometric user presence was not confirmed.');
  }

  const clientDataHash = crypto.createHash('sha256').update(clientDataRaw).digest();
  const signedBytes = Buffer.concat([authData, clientDataHash]);
  const signature = Buffer.from(params.signatureB64Url, 'base64url');
  const keyObj = crypto.createPublicKey({
    key: Buffer.from(params.publicKeySpkiBase64, 'base64'),
    format: 'der',
    type: 'spki',
  });

  const valid = crypto.createVerify('SHA256').update(signedBytes).verify(keyObj, signature);
  if (!valid) {
    throw new Error('Fingerprint / Passkey cryptographic signature verification failed.');
  }
}

export function setWebAuthnChallengeCookie(
  req: Request,
  res: Response,
  payload: {challenge: string; email: string; type: 'register' | 'auth'; createdAt: number},
): string {
  const token = encryptJsonPayload(payload);
  setSecureCookie(req, res, WEBAUTHN_CHALLENGE_COOKIE_NAME, token, 300);
  return token;
}

export function readAndClearWebAuthnChallengeCookie(
  req: Request,
  res: Response,
  fallbackToken?: string,
): {challenge: string; email: string; type: 'register' | 'auth'; createdAt: number} | null {
  const cookies = parseCookies(req);
  const raw = fallbackToken || cookies[WEBAUTHN_CHALLENGE_COOKIE_NAME] || '';
  clearSecureCookie(req, res, WEBAUTHN_CHALLENGE_COOKIE_NAME);
  if (!raw) return null;
  const decoded = decryptJsonPayload<{
    challenge: string;
    email: string;
    type: 'register' | 'auth';
    createdAt: number;
  }>(raw);
  if (!decoded || Date.now() - decoded.createdAt > 5 * 60 * 1000) {
    return null;
  }
  return decoded;
}

export function setTotpSetupCookie(
  req: Request,
  res: Response,
  payload: {email: string; secretBase32: string; createdAt: number},
): string {
  const token = encryptJsonPayload(payload);
  setSecureCookie(req, res, TOTP_SETUP_COOKIE_NAME, token, 600);
  return token;
}

export function readAndClearTotpSetupCookie(
  req: Request,
  res: Response,
  fallbackToken?: string,
): {email: string; secretBase32: string; createdAt: number} | null {
  const cookies = parseCookies(req);
  const raw = fallbackToken || cookies[TOTP_SETUP_COOKIE_NAME] || '';
  clearSecureCookie(req, res, TOTP_SETUP_COOKIE_NAME);
  if (!raw) return null;
  const decoded = decryptJsonPayload<{
    email: string;
    secretBase32: string;
    createdAt: number;
  }>(raw);
  if (!decoded || Date.now() - decoded.createdAt > 10 * 60 * 1000) {
    return null;
  }
  return decoded;
}
