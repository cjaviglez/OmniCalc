import React, { useState } from 'react';
import { Lock, Loader2, ShieldCheck } from 'lucide-react';
import { loginWithInvite } from '../engine/apiClient';

interface AccessGateProps {
  requireEmail: boolean;
  onAuthenticated: (user: string) => void;
}

export const AccessGate: React.FC<AccessGateProps> = ({
  requireEmail,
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
      onAuthenticated(res.user || 'invited-user');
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
          Private invite-only workspace. Enter the access code shared with you by the owner to continue.
        </p>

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
              autoFocus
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
      </div>
    </div>
  );
};
