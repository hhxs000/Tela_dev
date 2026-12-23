// Popover (anchored menu / picker), Modal host and confirm dialog.
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, JSX } from 'preact';
import { Icon } from './icons';

// ---------------------------------------------------------------------------
// Popover
// ---------------------------------------------------------------------------

export function Popover({
  trigger,
  children,
  align = 'left',
  class: cls,
  width,
  minWidth,
  anchorClass,
  anchorStyle,
  onClose,
}: {
  /** render the trigger; call `open` from its onClick, `close` to toggle it shut */
  trigger: (open: () => void, isOpen: boolean, close: () => void) => JSX.Element;
  /** render the floating content; call `close` when done */
  children: (close: () => void) => ComponentChildren;
  align?: 'left' | 'right';
  class?: string;
  /** fixed width in px, or 'anchor' for the trigger's on-screen width */
  width?: number | 'anchor';
  /** with width='anchor': never narrower than this (a zoomed-out trigger would squeeze the content) */
  minWidth?: number;
  /** extra class / style for the inline wrapper around the trigger (useful when it sits in a grid) */
  anchorClass?: string;
  anchorStyle?: JSX.CSSProperties;
  /** called whenever it closes, whichever way — pick, Escape, a click outside */
  onClose?: () => void;
}) {
  const [pos, setPos] = useState<{ x: number; y: number; w?: number; maxH?: number; overModal?: boolean } | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  /** the popover is up — read by the per-frame tracker, which must not resurrect a closed one */
  const alive = useRef(false);
  const close = () => ((alive.current = false), setPos(null));

  const open = () => {
    const el = anchor.current;
    const r = el?.getBoundingClientRect();
    if (!r) return;
    alive.current = true;
    const w = width === 'anchor' ? Math.min(Math.max(r.width, minWidth ?? 0), window.innerWidth - 16) : width;
    setPos({ x: align === 'right' ? r.right : r.left, y: r.bottom + 6, w, overModal: !!el?.closest('.modal') });
  };

  /** a clamped list (first child marked data-snap) ends between rows, not through one */
  const wholeRows = (maxH?: number) => {
    const el = pop.current;
    const rows = el?.firstElementChild;
    if (maxH == null || !el || !rows?.hasAttribute('data-snap')) return maxH;
    const cs = getComputedStyle(el);
    const frame = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.paddingBottom);
    const kids = [...rows.children] as HTMLElement[];
    const cut = kids.findIndex((k) => k.offsetTop + k.offsetHeight > maxH - frame + 0.5);
    // at least two rows; otherwise the raw clamp is the better deal
    return cut >= 2 ? kids[cut].offsetTop + frame : maxH;
  };

  useLayoutEffect(() => {
    if (!pos || !pop.current) return;
    const pr = pop.current.getBoundingClientRect();
    const a = anchor.current?.getBoundingClientRect();
    const edge = window.innerHeight - 8;
    const below = edge - pos.y; // room under the trigger
    const above = (a?.top ?? pr.height) - 14; // …and over it
    const next = { ...pos };
    let maxH: number | undefined;
    // too tall for the room below: go over the trigger only when that side has more room,
    // otherwise stay put and let the list scroll inside
    if (pr.height > below && above > below) {
      next.y = Math.max(8, (a?.top ?? pr.height) - 6 - Math.min(pr.height, above));
      maxH = above;
    } else if (pr.height > below) maxH = below;
    // no clamp needed → keep the maxH it already has (dropping it would re-inflate and loop)
    if (maxH != null) next.maxH = wholeRows(maxH);
    if (next.x + pr.width > window.innerWidth - 8) next.x = Math.max(8, window.innerWidth - pr.width - 8);
    if (next.x !== pos.x || next.y !== pos.y || next.maxH !== pos.maxH) setPos(next);
  }, [pos]);
  useEffect(() => {
    if (wasOpen.current && !pos) onClose?.();
    wasOpen.current = pos !== null;
  }, [pos !== null]);

  // stay glued to the anchor while open: the canvas pans and zooms under it, the panel is resized,
  // content above it grows. Left behind, it floats over unrelated cards. Off the screen or tucked
  // under a bar → closed.
  useEffect(() => {
    if (!pos) return;
    let last = anchor.current?.getBoundingClientRect();
    let raf = 0;
    const tick = () => {
      // closed since this effect ran: its cleanup is still a paint away
      if (!alive.current) return;
      const el = anchor.current;
      const r = el?.getBoundingClientRect();
      if (r) {
        const onTop = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        // a toast passing over the trigger is not "covered"
        const covered = !onTop || (!el!.contains(onTop) && !pop.current?.contains(onTop) && !onTop.closest('.toast'));
        const moved = !last || r.left !== last.left || r.top !== last.top || r.width !== last.width || r.height !== last.height;
        if (!r.width || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) close();
        // it moved: follow first, and judge "covered" next frame against the fresh layout — panning
        // towards the popover makes the trigger overlap its own stale position for this one frame
        else if (moved) open();
        else if (covered) close();
      }
      last = r;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos !== null]);

  useEffect(() => {
    if (!pos) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (pop.current?.contains(t) || anchor.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      // capture: Escape closes this popover only — the modal or menu underneath keeps it
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pos !== null]);

  return (
    <>
      <span ref={anchor} class={`pop-anchor${anchorClass ? ` ${anchorClass}` : ''}`} style={anchorStyle}>
        {trigger(open, pos !== null, close)}
      </span>
      {pos &&
        createPortal(
          <div ref={pop} class={`pop${cls ? ` ${cls}` : ''}${pos.overModal ? ' is-over-modal' : ''}`} style={{ left: pos.x, top: pos.y, width: pos.w, maxHeight: pos.maxH }}>
            {children(close)}
          </div>,
          document.body,
        )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Modal host
// ---------------------------------------------------------------------------

interface ModalSpec {
  id: number;
  title: ComponentChildren;
  size?: 'sm' | 'lg' | 'xl';
  render: (close: () => void) => { body: ComponentChildren; foot?: ComponentChildren };
}

const stack = signal<ModalSpec[]>([]);
let modalSeq = 0;

function removeModal(id: number) {
  stack.value = stack.value.filter((m) => m.id !== id);
}

/** Open a modal; returns a closer. Only the top modal handles Escape. */
export function pushModal(spec: Omit<ModalSpec, 'id'>): () => void {
  const id = ++modalSeq;
  stack.value = [...stack.value, { ...spec, id }];
  return () => removeModal(id);
}

export function ModalHost() {
  return (
    <>
      {stack.value.map((m, i) => {
        const close = () => removeModal(m.id);
        const { body, foot } = m.render(close);
        return (
          <div key={m.id} class="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
            <div class={`modal${m.size === 'xl' ? ' modal-xl' : m.size === 'lg' ? ' modal-lg' : m.size === 'sm' ? ' modal-sm' : ''}`} role="dialog" aria-modal="true">
              <div class="modal-head">
                <h2>{m.title}</h2>
                <button class="icon-btn" onClick={close} title="关闭 (Esc)" aria-label="关闭">
                  <Icon name="x" />
                </button>
              </div>
              <div class="modal-body">{body}</div>
              {foot && <div class="modal-foot">{foot}</div>}
            </div>
          </div>
        );
      })}
      <EscCloser />
    </>
  );
}

function EscCloser() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stack.value.length) removeModal(stack.value[stack.value.length - 1].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}

export function confirmDialog(opts: { title: string; body: ComponentChildren; okLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const settle = (v: boolean, close: () => void) => {
      if (done) return;
      done = true;
      close();
      resolve(v);
    };
    pushModal({
      title: opts.title,
      size: 'sm',
      render: (close) => ({
        body: <div class="confirm-body">{opts.body}</div>,
        foot: (
          <>
            <span class="spacer" />
            <button class="btn btn-ghost" onClick={() => settle(false, close)}>
              {opts.cancelLabel ?? '取消'}
            </button>
            <button class={`btn ${opts.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => settle(true, close)}>
              {opts.okLabel ?? '确定'}
            </button>
          </>
        ),
      }),
    });
  });
}
