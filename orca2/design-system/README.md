# Orca v2 design system

Every visual value and component style for Orca v2 lives here. If a colour, size or component look has to change, it changes here, once, and the web app and the mockups both follow. App code carries no CSS of its own (only page layout scaffolding, under the same lint rules) and no inline styles.

The look is the locked mockup design: `orca2/mockups/DESIGN.md` (§3 tokens, §3.1 readability constraints, §4 and §9 components) and `INSPECTOR-SPEC-R4.md`.

## Layout

```
design-system/
  tokens/tokens.json        the source of every value (edit this)
  scripts/build-tokens.mjs  generator, no dependencies
  dist/tokens.css           GENERATED: CSS custom properties, light + dark (committed: the mockups load it)
  dist/tokens.ts            GENERATED: typed constants, cssVar(), durations/easings for JS motion
  fonts/                    Barlow, Barlow Condensed, JetBrains Mono (vendored woff2, no CDN)
  styles/index.css          entry: cascade-layer order + imports
  styles/base.css           reset, typography, focus ring, icons, layout utilities
  styles/components/*.css   one file per component family (below)
  styles/state.css          [hidden] and AI gating; last layer, wins without !important
```

## How tokens flow

```
tokens.json ──npm run tokens──▶ dist/tokens.css ──▶ mockups (<link> before shell.css)
                         │                      └─▶ web (import '@orca2/design-system/tokens.css')
                         └────▶ dist/tokens.ts  ──▶ web (motion durations, cssVar() names)
styles/*.css (var(--token) only) ──▶ web (import '@orca2/design-system/styles.css')
```

- `npm run tokens` (repo `orca2/`) regenerates `dist/`. `npm run check:tokens` fails if `dist/` is stale (for CI). The web `build` and `dev` scripts regenerate first.
- Each group in `tokens.json` names its CSS `prefix`. A `themed` group has `light` and `dark` sets. A value `{name}` is a reference, emitted as `var(--name)`, so aliases follow the theme.
- Theme rules match the mockups: light on `:root`; dark under `prefers-color-scheme: dark` unless `[data-theme="light"]`, and under `[data-theme="dark"]`. `[data-theme]` also works on any element, so a subtree can show the other theme (the `/design` gallery does this).
- `motion.reduced` overrides apply under `prefers-reduced-motion: reduce` in CSS. In JS use `durationsFor(reduced)`.

## Token names

| group | CSS | notes |
|---|---|---|
| color (themed) | `--bg --surface --panel --panel-2 --panel-3`, `--line --line-strong`, `--fg --fg-2 --fg-3 --fg-inv`, `--accent*`, `--focus`, `--ok/warn/danger/info` + `-soft` `-fg`, `--muted-soft --muted-fg`, `--hot`, `--ai*`, `--viewport-bg --grid-line* --plate` | the mockup tokens, unchanged names |
| outcome | `--outcome-{pass,partial,fail,cancelled,printing,pending}-{bg,fg,dot}` | aliases of the semantic colours |
| provenance | `--src-{auto,printer,you,guide,rule,ai,file}-{bg,fg[,edge]}` | DESIGN.md §9.2 |
| filament | `--filament-{black,white,orange,…}` | data.js colours; theme-independent |
| fixed | `--light-close/min/max`, `--knob`, `--scrim`, `--on-swatch*`, `--swatch-edge*` | fixed grounds only |
| shadow (themed) | `--sh-1 --sh-2 --sh-3 --sh-window --sh-inset --sh-knob` | |
| type | `--font-ui/display/mono`, `--fs-0…7` (12 13 14 15 17 21 28 36), `--fw-*`, `--lh-*` (ratios + `--lh-box-NN` line boxes), `--ls-*` | |
| space, radius, border, size | `--sp-1…8` (4 8 12 16 20 24 32), `--r-0/swatch/1/2/3/window/pill`, `--bd-*`, `--size-ctl-*`, `--size-icon*` | |
| layout | `--h-title --h-status --stage-pad --h-win-head --h-detail-head --h-factstrip --h-strip --h-rail` | fit budget §9.1 |
| z-index | `--z-viewport-actions … --z-toast` | |
| motion | `--dur-*`, `--ease-out` `cubic-bezier(.2,.8,.2,1)`, `--ease-in`, `--motion-*` | inspector open 280, close 180, stagger 30, crossfade 110–150 |

