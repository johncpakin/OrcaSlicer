/** try/catch-wrapped localStorage (storage can throw in private windows or locked-down webviews). */
export function store(key: string, val?: string | null): string | null {
  try {
    if (val === undefined) return localStorage.getItem(key);
    if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val);
  } catch { /* storage unavailable */ }
  return val ?? null;
}
