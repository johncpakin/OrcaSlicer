/* Automatic dark-model detection (transparent PNG opaque pixels + hex colours) and the user's
   preferred dark-model backdrop style ('light' = Option 1 matte light grid, 'halo' = Option 2 studio spotlight halo). */
import { useEffect, useState } from 'react';
import { store } from './storage';

export type DarkStageMode = 'light' | 'halo';

const STAGE_KEY = 'orca2.darkStage';
const STAGE_EVENT = 'orca2:darkStage';
const LUMA_THRESHOLD = 0.28;

const cache = new Map<string, boolean>();
let canvas: HTMLCanvasElement | null = null;

function readMode(): DarkStageMode {
  return store(STAGE_KEY) === 'halo' ? 'halo' : 'light';
}

export function setDarkStageMode(mode: DarkStageMode) {
  store(STAGE_KEY, mode);
  window.dispatchEvent(new CustomEvent(STAGE_EVENT, { detail: mode }));
}

export function useDarkStageMode(): [DarkStageMode, (m: DarkStageMode) => void] {
  const [mode, setMode] = useState<DarkStageMode>(readMode);
  useEffect(() => {
    const on = () => setMode(readMode());
    window.addEventListener(STAGE_EVENT, on);
    return () => window.removeEventListener(STAGE_EVENT, on);
  }, []);
  return [mode, setDarkStageMode];
}

export function hexLuminance(hex?: string | null): number | null {
  if (!hex) return null;
  const s = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6,8}$/.test(s)) return null;
  const r = parseInt(s.slice(0, 2), 16), g = parseInt(s.slice(2, 4), 16), b = parseInt(s.slice(4, 6), 16);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** True when a list of filament hex colours is overall dark (e.g. black/charcoal PLA). */
export function areColorsDark(hexes: Array<string | null | undefined>): boolean {
  const vals = hexes.map(hexLuminance).filter((v): v is number => v != null);
  if (!vals.length) return false;
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  return avg < LUMA_THRESHOLD;
}

export function cachedImageDark(src?: string | null): boolean | undefined {
  return src ? cache.get(src) : undefined;
}

/** Sample opaque pixels of a loaded PNG/image on a 32×32 offscreen canvas. Cached per URL. */
export function measureImageDark(img: HTMLImageElement, src: string): boolean {
  const hit = cache.get(src);
  if (hit !== undefined) return hit;
  try {
    canvas ??= document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.clearRect(0, 0, 32, 32);
    ctx.drawImage(img, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;
    let sum = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;   // ignore transparent background pixels
      sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      count++;
    }
    const isDark = count > 0 && sum / count < LUMA_THRESHOLD;
    cache.set(src, isDark);
    return isDark;
  } catch {
    return false;
  }
}
