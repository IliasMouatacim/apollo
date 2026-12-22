import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import { defaultDesign, designCache, designs, savedDesign, type Design } from '@/lib/appearance';
import { supabase } from '@/lib/supabase';
import ui from './Appearance.module.css';

// Start with the signed-in session. Recheck on return from another device,
// and discard reads from before a save or an account change.
export function useAppearance(id: string | null, metadata: unknown, ready: boolean) {
  const cached = savedDesign(metadata);
  const [remote, setRemote] = useState<{ id: string; design?: Design }>();
  const [editing, setEditing] = useState<string>();
  const [dismissed, setDismissed] = useState<string>();
  const version = useRef(0);

  useEffect(() => {
    setEditing(undefined);
    setDismissed(undefined);
    setRemote(undefined);
  }, [id]);

  useEffect(() => {
    if (!id) return;
    async function refresh() {
      if (!id || document.hidden) return;
      const request = ++version.current;
      const result = await supabase.auth.getUser().catch(() => null);
      if (request !== version.current) return;
      const user = result?.data.user;
      setRemote(previous => {
        if (user?.id === id) return { id, design: savedDesign(user.user_metadata?.apollo_design) };
        return previous?.id === id ? previous : { id, design: cached };
      });
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      version.current++;
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [id, cached]);

  const checked = remote && remote.id === id;
  const saved = checked ? remote.design : cached;
  const design = saved ?? defaultDesign;
  const firstVisit = !!id && checked && !saved && dismissed !== id;

  useLayoutEffect(() => {
    // Until the session is known, keep what the layout's script painted.
    if (!ready) return;
    document.documentElement.dataset.design = design;
    try {
      if (id) localStorage.setItem(designCache, design);
      else localStorage.removeItem(designCache);
    } catch { /* Storage can be unavailable in private browsing. */ }
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', designs[design].header);
    for (const link of document.querySelectorAll('link[rel="apple-touch-icon"], link[rel="icon"]')) {
      link.setAttribute('href', '/brands/' + design + '.png');
      link.setAttribute('type', 'image/png');
      link.setAttribute('sizes', '512x512');
    }
    document.querySelector('link[rel="manifest"]')?.setAttribute('href', '/manifest/' + design);
  }, [design, id, ready]);

  function close() {
    setEditing(undefined);
    if (id) setDismissed(id);
  }

  return {
    design,
    settings: <button className={ui.setting} onClick={() => id && setEditing(id)}>
      <img alt="" width="40" height="40" src={'/brands/' + design + '.png'}/>
      <span>Appearance<small>{designs[design].name}</small></span><ChevronRight size={19}/>
    </button>,
    chooser: id && (editing === id || firstVisit) ? <Chooser key={id} id={id} saved={saved}
      onboarding={editing !== id} close={close} onSave={choice => {
        version.current++;
        setRemote({ id, design: choice });
        close();
      }} /> : null,
  };
}

function Chooser({ id, saved, onboarding, close, onSave }: {
  id: string; saved?: Design; onboarding: boolean; close: () => void; onSave: (design: Design) => void;
}) {
  const [choice, setChoice] = useState(saved ?? defaultDesign);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function save() {
    if (saving) return;
    if (choice === saved) return close();
    setSaving(true);
    setError(false);
    try {
      const session = await supabase.auth.getSession();
      if (session.data.session?.user.id !== id) throw new Error('Session changed');
      const { data, error } = await supabase.auth.updateUser({ data: { apollo_design: choice } });
      if (error || data.user?.id !== id || data.user.user_metadata?.apollo_design !== choice) {
        throw new Error('Theme was not saved');
      }
      if (dialog.current) onSave(choice);
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className={ui.chooser} aria-labelledby="appearance-heading"
    onCancel={event => { event.preventDefault(); if (!saving) close(); }}
    onKeyDown={event => event.stopPropagation()}>
    <div className={ui.intro}>
      <div className={ui.eyebrow}>Apollo &nbsp;/&nbsp; Appearance</div>
      <h2 id="appearance-heading">{onboarding ? 'Choose your look' : 'Appearance'}</h2>
      <p>{onboarding ? 'You can change this anytime in Settings.' : 'Your choice follows your account across devices.'}</p>
      {!onboarding && <button className={ui.close} aria-label="Close appearance" disabled={saving} onClick={close}><X size={20}/></button>}
    </div>
    <div role="radiogroup" aria-label="Apollo design" className={ui.cards}>
      {(Object.keys(designs) as Design[]).map(key => (
        <label key={key} data-design={key} className={ui.card}>
          <input type="radio" name="design" aria-label={designs[key].name} value={key} checked={choice === key}
            disabled={saving} onChange={() => { setChoice(key); setError(false); }}/>
          <span className={ui.name}>{designs[key].name}</span>
          <img alt="" className={ui.mark} src={'/brands/' + key + '-mark.svg'}/>
          <img alt="" className={ui.type} src={'/brands/' + key + '-type.svg'}/>
          <span className={ui.check}>{choice === key && <Check size={16} strokeWidth={3}/>}</span>
        </label>
      ))}
    </div>
    {error && <p role="alert">Couldn’t save your look. Check your connection and try again.</p>}
    <div className={ui.actions}>
      <button className={ui.confirm} data-design={choice} disabled={saving} onClick={save}>
        {saving ? 'Saving…' : choice === saved ? 'Done' : 'Use ' + designs[choice].name}
      </button>
      {onboarding && <button className={ui.later} disabled={saving} onClick={close}>Choose later</button>}
    </div>
  </dialog>;
}
