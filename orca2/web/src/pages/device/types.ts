/* orca2d device API (/api/v1/devices…). All temperatures °C, times in seconds or ISO strings, progress 0..1; a null
   means the printer does not report that value. Hand-typed until OpenAPI codegen lands. */

export type DeviceState = 'printing' | 'paused' | 'idle' | 'offline' | 'error';

export interface SpoolTag {
  manufacturer: string | null; weight_g: number | null; nozzle_min: number | null; nozzle_max: number | null;
  bed_temp: number | null; dry_temp: number | null; dry_hours: number | null;
}

export interface Filament {
  type: string | null; sub_type: string | null; vendor: string | null; color_hex: string | null; color_name: string | null;
  detected: boolean | null; tag: SpoolTag | null;
  /** no tag: the slicer's generic preset for the material (the presets carry no drying data) */
  preset?: { nozzle_min: number; nozzle_max: number; bed_temp: number } | null;
}

/** The spool orca2d tracks on a toolhead. `confirmed` false: tracking started by itself and the user has not said yet
    whether the spool was new. */
export interface TrackedSpool { id: number; remaining_g: number; initial_g: number; confirmed: boolean; brand?: string | null; tagged?: boolean }
/** An untagged spool on the shelf that an untagged toolhead could be holding. */
export interface SpoolChoice { id: number; brand: string | null; sub_type: string | null; color_name: string | null; color_hex: string | null; remaining_g: number }
export interface Toolhead { index: number; label: string; temp: number; target: number; active: boolean; filament: Filament | null; spool?: TrackedSpool | null; spool_choices?: SpoolChoice[] }

export interface DeviceJob {
  filename: string; title: string; progress: number; layer: { current: number; total: number } | null; started_at: string | null;
  elapsed_s: number; remaining_s: number | null; eta: string | null; thumbnail_url: string | null;
}

export interface DeviceSummary {
  id: number; name: string; model: string | null; host: string | null; online: boolean; state: DeviceState;
  job: DeviceJob | null;
  last_job: { title: string; filename?: string | null; finished_at: string | null; duration_s: number | null; outcome: string | null } | null;
  bed: { temp: number; target: number } | null;
  chamber: { temp: number } | null;
  toolheads: Toolhead[];
  /** snapshot_at: when the still at snapshot_url was last written (ISO; null for a webcam or when unknown). */
  camera: { snapshot_url: string | null; stream_url: string | null; snapshot_at?: string | null };
}

export type Sensitivity = 'low' | 'medium' | 'high';
export interface Fan { key: string; label: string; speed: number; controllable: boolean }
export interface DefectCheck { key: string; enabled: boolean; sensitivity: Sensitivity }

export interface DeviceDetail extends DeviceSummary {
  position: { x: number; y: number; z: number } | null;
  homed: string;
  speed_factor: number | null;
  fans: Fan[];
  light: { on: boolean } | null;
  purifier: { attached: boolean } | null;
  defect_detection: { enabled: boolean; checks: DefectCheck[] } | null;
  timelapse: { enabled: boolean } | null;
  exceptions: { code: string; message: string }[];
  totals: { jobs: number; print_time_s: number; filament_mm: number; longest_s: number } | null;
  firmware: string | null;
  /** toolhead actions the printer has a verified command for; absent = not said (sample data), offer them all */
  tool_actions?: Array<'load' | 'unload' | 'extrude' | 'retract' | 'pick' | 'park'>;
}

export interface TempSeries { key: string; label: string; temps: number[]; targets: number[] }
export interface Temperatures { step_s: number; series: TempSeries[] }

export interface BedMesh { profile: string; min: [number, number]; max: [number, number]; points: number[][] }

export interface Calibration {
  vibration: { x_hz: number; y_hz: number; type: string } | null;
  tilt: { tolerance_mm: number } | null;
  offsets: { toolhead: number; x: number | null; y: number | null; z: number | null }[] | null;
}

export interface HistoryItem {
  job_id: string; title: string; filename?: string | null; status: string; started_at: string; print_duration_s: number; filament_mm: number;
  thumbnail_url: string | null; has_timelapse: boolean | null;
}
export interface History { total: number; items: HistoryItem[] }

export type Heater = 'heater_bed' | 'extruder' | `extruder${number}`;
export type CalibrationKind = 'bed_mesh' | 'offsets' | 'vibration' | 'tilt' | 'nozzle_clean';

/** POST /api/v1/devices/{id}/actions bodies. */
export type DeviceAction =
  | { action: 'pause' | 'resume' | 'cancel' | 'reconnect' }
  | { action: 'set_target'; heater: Heater; target: number }
  | { action: 'jog'; axis: 'x' | 'y' | 'z'; distance: number }
  | { action: 'home'; axes: 'xy' | 'z' | 'all' }
  | { action: 'extrude' | 'retract'; toolhead: number; length: number }
  | { action: 'load' | 'unload' | 'pick' | 'park'; toolhead: number }
  | { action: 'set_fan'; key: string; speed: number }
  | { action: 'set_speed'; factor: number }
  | { action: 'set_light'; on: boolean }
  | { action: 'set_defect_detection'; enabled?: boolean; check?: string; check_enabled?: boolean; sensitivity?: Sensitivity }
  | { action: 'set_timelapse'; enabled: boolean }
  | { action: 'reprint'; filename: string }
  | { action: 'run_calibration'; kind: CalibrationKind };

/** The heater key of a toolhead (Klipper naming: extruder, extruder1, …). */
export const heaterOf = (index: number): Heater => (index === 0 ? 'extruder' : `extruder${index}`);
