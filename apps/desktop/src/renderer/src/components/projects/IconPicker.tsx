import type { CSSProperties } from 'react';
import {
  PROJECT_ICON_COMPONENTS,
  PROJECT_ICONS,
  type ProjectIcon,
} from '@renderer/lib/project-appearance';
import { handleRadioGroupKeyDown } from '@renderer/lib/roving-radio';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

interface IconPickerProps {
  value: ProjectIcon | null;
  onChange: (icon: ProjectIcon) => void;
  /** Tint of the selected icon (the project color being edited). */
  color: string;
  labelledBy: string;
}

/** Radio group over the allowlisted project icons. */
export function IconPicker({ value, onChange, color, labelledBy }: IconPickerProps) {
  const labels = useMessages().projects.iconLabels;
  const focusable = value ?? PROJECT_ICONS[0];
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      onKeyDown={handleRadioGroupKeyDown}
      className="grid grid-cols-8 gap-1"
    >
      {PROJECT_ICONS.map((icon) => {
        const Icon = PROJECT_ICON_COMPONENTS[icon];
        const checked = icon === value;
        return (
          <button
            key={icon}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={labels[icon]}
            title={labels[icon]}
            tabIndex={icon === focusable ? 0 : -1}
            data-testid="project-icon-option"
            data-icon={icon}
            data-selected={checked ? 'true' : 'false'}
            onClick={() => onChange(icon)}
            className={cn(
              'inline-flex h-8 items-center justify-center rounded-md border outline-none transition-colors [&_svg]:size-4',
              'focus-visible:ring-2 focus-visible:ring-ring/60',
              checked
                ? 'th-project-ink border-transparent'
                : 'border-transparent text-muted-foreground hover:bg-surface-3 hover:text-foreground',
            )}
            style={
              checked
                ? ({
                    '--th-project-color': color,
                    backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`,
                    borderColor: `color-mix(in srgb, ${color} 45%, transparent)`,
                  } as CSSProperties)
                : undefined
            }
          >
            <Icon strokeWidth={2} />
          </button>
        );
      })}
    </div>
  );
}
