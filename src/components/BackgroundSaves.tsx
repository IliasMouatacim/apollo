'use client';

import { useEffect, useRef, useState } from 'react';
import { CloudUpload, CircleAlert, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { inLibrary, saveLifetime, saveProgress } from '@/lib/background-save';
import type { Recording } from '@/lib/song-search';
import styles from './SongSearch.module.css';

type Job = {
  owner: string; id: string; title: string; sent: number;
  phase: 'sending' | 'checking' | 'saving' | 'failed';
  progress?: number;
  stage?: string;
  error?: string;
};
type Provider = { useApify: true; apifyRunId?: string } | { youtKey: string } | undefined;
const prefix = (owner: string) => 'apollo_save_' + owner + '_';
const key = (job: Job) => prefix(job.owner) + job.id;

function jobPercent(job: Job) {
  return Math.max(1, Math.min(99, Math.round(job.progress ?? 5)));
}

export function saveMessage(job: Job) {
  if (job.error) return job.error;
  if (job.phase === 'sending') return `Starting save… (${jobPercent(job)}%)`;
  if (job.phase === 'checking') return job.stage ? `${job.stage} (${jobPercent(job)}%)` : 'Checking save…';
  return `${job.stage || 'Saving in the background…'} (${jobPercent(job)}%)`;
}

const unconfirmed = 'Save not confirmed. Check your library and provider usage before retrying.';

// Remember only a receipt. A refresh checks the original save and never
// resubmits a conversion or stores the provider key or account token.
function restore(owner: string) {
  const jobs: Job[] = [];
  try {
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(prefix(owner))) continue;
      const job = JSON.parse(localStorage.getItem(name) || 'null');
      if (job?.owner !== owner || !/^[\w-]{11}$/.test(job.id) || typeof job.title !== 'string' ||
          !Number.isFinite(job.sent) || name !== key(job)) continue;
      jobs.push({ ...job, phase: 'checking' });
    }
  } catch { /* Storage can be unavailable in private browsing. */ }
  return jobs;
}

export function useBackgroundSaves(owner: string | null, onSaved: () => void) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const complete = useRef(onSaved);
  const account = useRef(owner);
  useEffect(() => { complete.current = onSaved; });
  useEffect(() => {
    account.current = owner;
    setJobs(owner ? restore(owner) : []);
    if (!owner) return;
    function sync(event: StorageEvent) {
      if (!owner || !event.key?.startsWith(prefix(owner))) return;
      setJobs(restore(owner));
      const id = event.key.slice(prefix(owner).length);
      if (!event.newValue && /^[\w-]{11}$/.test(id)) {
        const previous = owner;
        void inLibrary(supabase, previous, id).then(saved => {
          if (saved && account.current === previous) complete.current();
        }).catch(() => {});
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [owner]);

  function update(job: Job, phase?: Job['phase'], error?: string, progress?: number, stage?: string) {
    if (account.current !== job.owner) return;
    try {
      if (!phase || phase === 'failed') localStorage.removeItem(key(job));
      else if (phase === 'sending') {
        const { owner, id, title, sent } = job;
        localStorage.setItem(key(job), JSON.stringify({ owner, id, title, sent }));
      }
    } catch { /* The server can finish even without a local receipt. */ }
    setJobs(previous => {
      const existing = previous.find(item => item.id === job.id);
      if (!phase) return previous.filter(item => item.id !== job.id);
      const nextProgress = progress !== undefined
        ? Math.max(existing?.progress ?? 0, progress)
        : existing?.progress ?? job.progress;
      const nextStage = stage ?? existing?.stage ?? job.stage;
      if (
        existing &&
        existing.phase === phase &&
        existing.error === error &&
        existing.progress === nextProgress &&
        existing.stage === nextStage
      ) {
        return previous;
      }
      const remaining = previous.filter(item => item.id !== job.id);
      return [...remaining, { ...job, phase, error, progress: nextProgress, stage: nextStage }];
    });
  }

  useEffect(() => {
    const active = jobs.filter(j => j.owner === owner && (j.phase === 'checking' || j.phase === 'saving'));
    if (!active.length) return;
    let stopped = false;
    let working = false;
    async function check() {
      if (stopped || working || document.hidden) return;
      working = true;
      await Promise.all(active.map(async job => {
        try {
          const state = await saveProgress(supabase, job.owner, job.id);
          if (stopped) return;
          const elapsed = Date.now() - job.sent;
          if (!state || state.error || elapsed > saveLifetime) {
            const saved = await inLibrary(supabase, job.owner, job.id);
            if (stopped) return;
            if (saved) {
              update(job);
              complete.current();
            } else if (state?.error || elapsed > saveLifetime || (!state && job.phase === 'checking' && elapsed > 45000)) {
              update(job, 'failed', state?.error || unconfirmed);
            }
          } else {
            update(job, 'saving', undefined, state.progress, state.stage);
          }
        } catch {
          if (!stopped && navigator.onLine && Date.now() - job.sent > saveLifetime) {
            update(job, 'failed', unconfirmed);
          }
        }
      }));
      working = false;
    }
    if (active.some(job => job.phase === 'checking')) void check();
    const timer = window.setInterval(check, 2500);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('online', check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('online', check);
    };
  }, [owner, jobs]);

  async function save(track: Recording, provider: Provider) {
    if (!owner || jobs.some(job => job.id === track.id && job.phase !== 'failed')) return;
    const job: Job = {
      owner, id: track.id, title: track.title, sent: Date.now(),
      phase: 'sending', progress: 5, stage: 'Starting save…',
    };
    update(job, 'sending', undefined, 5, 'Starting save…');
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (session?.user.id === owner && session.expires_at && session.expires_at * 1000 < Date.now() + saveLifetime) {
        session = (await supabase.auth.refreshSession()).data.session;
      }
      if (!session || session.user.id !== owner) {
        update(job, 'failed', 'Sign in again to save this recording.');
        return;
      }
      const response = await fetch('/api/youtube', {
        method: 'POST', keepalive: true, redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
        body: JSON.stringify({ save: track, owner, ...provider }),
      });
      const result = await response.json();
      if (account.current !== owner) return;
      if (response.ok && result.status === 'saved') {
        update(job);
        complete.current();
      } else if (response.status === 202 && result.status === 'saving') {
        update(job, 'saving', undefined, 10, 'Converting audio…');
      } else {
        update(job, 'failed', result.error || unconfirmed);
      }
    } catch {
      // The response may have been lost after the server accepted the save.
      update(job, 'checking');
    }
  }

  const current = jobs.filter(job => job.owner === owner);
  return {
    save,
    jobs: current,
    banner: (exclude: Recording[] = []) => current.filter(job => !exclude.some(track => track.id === job.id)).map(job => {
      const pct = jobPercent(job);
      return <div key={job.id} className={styles.save} role={job.error ? 'alert' : 'status'}>
        {job.error ? <CircleAlert size={20}/> : <CloudUpload size={20}/>}
        <div>
          <div className={styles.saveHead}>
            <strong>{job.title}</strong>
            {!job.error && <span className={styles.savePercent}>{pct}%</span>}
          </div>
          {job.error ? job.error : (
            <>
              <span>{job.stage || 'Saving in the background.'} You can close Apollo.</span>
              <div
                className={styles.saveBar}
                role="progressbar"
                aria-label={`Saving ${job.title}`}
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className={styles.saveFill} style={{ width: `${pct}%` }} />
              </div>
            </>
          )}
        </div>
        {job.error && <button aria-label="Dismiss save error" onClick={() => update(job)}><X size={18}/></button>}
      </div>;
    }),
  };
}
