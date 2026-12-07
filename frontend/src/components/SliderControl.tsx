import React from 'react';
import { Pause, Play } from 'lucide-react';
import type { SliderConfig } from '../types/math';

interface SliderControlProps {
  variable: string;
  value: number;
  config: SliderConfig;
  color: string;
  onValueChange: (val: number) => void;
  onConfigChange: (patch: Partial<SliderConfig>) => void;
}

export const SliderControl: React.FC<SliderControlProps> = ({
  variable,
  value,
  config,
  color,
  onValueChange,
  onConfigChange,
}) => {
  const speeds = [0.5, 1, 2];
  const nextSpeed = () => {
    const idx = speeds.indexOf(config.speed);
    onConfigChange({ speed: speeds[(idx + 1) % speeds.length] });
  };

  return (
    <div className="slider-control">
      <button
        type="button"
        className={`slider-play-btn ${config.playing ? 'is-playing' : ''}`}
        title={config.playing ? `Pause ${variable}` : `Animate ${variable}`}
        onClick={() => onConfigChange({ playing: !config.playing })}
      >
        {config.playing ? <Pause size={13} /> : <Play size={13} />}
      </button>

      <input
        type="number"
        className="slider-bound-input"
        aria-label={`${variable} minimum`}
        value={config.min}
        step="any"
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v) && v < config.max) onConfigChange({ min: v });
        }}
      />

      <input
        type="range"
        className="slider-range"
        aria-label={`Slider for ${variable}`}
        min={config.min}
        max={config.max}
        step={config.step}
        value={value}
        style={{ accentColor: color }}
        onChange={(e) => onValueChange(parseFloat(e.target.value))}
      />

      <input
        type="number"
        className="slider-bound-input"
        aria-label={`${variable} maximum`}
        value={config.max}
        step="any"
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v) && v > config.min) onConfigChange({ max: v });
        }}
      />

      <button
        type="button"
        className="slider-speed-btn"
        title="Animation speed"
        onClick={nextSpeed}
      >
        {config.speed}×
      </button>
    </div>
  );
};
