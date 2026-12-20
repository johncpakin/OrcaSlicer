# Recon 03 — Settings system (definitions, UI, search, diff, i18n)

_Generated 2026-10-23 against Snapmaker/OrcaSlicer `main` @ 229efa64b8. Line numbers drift with upstream; re-grep before relying on them._

## 1. Setting definitions (libslic3r)

- `ConfigOptionDef` — `src/libslic3r/Config.hpp:1779-1985`. Fields: `opt_key`, `type`, `nullable`, `default_value`, `gui_type` (`i_enum_open`, `f_enum_open`, `color`, `select_open`, `legend`, `one_string`), `gui_flags`, `label`, `full_label`, `category`, `tooltip`, `sidetext`, `ratio_over`, `multiline`, `full_width`, `is_code`, `readonly`, `height`, `width`, `min`/`max`, `max_literal`, `mode` (default `comSimple`), `aliases`, `shortcut`, `enum_values`/`enum_labels` (+ Snapmaker `_u1` / `_ex` variants, `enum_keys_map`).
- Modes: `comSimple`, `comAdvanced`, `comDevelop` (`Config.hpp:197-200`).
- Registered imperatively in `PrintConfigDef` — `init_common_params` (`PrintConfig.cpp:506`), `init_fff_params` (`:697`), `init_sla_params` (`:6737`). Singleton `print_config_def` (`PrintConfig.cpp:7827`).
- ~814 `add()` calls. Preset ownership lists in `src/libslic3r/Preset.cpp`: `s_Preset_print_options` (`:926`, ~332 keys), `s_Preset_filament_options` (`:996`, ~133), `s_Preset_printer_options` (`:1046`, ~92 + machine limits / nozzle), accessors `:1158-1177`.
- Mode split: 60 explicit Simple, 424 Advanced, 35 Develop; rest default Simple.
- `def->category` is set on only 283 defs and does **not** drive UI layout.
- Enumerable at runtime: `ConfigDef::options`, `get`, `has`, `keys` (`Config.hpp:1996-2013`). `print_cli_help` (`:2017`) prints plain text for `--help-fff`. **No JSON dump exists** — a small new function would produce one.
- Hidden GUI-side rules: `ConfigManipulation.cpp` (enable/disable logic + confirmation dialogs that can rewrite values: `update_print_fff_config` `:194`, `toggle_print_fff_options` `:591`, `check_nozzle_temperature_range` `:81`). Runtime enum filtering e.g. `support_style` in `TabPrint::toggle_options` (`Tab.cpp:3146-3175`). Any new frontend must reuse this, not reimplement it.

## 2. Settings UI (slic3r/GUI)

- Layout is **hardcoded** in `build()`:
  - `TabPrint::build()` `Tab.cpp:2665` — pages Quality `:2671`, Strength `:2781`, Speed `:2835`, Support `:2910`, Multimaterial `:2979`, Others `:3037`.
  - `page->new_optgroup(...)` (`Tab.cpp:7380`), rows via `optgroup->append_single_option_line("key", "wiki_path#anchor")` — 539 calls.
  - `TabFilament::build()` `:4137` (+ Setting Overrides `:3968`); `TabPrinter::build_fff()` `:4712`, `build_unregular_pages` `:5129`; `TabPrintModel::build()` `:3354`; `TabPrintPlate::build()` `:3601`; custom widgets `Tab::create_line_with_widget` `:6949`.
- **Print keys not placed on any page** (rough check): `adaptive_layer_height`, `bottom_surface_density`, `top_surface_density`, `raft_expansion`, `support_transition_*`, `tree_support_transition_layers`, `travel_speed_z`, `wipe_tower_rotation_angle`, `wiping_volumes_extruders`, `local_z_wipe_tower_purge_lines`, `process_flow_support`, `calib_flowrate_topinfill_special_order`, `compatible_printers`, `inherits`. A metadata-driven UI would expose them — verify each before deciding.
- Widgets: `OptionsGroup` / `ConfigOptionsGroup` / `Line` / `Option` (`OptionsGroup.hpp:35-336`); `create_single_option_line` (`OptionsGroup.cpp:588-596`); validation in `Field.cpp:252-424`.
- Change flow: `ConfigOptionsGroup::on_change_OG` → `Tab::on_value_change` (`Tab.cpp:1756`) → `update_dirty()` (`:1426`) + `toggle_options()`.
- `ParamsPanel` created `MainFrame.cpp:1257`, reparented into sidebar (`Plater.cpp:3387-3390`); stacks print/plate/object/part/layer tabs (`ParamsPanel.cpp:396-416`, `:483-502`). Header: Global/Objects switch, advanced toggle, Compare presets (`diff_dialog`), object-settings table. Search commented out (`:234-236`).
- Per-object/part/plate/layer: `TabPrintModel` family (`Tab.hpp:493-577`) editing `std::map<ObjectBase*, ModelConfig*>`; fed by `ObjectSettings::update_settings_list` (`GUI_ObjectSettings.cpp:189`). Overridable keys hardcoded in `SettingsFactory::OBJECT_CATEGORY_SETTINGS` / `PART_CATEGORY_SETTINGS` (`GUI_Factories.cpp:119`, `:143`).
- Mode: `GUI_App::get_mode()/save_mode()` (`GUI_App.cpp:6378-6404`), toggle only Simple↔Advanced (`ParamsPanel.cpp:553-567`); visibility `Tab::update_mode` (`Tab.cpp:1473-1500`), `ConfigOptionsGroup::is_visible` (`OptionsGroup.cpp:778-817`).

