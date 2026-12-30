# Requirements — OrbitSyllabus

- **Product ID**: `P365-007-2027-01-01`
- **Problem**: Self-learners lose track of prerequisite ordering when studying dense computer-science topics.
- **Audience**: University students and self-taught engineers.

## Functional Requirements
1. **Interactive Prerequisite DAG**: Model 22 core computer-science and 2027 AI engineering topics across 5 concentric rings (`R0`–`R4`) with zero cycles.
2. **Track Presets**: Support switching between `Full CS Core`, `AI & LLM Engineer`, `Systems & Infra`, `Backend Architect`, and `Security Researcher`.
3. **Orbital Observatory View**: Pan/zoom SVG constellation with live hover/selection chain highlighting (upstream prerequisites and downstream unlocked topics), ring filtering, and central mastery telemetry nucleus.
4. **Era Timeline View**: Compute parallelizable topological eras and week-by-week schedule estimates from user weekly study pace (`hours/week`), highlighting the critical-path spine.
5. **Focus Matrix View**: Searchable, filterable readiness table with "Ready Next" recommendations sorted by unlock leverage and critical-path priority.
6. **Diagnostic Calibration**: Quick experience-level preset and topic multi-select to mark prior knowledge and immediately reveal the user's unlocked frontier.
7. **Topic Inspector Drawer**: Toggle mastery status (`not_started` / `studying` / `mastered`), track per-topic milestones, edit personal notes, navigate prerequisite/unlock links, open curated free resources, and run an orbital focus timer with optional Web Audio chime.
8. **Custom Nodes & Cycle-Safe Edges**: Allow adding, editing, and deleting custom topics and prerequisites while enforcing DAG acyclicity via Kahn's algorithm.
9. **Command Palette (`⌘K` / `/`)**: Instant keyboard navigation, search, track switching, and actions.
10. **Portable Persistence & Exports**: `localStorage` persistence, Undo toast, shareable `#plan=...` URL hash codec, RFC 5545 `.ics` calendar export, Markdown checklist export, formula-safe CSV export, JSON backup/import, and print stylesheet.

## Non-Functional Requirements
- Zero external runtime dependencies or third-party trackers.
- Strict Content Security Policy (`default-src 'self'`).
- Zero horizontal overflow at `1280x800`, `768x1024`, and `375x812`.
- Full keyboard accessibility and `prefers-reduced-motion` support.
- Deterministic pure graph/scheduling engine covered by `node --test`.
