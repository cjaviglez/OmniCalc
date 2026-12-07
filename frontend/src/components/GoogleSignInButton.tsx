import React, { useEffect, useRef, useState } from 'react';
import { loginWithGoogle, type UserProfile } from '../engine/apiClient';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (opts: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              width?: number;
            }
          ) => void;
        };
      };
    };
  }
}

let gsiScriptPromise: Promise<void> | null = null;

function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gsiScriptPromise) {
    gsiScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://accounts.google.com/gsi/client"]'
      );
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In')));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Failed to load Google Sign-In script'));
      document.head.appendChild(script);
    });
  }
  return gsiScriptPromise;
}

interface GoogleSignInButtonProps {
  clientId: string;
  theme?: 'light' | 'dark';
  width?: number;
  onSuccess: (user: string, profile: UserProfile) => void;
  onError?: (err: string) => void;
}

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  clientId,
  theme = 'light',
  width = 300,
  onSuccess,
  onError,
}) => {
  const btnContainerRef = useRef<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void loadGsiScript()
      .then(() => {
        if (!active || !btnContainerRef.current || !window.google?.accounts?.id) return;
        btnContainerRef.current.innerHTML = '';
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (!response.credential) {
              onError?.('Google did not return a sign-in credential.');
              return;
            }
            setBusy(true);
            const res = await loginWithGoogle(response.credential);
            setBusy(false);
            if (res.ok && res.profile) {
              onSuccess(res.user || res.profile.sub, res.profile);
            } else {
              onError?.(res.error || 'Google sign-in was rejected.');
            }
          },
        });
        window.google.accounts.id.renderButton(btnContainerRef.current, {
          theme: theme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          width,
        });
      })
      .catch((err) => {
        if (active) onError?.(err instanceof Error ? err.message : 'Google Sign-In unavailable.');
      });

    return () => {
      active = false;
    };
  }, [clientId, theme, width, onSuccess, onError]);

  return (
    <div className="google-signin-wrap">
      <div ref={btnContainerRef} className="google-signin-slot" />
      {busy && <div className="google-signin-status">Verifying Google account…</div>}
    </div>
  );
};
