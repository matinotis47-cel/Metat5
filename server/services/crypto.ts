import crypto from 'node:crypto';

// Runtime-safe ephemeral fallbacks if env vars aren't configured yet in preview
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_ENC_KEY = crypto.randomBytes(32);

function getJwtSecret(): string {
  const configured = (process.env.AUTH_SECRET || process.env.JWT_SECRET)?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  return EPHEMERAL_JWT_SECRET;
}

function getEncryptionKey(): Buffer {
  const raw = (process.env.ENCRYPTION_KEY || process.env.CREDENTIALS_ENCRYPTION_KEY)?.trim();
  if (raw) {
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    const sha = crypto.createHash('sha256').update(raw).digest();
    return sha;
  }
  return EPHEMERAL_ENC_KEY;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function encryptCredentials(payload: Record<string, unknown>): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptCredentials<T = Record<string, unknown>>(ciphertext: string): T {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted credential envelope');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8')) as T;
}

export interface TokenPayload {
  sub: string;
  email: string;
  role: string;
  jti: string;
  isAdmin: boolean;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(normalized, 'base64').toString('utf8');
}

export function signToken(
  payload: Omit<TokenPayload, 'iat' | 'exp'>,
  ttlSeconds = 60 * 60 * 12
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: TokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${header}.${body}`;
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(signingInput)
    .digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const signingInput = `${header}.${body}`;
    const expectedSig = crypto
      .createHmac('sha256', getJwtSecret())
      .update(signingInput)
      .digest();
    const actualSig = Buffer.from(
      sig.replace(/-/g, '+').replace(/_/g, '/') +
        (sig.length % 4 === 0 ? '' : '='.repeat(4 - (sig.length % 4))),
      'base64'
    );
    if (expectedSig.length !== actualSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, actualSig)) return null;

    const decoded = JSON.parse(base64UrlDecode(body)) as TokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!decoded.exp || decoded.exp < now) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function generateTicketNumber(): number {
  // 9-digit MT5-style ticket number
  return 100000000 + crypto.randomInt(0, 899999999);
}

const EPHEMERAL_WORKER_SECRET = crypto.randomBytes(32).toString('hex');

export function getWorkerApiSecret(): { secret: string; configured: boolean } {
  const configured = process.env.WORKER_API_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return { secret: configured, configured: true };
  }
  return { secret: EPHEMERAL_WORKER_SECRET, configured: false };
}

export function signWorkerPayload(
  workerId: string,
  timestampMs: string,
  rawBody: string,
  secretOverride?: string
): string {
  const secret = secretOverride || getWorkerApiSecret().secret;
  return crypto
    .createHmac('sha256', secret)
    .update(`${workerId}.${timestampMs}.${rawBody}`)
    .digest('hex');
}

export function verifyWorkerSignature(
  workerId: string,
  timestampMs: string,
  rawBody: string,
  providedHex: string,
  secretOverride?: string
): boolean {
  try {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
      return false;
    }
    const expectedHex = signWorkerPayload(workerId, timestampMs, rawBody, secretOverride);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = Buffer.from(providedHex.trim(), 'hex');
    if (expectedBuf.length !== actualBuf.length || expectedBuf.length === 0) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

