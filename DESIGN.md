# Design brief — Flat kitty

## Concept

The page leads with who pays whom, as big plain sentences. That is the one bold
element; everything else is quiet and left-aligned. Sentence case everywhere.
No all-caps, no emoji, no middle-dot separators, no shadows, no gradients.

---

## Colours (CSS variables)

| Variable       | Value     | Use                        |
|----------------|-----------|----------------------------|
| `--page`       | `#F3F5F2` | Page background            |
| `--ink`        | `#1F3330` | Primary text               |
| `--muted`      | `#5E6B68` | Secondary / meta text      |
| `--rule`       | `#D5DBD6` | Borders and dividers       |
| `--panel`      | `#FFFFFF` | Card / panel background    |
| `--owed`       | `#2F6FB2` | Is owed (blue)             |
| `--owes`       | `#A8520F` | Owes (orange)              |
| `--owed-tint`  | `#DCE8F4` | Background tint for owed   |
| `--owes-tint`  | `#F5E3D3` | Background tint for owes   |

### Person colours (flatmate id % 6)

| Index | Border/text colour | Tint background |
|-------|--------------------|-----------------|
| 0     | `#3D7EA6`          | `#DCEAF3`       |
| 1     | `#B7791F`          | `#F6E6CC`       |
| 2     | `#5E7F35`          | `#E3ECD6`       |
| 3     | `#8E4F7C`          | `#EEDDE9`       |
| 4     | `#2E8A7E`          | `#D6EEEB`       |
| 5     | `#B04E3E`          | `#F3DCD7`       |

---

## Typography

- Headings: **Bricolage Grotesque** 700 (Google Fonts, system fallback)
- Body: **Public Sans** 400 / 600 (Google Fonts, system fallback)
- All amounts: `font-variant-numeric: tabular-nums`

| Use                | Size  | Notes                        |
|--------------------|-------|------------------------------|
| Meta               | 14px  |                              |
| Body               | 16px  | line-height 1.5              |
| Lead               | 20px  |                              |
| Section headings   | 28px  |                              |
| Settle-up lines    | 48px  | 32px under 720px             |

---

## Layout

Max-width 1120px, centred, 24px side padding.

### 1. Header
- Left: "Flat kitty" (Bricolage 28px, ink) with "Shared expenses for our flat"
  (muted) underneath.
- Right: "4 flatmates" (muted, updated dynamically).
- No coloured bar.

### 2. Settle-up band
- Full-width, background `--ink`, text `#F3F5F2`, padding 56px 0.
- Heading "To settle up" (20px, `#BFD0CB`).
- Each settlement is one line:
  `[badge] Cleo pays [badge] Ben ........ €15.17`
  (48px Bricolage; amount right-aligned in tabular figures).
- Under the lines, muted: "3 payments clear every debt."
- Empty state: "Everyone's square. Add an expense when someone pays for the flat."
- When the list changes, fade the lines in once (200ms; no motion if
  `prefers-reduced-motion`).

### 3. Two-column body
- Grid: 7fr / 5fr, gap 56px.
- Under 900px: single column, order: add expense, balances, expenses, flatmates.
- **Left column:** Balances, then Expenses.
- **Right column:** Add an expense panel, then Flatmates.

---

## Components

### Badge
- 32px circle (24px when used inline in settle-up sentences).
- Person tint background, 2px border in person colour, first letter in ink, 600 weight.

### Balances
- One row per person: badge + name (left, 140px) | bar track centred on a 1px
  `--rule` zero line | text.
- Bar width = `|balance| / largest |balance| × 50%` of the track.
- Owes = `--owes` bar extending left; is owed = `--owed` bar extending right.
- Bar: 10px tall, 3px radius.
- Text: "owes €48.50" in `--owes` or "is owed €61.66" in `--owed`; zero:
  "settled" in `--muted`.

### Expenses (ledger, no boxes)
- Each row: date "4 Dec" (14px muted, 64px column) | description (16px 600) with
  "Ben paid, split 3 ways" underneath (14px muted) | amount (18px tabular, right).
- 1px `--rule` between rows.
- Small muted "Delete" text button on each row; on click,
  `confirm("Delete Pizza (€30.50)?")`.
- Empty: "No expenses yet. Add the first one on the right."

### Add an expense
- `--panel` background, 1px `--rule` border, radius 12px, padding 28px.
- Fields:
  - "What was it for?" (placeholder "Pizza, cleaning stuff, internet")
  - "Amount" (€ prefix inside input, inputmode decimal)
  - "Who paid?" (flatmates as radio button chips with badge)
  - "Split between" (checkbox chips with badge, all on by default)
- Live hint: "Split 3 ways: €10.17 each" (if uneven: add "the first person pays
  1 cent more").
- Button "Add expense": full width, background `--ink`, text `#F3F5F2`, radius 8px,
  48px tall.
- After success: "Added Pizza, €30.50" in an `aria-live` status line for 3 seconds.
- Errors in `--owes` under the form, plain words.

### Flatmates
- Chips (badge + name) in a wrapping row.
- Then an inline "Name" input + "Add flatmate" button (outline style, ink).
- Duplicate error: "There's already a flatmate called Ana."

---

## Quality

- Visible keyboard focus everywhere: 3px outline `--owed`, offset 2px.
- Inputs 44px tall, radius 8px, 1px `--rule` border, focus border `--ink`.
- Works at 360px wide.
- Clear old error messages after a later success.