## Sitting inside Orca (host mode) and Orca's palette

Inside OrcaSlicer each Orca v2 screen (Library, Journal, Studio) is its own native Pages tab and fills it edge to edge (`.o2-host`, chrome.css). The web app draws no window chrome there: no traffic lights, logo, tab bar, printer chip or status bar. Those classes (`.o2-stage .o2-window .o2-titlebar .o2-tabs .o2-statusbar …`) exist only for the mockups and the browser dev harness.

The neutral ladder is matched to Orca's own dark/light UI (`src/slic3r/GUI/Widgets/StateColor.cpp`, `gDarkColors`: Orca's light value → its dark-mode value), so a screen continues Orca's tab bar without a seam:

| token | dark | light | Orca reference |
|---|---|---|---|
| `--surface` | `#2d2d31` | `#f6f6f7` | dark window background `#2D2D31`, main tab bar `#2D2D30`; light sidebar title `#F8F8F8` |
| `--bg` | `#212125` | `#e9e9eb` | darker than the window, like Orca's side tab bar `#242428` |
| `--panel` → `--panel-3` | `#303035` `#323237` `#343439` | `#ffffff` `#f1f1f2` `#e8e8ea` | Orca panels `#36363C`/`#36363B` (dark), `#FFFFFF`/`#F1F1F1`/`#E8E8E8` (light); capped at `#343439` so `--fg` stays ≥ 12:1 (§3.1) |
| `--line` / `--line-strong` | `#45454c` / `#5a5a63` | `#d6d6d9` / `#acacb1` | separators `#4C4C55`, input borders `#4A4A51` / `#DBDBDB`, dimmed `#ACACAC` |
| `--fg-2` / `--fg-3` | `#c8c8ce` / `#a8a8b0` | `#3f3f45` / `#5b5b62` | Orca label text `#B2B3B5`/`#B3B3B5` (dark), `#363636` (light) |
| `--accent` | `#38cdb6` | `#066f61` | unchanged: Orca's teal `#009688` (selected tab, primary buttons; dark buttons `#00675B`) is the same hue, but `#009688` itself is 3.5:1 on white and fails §3.1 as text, so the locked accent stays |

Orca's greys are neutral with a faint violet cast; the mockup's were blue-grey, which read as a different app under Orca's bar. Only lightness and hue of the neutrals changed; semantic, AI, outcome and filament colours did not. Run `node tools/contrast-audit.mjs` after retuning any colour (it checks every §3.1 pair in both themes). Mockup pixel shots shift slightly with this retune; that is expected.

## Components (class names)

The class names are the mockups' (DESIGN.md §4, §9), so markup ports one to one. Inspector building blocks that are useful anywhere got generic names:

