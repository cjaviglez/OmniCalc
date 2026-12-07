import React, { useState } from 'react';
import {
  BookOpen,
  Calculator,
  Camera,
  ChevronDown,
  Clock,
  HelpCircle,
  Keyboard,
  LineChart,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react';
import type { AngleMode, WorkspaceMode } from '../types/math';
import type { UserProfile } from '../engine/apiClient';
import { EXAMPLE_PRESETS, type ExamplePreset } from '../data/examples';

interface HeaderBarProps {
  mode: WorkspaceMode;
  angleMode: AngleMode;
  theme: 'light' | 'dark';
  backendOnline: boolean;
  keypadOpen: boolean;
  protectedMode?: boolean;
  userProfile?: UserProfile | null;
  historyCount?: number;
  onLogout?: () => void;
  onModeChange: (mode: WorkspaceMode) => void;
  onAngleModeChange: (mode: AngleMode) => void;
  onToggleTheme: () => void;
  onToggleKeypad: () => void;
  onOpenPhotoModal: () => void;
  onOpenHistory: () => void;
  onOpenShortcuts: () => void;
  onSelectExample: (preset: ExamplePreset) => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  mode,
  angleMode,
  theme,
  backendOnline,
  keypadOpen,
  protectedMode,
  userProfile,
  historyCount = 0,
  onLogout,
  onModeChange,
  onAngleModeChange,
  onToggleTheme,
  onToggleKeypad,
  onOpenPhotoModal,
  onOpenHistory,
  onOpenShortcuts,
  onSelectExample,
}) => {
  const [examplesOpen, setExamplesOpen] = useState(false);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            ∫
          </div>
          <div className="brand-text">
            <h1>OmniCalc</h1>
            <span>CAS · Steps · Graph Lab</span>
          </div>
        </div>

        {/* Examples Gallery Dropdown */}
        <div className="examples-dropdown-wrap">
          <button
            type="button"
            id="examples-menu-btn"
            className="topbar-pill-btn"
            onClick={() => setExamplesOpen((v) => !v)}
          >
            <BookOpen size={14} />
            <span>Examples</span>
            <ChevronDown size={13} />
          </button>

          {examplesOpen && (
            <>
              <div
                className="dropdown-dismiss"
                onClick={() => setExamplesOpen(false)}
              />
              <div className="examples-menu">
                {EXAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="example-item"
                    onClick={() => {
                      onSelectExample(preset);
                      setExamplesOpen(false);
                    }}
                  >
                    <div className="example-item-top">
                      <strong>{preset.title}</strong>
                      <span className="example-cat">{preset.category}</span>
                    </div>
                    <p>{preset.description}</p>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Photomath-style Scan Photo CTA */}
        <button
          type="button"
          id="open-photo-scanner-btn"
          className="topbar-photo-btn"
          onClick={onOpenPhotoModal}
          title="Scan math problem & instructions from a screenshot, photo, or camera"
        >
          <Camera size={14} />
          <span>Scan Photo</span>
        </button>
      </div>

      {/* Prominent Calculator ↔ Graph Lab Toggle */}
      <nav className="mode-switcher" aria-label="Workspace view">
        <button
          type="button"
          id="mode-calc-btn"
          className={`mode-btn ${mode === 'calculator' ? 'is-active' : ''}`}
          title="Standalone Calculator & Step-by-Step Solver (Alt+1)"
          onClick={() => onModeChange('calculator')}
        >
          <Calculator size={14} />
          <span>Calculator</span>
        </button>
        <button
          type="button"
          id="mode-studio-btn"
          className={`mode-btn ${mode === 'studio' ? 'is-active' : ''}`}
          title="Interactive Graph Lab (Alt+2)"
          onClick={() => onModeChange('studio')}
        >
          <LineChart size={14} />
          <span>Graph Lab</span>
        </button>
      </nav>

      {/* Right utilities */}
      <div className="topbar-right">
        <button
          type="button"
          id="angle-mode-btn"
          className="topbar-pill-btn mono"
          title="Toggle Radians / Degrees"
          onClick={() => onAngleModeChange(angleMode === 'rad' ? 'deg' : 'rad')}
        >
          {angleMode.toUpperCase()}
        </button>

        <button
          type="button"
          id="toggle-keypad-btn"
          className={`topbar-pill-btn ${keypadOpen ? 'is-active' : ''}`}
          title="Toggle On-Screen Math Keypad (Alt+K)"
          onClick={onToggleKeypad}
        >
          <Keyboard size={15} />
          <span>Keypad</span>
        </button>

        <button
          type="button"
          id="history-drawer-btn"
          className="topbar-pill-btn"
          title={
            userProfile
              ? `History & Account (${userProfile.email || userProfile.sub})`
              : 'Calculation History & Google Sign-In'
          }
          onClick={onOpenHistory}
        >
          {userProfile?.picture ? (
            <img
              src={userProfile.picture}
              alt=""
              className="topbar-avatar-mini"
              referrerPolicy="no-referrer"
            />
          ) : (
            <Clock size={14} />
          )}
          <span>History{historyCount > 0 ? ` (${historyCount})` : ''}</span>
        </button>

        <span
          className={`engine-status-pill ${backendOnline ? 'is-online' : 'is-local'}`}
          title={
            backendOnline
              ? 'Python SymPy CAS Connected'
              : 'Running in Browser Engine mode'
          }
        >
          <span className="status-dot" />
          <span>{backendOnline ? 'SymPy CAS' : 'Browser Engine'}</span>
        </span>

        <button
          type="button"
          id="shortcuts-help-btn"
          className="icon-btn"
          title="Keyboard Shortcuts & Graphing Guide"
          onClick={onOpenShortcuts}
        >
          <HelpCircle size={16} />
        </button>

        <button
          type="button"
          id="theme-toggle-btn"
          className="icon-btn"
          title={`Switch to ${theme === 'light' ? 'Dark' : 'Light'} Mode`}
          onClick={onToggleTheme}
        >
          {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
        </button>

        {protectedMode && onLogout && (
          <button
            type="button"
            id="logout-btn"
            className="icon-btn"
            title="Lock / Sign Out"
            onClick={onLogout}
          >
            <LogOut size={15} />
          </button>
        )}
      </div>
    </header>
  );
};
