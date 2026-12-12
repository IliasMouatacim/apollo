'use client';

import { useEffect, useState, type RefObject } from 'react';
import styles from './PlaybackTime.module.css';

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

// Keep media events local so playback never re-renders the library on each tick.
export default function PlaybackTime({ audio, mode }: {
  audio: RefObject<HTMLAudioElement | null>;
  mode: 'mini' | 'full' | 'desktop';
}) {
  const [time, setTime] = useState({ position: 0, duration: 0 });
  useEffect(() => {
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
  }, [audio]);

  const { position, duration } = time;
  const percent = duration > 0 ? position / duration * 100 : 0;
  if (mode === 'mini') return <div className={styles.mini} aria-hidden="true"><div style={{width: percent + '%'}} /></div>;

  return <div className={styles[mode]}>
    <span>{clock(position)}</span>
    <input aria-label="Seek in track" type="range" min="0" max={duration} step="0.1" value={position}
      aria-valuetext={clock(position) + ' of ' + clock(duration)} disabled={!duration}
      style={{ '--elapsed': percent + '%' } as React.CSSProperties}
      onChange={event => {
        if (!audio.current) return;
        const seconds = Number(event.target.value);
        audio.current.currentTime = seconds;
        setTime({ duration, position: seconds });
      }} />
    <span>{clock(duration)}</span>
  </div>;
}
