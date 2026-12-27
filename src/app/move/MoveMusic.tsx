'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { FileMusic, FolderOpen } from 'lucide-react';
import { apollo } from '@/lib/apollo';
import { shrinkCover } from '@/lib/cover-image';
import { readTags } from '@/lib/id3';
import { md5 } from '@/lib/md5';
import { songByName, type MissingSong } from '@/lib/match-files';
import { audioMimeType } from '@/lib/playback-recovery';
import styles from './move.module.css';

const AT_ONCE = 3;
const TRIES = 4;
const AUDIO = /\.(mp3|m4a|aac|flac|wav|ogg|opus)$/i;

type Pair = { file: File; song: MissingSong };
type Library = { total: number; songs: MissingSong[] };
type Work = { step: 'looking' | 'uploading'; done: number; total: number };
type Result = { restored: number; covers: number; unknown: number; failed: { title: string; reason: string }[] };

const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Every file in what was dropped, folders included. */
async function droppedFiles(transfer: DataTransfer) {
  const entries = [...transfer.items].map(item => item.webkitGetAsEntry?.()).filter(entry => !!entry);
  if (!entries.length) return [...transfer.files];
  const files: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      files.push(await new Promise<File>((done, failed) => (entry as FileSystemFileEntry).file(done, failed)));
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // A folder hands over about a hundred entries at a time.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((done, failed) => reader.readEntries(done, failed));
      if (!some.length) return;
      for (const child of some) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return files;
}

async function send(path: string, file: Blob, type: string) {
  for (let attempt = 1; ; attempt++) {
    const { error } = await apollo.media.upload(path, file, type, 'restore');
    if (!error) return;
    if (attempt === TRIES || error.status === 401 || error.status === 403) throw new Error(error.message);
    await new Promise(done => setTimeout(done, attempt * 2000));
  }
}

