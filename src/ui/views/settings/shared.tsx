// Shared bits of the 自定义中心 sections: the inset-grouped shell (Section, Group, Row, SaveBtn),
// editCustom (persist a Custom change immediately), NumInput (number input with a local text buffer so
// intermediate states don't fight the store) and the id helper. Only the section files import from here.
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Custom } from '../../../core/types';
import { Btn } from '../../chrome/fields';
import { errorMessage, toast } from '../../chrome/Toast';
import { saveCustom, S } from '../../state/store';

export const rand = () => Math.random().toString(36).slice(2, 8);

/** An inset-grouped section: a title row above its white rounded groups, a grey note under them. */
export function Section({ title, sub, actions, note, children }: { title: ComponentChildren; sub?: ComponentChildren; actions?: ComponentChildren; note?: ComponentChildren; children?: ComponentChildren }) {
  return (
    <section class="set-sec">
      <div class="set-head">
        <h3 class="set-title">
          {title}
          {sub ? <span class="set-sub">{sub}</span> : null}
        </h3>
        {actions ? <div class="set-actions">{actions}</div> : null}
      </div>
      {children}
      {note ? <div class="set-note">{note}</div> : null}
    </section>
  );
}

/** One white group; whatever sits directly in it is split by hairlines. */
export function Group({ children, label }: { children?: ComponentChildren; label?: string }) {
  return (
    <div class="set-group" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** A settings row: the label on the left, its control on the right. */
export function Row({ label, children, class: cls }: { label: ComponentChildren; children?: ComponentChildren; class?: string }) {
  return (
    <div class={`set-row${cls ? ` ${cls}` : ''}`}>
      <span class="set-label">{label}</span>
      {children ? <div class="set-ctrl">{children}</div> : null}
    </div>
  );
}

/** 「保存」 as the one primary button of a screen — and only once there is something to save. */
export function SaveBtn({ dirty, disabled, onClick }: { dirty: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <Btn sm kind={dirty ? 'primary' : 'soft'} icon="save" disabled={disabled || !dirty} onClick={onClick}>
      保存
    </Btn>
  );
}

/** Build the next Custom immutably and persist it. */
export function editCustom(fn: (c: Custom) => Custom, done?: () => void) {
  const next = fn(S.custom.value);
  void saveCustom(next)
    .then(() => done?.())
    .catch((e: unknown) => toast(errorMessage(e), 'err'));
}

/** Number input that keeps a local text buffer so intermediate states ('', '12.') don't fight the store. */
export function NumInput({ value, onCommit, step = 1, min, max }: { value: number; onCommit: (n: number) => void; step?: number; min?: number; max?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    const n = Number(text);
    if (!(text.trim() && Number.isFinite(n) && n === value)) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="number"
      class="input"
      value={text}
      step={step}
      min={min}
      max={max}
      onInput={(e) => {
        const v = (e.currentTarget as HTMLInputElement).value;
        setText(v);
        const n = Number(v);
        if (v.trim() !== '' && Number.isFinite(n)) onCommit(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}
