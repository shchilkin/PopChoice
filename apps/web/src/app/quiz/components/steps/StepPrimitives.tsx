'use client';

import { Check } from 'lucide-react';

import type { KeyboardEvent, ReactNode } from 'react';

type StepHeaderProps = {
  accentBackground: string;
  accentColor: string;
  icon: ReactNode;
  subtitle?: string;
  title: string;
};

type SelectableOptionButtonProps = {
  children: ReactNode;
  color: string;
  disabled?: boolean;
  layout?: 'row' | 'stack' | 'large-row';
  onClick: () => void;
  selected: boolean;
  selectedBackground?: string;
  selectedBorderAlpha?: '50' | '60';
  selectedShadow?: string;
};

type SelectionMarkProps = {
  color: string;
};

type FavoriteTextInputProps = {
  name?: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
  placeholder: string;
  value: string;
};

type SelectableLayout = 'row' | 'stack' | 'large-row';
type SelectableStyleOptions = {
  color: string;
  disabled: boolean;
  layout: SelectableLayout;
  selected: boolean;
  selectedBackground?: string;
  selectedBorderAlpha: '50' | '60';
  selectedShadow?: string;
};

const SELECTABLE_CLASS_BY_LAYOUT: Record<SelectableLayout, string> = {
  'large-row':
    'flex items-center gap-4 rounded-2xl p-4 text-left transition-all duration-200 active:scale-[0.98]',
  row: 'flex items-center gap-3 rounded-xl px-3 py-2 sm:p-3.5 text-left transition-all duration-200 active:scale-[0.97]',
  stack:
    'flex flex-col items-start gap-3 rounded-2xl p-4 text-left transition-all duration-200 active:scale-[0.97]',
};

const INACTIVE_BORDER_BY_LAYOUT: Record<SelectableLayout, string> = {
  'large-row': '1px solid var(--pc-bd2)',
  row: '1px solid var(--pc-bd1)',
  stack: '1px solid var(--pc-bd1)',
};

// The entering step mounts after AnimatePresence finishes the outgoing step.
function focusStep(heading: HTMLHeadingElement | null) {
  if (!heading) return;
  window.scrollTo({ top: 0, behavior: 'instant' });
  heading.focus({ preventScroll: true });
}

export function StepHeader({
  accentBackground,
  accentColor,
  icon,
  subtitle,
  title,
}: StepHeaderProps) {
  return (
    <div className="flex items-center gap-3">
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
        style={{ background: accentBackground, color: accentColor }}
      >
        {icon}
      </div>
      <div>
        <h2
          tabIndex={-1}
          ref={focusStep}
          className="text-balance outline-none"
          style={{
            color: 'var(--pc-t1)',
            fontFamily: "var(--font-oswald), 'Oswald', sans-serif",
            fontSize: 'clamp(1.45rem, 6vw, 1.8rem)',
            fontWeight: '600',
            letterSpacing: '0.04em',
            lineHeight: 1.1,
            textTransform: 'uppercase',
          }}
        >
          {title}
        </h2>
        {subtitle && (
          <p style={{ color: 'var(--pc-t3)', fontSize: '0.82rem', marginTop: 2 }}>{subtitle}</p>
        )}
      </div>
    </div>
  );
}

export function SelectableOptionButton({
  children,
  color,
  disabled = false,
  layout = 'row',
  onClick,
  selected,
  selectedBackground,
  selectedBorderAlpha = '50',
  selectedShadow,
}: SelectableOptionButtonProps) {
  const presentation = getSelectableOptionPresentation({
    color,
    disabled,
    layout,
    selected,
    selectedBackground,
    selectedBorderAlpha,
    selectedShadow,
  });

  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={presentation.className}
      style={presentation.style}
    >
      {children}
    </button>
  );
}

export function OptionIcon({
  children,
  color,
  selected,
  size = 'md',
}: {
  children: ReactNode;
  color: string;
  selected: boolean;
  size?: 'sm' | 'md' | 'lg';
}) {
  const className = {
    sm: 'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
    md: 'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
    lg: 'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
  }[size];

  return (
    <span
      className={className}
      style={{
        background: selected ? `${color}25` : 'var(--pc-ghost)',
        color: selected ? color : 'var(--pc-t3)',
      }}
    >
      {children}
    </span>
  );
}

export function SelectionMark({ color }: SelectionMarkProps) {
  return (
    <span
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
      style={{ background: color }}
    >
      <Check size={12} style={{ color: 'var(--pc-cta-text)' }} />
    </span>
  );
}

export function FavoriteTextInput({
  name,
  onChange,
  onEnter,
  placeholder,
  value,
}: FavoriteTextInputProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') onEnter?.();
  };

  return (
    <div className="relative">
      <input
        autoFocus
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="w-full rounded-2xl px-5 py-4 outline-none transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pc-gold)]"
        style={{
          background: 'var(--pc-surface)',
          border: '1px solid var(--pc-bd2)',
          color: 'var(--pc-t1)',
          fontSize: '1rem',
        }}
        onFocus={(event) => {
          event.currentTarget.style.borderColor = 'var(--pc-gold-focus)';
          event.currentTarget.style.boxShadow = 'var(--pc-gold-ring)';
        }}
        onBlur={(event) => {
          event.currentTarget.style.borderColor = 'var(--pc-bd2)';
          event.currentTarget.style.boxShadow = 'none';
        }}
      />
    </div>
  );
}

function getSelectableOptionPresentation({
  color,
  disabled,
  layout,
  selected,
  selectedBackground,
  selectedBorderAlpha,
  selectedShadow,
}: SelectableStyleOptions) {
  return {
    className: SELECTABLE_CLASS_BY_LAYOUT[layout],
    style: getSelectableOptionStyle({
      color,
      disabled,
      layout,
      selected,
      selectedBackground,
      selectedBorderAlpha,
      selectedShadow,
    }),
  };
}

function getSelectableOptionStyle(options: SelectableStyleOptions) {
  return {
    background: getSelectableBackground(options),
    border: getSelectableBorder(options),
    boxShadow: getSelectableShadow(options),
    cursor: getSelectableCursor(options.disabled),
    opacity: getSelectableOpacity(options.disabled),
  };
}

function getSelectableBackground({ color, selected, selectedBackground }: SelectableStyleOptions) {
  if (!selected) {
    return 'var(--pc-surface)';
  }

  return selectedBackground ?? `${color}18`;
}

function getSelectableBorder({
  color,
  layout,
  selected,
  selectedBorderAlpha,
}: SelectableStyleOptions) {
  if (!selected) {
    return INACTIVE_BORDER_BY_LAYOUT[layout];
  }

  return `1.5px solid ${color}${selectedBorderAlpha}`;
}

function getSelectableShadow({ selected, selectedShadow }: SelectableStyleOptions) {
  if (!selected) {
    return 'none';
  }

  return selectedShadow ?? 'none';
}

function getSelectableCursor(disabled: boolean) {
  return disabled ? 'not-allowed' : 'pointer';
}

function getSelectableOpacity(disabled: boolean) {
  return disabled ? 0.45 : 1;
}
