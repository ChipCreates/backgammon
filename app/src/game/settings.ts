import type { StorageAdapter } from '../platform/bridge';
import type { CameraPreset } from './types';

export const SETTINGS_KEY = 'tabula.settings.v1';

export interface Settings {
  /** Soft contact shadows in the 3D scene. */
  shadows: boolean;
  /** ACES filmic tone mapping. */
  toneMapping: boolean;
  /** Camera preset a table opens with. */
  camera: CameraPreset;
  /** Legal-move glow/highlight in the 3D scene. */
  highlights: boolean;
  /** Synthesized Web Audio effects. */
  sound: boolean;
  /** Tumble dice on each roll (nonce passed to BoardScene). */
  diceAnimation: boolean;
  /** Snap checker slides, bar-entry arcs, camera glides and dice instead. */
  reduceMotion: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  shadows: true,
  toneMapping: true,
  camera: 'iso',
  highlights: true,
  sound: true,
  diceAnimation: true,
  reduceMotion: false,
};

export const CAMERA_PRESETS: readonly CameraPreset[] = ['iso', 'top', 'low'];

export const CAMERA_LABELS: Record<CameraPreset, string> = {
  iso: 'Isometric',
  top: 'Top-down',
  low: 'Low angle',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Coerce untrusted JSON (storage or save file) into valid settings. */
export function sanitizeSettings(raw: unknown): Settings {
  const record = isRecord(raw) ? raw : {};
  const bool = (key: keyof Settings, fallback: boolean): boolean =>
    typeof record[key] === 'boolean' ? (record[key] as boolean) : fallback;
  const camera = record.camera;
  return {
    shadows: bool('shadows', DEFAULT_SETTINGS.shadows),
    toneMapping: bool('toneMapping', DEFAULT_SETTINGS.toneMapping),
    camera: camera === 'iso' || camera === 'top' || camera === 'low' ? camera : DEFAULT_SETTINGS.camera,
    highlights: bool('highlights', DEFAULT_SETTINGS.highlights),
    sound: bool('sound', DEFAULT_SETTINGS.sound),
    diceAnimation: bool('diceAnimation', DEFAULT_SETTINGS.diceAnimation),
    reduceMotion: bool('reduceMotion', DEFAULT_SETTINGS.reduceMotion),
  };
}

export function loadSettings(storage: StorageAdapter): Settings {
  try {
    const raw = storage.get(SETTINGS_KEY);
    if (raw === null) {
      return { ...DEFAULT_SETTINGS };
    }
    return sanitizeSettings(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage: StorageAdapter, settings: Settings): void {
  try {
    storage.set(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage may be unavailable or full; settings still apply in memory.
  }
}
