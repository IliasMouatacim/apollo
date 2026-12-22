'use client';

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import ui from './Sheet.module.css';

type Props = {
  open: boolean;
  onClose: () => void;
  label: string;
  /** modal: centered, a bottom sheet on phones. drawer: from the right, a bottom sheet on phones. full: whole screen. */
  variant?: 'modal' | 'drawer' | 'full';
  className?: string;
  /** Close by clicking outside or dragging down. Escape always asks to close. */
  dismissable?: boolean;
  children: ReactNode;
};

const EXIT_MS = 340;

// One dialog for every overlay. The browser traps focus and returns it on
// close, and the last content stays mounted while the exit transition plays.
export default function Sheet({ open, onClose, label, variant = 'modal', className = '', dismissable = true, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const kept = useRef<ReactNode>(null);
  const drag = useRef<{ y: number; at: number; moved: number } | null>(null);
  const [mounted, setMounted] = useState(open);
  if (open) kept.current = children;

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => {
      kept.current = null;
      setMounted(false);
    }, EXIT_MS);
    return () => clearTimeout(timer);
  }, [open]);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open, mounted]);

  if (!open && !mounted) return null;

  function startDrag(event: PointerEvent<HTMLDialogElement>) {
    const target = event.target as HTMLElement;
    if (!dismissable || event.pointerType === 'mouse' || !target.closest('[data-sheet-drag]') || target.closest('button')) return;
    if (!window.matchMedia('(max-width: 768px)').matches || event.currentTarget.scrollTop > 0) return;
    drag.current = { y: event.clientY, at: event.timeStamp, moved: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event: PointerEvent<HTMLDialogElement>) {
    if (!drag.current) return;
    drag.current.moved = Math.max(0, event.clientY - drag.current.y);
    event.currentTarget.style.transition = 'none';
    event.currentTarget.style.transform = `translateY(${drag.current.moved}px)`;
  }
  function endDrag(event: PointerEvent<HTMLDialogElement>) {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    const { style } = event.currentTarget;
    style.transition = '';
    style.transform = '';
    const speed = current.moved / Math.max(1, event.timeStamp - current.at);
    if (event.type === 'pointerup' && (current.moved > 130 || (current.moved > 40 && speed > .55))) onClose();
  }

  return <dialog ref={ref} aria-label={label} className={`${ui.sheet} ${ui[variant]} ${className}`}
    // A file input's own cancel event bubbles here; only the dialog's counts.
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      onClose();
    }}
    onClose={event => { if (open && event.target === event.currentTarget) onClose(); }}
    onClick={event => {
      if (!dismissable || event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
    }}
    onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
    {open ? children : kept.current}
  </dialog>;
}
