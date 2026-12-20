/* The window.orca bridge between the web UI and the orca2 plugin (BLUEPRINT §4.2).
   Handshake: on load the page posts `hello`; the plugin replies with `session`, including a nonce that is new
   for every document load.
   Web → plugin: app actions. Plugin → web: events. State-changing actions carry the per-page-load nonce
   the plugin hands over at load; the plugin rejects them without it (§4.2 bridge security). */

export type OpenInPrepareMode = 'add' | 'new_plate' | 'project';

/** Messages the web UI sends to the plugin (`window.orca.postMessage({kind, data})`). */
export type AppAction =
  | { kind: 'open_in_plater'; data: { partId: string; versionNo: number; mode?: OpenInPrepareMode } }
  | { kind: 'slice'; data: { plate?: number } }
  | { kind: 'apply_settings'; data: { diff: Record<string, string | number | boolean> } }
  | { kind: 'jump_to_option'; data: { key: string } }
  | { kind: 'select_tab'; data: { tab: string } }
  | { kind: 'open_external'; data: { url: string } }
  | { kind: 'hello'; data: { app: 'orca2-web'; version: string } };

/** Actions that change state and therefore must carry the nonce. */
export const STATEFUL: ReadonlySet<AppAction['kind']> = new Set(['apply_settings', 'slice', 'open_in_plater']);

/** Events the plugin posts to the page (`post_to_page`). */
export type HostEvent =
  | { kind: 'session'; data: { orca2dUrl: string; token: string; nonce: string; capabilities: Capabilities; page?: string; pluginVersion?: string } }
  | { kind: 'slice_completed'; data: { plate: number; time_s: number; grams: number } }
  | { kind: 'preset_changed'; data: { type: 'print' | 'filament' | 'printer'; name: string } }
  | { kind: 'printer_state'; data: { printerId: string; state: 'idle' | 'printing' | 'offline' } };

/** Host features probed by the plugin; the UI hides anything unavailable (§4.2 feature detection). */
export interface Capabilities {
  openInSlicer: boolean;     // needs fork patch P1
  presetWrite: boolean;
  designTab: boolean;
  [feature: string]: boolean;
}

export type HostEventKind = HostEvent['kind'];
export type HostEventOf<K extends HostEventKind> = Extract<HostEvent, { kind: K }>;

export interface Bridge {
  /** 'host' when running inside Orca (window.orca present), 'mock' in a plain browser. */
  readonly mode: 'host' | 'mock';
  /** Send an app action. Stateful actions are stamped with the nonce automatically. */
  post(action: AppAction): void;
  /** Subscribe to a host event; returns an unsubscribe function. */
  on<K extends HostEventKind>(kind: K, fn: (ev: HostEventOf<K>['data']) => void): () => void;
  /** Resolves with the session (orca2d URL, token, nonce, capabilities) once the host has sent it. */
  session(): Promise<HostEventOf<'session'>['data']>;
}
