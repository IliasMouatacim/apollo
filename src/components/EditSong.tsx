'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Image as ImageIcon, X } from 'lucide-react';
import { cover, trackArt, type Song } from './track-art';
import styles from '@/app/page.module.css';

/** `cover`: a new image, null to remove the current one, or undefined to keep it. */
export type SongDetails = { title: string; artist: string; album: string | null; year: number | null; cover?: File | null };

export default function EditSong({ song, onClose, onSave }: {
  song: Song; onClose: () => void; onSave: (details: SongDetails) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [image, setImage] = useState<{ file: File; url: string } | null>();
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    if (!text('title')) {
      setError('Give the song a title.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        title: text('title'), artist: text('artist') || 'Unknown Artist', album: text('album') || null,
        year: Number(text('year')) || null, cover: image === undefined ? undefined : image?.file ?? null,
      });
    } catch (problem) {
      console.error('Song could not be saved', problem);
      setError('Couldn’t save these changes. Check your connection and try again.');
      setSaving(false);
    }
  }

  const art = image ? { src: image.url } : image === null ? trackArt({ ...song, cover_url: null }) : trackArt(song);
  return <>
    <div className={styles.head}>
      <h2>Edit song</h2>
      <button className={styles.close} aria-label="Close dialog" disabled={saving} onClick={onClose}><X size={20}/></button>
    </div>
    <form className={styles.form} onSubmit={save}>
      <div className={styles.editCover}>
        <img {...art} alt=""/>
        <div>
          <input ref={picker} type="file" accept="image/*" hidden onChange={event => {
            const file = event.target.files?.[0];
            if (file) setImage({ file, url: URL.createObjectURL(file) });
          }}/>
          <button type="button" className="btn-cyber-outline" disabled={saving} onClick={() => picker.current?.click()}>
            <ImageIcon size={17}/>{song.cover_url || image ? 'Change cover' : 'Add a cover'}
          </button>
          {(image || (image === undefined && song.cover_url && cover(song) === song.cover_url)) &&
            <button type="button" className={styles.textButton} disabled={saving} onClick={() => setImage(null)}>Remove cover</button>}
        </div>
      </div>
      <label className={styles.field}>Title
        <input name="title" className="input-cyber" required maxLength={250} defaultValue={song.title}/>
      </label>
      <label className={styles.field}>Artist
        <input name="artist" className="input-cyber" maxLength={150} defaultValue={song.artist === 'Unknown Artist' ? '' : song.artist}/>
      </label>
      <div className={styles.pair}>
        <label className={styles.field}>Album
          <input name="album" className="input-cyber" maxLength={250} defaultValue={song.album ?? ''}/>
        </label>
        <label className={styles.field}>Year
          <input name="year" type="number" inputMode="numeric" min={1000} max={2999} className="input-cyber" defaultValue={song.year ?? ''}/>
        </label>
      </div>
      {error && <div className={styles.message} role="alert">{error}</div>}
      <button type="submit" className={`btn-neon ${styles.btnWide}`} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
    </form>
  </>;
}
