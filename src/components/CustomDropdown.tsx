import React, {useCallback, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Check, ChevronDown} from 'lucide-react';

export interface DropdownOption<T extends string | number = string> {
  value: T;
  label: string;
  description?: string;
  icon?: React.ReactNode;
}

interface CustomDropdownProps<T extends string | number = string> {
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  align?: 'left' | 'right';
  variant?: 'default' | 'minimal';
  className?: string;
  menuMinWidth?: number;
  disabled?: boolean;
}

export function CustomDropdown<T extends string | number = string>({
  value,
  options,
  onChange,
  ariaLabel,
  align = 'right',
  variant = 'default',
  className = '',
  menuMinWidth = 200,
  disabled = false,
}: CustomDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedOption = options.find((opt) => opt.value === value) || options[0];

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedMenuHeight = Math.min(options.length * 46 + 16, 300);
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < estimatedMenuHeight && spaceAbove > spaceBelow;

    const width = Math.max(rect.width, menuMinWidth);
    let left = align === 'right' ? rect.right - width : rect.left;
    left = Math.max(12, Math.min(left, window.innerWidth - width - 12));

    const top = openUpward
      ? Math.max(12, rect.top - 6)
      : Math.min(window.innerHeight - 12, rect.bottom + 6);

    setCoords({top, left, width, openUpward});
  }, [align, menuMinWidth, options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const idx = options.findIndex((opt) => opt.value === value);
    setFocusedIndex(idx >= 0 ? idx : 0);
  }, [open, options, updatePosition, value]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleScrollOrResize = () => updatePosition();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex((prev) => (prev + 1) % options.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex((prev) => (prev - 1 + options.length) % options.length);
      } else if (e.key === 'Enter' && focusedIndex >= 0 && options[focusedIndex]) {
        e.preventDefault();
        onChange(options[focusedIndex].value);
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [focusedIndex, onChange, open, options, updatePosition]);

  const baseTriggerStyles =
    variant === 'minimal'
      ? 'flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-sm text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/8 transition-colors'
      : 'inline-flex items-center justify-between gap-2.5 rounded-xl bg-[#EDF2FA] dark:bg-[#28292E] border border-black/8 dark:border-white/10 px-3.5 py-2 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#E1E8F5] dark:hover:bg-[#31333B] transition-colors';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`${baseTriggerStyles} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B57D0] dark:focus-visible:outline-[#A8C7FA] disabled:opacity-50 ${className}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {selectedOption?.icon && <span className="shrink-0">{selectedOption.icon}</span>}
          <span className="truncate whitespace-nowrap">{selectedOption?.label}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#444746] dark:text-[#9AA0A6] transition-transform duration-200 ease-out ${
            open ? 'rotate-180 text-[#0B57D0] dark:text-[#A8C7FA]' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              left: coords.left,
              width: coords.width,
              top: coords.openUpward ? undefined : coords.top,
              bottom: coords.openUpward ? window.innerHeight - coords.top : undefined,
              zIndex: 90,
            }}
            className="mailbox-dropdown-panel rounded-2xl bg-white/95 dark:bg-[#22242B]/95 backdrop-blur-xl border border-black/10 dark:border-white/12 shadow-xl shadow-black/15 dark:shadow-black/50 p-1.5 max-h-[300px] overflow-y-auto"
          >
            {options.map((opt, index) => {
              const isSelected = opt.value === value;
              const isFocused = index === focusedIndex;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setFocusedIndex(index)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 ${
                    isSelected
                      ? 'bg-[#C2E7FF]/45 dark:bg-[#394457]/80 text-[#001D35] dark:text-[#E8EAED]'
                      : isFocused
                        ? 'bg-black/5 dark:bg-white/8 text-[#1F1F1F] dark:text-[#E8EAED]'
                        : 'text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/8'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium leading-tight">{opt.label}</p>
                      {opt.description && (
                        <p className="mt-0.5 truncate text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                          {opt.description}
                        </p>
                      )}
                    </div>
                  </div>
                  {isSelected && (
                    <Check className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
