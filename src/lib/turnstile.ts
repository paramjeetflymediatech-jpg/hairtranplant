import { NextRequest, NextResponse } from 'next/server';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const MOBILE_USER_AGENT_REGEX = /^(AsgHair|okhttp\/|.*CFNetwork\/|.*Darwin\/)/i;

export interface TurnstileVerifyResult {
  success: boolean;
  errorCodes?: string[];
  error?: string;
}

/**
 * Extracts the client IP address from standard proxy/CDN headers.
 */
function getClientIp(req: NextRequest): string | null {
  const cfIp = req.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();

  const forwardedFor = req.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }

  const realIp = req.headers.get('x-real-ip');
  return realIp ? realIp.trim() : null;
}

/**
 * Detects native mobile app API calls (React Native iOS/Android) so they continue
 * working without a browser Turnstile widget while browser/automated web calls are verified.
 */
export function isMobileAppRequest(req: NextRequest): boolean {
  const hasBrowserHeaders =
    Boolean(req.headers.get('origin')) ||
    Boolean(req.headers.get('sec-fetch-site')) ||
    Boolean(req.headers.get('referer')) ||
    req.headers.get('x-client-platform') === 'web';

  if (hasBrowserHeaders) {
    return false;
  }

  const clientPlatform = req.headers.get('x-client-platform');
  if (clientPlatform === 'mobile') {
    return true;
  }

  const userAgent = req.headers.get('user-agent') || '';
  return MOBILE_USER_AGENT_REGEX.test(userAgent);
}

/**
 * Verifies a Cloudflare Turnstile response token against Cloudflare's siteverify endpoint.
 */
export async function verifyTurnstileToken(
  token: string,
  remoteIp?: string | null
): Promise<TurnstileVerifyResult> {
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secretKey) {
    return { success: false, error: 'Turnstile secret key is not configured.' };
  }

  const body = new URLSearchParams({
    secret: secretKey,
    response: token,
  });

  if (remoteIp) {
    body.set('remoteip', remoteIp);
  }

  try {
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      return {
        success: false,
        error: `Turnstile verification service returned HTTP ${response.status}.`,
      };
    }

    const data = await response.json();
    if (!data?.success) {
      return {
        success: false,
        errorCodes: Array.isArray(data?.['error-codes']) ? data['error-codes'] : [],
        error: 'Security verification failed. Please complete the Turnstile check again.',
      };
    }

    return { success: true };
  } catch (err: any) {
    console.error('[Turnstile] Verification request error:', err);
    return {
      success: false,
      error: 'Unable to verify Turnstile challenge. Please try again.',
    };
  }
}

/**
 * Enforces Cloudflare Turnstile verification for web requests while keeping native mobile
 * API calls working without Turnstile. Returns a NextResponse error if verification fails,
 * or null when the request is allowed to proceed.
 */
export async function requireTurnstile(
  req: NextRequest,
  turnstileToken?: unknown
): Promise<NextResponse | null> {
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();

  if (!secretKey) {
    if (siteKey) {
      return NextResponse.json(
        { error: 'Turnstile secret key is not configured on the server.' },
        { status: 500 }
      );
    }
    return null;
  }

  const token = typeof turnstileToken === 'string' ? turnstileToken.trim() : '';

  if (!token) {
    if (isMobileAppRequest(req)) {
      return null;
    }

    return NextResponse.json(
      { error: 'Please complete the Cloudflare Turnstile verification.' },
      { status: 400 }
    );
  }

  const result = await verifyTurnstileToken(token, getClientIp(req));
  if (!result.success) {
    return NextResponse.json(
      { error: result.error || 'Security verification failed. Please retry.' },
      { status: 400 }
    );
  }

  return null;
}
