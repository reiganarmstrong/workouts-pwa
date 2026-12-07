# Workouts: iOS HIG design system

Status: **draft for review** (Ticket 01). Pair this with the interactive prototype in [`prototype.html`](./prototype.html). Every token below is used in the prototype under the same name, so what you see there is what this document specifies.

## 1. Direction

Workouts should feel like an app Apple shipped, not a website dressed up as one. The visual language is stock iOS: system colors, SF Pro, inset grouped lists, translucent bars, and sheets. Mixing in a custom brand palette or web-style cards would break the illusion the moment the app sits next to Settings or Fitness on the same phone.

The app gets its personality from one thing: **the rest timer bar**. It's a floating, translucent accessory docked above the tab bar. Its large SF Pro Rounded countdown drains a tinted fill from right to left and turns green when rest is over. Every other part of the UI stays quiet so the timer, the numbers you log, and the records you set stand out.

Principles:

1. **Native first.** If UIKit has a pattern for it (large title, inset grouped list, action sheet, alert, sheet detent, switch, segmented control), we use that pattern as it looks in iOS 17/18.
2. **Built for sweaty hands.** Rows that hold a set are at least 48pt tall. Every control has a 44×44pt or larger hit area, even when the visible shape is smaller. Primary actions sit in the bottom half of the screen.
3. **Numbers never jitter.** Any number that changes while you watch it, or that sits in a column, uses tabular figures.
4. **Color carries meaning.** Blue means you can tap it. Green means done. Gold means a record. Orange, red and purple mark set types. Teal marks a superset. Nothing is colored just for decoration.
5. **Light and dark are equals.** Every token has a value for both. Neither mode is derived from the other at runtime.

## 2. Color tokens

All tokens are CSS custom properties defined on `:root` (light) and overridden under `.dark` / `[data-theme="dark"]` and `@media (prefers-color-scheme: dark)`. The names follow UIKit's semantic colors so engineers can look up Apple's documentation for any of them.

### 2.1 Backgrounds

| Token | Light | Dark | Use |
|---|---|---|---|
| `--system-background` | `#FFFFFF` | `#000000` | Plain screens (Active Workout) |
| `--secondary-system-background` | `#F2F2F7` | `#1C1C1E` | Content on a plain background |
| `--tertiary-system-background` | `#FFFFFF` | `#2C2C2E` | Content nested a level deeper |
| `--system-grouped-background` | `#F2F2F7` | `#000000` | Grouped screens (Routines, History, Settings) |
| `--secondary-system-grouped-background` | `#FFFFFF` | `#1C1C1E` | Inset grouped sections and workout cards |
| `--tertiary-system-grouped-background` | `#F2F2F7` | `#2C2C2E` | Controls inside grouped cells |
| `--sheet-background` | `#F2F2F7` | `#1C1C1E` | Sheets. In dark mode sheets are raised one level, as in iOS. |

### 2.2 Labels, fills, separators

| Token | Light | Dark | Use |
|---|---|---|---|
| `--label` | `#000000` | `#FFFFFF` | Primary text, logged values |
| `--secondary-label` | `rgba(60,60,67,.60)` | `rgba(235,235,245,.60)` | Subtitles, the Previous column, column headers |
| `--tertiary-label` | `rgba(60,60,67,.30)` | `rgba(235,235,245,.30)` | Placeholders, chevrons, unchecked checkmarks |
| `--quaternary-label` | `rgba(60,60,67,.18)` | `rgba(235,235,245,.16)` | Disabled text |
| `--system-fill` | `rgba(120,120,128,.20)` | `rgba(120,120,128,.36)` | Pressed row highlight |
| `--secondary-system-fill` | `rgba(120,120,128,.16)` | `rgba(120,120,128,.32)` | Switch track when off |
| `--tertiary-system-fill` | `rgba(118,118,128,.12)` | `rgba(118,118,128,.24)` | Weight/reps input wells, segmented control track, set badges, rest-bar buttons |
| `--quaternary-system-fill` | `rgba(116,116,128,.08)` | `rgba(118,118,128,.18)` | Subtle wells |
| `--separator` | `rgba(60,60,67,.29)` | `rgba(84,84,88,.65)` | 0.5pt hairlines between rows and under bars |
| `--opaque-separator` | `#C6C6C8` | `#38383A` | Separators that must hide what's behind them |

