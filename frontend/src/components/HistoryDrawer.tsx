import React, { useMemo, useState } from 'react';
import {
  Camera,
  Calculator,
  Clock,
  LineChart,
  LogOut,
  PlusCircle,
  Search,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { HistoryEntry, UserProfile } from '../engine/apiClient';
import { GoogleSignInButton } from './GoogleSignInButton';
import { MathDisplay } from './MathDisplay';

interface HistoryDrawerProps {
  open: boolean;
  items: HistoryEntry[];
  storageKind: string;
  profile: UserProfile | null;
  googleClientId?: string | null;
  theme: 'light' | 'dark';
  onClose: () => void;
  onLoadItem: (item: HistoryEntry) => void;
  onDeleteItem: (id: string) => void;
  onClearAll: () => void;
  onGoogleSignedIn: (user: string, profile: UserProfile) => void;
  onLogout: () => void;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  items,
  storageKind,
  profile,
  googleClientId,
  theme,
  onClose,
  onLoadItem,
  onDeleteItem,
  onClearAll,
  onGoogleSignedIn,
  onLogout,
}) => {
  const [query, setQuery] = useState('');
  const [authErr, setAuthErr] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.latex.toLowerCase().includes(q) ||
        (it.exactLatex || '').toLowerCase().includes(q) ||
        (it.source || '').toLowerCase().includes(q)
    );
  }, [items, query]);

  if (!open) return null;

  return (
    <div
      className="history-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Calculation History & Account"
      onClick={onClose}
    >
      <aside className="history-drawer" onClick={(e) => e.stopPropagation()}>
        <header className="history-header">
          <div className="history-title-group">
            <Clock size={16} />
            <h2>History &amp; Account</h2>
            <span className="steps-engine-tag">
              {storageKind === 'cloud-kv' ? 'Cloud Synced' : 'Saved'}
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Close history">
            <X size={17} />
          </button>
        </header>

        {/* Signed-in user card or optional Google Sign-In */}
        <div className="history-account-card">
          {profile ? (
            <div className="history-user-row">
              {profile.picture ? (
                <img
                  src={profile.picture}
                  alt={profile.name || profile.sub}
                  className="history-avatar-img"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="history-avatar-fallback">
                  {(profile.name || profile.email || profile.sub).charAt(0).toUpperCase()}
                </div>
              )}
              <div className="history-user-meta">
                <strong>{profile.name || profile.sub}</strong>
                <span>{profile.email || 'Private Session'}</span>
              </div>
              <button
                type="button"
                className="secondary-btn secondary-btn--sm"
                onClick={onLogout}
                title="Sign out"
              >
                <LogOut size={13} />
                <span>Sign Out</span>
              </button>
            </div>
          ) : (
            <div className="history-guest-box">
              <div className="history-guest-top">
                <User size={15} />
                <span>
                  {googleClientId
                    ? 'Sign in with Google to save & protect your personal history across devices.'
                    : 'Your calculation & photo history is saved automatically in this session.'}
                </span>
              </div>
              {googleClientId && (
                <GoogleSignInButton
                  clientId={googleClientId}
                  theme={theme}
                  width={280}
                  onSuccess={(u, prof) => {
                    setAuthErr(null);
                    onGoogleSignedIn(u, prof);
                  }}
                  onError={(e) => setAuthErr(e)}
                />
              )}
              {authErr && <div className="access-error">{authErr}</div>}
            </div>
          )}
        </div>

        {/* Search & Clear bar */}
        <div className="history-tools-bar">
          <div className="history-search-wrap">
            <Search size={13} />
            <input
              type="text"
              className="history-search-input"
              placeholder="Search past equations…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {items.length > 0 && (
            <button
              type="button"
              id="clear-all-history-btn"
              className="secondary-btn secondary-btn--sm secondary-btn--danger"
              onClick={onClearAll}
              title="Clear all saved history"
            >
              <Trash2 size={12} />
              <span>Clear</span>
            </button>
          )}
        </div>

        {/* Scrollable history list */}
        <div className="history-list">
          {filtered.length === 0 ? (
            <div className="history-empty">
              <ShieldCheck size={26} />
              <p>
                {items.length === 0
                  ? 'No saved calculations yet. Every problem you solve or scan will appear here automatically.'
                  : 'No history items match your search.'}
              </p>
            </div>
          ) : (
            filtered.map((item) => (
              <article key={item.id} className="history-item-card">
                <div className="history-item-meta">
                  <span className="history-source-pill">
                    {item.source === 'photo' ? (
                      <>
                        <Camera size={11} /> Photo Scan
                      </>
                    ) : item.source === 'graph' ? (
                      <>
                        <LineChart size={11} /> Graph Lab
                      </>
                    ) : (
                      <>
                        <Calculator size={11} /> Calculator
                      </>
                    )}
                  </span>
                  <span className="history-time">{formatRelativeTime(item.createdAt)}</span>
                </div>

                <div className="history-item-math">
                  <MathDisplay latex={item.latex} />
                </div>

                {item.exactLatex && (
                  <div className="history-item-result">
                    <span className="expr-result-eq">=</span>
                    <div className="history-item-result-math">
                      <MathDisplay latex={item.exactLatex} />
                    </div>
                  </div>
                )}

                <div className="history-item-actions">
                  <button
                    type="button"
                    className="action-chip action-chip--primary"
                    onClick={() => {
                      onLoadItem(item);
                      onClose();
                    }}
                  >
                    <PlusCircle size={12} />
                    <span>Load</span>
                  </button>
                  <button
                    type="button"
                    className="icon-mini-btn icon-mini-btn--danger"
                    onClick={() => onDeleteItem(item.id)}
                    title="Delete from history"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};
