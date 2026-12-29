import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

interface SelectProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  size?: 'sm' | 'md';
  placement?: 'bottom' | 'top';
  icon?: ReactNode;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
}

export function Select<T extends string = string>({
  value,
  onChange,
  options,
  size = 'md',
  placement = 'bottom',
  icon,
  className = '',
  ariaLabel,
  placeholder = '请选择',
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const isSmall = size === 'sm';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 text-left transition-[border-color,box-shadow] duration-150 outline-none ${
          isSmall
            ? 'rounded-lg px-2 py-1 text-xs'
            : 'rounded-xl border px-3 py-2 text-xs'
        }`}
        style={{
          backgroundColor: isSmall ? 'var(--bg-elevated)' : 'var(--bg-surface)',
          borderColor: open ? 'var(--accent)' : 'var(--border-strong)',
          boxShadow: open && !isSmall ? '0 0 0 2px var(--accent-soft)' : undefined,
          color: 'var(--text-primary)',
        }}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {icon && <span className="shrink-0 opacity-70">{icon}</span>}
          <span
            className="truncate"
            style={{
              color: selected
                ? isSmall
                  ? 'var(--text-secondary)'
                  : 'var(--text-primary)'
                : 'var(--text-muted)',
            }}
          >
            {selected?.label ?? placeholder}
          </span>
        </span>
        <ChevronDown
          className={`shrink-0 transition-transform duration-150 ${
            isSmall ? 'h-3 w-3' : 'h-3.5 w-3.5'
          } ${open ? 'rotate-180' : ''}`}
          style={{ color: 'var(--text-muted)' }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className={`animate-modal-in absolute z-50 min-w-full overflow-hidden rounded-xl border p-1 shadow-xl ${
            placement === 'top' ? 'bottom-full mb-1.5 left-0 w-44' : 'top-full mt-1.5 left-0'
          }`}
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="max-h-60 overflow-y-auto">
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition"
                  style={{
                    backgroundColor: isSelected ? 'var(--accent-soft)' : 'transparent',
                    color: isSelected ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) e.currentTarget.style.backgroundColor = 'var(--bg-hover)';
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected) e.currentTarget.style.backgroundColor = 'transparent';
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className={`truncate ${isSelected ? 'font-medium' : ''}`}>
                      {opt.label}
                    </div>
                    {opt.description && (
                      <div
                        className="mt-0.5 truncate text-[10px]"
                        style={{
                          color: isSelected ? 'var(--accent)' : 'var(--text-muted)',
                          opacity: isSelected ? 0.8 : 1,
                        }}
                      >
                        {opt.description}
                      </div>
                    )}
                  </div>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
