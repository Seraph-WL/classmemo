# Original Classroom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a coherent original character family and useful, private-by-default offline classroom feedback and presentation flows.

**Architecture:** Preserve the pinned vendor and install narrow adapters before its boot. Reuse its SQLite state mapping; a separate Electron renderer receives an allowlisted presentation snapshot through a capability-limited preload. Shared pure SVG art serves desktop, presentation, generated app assets and mobile branding.

**Tech Stack:** Existing Electron / React / TypeScript / Rust / SQLite / React Native. No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-11-29-original-classroom-design.md`

## Global Constraints

- Work only in the existing `rewrite/electron-workbench` worktree; retain the ClassMemo name and upstream license/attribution.
- Preserve `third_party/workstation-teacher/index.html` byte-for-byte and keep SHA verification. Changes to generated source hooks must fail on missing or ambiguous markers.
- Preserve classroom layout, both viewpoints, seat hit targets and existing teaching features.
- New art is original SVG, with warm white / charcoal / small orange accents, readable at 24–64 px, and front/back teacher/student poses.
- Defaults: factual feedback without points; no automatic public display, external messages or audio; no grade-based character styling.
- Presentation gets only allowlisted public fields and never gets the normal DesktopBridge.
- Use existing database/sync state; no legacy migration requirements and no new dependencies.
- Authorize publication only to the already authorized rewrite branch/draft PR; do not merge or release.

## Review Focus

- Student names or teacher-entered wishes contain markup: render as text and escape exported HTML.
- Personal student metadata appears alongside public fields: explicitly project and validate fields before presentation IPC.
- Window closes, renderer reloads, or class/view changes during display: do not resurrect stale private or celebration content.
- Factual feedback and linked optional points cross a SQLite reload: preserve facts and undo only their exact IDs.
- AI cancellation/failure or a long birthday draft: retain the teacher's edits and do not publish automatically.

---

### Task 1: Original character system and brand integration

**Files:** Create `packages/shared/src/characters.ts`, `apps/desktop/src/workstation/brand.ts`, `assets/brand/icon.svg`, `assets/brand/tray.svg`, `docs/images/original-characters.svg`; modify shared exports, `scripts/prepare-workstation.mjs`, `scripts/generate-icons.mjs`, `apps/desktop/src/workstation/runtime.ts`, desktop branding styles, mobile icon configuration and homepage. Update third-party modification records.

**Interfaces:** Export `CharacterOptions` with `seed: string`, `role?: 'student' | 'teacher'`, `view?: 'front' | 'back'`, `pose?: 'seated' | 'standing' | 'wave'`, `accent?: string`; `characterFigure(options: CharacterOptions): string` returns a group centered on the head; `characterSvg(options: CharacterOptions, size?: number): string` returns standalone SVG; `assistantSvg(size?: number, state?: 'idle' | 'listening' | 'working' | 'done'): string`. `installBrand(upstream): () => void` installs/restores rendering hooks. Figures must retain upstream animation hook classes and extents.

- [x] Build the pure SVG family, canonical icon/tray, and a clear contact sheet of teacher/student front/back poses and assistant states. No implementation-mirroring artwork tests; visually inspect rasterizations.
- [x] After pinned source verification, expose and route only the four private ART scene sprite hooks with unique marker checks. Install the brand adapter before boot and cover avatars, sidebar branding and AI avatar.
- [x] Generate desktop PNG/ICO/tray and mobile icon/assistant assets. Apply the mobile homepage brand without changing its working capture flow.
- [x] Run typecheck, icon generator, UI build and relevant existing tests. Record asset provenance and paths; commit only this task.

### Task 2: Isolated classroom presentation channel

**Files:** Create `packages/shared/src/classroom.ts`, `apps/desktop/electron/classroom-window.ts`, `apps/desktop/electron/classroom-preload.ts`, `apps/desktop/src/workstation/presentation.ts`, presentation CSS and tests; modify shared exports/protocol, native main/preload, Vite inputs, dedicated `apps/desktop/classroom.html` and `apps/desktop/src/classroom-main.ts` entry.

**Interfaces:** `ClassroomSnapshot` = `{ kind: 'classroom' | 'praise' | 'birthday' | 'timer' | 'blank'; className: string; view: 'teacher' | 'student'; title: string; message?: string; studentName?: string; studentSeed?: string; students?: Array<{ id: string; name: string; seat: string }>; secondsRemaining?: number; celebrating?: boolean }`. `sanitizeClassroomSnapshot(input: unknown): ClassroomSnapshot` reconstructs exact public fields with bounded strings, list (<=200) and integers, rejecting invalid kinds. Optional `DesktopBridge.presentClassroom(snapshot): Promise<void>` / `updateClassroom(snapshot): Promise<boolean>` (never creates a window) / `closeClassroom(): Promise<void>`; optional `subscribeClassroom(listener: (open: boolean) => void): () => void` reports actual window lifecycle. Dedicated `window.classmemoPresentation` exposes only snapshot subscription/initial snapshot request, with no business RPC.

- [x] Write failing tests for untrusted extra fields, malicious strings, invalid kind/size, and whitelist projection. Test that presentation renderer displays text safely and handles empty/list/card/timer states.
- [x] Implement native window lifecycle and dedicated preload. Validate main-window sender for management; dedicated renderer has no normal bridge, navigation or popup capability. Show only on successful load; store the latest validated snapshot in memory; clean on close and quit.
- [x] Build an original-art public classroom view with both camera directions, praise/birthday card, timer and blank screen. Reduced motion applies. Native Escape exits fullscreen; regular close notifies teacher.
- [x] Typecheck, run focused tests and full JS suite once; build renderer/main/preloads. Commit task and report exact interface decisions.

### Task 3: Teacher controls, feedback and birthday flows

**Files:** Create `apps/desktop/src/workstation/classroom.ts`, `classroom-model.ts`, classroom CSS and tests; modify runtime installation, and extend `scripts/e2e-workstation.mjs` or create a focused `scripts/e2e-classroom.mjs`. Update docs with actual screenshots and verification.

**Interfaces:** `installClassroom(upstream, bridge): () => void` is installed before boot after brand and AI. Read live `upstream.S` on every action. Use task 2 public bridge/snapshot interfaces and task 1 art. Persistent preferences live under `S.settings.classroom`; factual feedback uses canonical `S.records` entries with `source: classmemo-praise` (native student event), and explicit +1 has a linked `pointId` in `S.points`. Zero-valued points are excluded because original reports classify them as deductions. Undo removes only the exact linked IDs. Birthday drafts must not get overwritten on AI failures.

- [x] Write behavioral tests for factual feedback default/no public side effect, explicit optional +1, exact undo, serialization, projected public snapshots and HTML-safe export.
- [x] Add a compact classroom toolbar entry for presentation and tool preferences; show actual active/closed state, clear to blank and close. Sync class/view/approved content only while open. Include a timer usable from the teacher controls.
- [x] Replace quick praise with a specific behavior record form: student, quick reasons, optional detail and optional +1, save, undo, and separate explicit display action. Keep existing batch points intact.
- [x] Replace birthday quick action with local editable draft, optional scoped AI refinement with cancellation/error feedback, copy, preview, PDF/print, and explicit display. Add persisted birthday/points/motion preferences.
- [x] Verify actual SQLite persistence/reload and native presentation lifecycle in Electron, including unique private-data sentinels and no DesktopBridge in presentation. Capture classroom front/back, feedback, birthday, public view and character sheet. Run meaningful regression checks; commit and report.

## Completion

- [x] Fresh task reviews and one final branch review; resolve real findings.
- [x] Publish commits to the previously authorized rewrite branch, update draft PR notes and link actual evidence. No merge/release.
