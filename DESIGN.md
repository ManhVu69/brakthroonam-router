# DESIGN.md
> Paths: tokens=web/src/styles/tokens.css | sample=web/src/styles/ui-sample.jsx

## 1. Vibe & Density

- **Calm data desk.** Cool mint-gray canvas, soft shadows, thin borders and generous card radii. Give the most useful metric a single inverse accent.
- **Density.** Compact 4px spacing grid. Controls are 32–36px high. Keep labels in sentence case. Sidebar group labels use caps.
- **Typography.** Use Be Vietnam Pro for interface text. Page titles use `--text-2xl` at 600 with `--tracking-tight`. KPI values use `--text-xl` or `--text-2xl`, weight 600 and tabular numbers. Use JetBrains Mono for identifiers, URLs, ports and email addresses.

## 2. Layout Skeleton

- **Desktop.** At 1024px and up, the app has a rounded `--bg-shell` frame with a 12px canvas gutter. The 220px sidebar shares the shell surface with a thin divider. The main workspace is fluid.
- **Content.** Constrain the page container to 1360px and use a 16px grid gap.
- **Mobile.** Below 768px, the sidebar becomes a drawer and the outer frame loses its gutter and radius.
- **Themes.** Calm Mist and Calm Night share spacing and motion. Theme-specific colors come from `tokens.css`.

## 3. Component Signatures

| Component | Appearance |
| --- | --- |
| Card | `--bg-surface`, 1px `--border-subtle`, `--radius-lg`, `--shadow-card`, 16px padding. Clickable cards use `--border-default` on hover. |
| Inverse and mint cards | `.card--inverse` uses `--inverse-bg` with `--inverse-ink` and `--inverse-ink-muted`. `.card--mint` uses `--accent-mint-soft` and `--ink-primary`. |
| Buttons | Primary uses the inverse colors and `--inverse-bg-hover`. Secondary uses `--bg-surface` with a 1px `--border-default` and a muted hover surface. Both use `--radius-pill`. |
| Focus | Use `--focus-ring` on interactive controls and retain a visible outline in forced-colors mode. |
| Inputs and selects | 36px high, `--bg-surface`, 1px `--border-default`, `--radius-md` and 12px inline padding. Use the shared `CustomSelect` with a softly elevated menu. |
| Segmented controls | Muted pill track with 3px padding, a surface-colored thumb and `--shadow-card`. |
| Badges | Pill shape, subtle status surface and no heavy border. Sidebar count badges use the inverse colors. |
| Tables and lists | Aim for 40px rows, horizontal `--border-subtle` dividers and sentence-case header labels. |
| Modal and drawer | Surface, `--radius-xl`, `--shadow-overlay` and `--bg-backdrop`. |
| Charts | Use `--chart-1` through `--chart-4`, subtle grid lines and muted axis labels. |
| Highlight | Use `--highlight-mint`, 1px by 4px padding and `--radius-sm`. |

## 4. Design Rules

- Use shared tokens, tabular numerals and visible focus states. Target WCAG AA contrast for text.
- Give pages with KPI cards one inverse accent and at most one mint accent.
- Use borders up to 1px and softly blurred shadows. Keep hover changes to color or elevation.
- Preserve the dashboard's navigation, controls and content. Use original layouts and the existing app branding.

## 5. Motion
- Use the duration, easing and stagger tokens in `web/src/styles/tokens.css` for new motion. Favor transform, opacity and clipping for movement.
- Give the leading edge of selection indicators `--dur-lead` and `--ease-out-3`. Give the trailing edge `--dur-trail` and `--ease-inout-3`.
- Play chart entrance on first data load and metric changes. During polling, update the existing chart cells and interpolate meaningful KPI changes from the displayed value.
- Motion follows the in-app preference on `<html data-motion>` (default on, with “Theo hệ thống” honoring `prefers-reduced-motion`). Styles and scripts read `data-motion`. Keep selections and values immediately readable when motion is reduced.
- Reserve continuous animation for existing live status feedback.
