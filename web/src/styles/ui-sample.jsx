import { useState } from 'react';
import SegmentedControl from '../components/SegmentedControl';
import '../index.css';
import './tokens.css';
import './style-lock-provider.css';

export function Button({ children, variant = 'secondary', ...props }) {
  return (
    <button type="button" className={`btn-engine ${variant}`} {...props}>
      {children}
    </button>
  );
}

export function Card({ children, accent, muted = false, style }) {
  const appearance = accent === 'inverse' || accent === 'mint' ? `card--${accent}` : undefined;
  return (
    <div
      className={appearance}
      style={{
        background: muted ? 'var(--bg-surface-muted)' : 'var(--metric-card-bg, var(--bg-surface))',
        color: 'var(--metric-card-value, var(--ink-primary))',
        border: '1px solid var(--metric-card-border, var(--border-subtle))',
        borderRadius: 'var(--radius-lg)',
        boxShadow: muted ? 'none' : 'var(--metric-card-shadow, var(--shadow-card))',
        padding: 'var(--space-4)',
        fontFamily: 'var(--font-sans)',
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
      className="custom-select-trigger"
      aria-invalid={error || undefined}
      style={{
        borderColor: error ? 'var(--status-danger)' : undefined,
        ...style,
      }}
    />
  );
}

export function SegmentedSample() {
  const [metric, setMetric] = useState('requests');
  return (
    <SegmentedControl
      label="Traffic metric"
      value={metric}
      onChange={setMetric}
      options={[
        { value: 'requests', label: 'Requests' },
        { value: 'tokens', label: 'Tokens' }
      ]}
    />
  );
}
