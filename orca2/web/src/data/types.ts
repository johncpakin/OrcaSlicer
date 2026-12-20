/* The Library/Journal domain model the screens render. It mirrors the mockup dataset (mockups/data.js), which is
   also what the sample data is; orca2d rows are adapted into it (data/orca2d.ts). Dates are ISO strings, units mm,
   g and seconds. */

import type { Embedded3mfProfile } from '../components/ModelViewer';

export type ShapeName = string;
export interface ShapePrim { k: 'box' | 'cyl' | 'prism' | 'hole' | 'cone'; [field: string]: unknown }
export interface ShapeDef { prims: ShapePrim[] }

export type VersionKind = 'imported' | 'design' | 'ai_generated' | 'edited';
export interface PartVersion {
  no: number; kind: VersionKind; format: string; createdAt: string; notes: string;
  fileName?: string; prompt?: string;
  /** real data: where the model file's bytes can be fetched, and its size */
  fileUrl?: string; fileSize?: number;
}

export interface Part {
  id: string; name: string; shape: ShapeName | ShapeDef; color: string; rotate?: number;
  collection: string | null; tags: string[]; dims: [number, number, number] | null; formats: string[];
  createdAt: string; updatedAt: string; description: string; versions: PartVersion[];
  creator: string | null; license: string | null; sourceUrl: string | null;
  inbox: boolean; favorite: boolean;
  /** real data: a preview image URL when one exists; `real` parts never draw a sample shape */
  image?: string; real?: boolean;
  /** real data: read from the mesh once the 3D viewer has loaded it */
  mesh?: { tris: number; bodies: number; volumeCm3?: number };
  /** real data: embedded 3MF print settings and filaments read from Metadata/project_settings.config */
  profile3mf?: Embedded3mfProfile;
}

export interface Collection { id: string; name: string; icon: string; /** nested collections (an imported folder tree) */ parentId?: string | null; depth?: number }

export interface Toolhead {
  t: number; filament: string; material: string; color: string; colorName: string;
  temps: [number | null, number]; source: string;
}
export interface PrinterJob {
  entryId: string; file: string; progress: number; layer: [number, number]; elapsed_s: number; remaining_s: number; eta: string;
}
export interface Printer {
  id: string; name: string; model: string; agent: string; host: string; firmware: string;
  state: 'idle' | 'printing' | 'offline'; bed: { w: number; d: number; h: number }; nozzle: number;
  temps: { bed: [number | null, number]; chamber: number | null }; toolheads: Toolhead[];
  camera: boolean; job: PrinterJob | null; lastSeen: string;
}

export type EntryState = 'complete' | 'printing' | 'cancelled' | 'error' | 'sliced' | 'uploaded' | 'interrupted';
export type EntryOutcome = 'pass' | 'fail' | 'partial' | 'cancelled' | null;
export interface JournalEntry {
  id: string; type: 'print' | 'slice'; partId: string; versionNo: number; printerId: string;
  createdAt: string; finishedAt?: string; preset: string; filament: string; toolhead?: number; toolheads?: number[];
  est_time_s?: number; actual_time_s?: number; grams?: number;
  state: EntryState; outcome: EntryOutcome; notes: string; photos: number; trigger: string; orcaVersion: string;
  config: Record<string, string | number>; gcodeCached: boolean; defects: string[];
  stop_layer?: number; stop_z?: number; error_code?: string; isBaseline?: boolean;
  /** real data: the orca2d slice this entry belongs to, its print row, the file as the printer knows it, and (after
      the detail has been fetched) the filament slots the job used */
  sliceId?: number; printId?: number; fileName?: string; detail?: 'loading' | 'loaded' | 'failed'; layers?: number;
  /** real data: the layer height actually sliced (mm), and the printer's timelapse video (URL, file name) */
  layerHeight?: number; timelapse?: string; timelapseFile?: string;
  /** real data: the library part this entry's file name matched, when the entry has no part link of its own */
  libPartId?: string;
  slots?: Array<{ t: number; color: string; colorName: string; material: string; filament: string; grams?: number }>;
  [extra: string]: unknown;
}

export interface Setting {
  key: string; label: string; page: string; group: string; type: string; unit: string;
  default: string | number; explain: string; goals?: string[]; options?: string[];
  tier: 'simple' | 'advanced' | 'expert'; provenance: 'system' | 'user' | 'project' | 'object';
}
export interface DefectType { code: string; label: string }
export interface RecentPart { partId: string; why: 'printed' | 'added'; at: string }
export interface WatchFolder {
  /** orca2d's id (real data only) */
  id?: string;
  path: string; state: 'idle' | 'scanning'; files?: number; done?: number; total?: number; missing: number; lastScan: string; once?: boolean;
  /** false when the folder is gone from disk */
  exists?: boolean;
}
export interface Duplicate { a: string; b?: string; bFile?: string; reason: string }

export interface Dataset {
  meta: { orcaVersion: string; daemonVersion: string; library: string; now: string; costPerKg: number; [k: string]: unknown };
  collections: Collection[]; colors: Record<string, string>; parts: Part[]; printers: Printer[]; activePrinterId: string;
  journal: JournalEntry[]; settings: Setting[]; recentParts: RecentPart[]; defectTypes: DefectType[];
  watchFolders: WatchFolder[]; duplicates: Duplicate[];
  /** stand-in parts for journal entries that came from a printer's history and have no library part */
  jobParts?: Part[];
  presets: { print: string[]; filament: string[] };
  [k: string]: unknown;
}
