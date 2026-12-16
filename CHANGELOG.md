# Changelog

All notable changes to Errata are documented here. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/); versions are git tags.

## [1.15.0] — 2026-12-16

### Added
- **Choose where your stories live** (desktop). Settings > Storage shows the
  story folder and lets you move it anywhere outside the install folder. Errata
  restarts, copies your stories into an empty folder (the old one is left as
  is), or uses the stories already in a folder you point it at. If a chosen
  folder is on a drive that isn't connected, Errata asks before falling back
  to the default.
- Story setup wizard: attach images, draw a cover and character portraits,
  and pick the model inline.

### Changed
- Story setup keeps attached images, saves snapshots more forgivingly, and
  recovers from interrupted streams.
- Faster jump-scrolling between Settings sections.

## [1.14.0] — 2026-12-06

### Added
- **Image Generation studio.** A new Workshop page under Story setup draws
  portraits, character sheets, locations, objects, or anything free-form
  through OpenRouter's image models. The librarian writes the brief from your
  story, drafts are saved to disk, and you keep the ones you like to any
  fragment or to Media. The last brief is reused when the subject, kind, and
  direction haven't changed, and the draft count you pick becomes the default.
- **Illustrate.** Illustrate a passage or any fragment straight from its
  toolbar or editor header; kept images show as a cover on the passage.
- **Reference images.** Story-wide references, fragment portraits, and the
  characters in a passage are sent to the image model as references. Pick them
  from a sectioned, searchable chooser, set their order in Settings, or add a
  draft to the current run from the drafts list.
- **House style** for images, placed at the start or end of every prompt, with
  a per-run switch to leave it out.
- Image model picker shows each model's output-image price.
- **Restore archived passages** to their original place in the story. The
  archive panel is grouped and filterable by kind, shows prose excerpts, and
  supports bulk delete.
- Dismiss librarian contradictions one at a time, or clear all findings at once.
- Outline passage previews render markdown and show the passage cover.
- Help entries for Archive and image References.

### Changed
- Settings has a Providers and Models section under System, with a searchable
  model picker (shared with image generation) that shows each role's effective
  model, token prices, and context size. Manage providers sits above the LLM
  roles.
- New fragment IDs are 8 characters long; tags accept any valid ID length.

### Fixed
- Story stays highlighted in the sidebar while Image Generation is open.

## [1.13.1] — 2026-12-05

### Fixed
- Release builds. v1.13.0 shipped without binaries or installers because a new
  TanStack Start release broke the Vite build; TanStack is now pinned.
- Scrolling long stories is much smoother: the passage list no longer
  re-renders the whole view on every scroll, remembers passage heights, and the
  outline stops forcing page layout while you scroll.
- A connection test now says which model answered, how fast, and what it said.

### Changed
- Provider choice in onboarding and the provider list in settings are plain
  ruled lists instead of coloured cards.
- OpenRouter model IDs autocomplete from OpenRouter's public model list, with
  context size, price, and image support.

## [1.13.0] — 2026-12-04

### Added
- **Image input for vision models.** Paste, drop, or attach reference images in
  the generation input (freeform), librarian chat, and character chat. Images
  are stored with the story and replayed on later turns. Errata detects which
  models read images from provider metadata (OpenRouter, Gemini, Kimi) and a
  name heuristic, with a per-model override in provider settings. Text-only
  models are told an image was attached instead of receiving it.
- **Separate Prewriter and Writer models.** In prewriter mode, the LLM settings
  split Generation into its own Prewriter and Writer rows.
- **Android app.** A Capacitor shell runs Errata's server on-device, with the
  petal launcher icon and splash, and read-aloud through native TextToSpeech.
- Export and import every agent config at once, as a file or between stories,
  from the Configure panel.
- Expandable prompt header with multi-line editing.
- Read aloud plays the current selection when there is one.
- A fix-grammar default writing transform.
- Right-click context menu with cut, copy, and paste in the desktop app.

### Changed
- AI SDK bumped to the latest v6-compatible releases.
- On touch screens the passage action toolbar docks to the bottom, with touch
  polish for the chat header, editor labels, and Enter key.

### Fixed
- A text-only prewriter is told the writer receives pasted images directly, so
  briefs no longer declare the images unknown.
- Support for newer Gemini generations (3.8 Flash, 4 Argon).
- Failed tool calls show in chat, tool errors are forwarded through agent event
  streams, and chat transcripts replay real tool activity.
- Story setup no longer stops updating at 12 fragments.
- Agent config exports keep configs that only disable auto-analysis.
- The server reads plugin files with Node `fs`, so it runs without Bun.
- Mobile: onboarding overflow, touch selection menu, agent wisp placement, and
  safe-area insets on edge-to-edge Android.

## [1.12.0] — 2026-09-14

### Added
- **Inline passage editing.** Double-click any passage in the story view to
  edit it in place. The caret lands on the word you clicked, Ctrl/Cmd+Enter or
  clicking away saves a new version, and Esc discards the draft.
- **Interaction sounds** for panels and semantic actions, with hover cues kept
  silent.
- Per-story setting to expand generation thinking by default.
- Librarian prose transforms now include sticky context.

### Changed
- The passage action toolbar opens just above the click point instead of under
  the cursor, so a double-click always reaches the prose.
