import type { CSSProperties } from 'react';

/** A CSS custom property name, e.g. `--swatch`. */
export type CssVarName = `--${string}`;

/**
 * The only sanctioned inline style: CSS custom properties for values that are data, not design
 * (filament swatch colour, progress %, a menu anchored to a click). The stylesheet decides what the
 * variable does, e.g. `.swatch { background: var(--swatch) }`, `.progress > i { width: var(--pct) }`.
 *
 *   <span className="swatch" style={cssVars({ '--swatch': part.color })} />
 *
 * Enforced by the `orca/no-inline-style` ESLint rule: `style={...}` is an error unless it is this call.
 */
export function cssVars(vars: Record<CssVarName, string | number | undefined>): CSSProperties {
  return vars as CSSProperties;
}

/** Same rule for imperative code: only custom properties. */
export function setCssVar(el: HTMLElement, name: CssVarName, value: string | null): void {
  // eslint-disable-next-line no-restricted-syntax -- the one sanctioned style write: custom properties only
  const s = el.style;
  if (value == null) s.removeProperty(name);
  else s.setProperty(name, value);
}
