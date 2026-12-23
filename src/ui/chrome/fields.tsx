// Small shared controls.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { Icon } from './icons';
import type { IconName } from './icons';
import { Popover } from './Modal';

export function IconBtn({
  icon,
  title,
  onClick,
  active,
  ai,
  danger,
  small,
  disabled,
  size,
}: {
  icon: IconName;
  title?: string;
  onClick?: (e: MouseEvent) => void;
  active?: boolean;
  /** an AI action: purple, like every ✧ button */
  ai?: boolean;
  danger?: boolean;
  small?: boolean;
  disabled?: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      class={`icon-btn${small ? ' icon-btn-sm' : ''}${active ? ' is-active' : ''}${ai ? ' is-ai' : ''}${danger ? ' danger' : ''}`}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={size ?? (small ? 14 : 16)} />
    </button>
  );
}

type BtnKind = 'primary' | 'ai' | 'soft' | 'ghost' | 'outline' | 'danger';

interface BtnProps {
  kind?: BtnKind;
  icon?: IconName;
  sm?: boolean;
  block?: boolean;
  class?: string;
  disabled?: boolean;
  title?: string;
  type?: 'button' | 'submit';
  onClick?: (e: MouseEvent) => void;
  style?: JSX.CSSProperties;
  autoFocus?: boolean;
  id?: string;
  'aria-label'?: string;
}

export function Btn({ kind = 'outline', icon, sm, block, class: cls, type = 'button', ...rest }: BtnProps & { children?: preact.ComponentChildren }) {
  return (
    <button type={type} class={`btn btn-${kind}${sm ? ' btn-sm' : ''}${block ? ' btn-block' : ''}${cls ? ` ${cls}` : ''}`} {...rest}>
      {icon && <Icon name={icon} size={sm ? 13 : 15} />}
      {rest.children}
    </button>
  );
}

interface TextLikeProps {
  placeholder?: string;
  style?: JSX.CSSProperties;
  autoFocus?: boolean;
  id?: string;
  title?: string;
  disabled?: boolean;
  'aria-label'?: string;
  onBlur?: (e: FocusEvent) => void;
}

/** Textarea that grows with its content (Tela's `field-sizing: content` behaviour, done manually for control).
 *  With `clamp` it stands at most that many lines while nobody is editing it; the cut is faded, and
 *  focusing the field (clicking into it, or tabbing) unfolds the whole text until it loses the focus. */