### 2.3 System accents

| Token | Light | Dark | Meaning in Workouts |
|---|---|---|---|
| `--system-blue` (= `--tint`) | `#007AFF` | `#0A84FF` | Anything tappable: bar buttons, links, exercise names, chart line, Start |
| `--system-green` | `#34C759` | `#30D158` | Completed sets, the Finish button, switches that are on, rest complete |
| `--system-orange` | `#FF9500` | `#FF9F0A` | Warm-up sets, warnings (plate math that can't load exactly) |
| `--system-red` | `#FF3B30` | `#FF453A` | Failure sets, destructive actions |
| `--system-indigo` | `#5856D6` | `#5E5CE6` | RPE values |
| `--system-purple` | `#AF52DE` | `#BF5AF2` | Drop sets |
| `--system-teal` | `#30B0C7` | `#40C8E0` | Settings icon tile for rest timer |
| `--system-yellow` | `#FFCC00` | `#FFD60A` | Base of the PR fill |
| `--system-gray` | `#8E8E93` | `#8E8E93` | Unselected tab items, barbell drawing |

### 2.4 App semantic tokens

These are the only colors we add on top of the system palette. Each one is tied to a specific meaning.

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--pr-gold` | `#B88A00` | `#FFD60A` | Personal record text and icons. Light mode is darkened from system yellow so it reaches 4.5:1 on white. |
| `--pr-gold-fill` | `rgba(255,204,0,.22)` | `rgba(255,214,10,.18)` | Background of the PR chip |
| `--superset` | `#1D9BB2` | `#40C8E0` | The superset connector bar and "Superset" label. Teal is darkened in light mode for legible text. |
| `--set-warmup` | `var(--system-orange)` | ← | `W` badge |
| `--set-normal` | `var(--label)` on `--tertiary-system-fill` | ← | Numbered badges `1`, `2`, `3`… (warm-ups don't count toward the number) |
| `--set-failure` | `var(--system-red)` | ← | `F` badge |
| `--set-drop` | `var(--system-purple)` | ← | `D` badge |
| `--rpe` | `var(--system-indigo)` | ← | RPE values |
| `--row-complete` | `rgba(52,199,89,.14)` | `rgba(48,209,88,.16)` | Full-bleed background on a completed set row |
| `--bar-material` | `rgba(249,249,249,.80)` | `rgba(28,28,30,.78)` | Navigation bar and tab bar, with `backdrop-filter: saturate(180%) blur(20px)` |
| `--thick-material` | `rgba(246,246,246,.90)` | `rgba(44,44,46,.90)` | Rest timer bar, action sheets, alerts, notification banners (`blur(24–30px)`) |
| `--scrim` | `rgba(0,0,0,.40)` | `rgba(0,0,0,.55)` | Dimming behind sheets and alerts |
| `--chart-grid` | `rgba(60,60,67,.12)` | `rgba(235,235,245,.12)` | Chart gridlines |

Badges use the badge color for text over a 15–16% `color-mix()` of the same color, for example `color-mix(in srgb, var(--set-warmup) 16%, transparent)`.

**Plate colors** follow the IWF calibrated standard so lifters recognize them at a glance. They're the same in light and dark mode because they represent physical objects.

| kg | lb | Color |
|---|---|---|
| 25 | 55 | Red `#E5332A` |
| 20 | 45 | Blue `#1F6FEB` |
| 15 | 35 | Yellow `#F2C230` |
| 10 | 25 | Green `#2FA84F` |
| 5 | 10 | White `#F4F4F4` with a 0.75pt dark outline |
| 2.5 | 5 | Black `#3A3A3C` |
| 1.25 | 2.5 | Chrome `#B8B8BD` |

### 2.5 Tailwind and shadcn/ui mapping

The web client uses Tailwind CSS v4 with shadcn/ui. Define the raw tokens in `globals.css`, then expose them to Tailwind with `@theme inline` so utilities like `bg-grouped`, `text-label-secondary` and `border-separator` resolve to the CSS variables and switch with the theme automatically.

```css
/* globals.css */
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));

:root {
  --system-background: #FFFFFF;
  --system-grouped-background: #F2F2F7;
  --secondary-system-grouped-background: #FFFFFF;
  --label: #000000;
  --secondary-label: rgb(60 60 67 / .6);
  --tertiary-label: rgb(60 60 67 / .3);
  --separator: rgb(60 60 67 / .29);
  --tertiary-system-fill: rgb(118 118 128 / .12);
  --system-blue: #007AFF;
  --system-green: #34C759;
  /* …every token from §2.1–2.4… */
}
.dark {
  --system-background: #000000;
  --system-grouped-background: #000000;
  --secondary-system-grouped-background: #1C1C1E;
  --label: #FFFFFF;
  /* …dark values… */
}

@theme inline {
  --color-bg: var(--system-background);
  --color-bg-secondary: var(--secondary-system-background);
  --color-grouped: var(--system-grouped-background);
  --color-grouped-cell: var(--secondary-system-grouped-background);
  --color-grouped-inset: var(--tertiary-system-grouped-background);
  --color-label: var(--label);
  --color-label-secondary: var(--secondary-label);
  --color-label-tertiary: var(--tertiary-label);
  --color-fill: var(--system-fill);
  --color-fill-secondary: var(--secondary-system-fill);
  --color-fill-tertiary: var(--tertiary-system-fill);
  --color-separator: var(--separator);
  --color-tint: var(--system-blue);
  --color-ios-blue: var(--system-blue);
  --color-ios-green: var(--system-green);
  --color-ios-orange: var(--system-orange);
  --color-ios-red: var(--system-red);
  --color-ios-indigo: var(--system-indigo);
  --color-ios-purple: var(--system-purple);
  --color-pr: var(--pr-gold);
  --color-pr-fill: var(--pr-gold-fill);
  --color-superset: var(--superset);
  --color-set-warmup: var(--set-warmup);
  --color-set-failure: var(--set-failure);
  --color-set-drop: var(--set-drop);
  --color-rpe: var(--rpe);

  /* shadcn/ui contract → iOS tokens */
  --color-background: var(--system-grouped-background);
  --color-foreground: var(--label);
  --color-card: var(--secondary-system-grouped-background);
  --color-card-foreground: var(--label);
  --color-popover: var(--thick-material);
  --color-primary: var(--system-blue);
  --color-primary-foreground: #FFFFFF;
  --color-secondary: var(--tertiary-system-fill);
  --color-secondary-foreground: var(--system-blue);
  --color-muted: var(--tertiary-system-fill);
  --color-muted-foreground: var(--secondary-label);
  --color-accent: var(--system-fill);
  --color-destructive: var(--system-red);
  --color-border: var(--separator);
  --color-input: var(--tertiary-system-fill);
  --color-ring: var(--system-blue);

  --radius-cell: 10px;     /* inset grouped section */
  --radius-card: 12px;     /* workout card, large button */
  --radius-well: 8px;      /* input wells, set badge, checkmark */
  --radius-sheet: 14px;    /* sheet top corners, alerts, action sheets */
  --radius-accessory: 18px;/* rest timer bar */

  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", system-ui, "Helvetica Neue", sans-serif;
  --font-rounded: ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif;
}
```

Theme switching: default to `prefers-color-scheme`, with a user override stored locally that toggles the `.dark` class on `<html>`. Also emit two `<meta name="theme-color">` tags (`#F2F2F7` light, `#000000` dark) with `media` queries.

## 3. Typography

### 3.1 Font stack

```css
font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", system-ui, "Helvetica Neue", Helvetica, Arial, sans-serif;
```

On iPhone, `-apple-system` gives you SF Pro with automatic optical sizing (Text below 20pt, Display at 20pt and up). Don't bundle or self-host SF Pro: Apple's license doesn't allow it, and the system copy is already on the phone.

`ui-rounded` (SF Pro Rounded) is reserved for the **live numbers**: the rest timer countdown, the progress chart readout, the plate calculator target, and RPE buttons. This matches how Fitness and Clock show numbers you glance at mid-activity.

### 3.2 Scale (iOS Dynamic Type, "Large" default size)

Values are in CSS px, which equal iOS points in a Home Screen PWA. Tracking values come from Apple's SF Pro tracking table.

| Style | Class / Tailwind | Size / line | Weight | Tracking | Used for |
|---|---|---|---|---|---|
| Large Title | `.t-large` / `text-large-title` | 34 / 41 | Bold 700 | +0.37px | Root screen titles (Workout, History, Exercises, Settings) |
| Title 1 | `.t-title1` | 28 / 34 | Bold 700 | +0.36px | Active workout name, exercise detail title, completion sheet |
| Title 2 | `.t-title2` | 22 / 28 | Bold 700 | +0.35px | Modal headings |
| Title 3 | `.t-title3` | 20 / 25 | Semibold 600 | +0.38px | Section headings (Routines, months in History), profile name |
| Headline | `.t-headline` | 17 / 22 | Semibold 600 | −0.43px | Routine names, exercise names, nav bar titles, buttons |
| Body | `.t-body` | 17 / 22 | Regular 400 | −0.43px | Default row text, logged weight/reps (as semibold) |
| Callout | `.t-callout` | 16 / 21 | Regular 400 | −0.31px | Secondary explanatory text |
| Subheadline | `.t-subhead` | 15 / 20 | Regular 400 | −0.23px | Routine previews, the Previous column, row subtitles |
| Footnote | `.t-footnote` | 13 / 18 | Regular 400 | −0.08px | Group headers and footers, set table headers, timestamps |
| Caption 1 | `.t-caption1` | 12 / 16 | Regular 400 | 0 | Nav bar subtitle (elapsed time) |
| Caption 2 | `.t-caption2` | 11 / 13 | Regular 400 | +0.06px | Chart axis labels, PR chip (bold) |
| Tab label | — | 10 / 12 | Medium 500 | +0.1px | Tab bar item labels |

Tailwind: register each style as a `--text-*` theme token with its `--line-height`, `--letter-spacing` and `--font-weight` companions, for example `--text-headline: 17px; --text-headline--line-height: 22px; --text-headline--letter-spacing: -0.43px; --text-headline--font-weight: 600;`.

Text rules:

- **Sentence case everywhere**, including group headers. We don't use all-caps labels. Apple's newer apps (Health, Fitness, Journal) have moved this way, and sentence case is easier to read at a glance between sets.
- Weights limited to 400, 500, 600 and 700. Use 600 for emphasis, not 700, except for titles.
- Respect user text size: set the root size with `font: -apple-system-body` on `html` under `@supports (font: -apple-system-body)` so iOS Dynamic Type scales the whole UI, and build layouts in `rem` where text is involved. Set tables have to survive Accessibility sizes, so let the Previous column truncate first.

### 3.3 Tabular numerals

Use `font-variant-numeric: tabular-nums` (Tailwind `tabular-nums`, prototype `.num`) on:

- The elapsed workout clock and the rest timer countdown. Without it, the digits shift sideways every second.
- Weight, reps and RPE inputs and badges, and the Previous column, so a column of sets lines up by digit.
- Volume, duration and set counts on history cards, records lists and the chart readout and axis.
- Plate calculator target, per-side totals and inventory chips.

Formatting rules:

- Weights: up to one decimal, no trailing `.0` (`182.5`, `185`). Thousands separators for volume (`12,450 lb`).
- A set is written `185 lb × 8`, using the multiplication sign `×` (U+00D7), not the letter x.
- Timers: `m:ss` under an hour (`1:45`), `h:mm:ss` after (`1:02:07`). Durations in summaries: `1h 4m`.
- Units: lowercase `lb` and `kg`, never `lbs`.

## 4. Layout and geometry

### 4.1 Home Screen PWA setup and safe areas

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Workouts">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon-180.png">
```

The manifest uses `"display": "standalone"`, `"name": "Workouts"`, `"short_name": "Workouts"`, and `background_color` / `theme_color` set to `#F2F2F7`.

`viewport-fit=cover` together with `black-translucent` lets content run under the status bar and home indicator, which is what makes the app feel native. That means every edge has to pad itself:

```css
:root {
  --safe-top: env(safe-area-inset-top, 0px);       /* 47–59pt on Face ID iPhones */
  --safe-bottom: env(safe-area-inset-bottom, 0px); /* 34pt with a home indicator */
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);
  --nav-h: 44px;
  --tab-h: 49px;
}
html, body { height: 100%; overscroll-behavior-y: none; background: var(--system-grouped-background); }
body { -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; }
```

Rules:

- The **navigation bar** is `height: calc(var(--safe-top) + 44px)` with `padding-top: var(--safe-top)`. Its translucent material extends behind the status bar.
- The **tab bar** is `height: calc(49px + var(--safe-bottom))` with `padding-bottom: var(--safe-bottom)`. Nothing tappable goes inside the bottom inset.
- Scroll containers pad both ends: `padding-top: calc(var(--safe-top) + 44px)` and `padding-bottom: calc(49px + var(--safe-bottom) + var(--accessory-h) + 24px)` so the last row can scroll clear of the bars.
- Landscape: add `var(--safe-left)` / `var(--safe-right)` to the horizontal content margins.
- The prototype fakes these insets as 47pt top and 34pt bottom (iPhone 15). Production code reads `env()`.
- Use `100dvh` for full-height layouts, not `100vh`.

### 4.2 Navigation bar

- **Large title mode** on the four root screens: the 34pt bold title sits in the scroll content, 16pt from the left. When it scrolls past about 38pt, a 17pt semibold inline title fades into the center of the bar.
- **Scroll-edge appearance:** when content is at the top, the bar is transparent and has no hairline. Once content scrolls under it, the bar switches to `--bar-material` with `backdrop-filter: saturate(180%) blur(20px)` and a 0.5pt `--separator` line along the bottom.
- Bar buttons are 17pt regular in `--tint` (semibold for the confirming action) and have at least a 44×44pt hit area. Back buttons show a chevron plus the previous screen's title ("‹ History").
- The Active Workout bar has a chevron-down on the left to minimize, the workout name with elapsed time as a subtitle in the center, and a green **Finish** capsule on the right.

### 4.3 Tab bar

- Four tabs: **Workout**, **History**, **Exercises**, **Settings**. They're always visible, including during an active workout, so you can check history between sets.
- 49pt tall plus the bottom safe area. 26pt glyph with a 10pt medium label, items spaced evenly, glyph top 7pt from the bar's top edge.
- Selected tab: `--tint`. Unselected: `--system-gray`. Material: `--bar-material` with a 0.5pt top hairline.
- Tapping the selected tab again pops to the root of that tab and scrolls to the top, as in iOS.

### 4.4 Bottom accessory: rest timer and minimized workout

A single slot floats 8pt above the tab bar, inset 8pt from each side:

- **Rest timer bar** (64pt tall, 18pt radius, `--thick-material`, soft shadow). From left to right: the 30pt SF Pro Rounded countdown in `--tint`, the exercise name in footnote, then `−15s`, `+15s` and `Skip` buttons (44pt tall, at least 52pt wide). A tinted fill behind the content shrinks as time runs out. At zero the bar turns green, shows "Rest complete", plays a short chime, and undocks after about 2.5 seconds.
- **Minimized workout bar** (56pt) appears when a workout is running and you're on another screen. It shows a green dot, the workout name and the elapsed time. Tap it to go back to the workout.
- The rest timer takes priority when both apply. The timer is stored as an `endsAt` timestamp and redrawn from `endsAt − now`, so it stays accurate after iOS suspends the PWA.

### 4.5 Lists, cards and spacing

- Spacing is based on a 4pt grid. Screen margins are 16pt. Inset grouped sections are inset 16pt and use a 10pt corner radius.
- Rows are at least 44pt tall with 11pt vertical padding. Separators are 0.5pt `--separator`, inset 16pt from the leading edge, or 57pt when the row has an icon tile.
- Settings icon tiles are 29×29pt with a 7pt radius, white glyph on a system color.
- Group headers: footnote in `--secondary-label`, 32pt from the left edge. Group footers: footnote, 7pt below the group. Screens with grouped content (Routines, History months) use Title 3 headers aligned to 16pt.
- History workout cards use a 12pt radius, a size up from list sections, because each card contains its own list.
- Text is left-aligned. Center alignment is only for empty states, alerts, completion and sign-in screens.

### 4.6 Sheets, action sheets and alerts

| Pattern | Geometry | Used for |
|---|---|---|
| **Sheet, medium detent** | About 56% of screen height, 14pt top corner radius, 36×5pt grabber 5pt from the top, `--sheet-background`, scrim behind | Plate calculator, invite link, passkeys |
| **Sheet, large detent** | Full height minus `safe-top + 10pt` | Add exercise, Strong import, sign-in preview |
| **Sheet, fitted** | As tall as its content, up to the large detent | RPE picker, workout complete |
| **Action sheet** | Inset 8pt from the sides, sits on the bottom safe area, 14pt radius, 57pt buttons in 20pt text, separate bold Cancel | Set type, delete workout, export format, default rest |
| **Alert** | 270pt wide, centered, 14pt radius, title in headline, message in footnote, two 44pt buttons with the preferred one in semibold | Finish confirmation, notification permission |
| **Banner** | Under the status bar, inset 8pt, 22pt radius, app icon plus text, dismisses after about 4 seconds | Personal records, rest-complete push preview |

Sheet behavior:

- Drag the grabber or the sheet's top bar down more than about 110pt to dismiss. Release earlier and it springs back. Dragging a medium sheet up snaps it to large, and dragging a large sheet down returns it to medium if it opened at medium.
- Tapping the scrim or pressing Escape closes the top layer. Every sheet also has a visible close or Cancel control.
- Motion: present with `cubic-bezier(.2,.9,.25,1)` over about 420ms, dismiss over about 280ms. Under `prefers-reduced-motion: reduce`, present and dismiss instantly.

### 4.7 Tap targets for the gym

| Element | Visible size | Hit area |
|---|---|---|
| Set row | Full width, at least 48pt tall | Whole row |
| Set type badge | 30×28pt | 40×44pt |
| Weight / reps input | 40pt tall | Whole cell, 40pt or more |
| Completion checkmark | 32×30pt | 44×44pt |
| RPE cell | Text only | 40×44pt |
| Rest timer buttons | At least 52×44pt | Same |
| Capsule buttons (Start, Finish, Copy) | 34pt tall | At least 44pt, using a `::after` hit extender |
| Primary buttons | 50pt tall, full width | Same |
| Plate stepper | 44×44pt circle | Same |
| Tab bar item | About 97×49pt | Same |

Keep at least 6pt between neighboring targets in the set table. Destructive actions are never next to the checkmark.

## 5. Component notes

### 5.1 Active workout set table

Columns: **Set** (40) · **Previous** (flexible) · **lb/kg** (68) · **Reps** (56) · **RPE** (40) · **✓** (44), with a 6pt gap.

- The Previous column shows the matching set from your most recent session for that exercise (`180 × 8`). Tapping it copies those values into the set.
- Empty inputs show the previous values as placeholders. If you tick a set with empty inputs, it takes the placeholder values. That's the fastest way to log a repeat.
- Ticking a set fills the row with `--row-complete`, pops the checkmark to green, and starts that exercise's rest timer. **In a superset, rest starts only after the last exercise in the group.**
- If a set beats your best estimated 1RM (Epley), a gold `PR` chip rises above the row and a banner announces the record.
- Superset blocks have a "Superset" label in footnote semibold and a 3pt `--superset` bar down the leading edge connecting the exercises.
- Tapping the set badge opens an action sheet: Warm-up, Normal, Failure, Drop set, and Delete set.
- Barbell exercises show a plate button in the exercise header that opens the plate calculator with the heaviest planned weight filled in.

### 5.2 Progress chart

- A segmented control switches between **Est. 1RM**, **Max Weight**, **Volume** and **Max Reps**.
- Above the chart, a readout shows the latest value in 34pt SF Pro Rounded and the change over the period. Dragging across the chart scrubs the readout to that session, like Stocks and Health do, so there's no floating tooltip covering the line.
- The line is 2.5pt `--tint` over a gradient fill that fades from 28% to 0%. Gridlines are dashed in `--chart-grid`, with the y-axis on the right. The all-time best point is marked in `--pr-gold`.
- Production uses Recharts with the same tokens: `stroke="var(--tint)"`, and a custom cursor that updates the readout instead of showing a tooltip.

### 5.3 Plate calculator

- Large target weight in the middle, 48pt SF Pro Rounded, with −/+ steppers (5 lb or 2.5 kg).
- A drawn barbell shows plates loaded from the collar outward, symmetric on both sides, sized and colored per §2.4.
- Unit selector (lb/kg) and bar weight selector (lb: 45/35/15, kg: 20/15/10). Toggleable chips for the plates you have.
- A per-side breakdown list with color swatches. If the weight can't be loaded exactly, an orange message gives the closest weight you can load.

### 5.4 Sign-in and settings

- The sign-in screen leads with **Sign in with passkey** (Face ID glyph) as the filled primary button. **Use password instead** is a text button that reveals the username and password fields. A Face ID-style HUD confirms success.
- Invite links: choose 24 hours or 7 days, create a single-use link, copy or share it. The copy explains it works once and when it expires.
- Lock-screen rest alerts use a switch. Turning it on triggers the iOS notification permission prompt. The group footer explains it needs the app on the Home Screen and iOS 16.4 or later.
- Strong import works in steps: choose a CSV, preview the counts and date range, review exercise matches (Matched or New exercise), see which duplicates will be skipped, then confirm with a button that says exactly how many workouts it will import.

## 6. Voice

- Sentence case, plain verbs, no exclamation marks. Buttons say exactly what happens: "Start empty workout", "Create invite link", "Import 308 workouts".
- An action keeps the same name throughout a flow: **Finish** in the bar, "Finish workout?" in the alert, "Workout complete" when it's done.
- Errors say what happened and how to fix it ("Can't load exactly with your plates. Closest is 182.5 lb."). Empty states say what to do next ("Add an exercise to start logging sets.").

## 7. Accessibility checklist

- Text in every color pair meets WCAG AA (that's why `--pr-gold` and `--superset` are darkened in light mode).
- Every icon-only button has an `aria-label`. Switches use `role="switch"` with `aria-checked`. Segmented controls use `aria-pressed`.
- Keyboard focus is visible (3pt blue outline) for people using a hardware keyboard with an iPad or Mac.
- `prefers-reduced-motion` turns off sheet, push and pop animations.
- The countdown uses `role="timer"` with `aria-live="off"`. Only "Rest complete" is announced, so screen readers don't read out every second.
