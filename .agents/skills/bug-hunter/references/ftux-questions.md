# FTUX — 25 Questions Per Screen

Apply to every UI screen/tab. Score each: 🟢 works · 🟡 friction · 🔴 broken.
A screen with 3+ 🔴 needs fixing before more features are added.

## A. Landing & Orientation

| # | Question | 🟢 Good | 🔴 Bad |
|---|----------|---------|--------|
| 1 | **Empty state (first run)**: With zero data, is there a clear "start here" CTA? | "Add your first developer to get started" with a button | "No developers" with no action |
| 2 | **Returning state**: How is layout different with data vs empty? Does user know what changed? | "3 new signals since your last visit" badge | Same view, no freshness signal |
| 3 | **Primary action clarity**: Can the user identify the main action within 3 seconds? | One prominent "Start Analysis" button | 12 equal-weight buttons, no hierarchy |
| 4 | **Prerequisites visible**: Are dependencies surfaced BEFORE the user tries and fails? | "Configure your API key in Settings first" with link | Button clicks → "Error: No API key configured" |

## B. Data Fetching & Feedback

| # | Question | 🟢 Good | 🔴 Bad |
|---|----------|---------|--------|
| 5 | **Trigger discoverability**: How does user start the primary action? Obvious from UI alone? | Labeled button in the expected location | Action hidden in a menu, or requires URL parameter |
| 6 | **Loading state**: Skeleton/spinner/progress during async ops? | Skeleton cards while signals load | Blank white area for 3 seconds, then data appears |
| 7 | **Data arrival feedback**: When data arrives, does user notice? | Toast "12 signals found" + count badge updates | Data silently populates — user must scroll to notice |
| 8 | **Long-running op feedback**: Live progress? Cancel button? | "Processing 5/20 leads... [Cancel]" | Spinner with no progress, no cancel, no ETA |
| 9 | **Error feedback**: Meaningful error? Retry button? | "API rate limited. Retry in 30s. [Retry Now]" | "Something went wrong" with no action |

## C. Data Interaction

| # | Question | 🟢 Good | 🔴 Bad |
|---|----------|---------|--------|
| 10 | **Read-only vs interactive**: Can user do anything? | Edit, delete, filter, sort all available | Data displayed as static text |
| 11 | **Available actions**: All operations exposed? Any hidden? | Context menu + toolbar covers all CRUD | Delete requires browser console command |
| 12 | **Bulk operations**: For lists — multi-select + batch action? | Checkbox column + "Approve Selected" | Must click Approve 50 times individually |
| 13 | **Inline editing**: Obvious fields editable directly? | Click name → inline text input → save | Every edit requires opening a modal form |
| 14 | **Keyboard shortcuts**: Power-user acceleration? | Enter=submit, Escape=cancel, Tab=next field | Mouse-only interaction |

## D. Visual Classification & Scannability

| # | Question | 🟢 Good | 🔴 Bad |
|---|----------|---------|--------|
| 15 | **Freshness**: Fresh vs stale distinguishable? | "2 min ago" timestamps, "NEW" badges | All rows look identical regardless of age |
| 16 | **Priority signals**: Urgent items stand out? | Red badge "3 overdue follow-ups" | Overdue items mixed into alphabetical list |
| 17 | **Status hierarchy**: Color-coded consistently? Critical louder? | Red=error, amber=warning, green=ok everywhere | Some views use red for success, others for error |
| 18 | **Grouping**: Related data grouped? Long lists scannable? | Grouped by status with section headers | 200 items in a flat unsorted list |

## E. Undo & Error Recovery

| # | Question | 🟢 Good | 🔴 Bad |
|---|----------|---------|--------|
| 19 | **Fix-ability**: Can user correct wrong data after saving? | Edit button on every saved record | "Contact support to change your email" |
| 20 | **Undo window**: Destructive action reversible? | "Email deleted. [Undo - 10s]" toast | Instant permanent delete, no recovery |
| 21 | **Confirmation rigor**: Accurate scope in confirm dialogs? | "Delete 'John Smith' and their 3 draft emails?" | "Are you sure?" with no specifics |
| 22 | **Dirty-state warning**: Warned about unsaved changes? | "You have unsaved changes. Leave anyway?" | Navigate away → edits silently lost |

## F. Accessibility & Scale

| # | Question | 🟢 Good | 🔴 Bad |
|---|----------|---------|--------|
| 23 | **Responsive**: Works at 375px, 768px, 1440px, 2560px? | Table collapses to card view on mobile | Table overflows, horizontal scroll, buttons cut off |
| 24 | **Keyboard-only**: Primary workflow completable? | Tab through all fields, Enter to submit | Modal opens with no focus, can't close with Escape |
| 25 | **Screen reader**: Icon buttons have aria-labels? Color-only status backed by text? | `<button aria-label="Delete contact">🗑️</button>` | `<button>🗑️</button>` with no label |

---

## Scoring Summary Template

| Screen/Tab | A (4) | B (5) | C (5) | D (4) | E (4) | F (3) | Total 🔴 | Priority |
|------------|-------|-------|-------|-------|-------|-------|-----------|----------|
| Dashboard  | 🟢🟢🟡🟢 | 🟢🟡🟢🟢🟢 | 🔴🟡🔴🟡🟢 | 🟢🟡🟢🟢 | 🔴🔴🟡🟢 | 🟡🟢🟡 | 4 | **Fix first** |
| Settings   | ... | ... | ... | ... | ... | ... | ... | ... |
| List View  | ... | ... | ... | ... | ... | ... | ... | ... |

Screens with 3+ 🔴 are priority fixes. Screens with all 🟢 can receive new features safely.