- Native `confirm()` dialogs are replaced with an in-app dialog, avoiding
  window focus loss on the desktop app.
- Story setup includes existing fragment context in its conversation.

### Fixed
- The librarian re-analyzes prose after LLM tool edits, reads fragments before
  editing them to prevent blind overwrites, skips analysis after disabled
  edits, and the analysis indicator refreshes after prose saves.
- Scrolling up during generation breaks free of autoscroll, and streaming
  thoughts stay pinned to the bottom as they overflow.
- Inline `<think>` reasoning is stripped from OpenAI-compatible streams.
- Number fields in settings accept typed input via draft-commit.
- File drop dialog actions stay pinned below the scroll area.
- Onboarding guilloche rotation no longer repaints the SVG every frame.

## [1.11.0] — 2026-07-18

### Added
- **Conversational story setup.** Writers can develop a premise, characters,
  scenes, and tone in an open-ended conversation while Errata tracks a live
  setup checklist and creates editable fragments as ideas take shape.
- **Native Google Gemini support** for generation, model discovery, and
  connection testing, including normalization of legacy Gemini endpoints.

### Changed
- Story setup now preserves its transcript, checklist, and fragment drafts
  across closes and reloads, and remains available from story settings.
- Polished the story library and writing controls with responsive layouts,
  better touch targets, clearer focus states, stronger contrast, reduced-motion
  support, and accessible control names.

### Fixed
- Story setup persists fragment progress throughout the conversation instead of
  waiting for a final step.
- Standalone release archives include the release version in their filenames.

## [1.10.0] — 2026-06-26

### Added
- **Share agent configs as erratapacks.** A new `agent-config` erratapack kind
  lets writers publish and install agent presets through erratanet, on a
  scripts-with-consent trust model. Adds a share dialog, import view, config
  selector, and `PackLink`; server-side bundle/pack builders, a preset store,
  and config routes. The pack schema mirrors the erratanet contract verbatim.
- **Prose image headers** with configurable aspect ratios and an edge fade.

### Changed
- **Hardened the generation pipeline** against data loss and races, tightened
  token-usage tracking, and stopped the prewriter from handing the writer a
  doubled brief.
- Removed the superseded model-specific instruction-override layer (registry
  defaults retained); per-agent blocks replace it.

## [1.9.0] — 2026-06-05

### Added
- **Summaries are now fragments.** Librarian summaries moved out of loose fields
  (`story.summary`, `analysis.summaryUpdate`, `fragment.meta._librarian.summary`)
  into a first-class `summary` fragment type (`sm-` prefix). Summaries are now
  editable, taggable, versionable, reorderable, and referenceable via
  `ctx.getFragment`. See `docs/summary-fragments-plan.md`.
  - Per-chapter summary fragments with overflow → era-summary compaction.
  - One-shot migration from `story.summary` on story load (idempotent).
  - `hiddenFromList` registry flag keeps summaries out of the fragment list by default.
- **Dedicated Summaries tab** with a fullscreen editor, plus a Summaries section
  in the librarian panel.
- **CodeMirror script editor** for context blocks — fullscreen view and `ctx`
  autocompletion (`ScriptEditor.tsx`, `ScriptEditor.completions.ts`).
- **Per-agent context config** export/import, with confirm-on-import for replacements.
- Prose: always-visible chapter-marker divider, jump-to-latest control in the
  outline sidebar, and a color picker for dialogue / narration / emphasis.
- New UI primitives: wizard, panel, file-drop dialog, async-state view, and
  semantic prose-text components.
- Agent activity wisps with rotating verbs and accessibility improvements.
- `.impeccable.md` design context and `.github/copilot-instructions.md`.

### Changed
- **Replaced the legacy Block Editor** with per-agent block configuration.
- Rewrote the new-story wizard on the new UI primitives.
- Reorganized generation controls and librarian analysis settings.
- Auto-resizing textareas for librarian and character chat input.
- Backend simplification sweep (PRs #22–#30): `withStory` route wrapper,
  inlined `createToolAgent` / writer agent / `renderBlock`, deduped
  capitalize/pluralize helpers, consolidated plugin-hook runners.

### Fixed
- Prevent context blocks leaking between the prewriter and writer agents.
- Handle `null` temperature in provider config.
- Pass writer temperature through to the model; apply writer prompt overrides.
- Register core agents before creating default blocks.
- Pass created fragment type to cache invalidation so the list updates on creation.
- Writer agent uses the writer-brief prompt in prewriter mode.

### Removed
- Legacy `BlockEditorPanel` and `BlockPreviewDialog`.
- `story.summary` writers and the `_librarian.summary` meta cache.
- Dead modules: `create-agent.ts`, `writer-agent.ts`, `blocks/storage.ts`.

### Notes
- `package.json` was never bumped for 1.8.0 (stayed at 1.7.0); corrected to 1.9.0 here.
- The `summary` fragment type bumps the fragment schema version. Migration runs on
  story load — verify against real `data/` stories before tagging.

## [1.8.0] — 2026-03-04

- Librarian: settings to disable directions/suggestions, dismiss suggestions,
  and delete analyses.

## [1.7.0] — 2026-02-20

## [1.6.0] — 2026-02-19
