'use client';

import { useEffect, useRef } from 'react';
import ui from './Toast.module.css';

export type Notice = { text: string; id: number };

// A popover sits in the top layer, so a message stays visible above an open dialog.
export default function Toast({ notice, raised }: { notice: Notice | null; raised: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef('');
  if (notice) last.current = notice.text;

  useEffect(() => {
    const toast = ref.current;
    if (!toast?.showPopover) return;
    if (toast.matches(':popover-open')) toast.hidePopover();
    if (notice) toast.showPopover();
  }, [notice]);

  return <div ref={ref} popover="manual" role="status" className={ui.toast} data-raised={raised}>{last.current}</div>;
}
