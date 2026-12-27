# DESIGN.md
> Paths: tokens=web/src/styles/tokens.css | sample=web/src/styles/ui-sample.jsx

## 1. Vibe & Density
- **Style:** Neo-retro editorial brutalism — warm cream canvas, deep moss-green ink & 1.5px hard borders, zero-blur offset shadows (mint/peach), marker-style text highlights.
- **Density:** Compact (technical dashboard) — Base unit: 4px (`--space-1`).
- **Typography:** Heading `Be Vietnam Pro` (`--font-sans`) 600–700 `--tracking-tight` | Body `--font-sans` `--text-sm` / `--text-body-sm` `--leading-normal`–`--leading-relaxed` (zero negative tracking on body) | Caps labels `--text-xs` 600 `--tracking-caps` | Technical specs only (model IDs, URLs, ports, emails) `JetBrains Mono` (`--font-mono`) | Numbers/quotas `font-feature-settings: "tnum"`.

## 2. Layout Skeleton
- **Shell:** Compact left sidebar (`220px`, bordered panel, no illustrations) + sticky topbar (`52px`) + fluid main workspace.
- **Container:** Max-width `1360px`, page padding `16px`–`24px`, grid `12-col`, gap `16px`.
- **Responsive / Theme:** `<768px` sidebar collapses to drawer | Light (Warm Cream `#fefbf0`) + Dark (Deep Moss Editorial `#0e1715`) via `tokens.css` `[data-theme="dark"]`.

## 3. Component Signatures (Reference `tokens.css` only)
- **Button (Pill):** `--bg-surface`, `--ink-primary`, `--border-width` solid `--border-ink`, `--radius-pill`, uppercase `--text-xs` `--tracking-caps`, padding `8px 18px` | Hover: `--bg-nav-active` + `--shadow-ink-sm` | Focus: `2px` outline `--border-ink` offset `2px` | Disabled: `opacity: 0.45`, no shadow.
- **Card (Hard-Shadow):** `--bg-surface`, `--border-width` solid `--border-ink`, `--radius-md`, `--shadow-mint` / `--shadow-peach` / `--shadow-sky`, padding `--space-4` | Hover: keep `--bg-surface` & ink unchanged, `transform: translate(-2px, -2px)` + hard offset shadow (no dark bg, no blur).
- **Card (Muted Banner):** `--bg-surface-muted`, no border/shadow, `--radius-md`, padding `--space-3` `--space-4`.
- **Input:** `--bg-surface`, `--border-width` solid `--border-ink`, `--radius-sm`, height `36px`, padding `0 12px` | Focus: `--shadow-ink-sm`, outline none | Error: border `--status-danger`.
- **Select (`<CustomSelect>`):** `--bg-canvas` trigger, `--border-width` solid `--border-ink`, `--radius-sm`; menu `--bg-surface`, `--radius-md`, `--shadow-ink-sm`; option hover/active `--bg-nav-active`.
- **Highlight Mark:** Inline span with `--highlight-mint` or `--highlight-peach`, padding `1px 4px`, `--radius-sm`.
- **Table / List:** Row height `36px`, `1px solid var(--border-subtle)` divider, uppercase `--text-xs` header.

## 4. Hard Rules (Do / Don't)
- **DO:** Use `--border-width` (`1.5px`) solid `--border-ink` and zero-blur offset shadows (`--shadow-mint` / `--shadow-peach` / `--shadow-sky`) for primary cards.
- **DO:** Keep dashboard density compact (`--space-3` / `--space-4` gaps, `36px` controls) and align numeric columns with `tabular-nums`.
- **DON'T:** Do NOT copy the Billing page layout or add any character/people illustrations on the sidebar.
- **DON'T:** No blurred drop shadows, no gradients, no pure `#000000` ink, no hardcoded hex values outside `tokens.css`.
- **DON'T:** Never use native `<select>` elements (avoids OS default blue highlights); always use the shared `<CustomSelect>` component (`web/src/components/CustomSelect.jsx`).

## 5. Motion
- Use the duration, easing and stagger tokens in `web/src/styles/tokens.css` for new motion. Favor transform, opacity and clipping for movement.
- Give the leading edge of selection indicators `--dur-lead` and `--ease-out-3`. Give the trailing edge `--dur-trail` and `--ease-inout-3`.
- Play chart entrance on first data load and metric changes. During polling, update the existing chart cells and interpolate meaningful KPI changes from the displayed value.
- Motion follows the in-app preference on `<html data-motion>` (default on, with “Theo hệ thống” honoring `prefers-reduced-motion`). Styles and scripts read `data-motion`. Keep selections and values immediately readable when motion is reduced.
- Reserve continuous animation for existing live status feedback.
