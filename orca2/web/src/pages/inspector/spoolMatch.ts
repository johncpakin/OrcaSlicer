/* Match a 3MF color/material or Journal G-code filament against live printer toolheads and tracked spools. */
import type { Spool, Toolhead } from '../../api/client';

export interface FilamentMatch {
  status: string;
  detail?: string;
  tone: 'ok' | 'accent' | 'neutral';
}

const cleanHex = (h?: string | null): string | null => {
  if (!h) return null;
  const s = h.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{8}$/.test(s)) return s.slice(0, 6);
  return /^[0-9A-F]{6}$/.test(s) ? s : null;
};

function rgbToLab(hex: string): [number, number, number] {
  const lin = (c: number) => { const n = c / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; };
  const r = lin(parseInt(hex.slice(0, 2), 16)), g = lin(parseInt(hex.slice(2, 4), 16)), b = lin(parseInt(hex.slice(4, 6), 16));
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? t ** (1 / 3) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE(a: string, b: string): number {
  const la = rgbToLab(a), lb = rgbToLab(b);
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
}

const sameMaterial = (a?: string | null, b?: string | null) => {
  if (!a || !b) return true;
  const na = a.trim().toUpperCase().split(/[\s-]/)[0];
  const nb = b.trim().toUpperCase().split(/[\s-]/)[0];
  return !na || !nb || na === nb;
};

const shortPrinter = (name?: string | null) => {
  if (!name) return 'Printer';
  return name.replace(/^Snapmaker\s+/i, '').trim() || name;
};

const fmtG = (g: number) => (g >= 1000 ? `${(g / 1000).toFixed(1)} kg` : `${Math.round(g)} g`);

/** Match a desired filament color + material against loaded toolheads first, then shelf spools. */
export function matchFilament(
  hex: string | null | undefined,
  material: string | null | undefined,
  spools: Spool[],
  toolheads: Toolhead[],
): FilamentMatch | null {
  const target = cleanHex(hex);
  if (!target || (!spools.length && !toolheads.length)) return null;
  const byId = new Map(spools.map((s) => [s.id, s]));

  // 1. Check loaded toolheads (RFID-reported or pinned spool)
  let bestHead: { th: Toolhead; spool?: Spool; d: number } | null = null;
  for (const th of toolheads) {
    if (th.status === 'empty') continue;
    const sp = th.spool_id != null ? byId.get(th.spool_id) : undefined;
    const thHex = cleanHex(sp?.color_hex ?? th.reported?.color_hex);
    const thMat = sp?.material ?? th.reported?.type;
    if (!thHex || !sameMaterial(material, thMat)) continue;
    const d = deltaE(target, thHex);
    if (d <= 18 && (!bestHead || d < bestHead.d)) bestHead = { th, spool: sp, d };
  }
  if (bestHead) {
    const label = `${shortPrinter(bestHead.th.printer_name)} · T${bestHead.th.toolhead + 1} loaded`;
    return { status: label, detail: bestHead.spool ? `${fmtG(bestHead.spool.remaining_g)} left` : undefined, tone: 'ok' };
  }

  // 2. Check tracked spools that are off the printer
  let bestSpool: { sp: Spool; d: number } | null = null;
  for (const sp of spools) {
    if (sp.archived || sp.remaining_g <= 0) continue;
    const spHex = cleanHex(sp.color_hex);
    if (!spHex || !sameMaterial(material, sp.material)) continue;
    const d = deltaE(target, spHex);
    if (d <= 18 && (!bestSpool || d < bestSpool.d)) bestSpool = { sp, d };
  }
  if (bestSpool) {
    return { status: 'On the shelf', detail: `${fmtG(bestSpool.sp.remaining_g)} left`, tone: 'accent' };
  }

  return toolheads.length ? { status: 'Not loaded', tone: 'neutral' } : null;
}
