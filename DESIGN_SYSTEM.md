# Design System — OrbitSyllabus

**Project**: `P365-007-2027-01-01` (Day 7 / 365)  
**Visual Grammar**: `orbital_experimental_motion` (`dark` tone)  
**Identity**: *Observatory Void × Signal Optics* — a calm, precision astronomy-inspired computer-science prerequisite observatory built for self-taught engineers and university students.

## 1. Abstract Inspiration Principles (No Copying)
- **Radial orbital hierarchy (`REF-020` principle)**: Concentric rings (`R0` Core Foundations → `R4` 2027 Frontier) guide the eye outward in true prerequisite order rather than presenting a tangled box-and-arrow wall.
- **Scannable horizontal era strip (`REF-031` principle)**: Complementary Timeline view transforms complex multi-semester prerequisite dependencies into a crisp left-to-right weekly calendar strip with a visible critical-path spine.

## 2. Color Palette & Contrast
| Token | Value | Purpose | Contrast vs `#05070B` |
|---|---|---|---|
| `--bg-void` | `#05070B` | Primary observatory canvas | — |
| `--surface-1` | `#0B0F18` | Top bar, drawer shell, modals | — |
| `--surface-2` | `#111726` | Interactive cards, inputs, pills | — |
| `--surface-3` | `#182135` | Hover & pressed states | — |
| `--ink` | `#F2F6FC` | Primary copy & headings | **~18.4:1** (AAA) |
| `--ink-muted` | `#9AA8BF` | Descriptions, secondary metadata | **~8.3:1** (AAA) |
| `--ink-dim` | `#7A89A3` | Ring labels, kbd hints, captions | **~5.4:1** (AA) |
| `--mastered` | `#B5F24E` | Mastered nodes & unlock arcs (`✓`) | **~15.1:1** |
| `--ready` | `#48D6F7` | Ready-to-start unlocked nodes (`◇`) | **~11.6:1** |
| `--studying` | `#F7B94B` | Active studying nodes & upstream arcs (`◐`) | **~11.2:1** |
| `--locked` | `#5E6D86` | Locked prerequisites (`·`) | **~3.8:1** (graphic) |
| `--critical` | `#FF7680` | Critical-path spine & cycle errors (`!`) | **~7.3:1** |

Every semantic status pairs color with a distinct geometric glyph (`✓`, `◐`, `◇`, `·`) and text label for full colorblind accessibility.

## 3. Typography Hierarchy (Zero External Requests)
- **Display & Brand**: `ui-sans-serif, "Space Grotesk", "SF Pro Display", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif` — tight tracking (`-0.03em` to `-0.02em`), crisp geometric poise.
- **Interface & Body**: `-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "Segoe UI", Roboto, system-ui, sans-serif` — balanced readability, `font-variant-numeric: tabular-nums`.
- **Telemetry & Shortcuts**: `"JetBrains Mono", "SF Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` — ring tags (`R0`–`R4`), week spans, hour estimates, keyboard badges.

## 4. Layout & Spacing Scale
- **Spacing unit**: `4px` base (`4, 8, 12, 16, 20, 24, 32, 40, 48`).
- **Radius scale**: `6px` (micro pills / kbd), `10px` (buttons / cards), `14px` (drawers / modals), `999px` (orbital chips / toggles).
- **Primary Viewport Allocation**:
  - Top chrome: single compact `56px` hairline bar (zero wrapping on desktop).
  - Orbital Observatory canvas: fills remaining `calc(100dvh - 56px)` cleanly with floating minimal HUD (top-left compact stats & track strip, bottom-left camera dock, bottom-center dismissible hint).
  - Right Inspector Drawer: `392px` crisp slide-in on desktop (`>= 1024px`), clean full-width bottom sheet on tablet/mobile (`< 1024px`).

## 5. Interactive States Matrix
- **Default / Rest**: Hairline borders (`rgba(186, 208, 255, 0.10)`), crisp surface contrast, subtle radial ring ticks.
- **Hover**: Elevated node halo, live upstream/downstream chain illumination, unrelated nodes dimmed cleanly (`opacity: 0.22`).
- **Focus-Visible**: Explicit `2px solid #48D6F7` outline with `2px` offset for full keyboard navigation.
- **Active / Selected**: Dual-ring target reticle around active orbital node, synced to Inspector Drawer & command palette.
- **Disabled**: Reduced contrast (`opacity: 0.42`) with `not-allowed` cursor and descriptive tooltip.
- **Empty**: Clean illustrated empty state with single-click filter reset when searches return zero matches.
- **Error**: Coral inline validation banner for cycle-creating prerequisite edges or malformed JSON imports.
- **Success**: Non-intrusive toast pill with one-click Undo on destructive or bulk state mutations.

## 6. Motion & Accessibility
- Lightweight pure CSS & SVG transitions (`cubic-bezier(0.22, 1, 0.36, 1)`) — zero heavy external animation bundles.
- Subtle directional dash pulse along active prerequisite arcs on hover/selection.
- Full `@media (prefers-reduced-motion: reduce)` compliance disables orbital pulses, animated dashes, and slide transitions.
- Semantic HTML landmarks, `skip-link`, `aria-live="polite"` announcements, `role="dialog"` with focus return and `Escape` dismissal.
- Complete `@media print` stylesheet turns the active syllabus into a crisp light-paper printable curriculum sheet.
