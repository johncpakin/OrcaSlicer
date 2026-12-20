/* Boot handoff from the orca2 plugin. A plugin tab navigates its webview to
     http://127.0.0.1:<port>/app/#page=library&token=<t>
   We read page + token once, strip them from the URL (history.replaceState, so the token never sits in the
   address bar, history or a copied link) and keep the token for this tab's session only. */

const TOKEN_KEY = 'orca2.session.token';

export interface BootInfo { page: string | null; token: string | null }

let boot: BootInfo | null = null;

export function readBoot(): BootInfo {
  if (boot) return boot;
  const h = location.hash.replace(/^#/, '');
  const q = new URLSearchParams(h.includes('=') && !h.startsWith('/') ? h : '');
  const page = q.get('page'), token = q.get('token');
  if (token) {
    try { sessionStorage.setItem(TOKEN_KEY, token); } catch { /* storage unavailable: memory only */ }
  }
  if (page || token) history.replaceState(null, '', location.pathname + location.search + (page ? `#/tab/${page}` : ''));
  let saved: string | null = null;
  try { saved = sessionStorage.getItem(TOKEN_KEY); } catch { /* ignore */ }
  boot = { page, token: token ?? saved };
  return boot;
}