## 3. Search

- `OptionsSearcher` (`Search.hpp:90`). Index built **from the live Tab UI**: `ConfigOptionsGroup::get_option` → `add_key(...)` (`OptionsGroup.cpp:614-627`) fills `groups_and_categories` (`Search.hpp:95`).
- `append_options` (`Search.cpp:71-118`) skips options above mode and options with no page → unplaced options are unsearchable.
- `search()` (`:167-270`) fuzzy match on translated (+ optionally English) label.
- Jump: `Sidebar::jump_to_option` (`Plater.cpp:4015-4033`) → `Tab::activate_option` (`Tab.cpp:2356+`). Reusable "show me this setting in classic UI".

## 4. Comparison tools

- `UnsavedChangesDialog.{hpp,cpp}`: shared `DiffModel`/`DiffViewCtrl`.
  - UnsavedChanges: `presets->current_dirty_options(deep_compare)` (`.cpp:1742`).
  - DiffPresetDialog: `presets->dirty_options(left, right, deep)` (`:2311-2314`), labels via searcher (`:2364-2374`), can transfer values.
- Core diff: `PresetCollection::dirty_options` (`Preset.cpp:3158-3178`) → `deep_diff(cfgA, cfgB)` (`:2970`); display via `get_string_value` (`UnsavedChangesDialog.cpp:1246`). Reusable directly for "vs last good print".
- Snapshot sources: 3MF `Metadata/project_settings.config` (`bbs_3mf.cpp:174`, `:7540`); G-code `; CONFIG_BLOCK_START` (`GCode.cpp:2696-2703`) parsed by `ConfigBase::load_from_gcode_file` (`Config.cpp:1342`).

## 5. Help / docs

- Wiki path per row → `OptionsGroup::get_url` (`OptionsGroup.cpp:1621-1634`) → `https://github.com/SoftFever/OrcaSlicer/wiki/<path>` (anchor normalisation computed then ignored).
- `doc/` — 76 Markdown files: `doc/print_settings/{quality,strength,speed,support,multimaterial,others}/*.md`, `doc/printer_settings`, `doc/material_settings`, `doc/calibration`. Filenames match `Tab.cpp` wiki paths → usable source for plain-language explanations. `docs/` is Snapmaker engineering notes.

## 6. Localization

- `src/slic3r/GUI/I18N.hpp`: `L()` mark-only, `_L`/`_` runtime translate, `_u8L` UTF-8; libslic3r `_u8L` callback (`src/libslic3r/I18N.hpp:33`).
- Catalog `localization/i18n/Snapmaker_Orca.pot` (~4524 msgids), 19 languages of `.po`; `list.txt`; loaded by `GUI_App::load_language` (`GUI_App.cpp:2597`, `:6109-6156`).

## 7. Recommended seam

**Never write `DynamicPrintConfig` behind the Tab's back.** Route writes through `Tab::load_config(const DynamicPrintConfig&)` (`Tab.cpp:1451-1465`) — diff, set, `update_dirty`, `reload_config`, `update` (runs `ConfigManipulation`).

| Bridge call | Built on |
|---|---|
| `getDefs(type)` | `print_config_def.options` ∩ `Preset::{print,filament,printer}_options()` |
| `getLayout(type)` | `OptionsSearcher::groups_and_categories` or walk `Tab::m_pages → m_optgroups` |
| `getValues(type)` | `preset_bundle->{prints,filaments,printers}.get_edited_preset().config`; `PresetBundle::full_config()` |
| `setValue` | clone edited config, `set_deserialize`, `get_tab(type)->load_config(cfg)` |
| enabled/visible | `ConfigManipulation` with bridge callbacks (`ConfigManipulation.hpp:29-45`) |
| dirty | `current_dirty_options()` / `current_is_dirty()` (`Preset.hpp:687-700`) |
| save | `Tab::save_preset` (`Tab.cpp:6651`) |
| discard/select | `Tab::may_discard_current_dirty_preset` (`:6290`), `select_preset` |
| jumpTo | `Sidebar::jump_to_option` |
| diffVsSnapshot | `load_from_gcode_file` / 3MF config → `deep_diff` + `get_string_value` |
| object overrides | `TabPrintModel::m_object_configs` / `ModelConfig::set_key_value` |

Touch list: new `SettingsBridge.{hpp,cpp}`; `ParamsPanel.cpp` (host/toggle); `Tab.hpp` accessors; `Search.hpp` read accessor; optional side-car `option_explanations.json` keyed by `opt_key` (avoid editing defs). Keep classic Tabs built — search, `activate_option`, diff dialog labels and `ConfigManipulation` depend on them. Mirror `Field.cpp` validation. Handle Snapmaker `enum_values_u1/_ex` per printer model.
