'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Ellipsis, Heart, ListEnd, ListPlus, ListStart, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import Playing from './Playing';
import { spokenName, trackArt, type Song } from './track-art';
import ui from './TrackList.module.css';

type Actions = {
  onPlay: (song: Song) => void;
  onQueue: (song: Song) => void;
  onLike: (id: string) => void;
  onNext: (song: Song) => void;
  onList: (song: Song) => void;
  onEdit: (song: Song) => void;
  onDelete: (song: Song) => void;
};
type RowActions = Actions & { onMenu: (song: Song, button: HTMLButtonElement) => void };

const Row = memo(function Row({ song, index, current, playing, liked, actions }: {
  song: Song; index: number; current: boolean; playing: boolean; liked: boolean; actions: RowActions;
}) {
  const favorite = liked ? 'Remove from favorites' : 'Add to favorites';
  return <div className={ui.track} data-current={current}>
    <button className={ui.play} onClick={() => actions.onPlay(song)} aria-label={(playing ? 'Pause ' : 'Play ') + spokenName(song)}>
      <span className={ui.index}>{current ? <Playing moving={playing}/> : index + 1}</span>
      <span className={ui.art}>
        <img {...trackArt(song)} alt="" loading="lazy" decoding="async"/>
        <span>{playing ? <Pause size={18} fill="currentColor"/> : <Play size={18} fill="currentColor"/>}</span>
      </span>
      <span className={ui.meta}><strong>{song.title}</strong><small>{song.artist}</small></span>
      <span className={ui.album}>{song.album}</span>
    </button>
    <button className={ui.queue} aria-label={'Add ' + song.title + ' to queue'} title="Add to queue" onClick={() => actions.onQueue(song)}><Plus size={19}/></button>
    <button className={ui.like} aria-pressed={liked} aria-label={favorite} title={favorite} onClick={() => actions.onLike(song.id)}>
      <Heart size={18} fill={liked ? 'currentColor' : 'none'}/>
    </button>
    <button aria-haspopup="true" aria-label={'More options for ' + song.title} title="More options"
      onClick={event => actions.onMenu(song, event.currentTarget)}><Ellipsis size={19}/></button>
  </div>;
});

export default function TrackList({ songs, view, currentId, playing, favorites, ...handlers }: Actions & {
  songs: Song[]; view: 'list' | 'grid'; currentId?: string; playing: boolean; favorites: Set<string>;
}) {
  const [menu, setMenu] = useState<Song>();
  const popover = useRef<HTMLDivElement>(null);
  const closed = useRef({ id: '', at: 0 });
  const opener = useRef<{ button?: HTMLButtonElement; top: number }>({ top: 0 });

  function openMenu(song: Song, button: HTMLButtonElement) {
    const panel = popover.current;
    // The press that dismissed this menu should not open it again.
    if (!panel?.showPopover || (closed.current.id === song.id && performance.now() - closed.current.at < 300)) return;
    const box = button.getBoundingClientRect();
    opener.current = { button, top: box.top };
    flushSync(() => setMenu(song));
    panel.style.setProperty('--x', Math.max(12, window.innerWidth - box.right) + 'px');
    panel.showPopover();
    // Below the button when it fits, otherwise above, and never off the top of a short window.
    const height = panel.offsetHeight;
    const below = box.bottom + 4 + height + 8 < window.innerHeight;
    panel.style.setProperty('--top', below ? box.bottom + 4 + 'px' : Math.max(8, box.top - 4 - height) + 'px');
    panel.style.setProperty('--bottom', 'auto');
    panel.querySelector('button')?.focus({ preventScroll: true });
  }

  // Rows are memoized: they always reach the newest handlers without re-rendering.
  const latest = useRef<RowActions>({ ...handlers, onMenu: openMenu });
  latest.current = { ...handlers, onMenu: openMenu };
  const [actions] = useState<RowActions>(() => ({
    onPlay: song => latest.current.onPlay(song),
    onQueue: song => latest.current.onQueue(song),
    onLike: id => latest.current.onLike(id),
    onNext: song => latest.current.onNext(song),
    onList: song => latest.current.onList(song),
    onEdit: song => latest.current.onEdit(song),
    onDelete: song => latest.current.onDelete(song),
    onMenu: (song, button) => latest.current.onMenu(song, button),
  }));

  useEffect(() => {
    const panel = popover.current;
    if (!panel) return;
    const hide = (event: Event) => {
      if (!panel.matches(':popover-open')) return;
      // Only when its row moved: not for scrolling inside the menu, or for a scroll that ended as it opened.
      const { button, top } = opener.current;
      if (event.type === 'scroll' && button?.isConnected && Math.abs(button.getBoundingClientRect().top - top) < 2) return;
      panel.hidePopover();
    };
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);

  function choose(action: (song: Song) => void) {
    popover.current?.hidePopover();
    closed.current.at = -Infinity;
    if (menu) action(menu);
  }
  const menuLiked = !!menu && favorites.has(menu.id);

  return <>
    <div className={ui.tracks} data-view={view}>
      {songs.map((song, index) => <Row key={song.id} song={song} index={index} current={song.id === currentId}
        playing={song.id === currentId && playing} liked={favorites.has(song.id)} actions={actions}/>)}
    </div>
    <div ref={popover} popover="auto" className={ui.menu} role="group" aria-label={menu ? 'Options for ' + menu.title : 'Options'}
      onBeforeToggle={event => { if (event.newState === 'closed' && menu) closed.current = { id: menu.id, at: performance.now() }; }}>
      {menu && <div className={ui.menuTrack}>
        <img {...trackArt(menu)} alt=""/><span><strong>{menu.title}</strong><small>{menu.artist}</small></span>
      </div>}
      <button onClick={() => choose(handlers.onNext)}><ListStart size={18}/>Play next</button>
      <button onClick={() => choose(handlers.onQueue)}><ListEnd size={18}/>Add to queue</button>
      <button onClick={() => choose(handlers.onList)}><ListPlus size={18}/>Add to playlist</button>
      <button onClick={() => choose(song => handlers.onLike(song.id))}>
        <Heart size={18} fill={menuLiked ? 'currentColor' : 'none'}/>{menuLiked ? 'Remove from favorites' : 'Add to favorites'}
      </button>
      <button onClick={() => choose(handlers.onEdit)}><Pencil size={18}/>Edit details</button>
      <button className={ui.danger} onClick={() => choose(handlers.onDelete)}><Trash2 size={18}/>Delete song</button>
    </div>
  </>;
}
