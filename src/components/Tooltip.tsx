import type { ReactNode } from 'react';

interface TooltipProps {
  label: string;
  position?: 'top' | 'bottom';
  children: ReactNode;
}

/**
 * Crisp instant pill tooltip (replaces slow native browser `title` tooltips).
 */
export function Tooltip({ label, position = 'bottom', children }: TooltipProps) {
  return (
    <span className="group/tip relative inline-flex items-center">
      {children}
      <span
        role="tooltip"
        className={`pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium leading-none shadow-lg opacity-0 transition-all duration-150 group-hover/tip:opacity-100 ${
          position === 'top'
            ? 'bottom-full mb-1.5 translate-y-0.5 group-hover/tip:translate-y-0'
            : 'top-full mt-1.5 -translate-y-0.5 group-hover/tip:translate-y-0'
        }`}
        style={{
          backgroundColor: 'var(--code-header)',
          borderColor: 'rgba(255, 255, 255, 0.12)',
          color: '#f4f4f5',
        }}
      >
        {label}
      </span>
    </span>
  );
}
