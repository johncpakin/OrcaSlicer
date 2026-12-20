import type { AppAction, Bridge, HostEvent, HostEventKind, HostEventOf } from './types';
import { STATEFUL } from './types';
import { readBoot } from '../app/boot';

/** What Orca injects into plugin webviews (src/slic3r/plugin/host/PluginPages.cpp): every post_message
    payload from the plugin goes to each onMessage callback. */
interface OrcaHost {
  postMessage(msg: unknown): void;
  onMessage(callback: (msg: HostEvent) => void): void;
}
declare global {
  interface Window { orca?: OrcaHost }
}

type Listener = (data: unknown) => void;

const APP_VERSION = '0.1.0';

abstract class BaseBridge implements Bridge {
  abstract readonly mode: 'host' | 'mock';
  private listeners = new Map<HostEventKind, Set<Listener>>();
  private sess: HostEventOf<'session'>['data'] | null = null;
  private waiters: Array<(s: HostEventOf<'session'>['data']) => void> = [];

  protected abstract send(msg: unknown): void;

  post(action: AppAction): void {
    const nonce = STATEFUL.has(action.kind) ? this.sess?.nonce : undefined;
    if (STATEFUL.has(action.kind) && !nonce) throw new Error(`bridge: ${action.kind} before the session nonce arrived`);
    this.send(nonce ? { ...action, nonce } : action);
  }

  on<K extends HostEventKind>(kind: K, fn: (ev: HostEventOf<K>['data']) => void): () => void {
    let set = this.listeners.get(kind);
    if (!set) this.listeners.set(kind, (set = new Set()));
    set.add(fn as Listener);
    return () => set.delete(fn as Listener);
  }

  session(): Promise<HostEventOf<'session'>['data']> {
    return this.sess ? Promise.resolve(this.sess) : new Promise((r) => this.waiters.push(r));
  }

  protected seed(token: string) {
    if (this.sess) {
      if (!this.sess.token) this.sess = { ...this.sess, token };
      return;
    }
    this.receive({ kind: 'session', data: { orca2dUrl: location.origin, token, nonce: '', capabilities: { openInSlicer: false, presetWrite: false, designTab: false } } });
  }

  protected receive(ev: HostEvent): void {
    let data: unknown = ev.data;
    if (ev.kind === 'session') {
      // The host leaves the token (and may leave the orca2d address) out of its session reply: the page already has
      // both from the boot URL. Whatever a session omits keeps the value seeded earlier.
      const incoming = ev.data as Partial<HostEventOf<'session'>['data']>;
      const merged = {
        ...this.sess,
        ...incoming,
        token: incoming.token || this.sess?.token || '',
        orca2dUrl: incoming.orca2dUrl || this.sess?.orca2dUrl || location.origin,
      } as HostEventOf<'session'>['data'];
      this.sess = merged;
      data = merged;
      this.waiters.splice(0).forEach((w) => w(merged));
    }
    this.listeners.get(ev.kind)?.forEach((fn) => fn(data));
  }
}

/** Real adapter: talks to the plugin through window.orca. */
class HostBridge extends BaseBridge {
  readonly mode = 'host' as const;
  constructor(private host: OrcaHost) {
    super();
    host.onMessage((msg) => this.receive(msg));
    // The plugin answers hello with the session (the nonce of this document load, capabilities, orca2dUrl).
    // The token comes only from the boot URL (orca2d serves the app same-origin); seed the session from it so the
    // UI does not wait for a 'session' event. A later 'session' event (nonce, capabilities) wins for what it carries.
    const { token } = readBoot();
    if (token) queueMicrotask(() => this.seed(token));
    this.send({ kind: 'hello', data: { app: 'orca2-web', version: APP_VERSION } } satisfies AppAction);
  }
  protected send(msg: unknown) { this.host.postMessage(msg); }
}

/** No host (plain browser, or a host page that did not inject window.orca): there is nothing to act on, so this
    claims no capabilities, has no nonce (stateful actions throw in post()) and never invents host events.
    The session carries only the orca2d address and the token from the boot URL, which is enough for data. */
export class MockBridge extends BaseBridge {
  readonly mode = 'mock' as const;
  readonly sent: unknown[] = [];
  constructor(opts: { orca2dUrl?: string; token?: string } = {}) {
    super();
    const boot = readBoot();
    queueMicrotask(() => this.receive({
      kind: 'session',
      data: {
        orca2dUrl: opts.orca2dUrl ?? location.origin,
        token: opts.token ?? boot.token ?? 'dev-token',
        nonce: '',
        capabilities: { openInSlicer: false, presetWrite: false, designTab: false, selectTab: false },
      },
    }));
  }
  protected send(msg: unknown) {
    this.sent.push(msg);
    console.info('[orca bridge] no host, dropped:', msg);
  }
  /** Dev helper: simulate a host event. */
  emit(ev: HostEvent) { this.receive(ev); }
}

let instance: Bridge | null = null;
/** The bridge for this page: the host adapter inside Orca, the mock in a plain browser. */
export function getBridge(): Bridge {
  if (!instance) instance = typeof window !== 'undefined' && window.orca ? new HostBridge(window.orca) : new MockBridge();
  return instance;
}