export default function MoveMusic() {
  const [account, setAccount] = useState<string | null | undefined>(undefined);
  const [library, setLibrary] = useState<Library | null>(null);
  const [problem, setProblem] = useState('');
  const [work, setWork] = useState<Work | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [similar, setSimilar] = useState<Pair[]>([]);
  const [over, setOver] = useState(false);
  const [folders, setFolders] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  useEffect(() => {
    void apollo.auth.getSession().then(({ data }) => setAccount(data.session?.user.id ?? null));
    // Phones can't choose a folder.
    setFolders('webkitdirectory' in HTMLInputElement.prototype && matchMedia('(pointer: fine)').matches);
    return apollo.auth.onAuthStateChange((_event, session) => setAccount(session?.user.id ?? null));
  }, []);

  const check = useCallback(async () => {
    const { data, error } = await apollo.ask('GET', '/api/move');
    if (error) setProblem(error.message);
    if (data) setLibrary(data);
    return data as Library | null;
  }, []);
  useEffect(() => {
    setLibrary(null);
    setResult(null);
    setSimilar([]);
    setProblem('');
    if (account) void check();
  }, [account, check]);

  // Leaving stops the upload.
  useEffect(() => {
    if (!work) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [work]);

  async function upload(pairs: Pair[], unknown: number) {
    const outcome: Result = { restored: 0, covers: 0, unknown, failed: [] };
    const coversDone = new Set<string>();
    const waiting = [...pairs];
    let done = 0;
    setWork({ step: 'uploading', done, total: pairs.length });
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let pair = waiting.shift(); pair; pair = waiting.shift()) {
        const { file, song } = pair;
        try {
          if (song.needsFile) {
            await send(song.path, file, audioMimeType(file.name, file.type));
            outcome.restored++;
          }
          if (song.cover && !coversDone.has(song.cover)) {
            const { cover } = await readTags(file).catch(() => ({ cover: undefined }));
            if (cover && !coversDone.has(song.cover)) {
              coversDone.add(song.cover);
              const image = await shrinkCover(cover);
              // The song plays without it, and choosing the file again tries again.
              await send(song.cover, image, image.type || 'image/jpeg').then(() => { outcome.covers++; }, () => { coversDone.delete(song.cover!); });
            }
          }
        } catch (error) {
          outcome.failed.push({ title: song.title, reason: (error as Error).message });
        }
        setWork({ step: 'uploading', done: ++done, total: pairs.length });
      }
    }));
    setResult(outcome);
  }

  async function run(action: (songs: MissingSong[]) => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setResult(null);
    setProblem('');
    try {
      // Asked again each time, so songs that already arrived are never sent twice.
      const now = await check();
      if (now) await action(now.songs);
    } catch (error) {
      console.error('Restoring music failed', error);
      setProblem('Something went wrong. Choose your files again to continue where you left off.');
    } finally {
      // Counted again first, so the result and the number left agree.
      await check();
      busy.current = false;
      setWork(null);
    }
  }

  const start = (chosen: Promise<File[]> | File[]) => run(async songs => {
    setWork({ step: 'looking', done: 0, total: 0 });
    setSimilar([]);
    const music = (await chosen).filter(file => AUDIO.test(file.name));
    if (!music.length) { setProblem('No music files were found there.'); return; }
    const exact: Pair[] = [], others: File[] = [];
    const sizes = new Set(songs.map(song => song.size));
    const open = new Set(songs);
    for (const [index, file] of music.entries()) {
      setWork({ step: 'looking', done: index, total: music.length });
      const print = sizes.has(file.size) ? md5(new Uint8Array(await file.arrayBuffer())) : null;
      const matches = print ? [...open].filter(song => song.md5 === print) : [];
      for (const song of matches) { exact.push({ file, song }); open.delete(song); }
      if (!matches.length) others.push(file);
    }
    // The same song saved differently: only offered, never sent unasked.
    const alike: Pair[] = [];
    let unknown = 0;
    for (const file of others) {
      const tags = await readTags(file).catch(() => ({}));
      const song = songByName([...open].filter(item => item.needsFile), file.name, tags);
      if (song) { alike.push({ file, song }); open.delete(song); } else unknown++;
    }
    setSimilar(alike);
    await upload(exact, unknown);
  });

  const left = library?.songs.filter(song => song.needsFile) ?? [];
  const covers = new Set(library?.songs.flatMap(song => (song.cover ? [song.cover] : []))).size;
  const percent = work?.total ? Math.round(work.done / work.total * 100) : 0;

  let body;
  if (account === null) {
    body = <><p>Sign in to Apollo first, then come back to this page.</p>
      <div className={styles.actions}><Link className="btn-neon" href="/">Open Apollo</Link></div></>;
  } else if (!library) {
    body = problem ? <><p role="alert">{problem}</p>
      <div className={styles.actions}><button className="btn-neon" onClick={() => { setProblem(''); void check(); }}>Try again</button></div></>
      : <p role="status">Checking your songs…</p>;
  } else {
    body = <>
      <p className={styles.lead}>{left.length ? `${count(left.length, 'song')} of ${library.total.toLocaleString()} still ${left.length === 1 ? 'needs its' : 'need their'} music file.`
        : covers ? 'Every song has its music file.' : 'Every song is back. You’re done.'}
        {!!covers && ` ${count(covers, 'album cover')} ${covers === 1 ? 'is' : 'are'} missing too.`}</p>

      {work ? <section className={styles.panel}>
        <strong role="status">{work.step === 'looking' ? 'Finding your songs…' : `Uploading ${work.done} of ${work.total}`}</strong>
        <div className={styles.bar} role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div style={{ width: percent + '%' }}/>
        </div>
        <p>Keep this page open and your device awake. If it stops, choose the same files again and it continues.</p>
      </section> : (!!left.length || !!covers) && <section className={styles.drop} data-over={over || undefined}
        onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(event: DragEvent) => { event.preventDefault(); setOver(false); void start(droppedFiles(event.dataTransfer)); }}>
        <FileMusic size={34} aria-hidden="true"/>
        <strong>{folders ? 'Drop your music folder here' : 'Choose your music files'}</strong>
        <p>Choose everything you have. Apollo finds the songs it needs, whatever the files are called, and uploads only those.</p>
        <div className={styles.actions}>
          {folders && <button className="btn-neon" onClick={() => folder.current?.click()}><FolderOpen size={18} aria-hidden="true"/>Choose folder</button>}
          <button className={folders ? 'btn-cyber-outline' : 'btn-neon'} onClick={() => files.current?.click()}>Choose files</button>
        </div>
      </section>}
      <input ref={files} type="file" hidden multiple accept="audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg,.opus" aria-label="Music files"
        onChange={event => { const chosen = [...event.target.files ?? []]; event.target.value = ''; if (chosen.length) void start(chosen); }}/>
      <input ref={input => { folder.current = input; if (input) input.webkitdirectory = true; }} type="file" hidden multiple aria-label="Music folder"
        onChange={event => { const chosen = [...event.target.files ?? []]; event.target.value = ''; if (chosen.length) void start(chosen); }}/>

      {problem && <p className={styles.problem} role="alert">{problem}</p>}

      {!work && result && <section className={styles.panel} role="status">
        <strong>{result.restored ? `${count(result.restored, 'song')} restored` : 'No new songs were uploaded'}</strong>
        {!!result.covers && <p>{count(result.covers, 'cover')} came back with {result.covers === 1 ? 'it' : 'them'}.</p>}
        {!!result.unknown && <p>{count(result.unknown, 'other file')} {result.unknown === 1 ? 'isn’t a song' : 'aren’t songs'} Apollo is missing, so {result.unknown === 1 ? 'it was' : 'they were'} left out.</p>}
        {!!result.failed.length && <p>{count(result.failed.length, 'song')} couldn’t be uploaded ({result.failed[0].reason}) Choose the same files again to retry.</p>}
      </section>}

      {!work && !!similar.length && <section className={styles.panel}>
        <strong>{count(similar.length, 'file')} {similar.length === 1 ? 'looks' : 'look'} right, but {similar.length === 1 ? 'isn’t an exact copy' : 'aren’t exact copies'}</strong>
        <p>The name fits, but the file was changed or is another version. Check the list before using {similar.length === 1 ? 'it' : 'them'}.</p>
        <ul className={styles.list}>{similar.map(({ file, song }) => <li key={song.id}><strong>{song.title}</strong><span>{file.name}</span></li>)}</ul>
        <div className={styles.actions}>
          <button className="btn-neon" onClick={() => { const pairs = similar; setSimilar([]); void run(async songs => {
            const needed = new Set(songs.filter(song => song.needsFile).map(song => song.id));
            await upload(pairs.filter(pair => needed.has(pair.song.id)), 0);
          }); }}>Use {similar.length === 1 ? 'it' : 'them'}</button>
          <button className="btn-cyber-outline" onClick={() => setSimilar([])}>Leave out</button>
        </div>
      </section>}

      {!work && !!left.length && <details className={styles.missing}>
        <summary>See the {count(left.length, 'missing song')}</summary>
        <ul className={styles.list}>{left.map(song => <li key={song.id}><strong>{song.title}</strong><span>{song.artist}</span></li>)}</ul>
      </details>}
      {!work && <Link className="btn-cyber-outline" href="/">Open Apollo</Link>}
    </>;
  }

  return <div className={styles.scroll}><div className={styles.page}>
    <h1>Restore your music</h1>
    {account === undefined ? <p role="status">Checking your songs…</p> : body}
  </div></div>;
}
