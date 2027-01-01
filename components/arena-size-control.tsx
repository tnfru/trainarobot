"use client";

import { useState } from "react";
import {
  ARENA_MAX_METERS,
  ARENA_MIN_METERS,
  ARENA_PRESETS,
  arenaDimensionsEqual,
  arenaLabel,
  normalizeArenaDimensions,
} from "../lib/arena";
import type { ArenaDimensions } from "../lib/types";

type Props = {
  value: ArenaDimensions;
  disabled?: boolean;
  onChange: (arena: ArenaDimensions) => void;
};

export function ArenaSizeControl({ value, disabled = false, onChange }: Props) {
  const selectedPreset = ARENA_PRESETS.find((preset) => arenaDimensionsEqual(preset.dimensions, value));
  const [customOpen, setCustomOpen] = useState(!selectedPreset);
  const showCustom = customOpen || !selectedPreset;

  const updateDimension = (field: keyof ArenaDimensions, rawValue: string) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return;
    onChange(normalizeArenaDimensions({ ...value, [field]: parsed }));
  };

  return (
    <div className="arena-size-control">
      <div className="control-label-row arena-size-heading">
        <label className="control-label">ARENA SIZE</label>
        <output>{arenaLabel(value)}</output>
      </div>
      <div className="arena-preset-grid" aria-label="Arena size presets">
        {ARENA_PRESETS.map((preset) => (
          <button
            type="button"
            key={preset.id}
            disabled={disabled}
            className={!showCustom && selectedPreset?.id === preset.id ? "active" : ""}
            aria-pressed={!showCustom && selectedPreset?.id === preset.id}
            onClick={() => { setCustomOpen(false); onChange({ ...preset.dimensions }); }}
          ><strong>{preset.label}</strong><small>{preset.detail}</small></button>
        ))}
        <button
          type="button"
          disabled={disabled}
          className={showCustom ? "active" : ""}
          aria-pressed={showCustom}
          onClick={() => setCustomOpen(true)}
        >CUSTOM</button>
      </div>
      {showCustom && (
        <div className="arena-custom-fields">
          <label>
            <span>WIDTH</span>
            <span className="meter-input"><input aria-label="Arena width in metres" type="number" min={ARENA_MIN_METERS} max={ARENA_MAX_METERS} step="0.1" value={value.widthMeters} disabled={disabled} onChange={(event) => updateDimension("widthMeters", event.target.value)} /> m</span>
          </label>
          <label>
            <span>HEIGHT</span>
            <span className="meter-input"><input aria-label="Arena height in metres" type="number" min={ARENA_MIN_METERS} max={ARENA_MAX_METERS} step="0.1" value={value.heightMeters} disabled={disabled} onChange={(event) => updateDimension("heightMeters", event.target.value)} /> m</span>
          </label>
        </div>
      )}
      <p>Changing the floor starts a fresh policy. Objects keep their real metre sizes.</p>
    </div>
  );
}
