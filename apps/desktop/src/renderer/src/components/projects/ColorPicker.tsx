import { Check } from 'lucide-react';

import { PROJECT_COLORS, type ProjectColor } from '@renderer/lib/project-appearance';
import { useMessages } from '@renderer/stores/language-store';
import { handleRadioGroupKeyDown } from '@renderer/lib/roving-radio';
import { cn } from '@renderer/lib/utils';

interface ColorPickerProps {
  value: ProjectColor | null;
  onChange: (color: ProjectColor) => void;
  labelledBy: string;
}

/** Radio group over the allowlisted project colors. */
export function ColorPicker({ value, onChange, labelledBy }: ColorPickerProps) {
  const focusable = value ?? PROJECT_COLORS[0];
  const labels = useMessages().projects.colorLabels;
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      onKeyDown={handleRadioGroupKeyDown}
      className="flex flex-wrap gap-1.5"
    >
      {PROJECT_COLORS.map((color) => {
        const checked = color === value;
        return (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={labels[color]}
            title={labels[color]}
            tabIndex={color === focusable ? 0 : -1}
            data-testid="project-color-option"
            data-color={color}
            data-selected={checked ? 'true' : 'false'}
            onClick={() => onChange(color)}
            className={cn(
              'relative inline-flex size-6 items-center justify-center rounded-full outline-none transition-transform',
              'focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
              checked ? 'scale-100' : 'scale-90 hover:scale-100',
            )}
            style={{
              backgroundColor: color,
              boxShadow: checked ? `0 0 0 2px var(--th-surface), 0 0 0 3.5px ${color}` : undefined,
            }}
          >
            {checked ? <Check className="size-3.5 text-[#121214]" strokeWidth={3} /> : null}
          </button>
        );
      })}
    </div>
  );
}
