import { randomBytes, scrypt as scryptCb, timingSafeEqual, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';
import { env } from './env.js';

const scrypt = promisify(scryptCb);
const key = new TextEncoder().encode(env.jwtSecret);

/** scrypt password hashing — no third-party crypto dependency, no plaintext. */
export async function hashPassword(plain) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scrypt(plain, salt, 64);
  return `scrypt$${salt}$${Buffer.from(derived).toString('hex')}`;
}

export async function verifyPassword(plain, stored) {
  const [scheme, salt, hash] = String(stored ?? '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const derived = await scrypt(plain, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === derived.length && timingSafeEqual(expected, derived);
}

/**
 * The `sid` claim ties the token to a server-side session row: the signature
 * proves who signed in, the row proves the session has not gone idle or been
 * signed out. See sessions.js.
 */
export async function issueToken(user, sessionId) {
  return new SignJWT({ sub: user.id, role: user.role, name: user.name, sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setIssuer('nexusclaim')
    .setAudience('nexusclaim-web')
    .setExpirationTime(`${env.sessionTtlHours}h`)
    .sign(key);
}

export async function verifyToken(token) {
  const { payload } = await jwtVerify(token, key, { issuer: 'nexusclaim', audience: 'nexusclaim-web' });
  return payload;
}

export function bearer(req) {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

/** Field-level AES-256-GCM for bank details and claimant contacts. */
function fieldKey() {
  return createHash('sha256').update(env.fieldKey).digest();
}

export function encryptField(value) {
  if (value == null) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', fieldKey(), iv);
  const enc = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}

export function decryptField(payload) {
  if (!payload) return null;
  const [v, iv, tag, data] = String(payload).split('.');
  if (v !== 'v1') return null;
  const decipher = createDecipheriv('aes-256-gcm', fieldKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

export function hmac(value) {
  return createHash('sha256').update(`${env.fieldKey}:${value}`).digest('hex').slice(0, 32);
}
