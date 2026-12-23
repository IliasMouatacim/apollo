'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { interpolatePosition } from '@/lib/device-connect';
import styles from './PlaybackTime.module.css';

function clock(seconds: number) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return Math.floor(safe / 60) + ':' + String(Math.floor(safe % 60)).padStart(2, '0');
}

export type RemotePlaybackTime = {
  positionSec: number;
  durationSec: number;
  isPlaying: boolean;
  updatedAt: number;
  isBuffering?: boolean;
  onSeek: (seconds: number) => void;
};

// Keep media events local so playback never re-renders the library on each tick.
export default function PlaybackTime({ audio, mode, remote }: {
  audio: RefObject<HTMLAudioElement | null>;
  mode: 'mini' | 'full' | 'desktop';
  remote?: RemotePlaybackTime;
}) {
  const [time, setTime] = useState({ position: 0, duration: 0 });
  // While dragging, only the slider moves. The track jumps once, on release.
  const [scrub, setScrub] = useState<number | null>(null);
  const dragging = useRef(false);
  const isRemote = Boolean(remote);

  useEffect(() => {
    if (isRemote) return;
    const player = audio.current;
    if (!player) return;
    function update() {
      if (!player || document.hidden) return;
      const duration = Number.isFinite(player.duration) ? player.duration : 0;
      setTime({ duration, position: Math.min(player.currentTime, duration) });
    }
    const events = ['timeupdate', 'durationchange', 'emptied', 'seeked'];
    update();
    events.forEach(event => player.addEventListener(event, update));
    document.addEventListener('visibilitychange', update);
    return () => {
      events.forEach(event => player.removeEventListener(event, update));
      document.removeEventListener('visibilitychange', update);
    };
  }, [audio, isRemote]);

  useEffect(() => {
    if (!remote) return;
    const syncRemote = () => {
      if (document.hidden) return;
      const duration = Number.isFinite(remote.durationSec) && remote.durationSec > 0 ? remote.durationSec : 0;
      setTime({ duration, position: interpolatePosition(remote) });
    };
    syncRemote();
    document.addEventListener('visibilitychange', syncRemote);
    if (!remote.isPlaying) {
      return () => document.removeEventListener('visibilitychange', syncRemote);
    }
    const timer = setInterval(syncRemote, 250);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', syncRemote);
    };
  }, [remote?.positionSec, remote?.durationSec, remote?.isPlaying, remote?.updatedAt, remote?.isBuffering, isRemote]);

  function seek(seconds: number) {
    if (remote) remote.onSeek(seconds);
    else if (audio.current) audio.current.currentTime = seconds;
    else return;
    setTime(current => ({ ...current, position: seconds }));
  }
  function release() {
    if (!dragging.current) return;
    dragging.current = false;
    if (scrub !== null) seek(scrub);
    setScrub(null);
  }

  /** The arrow keys skip as far as they do in the rest of Apollo, counted from where the music really is. */
  function step(event: React.KeyboardEvent) {
    const by = { ArrowRight: 10, ArrowUp: 10, ArrowLeft: -10, ArrowDown: -10, PageUp: 30, PageDown: -30 }[event.key];
    if (!by || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const from = remote ? interpolatePosition(remote) : audio.current?.currentTime ?? time.position;
    seek(Math.max(0, Math.min(time.duration, from + by)));
  }

  const { duration } = time;
  const position = Math.min(scrub ?? time.position, duration || 0);
  const percent = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  if (mode === 'mini') return <div className={styles.mini} aria-hidden="true"><div style={{ transform: `scaleX(${percent / 100})` }} /></div>;

  return <div className={styles[mode]}>
    <span>{clock(position)}</span>
    <input className={styles.range} aria-label="Seek in track" type="range" min="0" max={duration} step="0.1" value={position}
      aria-valuetext={clock(position) + ' of ' + clock(duration)} disabled={!duration}
      style={{ '--elapsed': percent + '%' } as React.CSSProperties}
      onPointerDown={() => { dragging.current = true; }} onPointerUp={release} onPointerCancel={release} onBlur={release} onKeyDown={step}
      onChange={event => {
        const seconds = Number(event.target.value);
        if (dragging.current) setScrub(seconds);
        else seek(seconds);
      }} />
    <span>{clock(duration)}</span>
  </div>;
}
