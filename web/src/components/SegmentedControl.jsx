import { useRef } from 'react';
import { useStretchyIndicator } from '../hooks/use-stretchy-indicator';

export default function SegmentedControl({ label, options, value, onChange, size = 'sm' }) {
  const groupRef = useRef(null);
  useStretchyIndicator(groupRef, value, 'x');

  function handleKeyDown(event, index) {
    const { key } = event;
    let next;
    if (key === 'ArrowRight' || key === 'ArrowDown') next = (index + 1) % options.length;
    else if (key === 'ArrowLeft' || key === 'ArrowUp') next = (index + options.length - 1) % options.length;
    else if (key === 'Home') next = 0;
    else if (key === 'End') next = options.length - 1;
    else return;

    event.preventDefault();
    groupRef.current.querySelectorAll('[role="radio"]')[next].focus();
    onChange(options[next].value);
  }

  return (
    <div className="usage-filter-group segmented-control" role="radiogroup" aria-label={label} ref={groupRef}>
      <span className="segmented-thumb stretchy-indicator" data-stretchy-indicator aria-hidden="true" />
      {options.map((option, index) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            className={`usage-btn-pill is-${size}${selected ? ' is-active' : ''}`}
            data-indicator-key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <span className="segmented-label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
