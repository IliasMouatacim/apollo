import { useRef } from 'react';
import { ArrowUpRight, AudioLines, ChevronLeft, ChevronRight, Heart, ListMusic, MonitorSpeaker, Music2, Pause, Play, Plus, Search, Shuffle, Upload } from 'lucide-react';
import Playing from './Playing';
import ui from './MusicHome.module.css';
import { spokenName, trackArt, type Song, type Playlist } from './track-art';

type HomeProps = {
  mix: Song[];
  songs: Song[];
  playlists: Playlist[];
  currentId?: string;
  playing: boolean;
  playingMix: boolean;
  signedIn: boolean;
  loading: boolean;
  error: string | null;
  retry: () => void;
  playMix: (shuffle: boolean) => void;
  onPlay: (track: Song, tracks: Song[]) => void;
  onQueue: (track: Song) => void;
  onLibrary: () => void;
  onPlaylist: (id: string) => void;
  onNewPlaylist: () => void;
  onViewMix: () => void;
  onFavorites: () => void;
  onSignIn: () => void;
  onAdd: () => void;
  onSearch: () => void;
};

function count(size: number) {
  return size + (size === 1 ? ' track' : ' tracks');
}

export default function MusicHome(props: HomeProps) {
  const { mix, songs, playlists, currentId, playing, signedIn, loading, error } = props;
  const shelf = useRef<HTMLDivElement>(null);
  const favorites = songs.filter(song => song.is_liked);
  const mostPlayed = songs.filter(song => song.plays).sort((a,b) => b.plays! - a.plays!);
  const artists = [...new Set(mix.map(track => track.artist).filter(name => name && name !== 'Unknown Artist'))];
  const ready = mix.length > 0;
  const artistsLine = artists.slice(0, 3).join(', ') + (artists.length > 3 ? ' and more' : '');
  function scroll(direction: number) {
    const row = shelf.current;
    if (row) row.scrollBy({left: direction * row.clientWidth * .86});
  }
  return <>
    <section className={ui.hero} aria-label="Featured">
      <div className={ui.motif} aria-hidden="true" />
      <div className={ui.heroText}>
        {ready && !loading && !error && <div className={ui.kicker}><AudioLines size={18}/>Made for you</div>}
        {loading ? <div className={ui.loading} aria-hidden="true"><i className="shimmer"/><i className="shimmer"/><i className="shimmer"/></div> : error ? <>
          <h1>Library offline</h1>
          <button className={ui.primary} onClick={props.retry}>Try again</button>
        </> : ready ? <>
          <h1>Daily Mix</h1>
          <p>{count(mix.length)}{artistsLine && <> · {artistsLine}</>}</p>
          <div className={ui.controls}>
            <button className={ui.primary} onClick={() => props.playMix(false)}>
              {props.playingMix ? <><Pause size={18} fill="currentColor" />Pause</> : <><Play size={18} fill="currentColor" />Play mix</>}
            </button>
            <button onClick={() => props.playMix(true)} aria-label="Shuffle mix" title="Shuffle mix"><Shuffle size={20}/></button>
            <button onClick={props.onViewMix} aria-label="See mix tracks" title="See mix tracks"><ListMusic size={21}/></button>
          </div>
        </> : signedIn && !songs.length ? <>
          <h1 className={ui.welcome}>Start your library</h1>
          <p className={ui.lede}>Search for a song by title or artist, or upload audio files you already have.</p>
          <div className={ui.controls}>
            <button className={ui.primary} onClick={props.onSearch}><Search size={18}/>Find a song</button>
            <button className={ui.secondary} onClick={props.onAdd}><Upload size={18}/>Add files</button>
          </div>
        </> : <>
          <h1 className={ui.welcome}>Your sound.<br/>Your space.</h1>
          <button className={ui.primary} onClick={signedIn ? props.onSearch : props.onSignIn}>
            {signedIn ? <><Search size={18}/>Find a song</> : <>Sign in <ArrowUpRight size={17}/></>}
          </button>
        </>}
      </div>
    </section>
    {loading ? <div role="status" aria-label="Loading your music">
      <div className={ui.heading}><i className={'shimmer ' + ui.headingLoading}/></div>
      <div className={ui.shelf}>{[0,1,2,3,4,5].map(card => <div key={card} className={ui.cardLoading}>
        <i className="shimmer"/><b className="shimmer"/><b className="shimmer"/>
      </div>)}</div>
    </div> : !songs.length ? (
      // Signed-in users with an empty library already have both actions in the hero.
      signedIn ? null : <section>
        <div className={ui.heading}><h2>Get started</h2></div>
        <div className={ui.explore}>
          <button onClick={props.onSearch}>
            <Search/><span><strong>Find a song</strong><small>Search by title or artist and save it to your library.</small></span><ArrowUpRight/>
          </button>
          <button onClick={props.onAdd}>
            <Upload/><span><strong>Add music</strong><small>Upload MP3, FLAC, M4A, WAV or OGG files with their covers.</small></span><ArrowUpRight/>
          </button>
          <button onClick={props.onSignIn}>
            <MonitorSpeaker/><span><strong>Listen anywhere</strong><small>Start on your phone and move playback to your computer.</small></span><ArrowUpRight/>
          </button>
        </div>
      </section>
    ) : <>
      <section aria-label="Recently added">
        <div className={ui.heading}>
          <h2>Recently added</h2>
          <button onClick={props.onLibrary}>See all <ChevronRight size={16}/></button>
          {songs.length > 6 && <div className={ui.arrows}>
            <button onClick={() => scroll(-1)} aria-label="Scroll back"><ChevronLeft size={17}/></button>
            <button onClick={() => scroll(1)} aria-label="Scroll forward"><ChevronRight size={17}/></button>
          </div>}
        </div>
        <div className={ui.shelf} ref={shelf}>
          {songs.slice(0, 12).map(song => {
            const active = song.id === currentId && playing;
            return <button key={song.id} onClick={() => props.onPlay(song, songs)} aria-label={(active ? 'Pause ' : 'Play ') + spokenName(song)} data-active={active} data-current={song.id === currentId}>
              <span className={ui.cover}>
                <img {...trackArt(song)} alt="" loading="lazy" decoding="async" />
                <span>{active ? <Pause size={18} fill="currentColor"/> : <Play size={18} fill="currentColor"/>}</span>
              </span>
              <strong>{song.title}</strong><small>{song.artist}</small>
            </button>;
          })}
        </div>
      </section>
      <div className={ui.columns}>
        {mostPlayed.length > 0 && <section>
          <div className={ui.heading}><h2>On repeat</h2></div>
          {mostPlayed.slice(0,5).map((song,index) => <div key={song.id} className={ui.row} data-current={song.id === currentId}>
            <button onClick={() => props.onPlay(song, mostPlayed)} aria-label={(song.id === currentId && playing ? 'Pause ' : 'Play ') + spokenName(song)}>
              <span className={ui.rank}>{song.id === currentId ? <Playing moving={playing}/> : index + 1}</span>
              <img {...trackArt(song)} alt="" loading="lazy"/>
              <span><strong>{song.title}</strong><small>{song.artist}</small></span>
            </button>
            <button onClick={() => props.onQueue(song)} aria-label={'Queue ' + song.title}><Plus size={18}/></button>
          </div>)}
        </section>}
        <section>
          <div className={ui.heading}><h2>Your playlists</h2>
            <button onClick={props.onNewPlaylist}><Plus size={17}/>New playlist</button>
          </div>
          <div className={ui.collections}>
            <button onClick={props.onFavorites}>
              <span className={ui.heart}><Heart fill="currentColor" size={22}/></span>
              <span><strong>Favorites</strong><small>{count(favorites.length)}</small></span><ChevronRight size={17}/>
            </button>
            {playlists.map(playlist => <button key={playlist.id} onClick={() => props.onPlaylist(playlist.id)}>
              <span className={ui.icon}><Music2 size={21}/></span>
              <span><strong>{playlist.name}</strong><small>{count(playlist.songIds.length)}</small></span><ChevronRight size={17}/>
            </button>)}
          </div>
        </section>
      </div>
    </>}
  </>;
}
