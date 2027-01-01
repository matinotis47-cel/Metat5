import crypto from 'node:crypto';
import type { Request, Response } from 'express';

export const OAUTH_STATE_COOKIE = 'oauth_state_nonce';
export const OAUTH_SESSION_COOKIE = 'oauth_session';

export interface ParsedCookies {
  [key: string]: string;
}

export function parseCookies(cookieHeader: string | undefined): ParsedCookies {
  const result: ParsedCookies = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function getCanonicalAppUrl(): string | null {
  const raw = (process.env.METAT5_URL || process.env.APP_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isHttpsOrigin(url: string | null): boolean {
  if (!url) return process.env.NODE_ENV === 'production';
  return url.startsWith('https://');
}

export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  if (process.env.NODE_ENV === 'production') {
    const canonical = getCanonicalAppUrl();
    if (canonical) return canonical.startsWith('https://');
    return true;
  }
  return false;
}

const AI_STUDIO_PREVIEW_HOST_RE = /^(?:ais-dev|ais-pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i;

/**
 * Detects AI Studio preview iframe requests (*.run.app) so cross-site partitioned cookies
 * are scoped strictly to embedded preview environments and never used in first-party production.
 */
export function isAiStudioPreviewIframeRequest(req: Request): boolean {
  const hostCandidates = [
    String(req.headers['x-forwarded-host'] || '').split(',')[0].trim(),
    String(req.headers.host || '').trim(),
  ].filter(Boolean);
  for (const rawHost of hostCandidates) {
    const hostname = rawHost.split(':')[0].toLowerCase();
    if (AI_STUDIO_PREVIEW_HOST_RE.test(hostname)) return true;
  }

  for (const rawUrl of [req.headers.origin, req.headers.referer]) {
    const val = String(rawUrl || '').trim();
    if (!val) continue;
    try {
      if (AI_STUDIO_PREVIEW_HOST_RE.test(new URL(val).hostname.toLowerCase())) {
        return true;
      }
    } catch {
      // Ignore malformed header values
    }
  }

  if (process.env.AI_STUDIO_PREVIEW_IFRAME === 'true' && process.env.NODE_ENV !== 'production') {
    return true;
  }
  return false;
}

/**
 * Resolves exact session cookie attributes for the current deployment context:
 * - First-party production HTTPS: HttpOnly; Secure; SameSite=Lax
 * - AI Studio preview iframe HTTPS: HttpOnly; Secure; SameSite=None; Partitioned
 * - Local plain HTTP dev/test: HttpOnly; SameSite=Lax
 */
export function resolveSessionCookieAttributes(req: Request): {
  secure: boolean;
  sameSite: 'None' | 'Lax';
  partitioned: boolean;
} {
  const secure = isSecureRequest(req);
  if (!secure) {
    return { secure: false, sameSite: 'Lax', partitioned: false };
  }
  const fetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
  const isEmbeddedIframe = fetchDest === 'iframe' || isAiStudioPreviewIframeRequest(req);
  if (isEmbeddedIframe) {
    return { secure: true, sameSite: 'None', partitioned: true };
  }
  return { secure: true, sameSite: 'Lax', partitioned: false };
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    maxAgeSeconds: number;
    path?: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'None' | 'Lax' | 'Strict';
    partitioned?: boolean;
  }
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? '/'}`);
  parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  if (options.httpOnly !== false) parts.push('HttpOnly');
  if (options.secure) {
    parts.push('Secure');
    const sameSite = options.sameSite ?? 'Lax';
    parts.push(`SameSite=${sameSite}`);
    if (sameSite === 'None' && options.partitioned !== false) {
      parts.push('Partitioned');
    }
  } else {
    parts.push(`SameSite=${options.sameSite === 'None' ? 'Lax' : options.sameSite ?? 'Lax'}`);
  }
  return parts.join('; ');
}

export function appendSetCookie(res: Response, cookieValue: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieValue);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

export function clearCookie(
  res: Response,
  name: string,
  path: string,
  secure: boolean,
  req?: Request
): void {
  if (!secure) {
    appendSetCookie(
      res,
      serializeCookie(name, '', {
        maxAgeSeconds: 0,
        path,
        httpOnly: true,
        secure: false,
        sameSite: 'Lax',
      })
    );
    return;
  }
  const isPreview = req ? isAiStudioPreviewIframeRequest(req) : false;
  // Clear matching deployment cookie variant first
  appendSetCookie(
    res,
    serializeCookie(name, '', {
      maxAgeSeconds: 0,
      path,
      httpOnly: true,
      secure: true,
      sameSite: isPreview ? 'None' : 'Lax',
      partitioned: isPreview,
    })
  );
  // Also expire the alternate secure variant to clear any pre-migration/transition cookie
  appendSetCookie(
    res,
    serializeCookie(name, '', {
      maxAgeSeconds: 0,
      path,
      httpOnly: true,
      secure: true,
      sameSite: isPreview ? 'Lax' : 'None',
      partitioned: !isPreview,
    })
  );
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function sha256Base64Url(input: string): string {
  return crypto
    .createHash('sha256')
    .update(input)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createStateToken(provider: string, codeVerifier?: string): {
  state: string;
  nonce: string;
  cookiePayload: string;
} {
  const nonce = crypto.randomBytes(32).toString('hex');
  const salt = crypto.randomBytes(16).toString('hex');
  const binding = sha256Hex(`${provider}:${nonce}:${salt}`);
  const state = `${provider}.${salt}.${binding.slice(0, 32)}`;
  const cookiePayload = codeVerifier
    ? `${nonce}|${provider}|${salt}|${codeVerifier}`
    : `${nonce}|${provider}|${salt}`;
  return { state, nonce, cookiePayload };
}

export function verifyStateToken(
  stateParam: string | undefined,
  cookiePayload: string | undefined
): { valid: boolean; provider?: string; codeVerifier?: string } {
  if (!stateParam || !cookiePayload) return { valid: false };
  const stateParts = stateParam.split('.');
  const cookieParts = cookiePayload.split('|');
  if (stateParts.length !== 3 || cookieParts.length < 3) return { valid: false };

  const [stateProvider, stateSalt, stateDigest] = stateParts;
  const [cookieNonce, cookieProvider, cookieSalt, codeVerifier] = cookieParts;
  if (!stateProvider || !stateSalt || !stateDigest || !cookieNonce || !cookieProvider || !cookieSalt) {
    return { valid: false };
  }
  if (!safeEqualStrings(stateProvider, cookieProvider) || !safeEqualStrings(stateSalt, cookieSalt)) {
    return { valid: false };
  }
  const expectedDigest = sha256Hex(`${cookieProvider}:${cookieNonce}:${cookieSalt}`).slice(0, 32);
  if (!safeEqualStrings(stateDigest, expectedDigest)) {
    return { valid: false };
  }
  return { valid: true, provider: cookieProvider, codeVerifier: codeVerifier || undefined };
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = sha256Base64Url(verifier);
  return { verifier, challenge };
}

export function isOriginAllowedForCookieMutation(req: Request): boolean {
  const originHeader = String(req.headers.origin || '').trim();
  const canonical = getCanonicalAppUrl();

  if (canonical) {
    if (!originHeader) return false;
    try {
      return new URL(originHeader).origin === canonical;
    } catch {
      return false;
    }
  }

  // Fallback for local dev / automated tests when APP_URL is unset: allow exact host match only
  if (!originHeader) return false;
  try {
    const parsedOrigin = new URL(originHeader);
    const reqHost = String(req.headers.host || '').trim().toLowerCase();
    return Boolean(reqHost) && parsedOrigin.host.toLowerCase() === reqHost;
  } catch {
    return false;
  }
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^\[?::1\]?$/i,
  /^\[?fc/i,
  /^\[?fd/i,
  /^\[?fe80/i,
  /\.local$/i,
  /\.internal$/i,
];

/**
 * Prevents SSRF when reading configurable external OAuth / OIDC / JWKS URLs from env vars.
 */
export function validateExternalHttpsUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl?.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates external WebSocket URLs (e.g. TRADEDERIV_WS_URL) to enforce wss://
 * and block embedded credentials, query-string secrets, and private/loopback SSRF targets.
 */
export function validateExternalWssUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl?.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'wss:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.search && /(secret|token|signature|sig|key|password)=/i.test(parsed.search)) {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(params: {
  ok: boolean;
  provider?: string;
  error?: string;
}): string {
  const safeError = params.error ? escapeHtml(params.error) : '';
  const messageType = params.ok ? 'OAUTH_AUTH_SUCCESS' : 'OAUTH_AUTH_ERROR';
  const jsonPayload = JSON.stringify(
    params.ok
      ? { type: messageType, provider: params.provider ?? 'deriv_oauth' }
      : { type: messageType, error: params.error ?? 'Authentication failed' }
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>METAT5 Authentication</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #000000; color: #FFFFFF; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .card { max-width: 360px; width: calc(100% - 32px); background: #12151B; border: 1px solid rgba(255,255,255,0.12); border-radius: 16px; padding: 24px; text-align: center; }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 16px; font-size: 13px; color: #9CA3AF; line-height: 1.5; }
    a { display: inline-block; padding: 10px 20px; border-radius: 999px; background: #2196F3; color: #FFFFFF; text-decoration: none; font-size: 13px; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${params.ok ? 'Sign-in Complete' : 'Sign-in Failed'}</h1>
    <p>${params.ok ? 'Your DERIV SVG LLC identity has been verified for CFD trading in METAT5. Returning to terminal...' : safeError || 'Unable to verify SSO session.'}</p>
    <a href="/">Return to Terminal</a>
  </div>
  <script>
    (function() {
      var payload = ${jsonPayload};
      if (window.opener && !window.opener.closed) {
        try {
          window.opener.postMessage(payload, window.location.origin);
        } catch (e) {}
        setTimeout(function() { window.close(); }, ${params.ok ? 250 : 1200});
      } ${params.ok ? "else { setTimeout(function() { window.location.replace('/'); }, 400); }" : ''}
    })();
  </script>
</body>
</html>`;
}