| file | classes |
|---|---|
| chrome.css | `.o2-host` (inside Orca), and for mockups/dev harness only: `.o2-stage .o2-window .o2-titlebar .o2-lights .o2-brand .o2-tabs .o2-tab .o2-printer-chip .o2-iconbtn .o2-main .o2-statusbar .o2-ai-toggle` |
| layout.css | `.page .split .sidebar .navlist .navitem .content .toolbar .panes .pane(.fixed/.grow/.raised) .pane-head/-body/-foot .win-head .win-strip .rail-strip .rail-chip .detail-head .crumbs .factstrip .fact .viewport-actions` |
| buttons.css | `.btn` + `.primary .ghost .danger .ai .sm .lg .icon`, `.btn-group`, `.seg` |
| chips.css | `.sample-badge .chip .tag .pill.{pass,partial,fail,cancelled,pending,printing,idle,offline,error,ai,accent}` `.kind.*` `.src.*` `.origin.*` `.src-legend` |
| cards.css | `.card .panel .well .section-title .stats .stat .empty .callout .attention` |
| media.css | `.thumb .viewer3d .part-card .part-grid .media .media-seg .vlabel .dims .cap .filmstrip .film-tile` |
| data.css | `.table .list .list-item .kv .diff .diff-row .setting details.disclosure .on-hover .fact-cached` |
| nav.css | `.tabs` (in-page) |
| inputs.css | `.input .select .textarea .search .field .num-input .switch .checkbox .range .progress` |
| overlays.css | `.o2-scrim .dialog .sheet .dropzone .o2-toasts .toast .menu .o2-menu .o2-pop` |
| info.css | `.info-card(.hero)` `.ident .swatch .spec-table(.two/.facts) .results .card-actions .track .odot .printer-fits .fact-grid .meta-grid .prints .print-row .runs .run-card .verdict .chip-set .live-card .time-bar .change-list .change-row .settings-dump` |
| inspector.css | `.insp-scrim .insp(.expanded) .insp-head .insp-body .insp-left .insp-right` |
| library.css | Library screen: `.o2-library .lib-side .tagcloud .folders .folder .lib-head .lib-tools .chiprow .results-note .lib-grid .list-view .drop-veil .dup-list .dup .imp-picked` |
| journal.css | Journal screen, scoped under `.o2-journal` (its `.verdict` differs from info.css's) |
| studio.css | `.msg.user/.claude .toolcall` |

Mockup → design-system renames: `insp-spec` → `spec-table`, `insp-specs` → `fact-grid`, `insp-results` → `results`, `insp-strip/insp-tile` → `filmstrip/film-tile`, `insp-card` → `info-card`, `insp-track` → `track`, `insp-media/insp-seg` → `media/media-seg`, `insp-prow` → `print-row`, `insp-run(s)` → `run-card/runs`, `insp-drow/insp-diff` → `change-row/change-list`, `insp-outcome` → `verdict`, `insp-live` → `live-card`, `insp-time` → `time-bar`, `insp-meta` → `meta-grid`, `insp-acts` → `card-actions`, `insp-chips` → `chip-set`, `insp-printers` → `printer-fits`, `insp-ident` → `ident`, `insp-all` → `settings-dump`.

Not ported (feature UIs, built with their pages): the mockup tour strip, the Send sheet body, the Settings window body.

## Rules (enforced)

`npm run lint` (in `orca2/`) runs stylelint over `design-system/styles` and `web/src`, and ESLint over `web/src`.

- **No literal colours** in component CSS: no hex, named colours, `rgb()`/`hsl()`. Use a token; `color-mix()` over tokens is fine. Literal values live only in `tokens.json`.
- **Type from tokens**: `font-size` is `var(--fs-N)` (or a relative `em`, or `inherit`); `line-height`, `font-weight`, `font-family`, `letter-spacing`, `z-index` and `box-shadow` come from tokens.
- **No `!important`.** Precedence comes from cascade layers: `base < components < state`. Unlayered app CSS beats all of them, which is why the app writes none.
- **No inline styles in React** (`orca/no-inline-style`). The one exception is a CSS custom property for a value that is data, not design, through the helper: `style={cssVars({ '--swatch': color })}`. The stylesheet decides what the variable does (`.swatch { background: var(--swatch) }`, `.progress > i { width: var(--pct) }`, `.o2-menu { left: var(--x) }`). Imperative code uses `setCssVar(el, '--name', v)`; any other `el.style` write is an ESLint error.
- Readability (DESIGN.md §3.1): nothing below 12 px, body 14, labels `--fs-0` 600 uppercase with `--ls-label*`, labels never `--fg-3`. Retuning a colour token means re-running the contrast audit.

## Adding or changing things

- **Change a value:** edit `tokens.json`, run `npm run tokens`, check the mockups and the gallery (`npm run shots:mockups`, `npm run build && npm run shots:gallery`).
- **New token:** add it to the right group (or a new group with a `prefix`). Names are kebab-case and say what the value is for, not what it looks like (`--outcome-fail-bg`, not `--red-100`). `tokens.ts` picks it up as a `TokenName`.
- **New component:** add a file under `styles/components/` wrapped in `@layer components { … }`, import it in `styles/index.css`, use tokens only, then add the React component in `web/src/components/` and a section in the gallery (`web/src/pages/Gallery.tsx`, route `#/design`) so it is visible in both themes.
- **Dynamic values:** expose a custom property with a sensible default in the CSS, set it with `cssVars()`.