export function AutoGrow({
  value,
  onInput,
  minHeight,
  clamp,
  class: cls,
  onKeyDown,
  onBlur,
  ...rest
}: {
  value: string;
  onInput: (value: string) => void;
  minHeight?: number;
  /** how many lines the field may stand on while it is not being edited */
  clamp?: number;
  class?: string;
  onKeyDown?: (e: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>) => void;
  onBlur?: (e: FocusEvent) => void;
} & TextLikeProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  /** the field has the keyboard focus: a clamped field shows all of its text then */
  const [held, setHeld] = useState(false);
  /** the text is longer than the clamp */
  const [more, setMore] = useState(false);
  const fit = () => {
    const el = ref.current;
    // not laid out right now (its card is zoomed out to a summary): keep the last height — the
    // observer calls again the moment it returns, so it never flashes back at the minimum height
    if (!el || !el.offsetParent) return;
    el.style.height = 'auto';
    const full = Math.max(minHeight ?? 0, el.scrollHeight);
    el.style.height = `${full}px`;
    if (!clamp) return;
    const cs = getComputedStyle(el);
    const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const cap = clamp * lineHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    el.style.setProperty('--clamp-h', `${cap}px`);
    setMore(full > cap + 1);
  };
  useLayoutEffect(fit, [value, minHeight, clamp, held]);
  const latest = useRef(fit);
  latest.current = fit;
  // the card was resized and the text wraps differently: the height and the clamp follow (next frame:
  // sizing inside the observer's own delivery would start a resize-observer loop)
  useEffect(() => {
    const el = ref.current;
    if (!clamp || !el) return;
    const ro = new ResizeObserver(() => requestAnimationFrame(() => latest.current()));
    ro.observe(el);
    return () => ro.disconnect();
  }, [clamp]);
  // the clamp itself is a class, so it is already in place the frame a hidden field comes back
  const clamped = more && !held;
  return (
    <textarea
      ref={ref}
      class={`textarea${cls ? ` ${cls}` : ''}${clamped ? ' is-clamped' : ''}`}
      value={value}
      onInput={(e) => onInput((e.currentTarget as HTMLTextAreaElement).value)}
      onKeyDown={onKeyDown}
      onFocus={() => clamp && setHeld(true)}
      onBlur={(e) => {
        if (clamp) setHeld(false);
        onBlur?.(e);
      }}
      rows={1}
      {...rest}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
  /** grey second line under the label */
  hint?: string;
}

interface SelectProps {
  value: string;
  /** flat list */
  options?: SelectOption[];
  /** …or the same options under headings */
  groups?: { label: string; options: SelectOption[] }[];
  onChange: (value: string) => void;
  /** class / style size the whole control, the way a native select's would */
  class?: string;
  style?: JSX.CSSProperties;
  disabled?: boolean;
  title?: string;
  id?: string;
  'aria-label'?: string;
}

let selSeq = 0;

/** Dropdown that opens a popover instead of the OS menu, so it shares the panel's surface, radius and type. */
export function Select({ value, options, groups, onChange, class: cls, style, ...rest }: SelectProps) {
  const [uid] = useState(() => `sel-${++selSeq}`);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const rows: SelectOption[] = [];
  const items: { label?: string; option?: SelectOption; index?: number }[] = [];
  for (const g of groups ?? [{ label: '', options: options ?? [] }]) {
    if (groups) items.push({ label: g.label });
    for (const o of g.options) items.push({ option: o, index: rows.length }), rows.push(o);
  }
  const current = Math.max(0, rows.findIndex((o) => o.value === value));
  const openAt = (open: () => void, at = current) => (setOpen(true), setCursor(at), open());
  const pick = (v: string, close: () => void) => (close(), v !== value && onChange(v));

  useLayoutEffect(() => {
    // the list takes the keyboard the moment it is up; when it closes by keyboard the trigger gets it
    // back — a click that dismissed it has already moved the keyboard elsewhere, or is about to
    if (open) list.current?.focus({ preventScroll: true });
    else if (wasOpen.current && document.activeElement === document.body) btn.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  // after paint: by then the popover has been squeezed into the viewport, so "nearest" sees its real box
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-i="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, cursor]);

  const step = (d: number) => setCursor((c) => Math.max(0, Math.min(rows.length - 1, c + d)));

  const row = (o: SelectOption, i: number, close: () => void) => (
    <button
      key={`${i}-${o.value}`}
      type="button"
      role="option"
      id={`${uid}-${i}`}
      data-i={i}
      aria-selected={o.value === value}
      class={`sel-opt${o.value === value ? ' is-on' : ''}${i === cursor ? ' is-cursor' : ''}`}
      onClick={() => pick(o.value, close)}
      onPointerMove={() => i !== cursor && setCursor(i)}
    >
      <span class="sel-opt-text">
        <span class="sel-opt-label">{o.label}</span>
        {o.hint && <span class="sel-opt-hint">{o.hint}</span>}
      </span>
      {o.value === value && <Icon name="check" size={16} stroke={1.5} class="sel-check" />}
    </button>
  );

  return (
    <Popover
      class="sel-pop"
      width="anchor"
      minWidth={280}
      anchorClass={`sel-anchor${cls ? ` ${cls}` : ''}`}
      anchorStyle={style}
      onClose={() => setOpen(false)}
      trigger={(open, isOpen, close) => (
        <button
          ref={btn}
          type="button"
          id={rest.id}
          class="sel"
          title={rest.title}
          aria-label={rest['aria-label']}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={isOpen ? `${uid}-list` : undefined}
          disabled={rest.disabled}
          onClick={() => (isOpen ? close() : openAt(open))}
          onKeyDown={(e: JSX.TargetedKeyboardEvent<HTMLButtonElement>) => {
            if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) (e.preventDefault(), openAt(open, e.key === 'ArrowUp' ? rows.length - 1 : 0));
          }}
        >
          <span class="sel-label ellipsis">{rows[current]?.label ?? ''}</span>
          <Icon name="chevron-down" size={14} stroke={1.5} />
        </button>
      )}
    >
      {(close) => (
        <div
          ref={list}
          id={`${uid}-list`}
          class="sel-list"
          role="listbox"
          tabIndex={-1}
          data-snap
          aria-activedescendant={`${uid}-${cursor}`}
          onKeyDown={(e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), step(1));
            else if (e.key === 'ArrowUp') (e.preventDefault(), step(-1));
            else if (e.key === 'Home') (e.preventDefault(), setCursor(0));
            else if (e.key === 'End') (e.preventDefault(), setCursor(rows.length - 1));
            else if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), pick(rows[cursor].value, close));
            else if (e.key === 'Tab') (e.preventDefault(), close());
          }}
        >
          {items.map((it, k) => (it.option ? row(it.option, it.index!, close) : <div key={`g${k}`} class="sel-group">{it.label}</div>))}
        </div>
      )}
    </Popover>
  );
}

export function Bar({ value, max, over }: { value: number; max: number; over?: boolean }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <span class={`bar${over || (max > 0 && value > max) ? ' is-over' : ''}`}>
      <i style={{ '--w': `${pct}%` } as JSX.CSSProperties} />
    </span>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span class="spin" style={{ width: size, height: size }} />;
}
