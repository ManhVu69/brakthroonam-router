import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';

/**
 * Shared styled dropdown replacing native <select> to enforce DESIGN.md tokens.
 */
export default function CustomSelect({
  value,
  onChange,
  options = [],
  placeholder = 'Select...',
  className = '',
  size = 'md',
  menuAlign = 'left',
  disabled = false,
  icon: Icon,
  title,
  ariaLabel,
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  const selectedOption = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleSelect = (optValue) => {
    if (disabled) return;
    setOpen(false);
    if (optValue !== value && onChange) {
      onChange(optValue);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`custom-select ${size === 'sm' ? 'is-sm' : ''} ${open ? 'is-open' : ''} ${className}`}
      title={title}
    >
      <button
        type="button"
        className="custom-select-trigger"
        onClick={() => !disabled && setOpen((prev) => !prev)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className="custom-select-trigger-main">
          {selectedOption?.icon ? (
            <span className="custom-select-icon">{selectedOption.icon}</span>
          ) : (
            Icon && <Icon size={14} className="custom-select-icon" />
          )}
          <span className="custom-select-value">
            {selectedOption ? selectedOption.label : (value || placeholder)}
          </span>
        </span>
        <ChevronDown size={13} className="custom-select-chevron" />
      </button>

      {open && (
        <ul
          className={`custom-select-menu ${menuAlign === 'right' ? 'is-align-right' : ''}`}
          role="listbox"
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <li
                key={opt.value}
                role="option"
                aria-selected={isSelected}
                className={`custom-select-option ${opt.description ? 'has-desc' : ''} ${isSelected ? 'is-selected' : ''}`}
                onClick={() => handleSelect(opt.value)}
              >
                <span className="custom-select-option-main">
                  {opt.icon && <span className="custom-select-icon">{opt.icon}</span>}
                  {opt.description ? (
                    <span className="custom-select-option-text">
                      <span className="custom-select-option-label">{opt.label}</span>
                      <span className="custom-select-option-desc">{opt.description}</span>
                    </span>
                  ) : (
                    <span className="custom-select-option-label">{opt.label}</span>
                  )}
                </span>
                <span className="custom-select-option-meta">
                  {opt.count !== undefined && (
                    <span className="custom-select-count">{opt.count}</span>
                  )}
                  {isSelected && <Check size={12} className="custom-select-check" />}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
