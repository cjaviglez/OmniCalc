import React, { useState } from 'react';
import { Lock, Loader2, ShieldCheck } from 'lucide-react';
import { loginWithInvite, type UserProfile } from '../engine/apiClient';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AccessGateProps {
  requireEmail: boolean;
  googleClientId?: string | null;
  inviteCodeEnabled?: boolean;
  theme?: 'light' | 'dark';
  onAuthenticated: (user: string, profile?: UserProfile | null) => void;
}

export const AccessGate: React.FC<AccessGateProps> = ({
  requireEmail,
  googleClientId,
  inviteCodeEnabled = true,
  theme = 'light',
  onAuthenticated,
}) => {
  const [accessCode, setAccessCode] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessCode.trim()) {
      setError('Please enter your invite access code.');
      return;
    }
    if (requireEmail && !email.trim()) {
      setError('Please enter your approved email address.');
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await loginWithInvite(accessCode, email || undefined);
    setSubmitting(false);
    if (res.ok) {
      onAuthenticated(res.user || 'invited-user', res.profile ?? null);
    } else {
      setError(res.error || 'Access denied.');
    }
  };

  return (
    <div className="access-gate-shell">
      <div className="access-gate-card">
        <div className="access-gate-badge">
          <Lock size={18} />
        </div>
        <h1>OmniCalc</h1>
        <p className="access-gate-sub">
          {googleClientId
            ? 'Protected workspace. Sign in with your approved Google account to unlock OmniCalc and sync your personal calculation history.'
            : 'Private invite-only workspace. Enter the access code shared with you by the owner to continue.'}
        </p>

        {googleClientId && (
          <div className="access-google-section">
            <GoogleSignInButton
              clientId={googleClientId}
              theme={theme}
              width={320}
              onSuccess={(u, prof) => {
                setError(null);
                onAuthenticated(u, prof);
              }}
              onError={(msg) => setError(msg)}
            />
          </div>
        )}

        {googleClientId && inviteCodeEnabled && (
          <div className="access-divider">
            <span>or use invite code</span>
          </div>
        )}

        {inviteCodeEnabled && (
          <form className="access-gate-form" onSubmit={handleSubmit}>
            {requireEmail && (
              <label className="access-field">
                <span>Approved Email</span>
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </label>
            )}

            <label className="access-field">
              <span>Access Code</span>
              <input
                type="password"
                autoComplete="current-password"
                placeholder="Enter invite access code"
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                required
                autoFocus={!googleClientId}
              />
            </label>

            {error && <div className="access-error">{error}</div>}

            <button
              type="submit"
              className="primary-btn access-submit-btn"
              disabled={submitting}
            >
              {submitting ? (
                <>
                  <Loader2 size={15} className="spin-icon" />
                  <span>Verifying…</span>
                </>
              ) : (
                <>
                  <ShieldCheck size={15} />
                  <span>Unlock OmniCalc</span>
                </>
              )}
            </button>
          </form>
        )}

        {!inviteCodeEnabled && error && <div className="access-error">{error}</div>}
      </div>
    </div>
  );
};
