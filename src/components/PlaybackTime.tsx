'use client';

import { useEffect, useState, type RefObject } from 'react';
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
  onSeek: (seconds: number) => void;
};

// Keep media events local so playback never re-renders the library on each tick.
export default function PlaybackTime({ audio, mode, remote }: {
  audio: RefObject<HTMLAudioElement | null>;
  mode: 'mini' | 'full' | 'desktop';
  remote?: RemotePlaybackTime;
}) {
  const [time, setTime] = useState({ position: 0, duration: 0 });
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
  }, [remote?.positionSec, remote?.durationSec, remote?.isPlaying, remote?.updatedAt, isRemote]);

  const { position, duration } = time;
  const percent = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  if (mode === 'mini') return <div className={styles.mini} aria-hidden="true"><div style={{ width: percent + '%' }} /></div>;

  return <div className={styles[mode]}>
    <span>{clock(position)}</span>
    <input aria-label="Seek in track" type="range" min="0" max={duration} step="0.1" value={Math.min(position, duration || 0)}
      aria-valuetext={clock(position) + ' of ' + clock(duration)} disabled={!duration}
      style={{ '--elapsed': percent + '%' } as React.CSSProperties}
      onChange={event => {
        const seconds = Number(event.target.value);
        if (remote) {
          setTime({ duration, position: seconds });
          remote.onSeek(seconds);
          return;
        }
        if (!audio.current) return;
        audio.current.currentTime = seconds;
        setTime({ duration, position: seconds });
      }} />
    <span>{clock(duration)}</span>
  </div>;
}
