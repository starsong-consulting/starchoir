# Starchoir design system

Run `node scripts/design-system.mjs /tmp/starchoir.html` from the repository root to build an offline, interactive catalog with the production components, font and CSS. Switch themes and narrow the examples. The envelope opens the real review interface with fictional data and no network access.

## Start from the user's action

- Workspace chrome is dense. Reading and deciding need more space. Use the existing `CommandControls.tsx` primitives for inputs, buttons, dialogs, selects, segmented choices, tabs, feedback and keyboard handling. Use `DesignSystem.tsx` for information hierarchy and records.
- Put the object first, supporting context second, outcome and action last. Use whitespace and a single rule between records. Avoid stacks of bordered cards, badges for every value, decorative accent rails and repeated empty headings.
- Use one primary action per decision. Keep dismissal and navigation separate. Use explicit verbs including the effect or duration. Open a review before an irreversible action. Keep the final confirmation next to the consequence and the object it affects. Never hide delivery uncertainty behind a success message.

## Foundations

`src/tokens.css` is the source of truth for both themes. Theme changes remap tokens, never component-specific colors. Use `--bg` for the canvas, `--bg-subtle` for navigation, `--surface` for inset areas, `--surface-raised` for menus and dialogs. Reserve `--accent` plus `--on-accent` for primary controls. Text links use `--accent-ink`. Use `--line` between peers, `--line-strong` at boundaries. A focus outline is not a selection state.

| Role | Token | Example |
| --- | --- | --- |
| Dialog title | `--type-title` | Agent Mail |
| Section | `--type-heading` | Held messages |
| Default | `--type-body` | Request description |
| Long text | `--type-reading` | Message, up to `--measure-reading` |
| Label | `--type-label` | Outcome or action |
| Supporting text | `--type-caption` | Agent, account, time |

Use `--space-related` inside a group, `--space-content` between rows, `--space-section` between tasks and `--inset-panel` for review padding. Reserve monospace for addresses, identifiers and source. Do not use the smallest chrome sizes for reading. Check contrast against the actual surface: target 4.5:1 for normal text and 3:1 for visible controls.

## Patterns

| Need | Use |
| --- | --- |
| Named region with a count and tools | `Section`, `tools` for local filters or actions |
| Actionable list | `RecordRow` inside `.ui-records`, with a strong title and short `meta` |
| Comparable history | `DataTable` with named columns, stable keys and a specific accessible label |
| Result | `Outcome` with a word: success for completed, info for pending delivery, warn for held, danger for failed or denied, attention for input, neutral for inactive |
| Live availability | `StatusDot` with an accessible state; do not use it as an outcome |
| Object details | `Facts` with short labels and wrapping values, followed by readable prose |
| Action group | `.ui-tools` for peers, `.ui-actions` for navigation at start and decisions at end |
| Feedback | `EmptyState` for missing content, `Callout` for actionable issues, `toast` for short-lived feedback. Prefer existing progress UI to a second global notice. |

## Acceptance checks

Review light and dark themes, long names and addresses, empty, offline, busy and error states. At 320px and in narrow desktop splits, columns must turn into labeled fields, filters must wrap and decision actions must remain reachable. Coarse controls should have at least a 44px target. Verify focus order, Escape, return focus and keyboard-only operation. No status may rely on color alone. UI tests use the same controls as production. The offline catalog is for inspecting the design, not proof of accessibility.
