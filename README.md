# OrbitSyllabus

Interactive concentric **CS & 2027 AI Engineering Prerequisite Observatory**, topological **Era Timeline**, and study readiness planner — built with zero external runtime dependencies, zero trackers, and strict CSP (`P365-007-2027-01-01`).

## Features
- **Concentric Orbital Observatory (`Orbit`)**: 22 curated CS & AI engineering topics across 5 orbital rings (`R0 Foundations` → `R4 2027 Frontier`) with smooth pan/zoom, ring filtering, starfield texture, radial telemetry nucleus, and animated transitive prerequisite (amber) / unlock (lime) chain highlighting.
- **Trending Career Tracks**: Instant switching across **Full CS Core**, **AI & LLM Engineer**, **Systems & Infra**, **Backend Architect**, and **Security Researcher**.
- **Topological Era Timeline (`Timeline`)**: Parallelizable semester strip scaled dynamically to your weekly study pace (`3–40h/week`), highlighting the critical-path bottleneck spine (`CPM`) with smooth scroll controls.
- **Readiness Ledger & Recommender (`Matrix`)**: Ranked "What To Study Next" cards ordered by unlocked downstream leverage, searchable/filterable topic table, and one-click mastery toggles.
- **15-Second Diagnostic Calibrator**: Pick an experience profile (*Self-Taught Starter*, *Frontend → Full-Stack*, *CS Undergrad*, *Backend → AI Engineer*) or toggle core foundations to jump straight to your personalized frontier.
- **Topic Inspector & Orbital Focus Timer**: Status toggle, prerequisite/unlock jump chips, interactive mastery checkpoints, curated free HTTPS references, private local notes, and built-in 15/25/45/60m Web Audio chime timer.
- **Cycle-Safe Custom DAG Authoring**: Add, edit, and delete custom topics and prerequisites guarded by Kahn's topological cycle detector.
- **`⌘K` Command Palette & Full Keyboard Controls**: `/`, `⌘K`, `G`, `M`, `S`, `R`, `C`, `1–5`, `0`, `Esc`, `?`.
- **Zero-Backend Sharing & Exports**: `#plan=` shareable URL hash codec, RFC 5545 `.ics` calendar export, GitHub-ready Markdown checklist, formula-safe CSV, JSON backup/import with strict schema & cycle validation, and print stylesheet.

## Verification
```bash
node --check curriculum.js && node --check engine.js && node --check orbit-viz.js && node --check app.js
node --test tests/engine.test.mjs
python3 -m http.server 8080
```

## Documentation
- [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md)
- [REQUIREMENTS.md](./REQUIREMENTS.md)
- [PROJECT_SCOPE.md](./PROJECT_SCOPE.md)
- [FEATURE_LIST.md](./FEATURE_LIST.md)
- [USER_ROLES.md](./USER_ROLES.md)
- [PROJECT_ROADMAP.md](./PROJECT_ROADMAP.md)
- [IMPLEMENTATION_REPORT.md](./IMPLEMENTATION_REPORT.md)

## Asset & Privacy Provenance
- 100% original inline SVG brand mark, concentric orbital visualization, starfield, and procedural Web Audio chimes.
- Zero external image hotlinks, zero third-party fonts/CDNs, zero analytics, zero cookies, zero accounts.
- All resource links point to verified public HTTPS educational materials.

## License
MIT © Project 365 Studio
