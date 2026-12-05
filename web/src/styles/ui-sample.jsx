import "./tokens.css";

export function Button({ children, variant = "pill", ...props }) {
  return (
    <button
      {...props}
      style={{
        background: variant === "active" ? "var(--bg-nav-active)" : "var(--bg-surface)",
        color: "var(--ink-primary)",
        border: "var(--border-width) solid var(--border-ink)",
        borderRadius: "var(--radius-pill)",
        padding: "var(--space-2) var(--space-4)",
        fontFamily: "var(--font-sans)",
        fontSize: "var(--text-xs)",
        fontWeight: 600,
        letterSpacing: "var(--tracking-caps)",
        textTransform: "uppercase",
        cursor: props.disabled ? "not-allowed" : "pointer",
        opacity: props.disabled ? 0.45 : 1,
        ...props.style,
      }}
    >
      {children}
    </button>
  );
}

export function Card({ children, accent = "mint", muted = false, style }) {
  const shadow = accent === "peach" ? "var(--shadow-peach)" : "var(--shadow-mint)";
  return (
    <div
      style={{
        background: muted ? "var(--bg-surface-muted)" : "var(--bg-surface)",
        color: "var(--ink-primary)",
        border: muted ? "none" : "var(--border-width) solid var(--border-ink)",
        borderRadius: "var(--radius-md)",
        boxShadow: muted ? "none" : shadow,
        padding: "var(--space-4)",
        fontFamily: "var(--font-sans)",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function Input({ error = false, style, ...props }) {
  return (
    <input
      {...props}
      style={{
        height: "36px",
        padding: "0 var(--space-3)",
        background: "var(--bg-surface)",
        color: "var(--ink-primary)",
        border: `var(--border-width) solid ${error ? "var(--status-danger)" : "var(--border-ink)"}`,
        borderRadius: "var(--radius-sm)",
        fontFamily: "var(--font-sans)",
        fontSize: "var(--text-sm)",
        outline: "none",
        ...style,
      }}
    />
  );
}
