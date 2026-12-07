'use client';

import React, { useEffect, useRef, useState } from 'react';

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || '';
export const isTurnstileEnabled = Boolean(TURNSTILE_SITE_KEY);

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          size?: 'normal' | 'compact' | 'flexible';
          action?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: (errorCode?: string) => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Turnstile can only load in a browser environment.'));
  }
  if (window.turnstile) {
    return Promise.resolve();
  }
  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]`
    );

    if (existingScript) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existingScript.addEventListener('load', () => resolve(), { once: true });
      existingScript.addEventListener(
        'error',
        () => {
          turnstileScriptPromise = null;
          reject(new Error('Failed to load Cloudflare Turnstile script.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('Failed to load Cloudflare Turnstile script.'));
    };
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

export interface TurnstileWidgetProps {
  onVerify: (token: string) => void;
  onExpire?: () => void;
  onError?: (message?: string) => void;
  theme?: 'light' | 'dark' | 'auto';
  size?: 'normal' | 'compact' | 'flexible';
  action?: string;
  resetTrigger?: number;
  className?: string;
}

/**
 * Reusable Cloudflare Turnstile widget using explicit client-side rendering.
 * Automatically handles script deduplication, StrictMode cleanup, and token resets.
 */
export default function TurnstileWidget({
  onVerify,
  onExpire,
  onError,
  theme = 'light',
  size = 'flexible',
  action,
  resetTrigger = 0,
  className = '',
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onVerifyRef = useRef(onVerify);
  const onExpireRef = useRef(onExpire);
  const onErrorRef = useRef(onError);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    onVerifyRef.current = onVerify;
    onExpireRef.current = onExpire;
    onErrorRef.current = onError;
  }, [onVerify, onExpire, onError]);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !containerRef.current) return;

    let cancelled = false;

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;

        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Ignore cleanup errors from stale widgets
          }
          widgetIdRef.current = null;
        }

        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme,
          size,
          action,
          callback: (token: string) => {
            setStatusMessage(null);
            onVerifyRef.current(token);
          },
          'expired-callback': () => {
            setStatusMessage('Security check expired. Please verify again.');
            onExpireRef.current?.();
          },
          'error-callback': (errorCode?: string) => {
            const msg = errorCode
              ? `Security check failed (${errorCode}). Please try again.`
              : 'Security check could not load. Please retry.';
            setStatusMessage(msg);
            onErrorRef.current?.(msg);
          },
        });
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err?.message || 'Unable to load security verification.';
          setStatusMessage(msg);
          onErrorRef.current?.(msg);
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore cleanup errors during unmount
        }
        widgetIdRef.current = null;
      }
    };
  }, [theme, size, action]);

  useEffect(() => {
    if (resetTrigger > 0 && widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset errors if widget is already removed
      }
    }
  }, [resetTrigger]);

  if (!TURNSTILE_SITE_KEY) {
    return null;
  }

  return (
    <div className={className}>
      <div ref={containerRef} className="min-h-[65px] w-full flex justify-center" />
      {statusMessage && (
        <p role="status" aria-live="polite" className="mt-1.5 text-[11px] font-medium text-amber-600 text-center">
          {statusMessage}
        </p>
      )}
    </div>
  );
}
