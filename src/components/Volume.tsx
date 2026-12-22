'use client';

import { useRef } from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import slider from './PlaybackTime.module.css';

export default function Volume({ value, onChange, className, buttonClass }: {
  value: number; onChange: (volume: number) => void; className: string; buttonClass: string;
}) {
  const before = useRef(1);
  const percent = Math.round(value * 100);
  const Icon = percent === 0 ? VolumeX : percent < 50 ? Volume1 : Volume2;
  const label = percent === 0 ? 'Unmute' : 'Mute';
  return <div className={className}>
    <button className={buttonClass} aria-label={label} title={label} onClick={() => {
      if (value > 0) before.current = value;
      onChange(value > 0 ? 0 : before.current);
    }}><Icon size={18}/></button>
    <input className={slider.range} aria-label="Volume" aria-valuetext={percent + '%'} type="range" min="0" max="100" step="1"
      value={percent} style={{ '--elapsed': percent + '%' } as React.CSSProperties}
      onChange={event => onChange(Number(event.target.value) / 100)}/>
  </div>;
}
