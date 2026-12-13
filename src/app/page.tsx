"use client";

import { flushSync } from "react-dom";
import { useEffect, useState, useRef, useMemo } from "react";
import {
  House, Pencil, Play, Pause, SkipBack, SkipForward, Volume2, Upload, Music,
  Plus, X, ChevronDown, Image as ImageIcon, Search, Sparkles,
  Radio, Heart, List, Grid, ArrowDownUp, Library, AudioLines, Check,
  RotateCcw, RotateCw, Shuffle, Repeat, Repeat1, ListMusic,
  ArrowUp, ArrowDown, Trash2, User as UserIcon, LogOut,
} from "lucide-react";
import PlaybackTime from '@/components/PlaybackTime';
import { resolveMedia } from '@/lib/private-media';
import { deleteSong, removeUnusedSongMedia } from '@/lib/delete-song';
import { useBackgroundSaves } from '@/components/BackgroundSaves';
import SongSearch from '@/components/SongSearch';
import { apifyConnection } from '@/lib/apify-connection';
import { matchesSong } from '@/lib/song-search';
import YouTubeImport from "@/components/YouTubeImport";
import { supabase } from "@/lib/supabase";
import { extractAudioMetadata } from "@/lib/id3";
import styles from "./page.module.css";

import { useAppearance } from '@/components/Appearance';
import MusicHome from '@/components/MusicHome';
import { cover, trackArt, type Song, type Playlist } from '@/components/track-art';
import { dailyMix } from '@/lib/daily-mix';
import ui from './Shell.module.css';

const filters = {
  Unplayed: (s: Song) => !s.plays,
  Played: (s: Song) => !!s.plays,
  YouTube: (s: Song) => s.cover_url?.startsWith('https://i.ytimg.com/') ?? false,
  Chill: (s: Song) => /chill|ambient|lo[ -]?fi/i.test([s.genre, s.album, s.title].join(' ')),
  Synthwave: (s: Song) => /synth|cyber/i.test([s.genre, s.album, s.title].join(' ')),
  Unreleased: (s: Song) => /unreleased|vault/i.test([s.album, s.title].join(' ')),
};

function ensurePlaybackAudioSession(): void {
  if (typeof navigator === 'undefined') return;
  try {
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (audioSession && audioSession.type !== 'playback') {
      audioSession.type = 'playback';
    }
  } catch {
    // Ignore browsers that do not support or restrict AudioSession.
  }
}

function safeSetActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Ignore unsupported MediaSession actions on this platform.
  }
}

type Tab = 'home' | 'my-library' | 'favorites' | 'mix';
export default function Home() {
  const [apifyAccount, setApifyAccount] = useState<{ id: string; connected: boolean; error?: string }>();
  const [youtKey, setYoutKey] = useState('');
  const [songs, setSongs] = useState<Song[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>('home');
  const [searchOpen, setSearchOpen] = useState(false);
  const [day, setDay] = useState('');
  const [mixOrder, setMixOrder] = useState(false);
  useEffect(() => {
    const refresh = () => setDay(new Date().toDateString());
    refresh();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [likedSongIds, setLikedSongIds] = useState<string[]>([]);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'track'>('off');
  const [isMobilePlayerExpanded, setIsMobilePlayerExpanded] = useState(false);

  // Supabase is the only source of truth for authentication.
  const [user, setUser] = useState<any | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'forgot' | 'recovery'>('signin');
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authUsername, setAuthUsername] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  
  // Realtime Listening Party State
  const [isPartyMode, setIsPartyMode] = useState(false);
  const partyChannelRef = useRef<any>(null);

  // Dynamic Search, Sort & Filtering State
  const [loadedLibrary, setLoadedLibrary] = useState<string>();
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'title' | 'artist' | 'plays'>('newest');
  const [vibeFilter, setVibeFilter] = useState<'all' | keyof typeof filters>('all');
  
  // Next up State
  const [queue, setQueue] = useState<Song[]>([]);
  const [isQueueOpen, setIsQueueOpen] = useState(false);

  // Custom Playlists State
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [editingList, setEditingList] = useState<Playlist>();
  const [selection, setSelection] = useState<string[]>([]);
  const [playlistQuery, setPlaylistQuery] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const prevSongRef = useRef<() => void>(() => {});
  const nextSongRef = useRef<() => void>(() => {});
  const lastPositionSyncRef = useRef<number>(0);

  const libraryVersion = useRef(0);
  const accountRef = useRef<string | null>(null);
  const deletedSongs = useRef(new Set<string>());
  const [songToDelete, setSongToDelete] = useState<Song | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const [limit, setLimit] = useState(40);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [playOrder, setPlayOrder] = useState<string[]>([]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [isDraggingOverPage, setIsDraggingOverPage] = useState(false);

  const userId = user?.id ?? null;
  const appearance = useAppearance(userId, user?.user_metadata?.apollo_design);
  const activeApifyAccount = userId && apifyAccount?.id === userId ? apifyAccount : undefined;
  const apifyConnected = activeApifyAccount?.connected === true;

  const syncUser = (nextUser: any | null) => {
    accountRef.current = nextUser?.id ?? null;
    setUser((prev: any) => {
      if (prev?.id === nextUser?.id && prev?.email === nextUser?.email &&
          prev?.user_metadata?.apollo_design === nextUser?.user_metadata?.apollo_design) {
        return prev;
      }
      return nextUser;
    });
  };

  useEffect(() => {
    ensurePlaybackAudioSession();
  }, []);

  useEffect(() => {
    const ios = window.navigator as Navigator & { standalone?: boolean };
    const installed = ios.standalone || window.matchMedia('(display-mode: standalone)').matches;
    if (!installed || !/\biPhone\b/.test(ios.userAgent)) return;

    function updateBottomInset() {
      const header = headerRef.current;
      const bottomBar = bottomBarRef.current;
      if (!header || !bottomBar) return;

      // WebKit can reserve the status bar's height below a legacy installed
      // app while still reporting a bottom safe area inside that viewport.
      // https://bugs.webkit.org/show_bug.cgi?id=313800
      const { width, height } = window.screen;
      const outsideViewport = height - window.innerHeight;
      const statusBarInset = parseFloat(window.getComputedStyle(header).paddingTop);
      const fullWidthPortrait = width < height && Math.abs(width - window.innerWidth) <= 1;
      const matchesStatusBar = statusBarInset >= 20 && outsideViewport > 0 &&
        Math.abs(outsideViewport - statusBarInset) <= 8;
      if (fullWidthPortrait && matchesStatusBar) {
        bottomBar.style.setProperty('--reserved-screen-space', outsideViewport + 'px');
      } else {
        bottomBar.style.removeProperty('--reserved-screen-space');
      }
    }

    updateBottomInset();
    window.addEventListener('resize', updateBottomInset);
    window.addEventListener('pageshow', updateBottomInset);
    return () => {
      window.removeEventListener('resize', updateBottomInset);
      window.removeEventListener('pageshow', updateBottomInset);
    };
  }, []);

  // Restore only a real Supabase session. Signed-out visitors remain signed out.
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      syncUser(data.session?.user ?? null);
      setAuthReady(true);
    }).catch(() => {
      setAuthReady(true);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        syncUser(session?.user ?? null);
        setAuthMode('recovery');
        setAuthPassword('');
        setAuthError(null);
        setIsAuthModalOpen(true);
      } else if (event === 'SIGNED_OUT') {
        syncUser(null);
      } else if (session?.user) {
        syncUser(session.user);
      }
      setAuthReady(true);
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authReady) return;
    setYoutKey('');
    deletedSongs.current.clear();
    setSongToDelete(null);
    setDeleting(false);
    setDeleteError('');
    if (audioRef.current?.hasAttribute('src')) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    setLoadedLibrary(undefined);
    setLibraryError(null);
    setSongs([]);
    setLikedSongIds([]);
    setCurrentSong(null);
    setQueue([]);
    setPlayOrder([]);
    setActivePlaylistId(null);
    setIsPartyMode(false);
    setIsModalOpen(false);
    setDroppedFiles([]);
    setVibeFilter('all');
    setSearchQuery('');
    setActiveTab('home');
    setSearchOpen(false);
    setMixOrder(false);
    setIsPlaylistModalOpen(false);
    setIsMobilePlayerExpanded(false);
    if (userId) fetchSongs(userId);
    return () => { libraryVersion.current++; };
  }, [userId, authReady]);

  useEffect(() => {
    if (!userId) {
      setApifyAccount(undefined);
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    apifyConnection(userId, 'GET', undefined, signal).then(connected => {
      if (!controller.signal.aborted) setApifyAccount({ id: userId, connected });
    }).catch(() => {
      if (!controller.signal.aborted) setApifyAccount({
        id: userId, connected: false, error: 'Apollo couldn’t check your saved Apify connection. Refresh to retry.',
      });
    });
    return () => controller.abort();
  }, [userId]);

  async function updateApifyConnection(id: string, token?: string) {
    const connected = await apifyConnection(id, token ? 'PUT' : 'DELETE', token, AbortSignal.timeout(12000));
    setApifyAccount(current => current?.id === id ? { id, connected } : current);
    if (connected) setYoutKey('');
  }

  const requireAccount = (action: () => void) => {
    if (!user) {
      setAuthMode('signup');
      setAuthError('Create an account or sign in to add and access your private music.');
      setIsAuthModalOpen(true);
      return;
    }
    action();
  };

  const openUpload = () => requireAccount(() => setIsModalOpen(true));

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: authEmail.trim(),
        password: authPassword,
      });
      
      if (error) throw error;

      if (data?.user) {
        syncUser(data.user);
        setIsAuthModalOpen(false);
      }
    } catch (err: any) {
      setAuthError(err?.message || "Failed to sign in.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: authEmail.trim(),
        password: authPassword,
        options: {
          emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : 'https://apollo-sepia.vercel.app',
          data: {
            username: authUsername || authEmail.trim().split('@')[0],
          },
        },
      });
      if (error) throw error;
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setAuthMode('signin');
        setAuthError('An account with this email already exists. Sign in or reset your password.');
        return;
      }
      if (data.session?.user) {
        syncUser(data.session.user);
        setIsAuthModalOpen(false);
      } else {
        setAuthMode('signin');
        setAuthError('Account created. Check your email to confirm it, then sign in.');
      }
    } catch (err: any) {
      setAuthError(err?.message || "Failed to create account.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(authEmail.trim(), {
        redirectTo: typeof window !== 'undefined' ? window.location.origin : 'https://apollo-sepia.vercel.app',
      });
      if (error) throw error;
      setAuthMode('signin');
      setAuthError('Password reset link sent. Check your email to choose a new password.');
    } catch (err: any) {
      setAuthError(err?.message || "Failed to send password reset email.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const { error } = await supabase.auth.updateUser({ password: authPassword });
      if (error) throw error;
      setAuthPassword('');
      setAuthError(null);
      setAuthMode('signin');
      setIsAuthModalOpen(false);
    } catch (err: any) {
      setAuthError(err?.message || "Failed to update password.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    syncUser(null);
    setSongs([]);
    setCurrentSong(null);
    setQueue([]);
    setPlaylists([]);
    setIsAuthModalOpen(false);
  };

  // Keep local playlists separated by account on shared browsers.
  useEffect(() => {
    if (!authReady || !userId) {
      setPlaylists([]);
      return;
    }
    try {
      const storageKey = `apollo_custom_playlists_${userId}`;
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        setPlaylists(JSON.parse(saved));
      } else {
        setPlaylists([]);
      }
    } catch (e) {
      console.warn("Failed to read playlists from localStorage", e);
    }
  }, [authReady, userId]);

  const savePlaylists = (updated: Playlist[]) => {
    if (!user) return;
    setPlaylists(updated);
    try {
      localStorage.setItem(`apollo_custom_playlists_${user.id}`, JSON.stringify(updated));
    } catch {
      setNotice('Playlist available for this session only. Device storage is full or unavailable.');
    }
  };

  function openPlaylist(playlist?: Playlist) {
    requireAccount(() => {
      setEditingList(playlist);
      setNewPlaylistName(playlist?.name ?? '');
      setSelection(playlist?.songIds ?? []);
      setPlaylistQuery('');
      setIsPlaylistModalOpen(true);
    });
  }

  function savePlaylist() {
    if (!newPlaylistName.trim()) return;
    const updated = {
      id: editingList?.id || crypto.randomUUID(),
      name: newPlaylistName.trim(),
      color: editingList?.color || '#4377ce',
      songIds: selection,
    };
    savePlaylists(editingList ? playlists.map(p => p.id === updated.id ? updated : p) : [...playlists, updated]);
    setIsPlaylistModalOpen(false);
    switchLibrary('my-library', updated.id);
  }

  // Sync only a track ID and transport state. Look up media on this device so
  // signed URLs, metadata and account details stay out of broadcast messages.
  const syncLibrary = useRef(songs);
  useEffect(() => { syncLibrary.current = songs; }, [songs]);
  useEffect(() => {
    if (isPartyMode && user) {
      const channel = supabase.channel(`apollo_party_${user.id}`, {
        config: { broadcast: { self: false } },
      });

      channel.on('broadcast', { event: 'sync_playback' }, ({ payload }) => {
        const track = syncLibrary.current.find(item => item.id === payload?.song?.id);
        if (!track?.url || track.user_id !== user.id || !Number.isFinite(payload.currentTime) || payload.currentTime < 0) return;
        if (track.id !== currentSong?.id) {
          setCurrentSong(track);
          if (audioRef.current) audioRef.current.src = track.url;
        }
        if (audioRef.current) {
          if (Math.abs(audioRef.current.currentTime - payload.currentTime) > 2) {
            audioRef.current.currentTime = payload.currentTime;
          }
          if (payload.isPlaying && audioRef.current.paused) {
            audioRef.current.play().catch(e => console.error(e));
            setIsPlaying(true);
          } else if (!payload.isPlaying && !audioRef.current.paused) {
            audioRef.current.pause();
            setIsPlaying(false);
          }
        }
      }).subscribe();

      partyChannelRef.current = channel;
    } else {
      if (partyChannelRef.current) {
        supabase.removeChannel(partyChannelRef.current);
        partyChannelRef.current = null;
      }
    }

    return () => {
      if (partyChannelRef.current) supabase.removeChannel(partyChannelRef.current);
    };
  }, [isPartyMode, currentSong, user]);

  const broadcastPlaybackState = (isPlayingState: boolean, song: Song | null = currentSong) => {
    if (isPartyMode && partyChannelRef.current && song && audioRef.current) {
      partyChannelRef.current.send({
        type: 'broadcast',
        event: 'sync_playback',
        payload: {
          song: { id: song.id },
          currentTime: audioRef.current.currentTime,
          isPlaying: isPlayingState
        }
      });
    }
  };



  useEffect(() => {
    let dragCounter = 0;

    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragCounter++;
      if (user && e.dataTransfer?.types?.includes('Files')) {
        setIsDraggingOverPage(true);
      }
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragCounter--;
      if (dragCounter <= 0) {
        setIsDraggingOverPage(false);
        dragCounter = 0;
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      setIsDraggingOverPage(false);
      dragCounter = 0;

      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        const audioFiles = Array.from(e.dataTransfer.files).filter(file => 
          file.type.startsWith('audio/') || /\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(file.name)
        );

        if (audioFiles.length > 0) {
          if (user) {
            setDroppedFiles(audioFiles);
            setIsModalOpen(true);
          } else {
            setAuthMode('signup');
            setAuthError('Create an account or sign in before uploading music.');
            setIsAuthModalOpen(true);
          }
        } else {
          alert("Please drop valid audio files (.mp3, .wav, .flac, .m4a)");
        }
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
    };
  }, [user]);

  const fetchSongs = async (userId = user?.id) => {
    if (!userId) return;
    const version = ++libraryVersion.current;
    setLibraryError(null);
    try {
      const { data, error } = await supabase
        .from('songs')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      if (data) {
        if (libraryVersion.current !== version) return;
        const media = supabase.storage.from('media');
        const privateSongs = await resolveMedia<Song>(data, async paths => {
          const result = await media.createSignedUrls(paths, 86400);
          if (result.error) throw result.error;
          return result.data;
        });
        if (libraryVersion.current !== version) return;
        const availableSongs = privateSongs.filter(song => !deletedSongs.current.has(song.id));
        setSongs(availableSongs);
        setLoadedLibrary(userId);
        const likedIds = availableSongs.filter((s: Song) => s.is_liked).map((s: Song) => s.id);
        setLikedSongIds(likedIds);
      }
    } catch (e) {
      if (libraryVersion.current !== version) return;
      console.error("Failed to fetch songs from Supabase", e);
      setSongs([]);
      setLikedSongIds([]);
      setLibraryError(e instanceof Error ? e.message : 'Your library could not be loaded.');
    }
  };

  const saves = useBackgroundSaves(userId, () => {
    if (userId && accountRef.current === userId) {
      void fetchSongs(userId);
      setNotice('Saved to Apollo');
    }
  });

  async function confirmDeleteSong() {
    if (!songToDelete || !userId || songToDelete.user_id !== userId || deleting) return;
    const id = songToDelete.id;
    setDeleting(true);
    setDeleteError('');

    let removed: Awaited<ReturnType<typeof deleteSong>>;
    try {
      removed = await deleteSong(id, userId);
    } catch (error) {
      console.error('Song deletion failed', error);
      if (accountRef.current === userId) {
        setDeleteError('Couldn’t delete this song. Try again.');
        setDeleting(false);
      }
      return;
    }

    if (accountRef.current !== userId) return;
    deletedSongs.current.add(id);
    setSongs(tracks => tracks.filter(track => track.id !== id));
    setLikedSongIds(ids => ids.filter(songId => songId !== id));
    setQueue(tracks => tracks.filter(track => track.id !== id));
    setPlayOrder(ids => ids.filter(songId => songId !== id));
    if (playlists.some(playlist => playlist.songIds.includes(id))) {
      savePlaylists(playlists.map(playlist => ({
        ...playlist,
        songIds: playlist.songIds.filter(songId => songId !== id),
      })));
    }
    setSongToDelete(null);
    setDeleting(false);
    setNotice('Song deleted.');

    if (removed) {
      void removeUnusedSongMedia(removed, userId).catch(error => {
        console.error('Unused song media could not be removed', error);
        if (accountRef.current === userId) {
          setNotice('Song removed from your library. Some stored files could not be cleared.');
        }
      });
    }
  }

  useEffect(() => {
    if (!currentSong || !deletedSongs.current.has(currentSong.id)) return;
    const player = audioRef.current;
    if (player) {
      player.pause();
      player.removeAttribute('src');
      player.load();
    }
    setCurrentSong(null);
    setIsPlaying(false);
    setIsMobilePlayerExpanded(false);
  }, [songs, currentSong]);

  const toggleLike = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!user) return;
    const version = libraryVersion.current;
    const isCurrentlyLiked = likedSongIds.includes(id);
    const newLikedState = !isCurrentlyLiked;

    setLikedSongIds(prev =>
      newLikedState ? [...prev, id] : prev.filter(item => item !== id)
    );
    setSongs(prev =>
      prev.map(s => s.id === id ? { ...s, is_liked: newLikedState } : s)
    );

    try {
      const { error } = await supabase.from('songs').update({ is_liked: newLikedState }).eq('id', id).eq('user_id', user.id);
      if (error) throw error;
    } catch (err) {
      if (version !== libraryVersion.current) return;
      setNotice("Couldn't update favorites. Refreshing library…");
      void fetchSongs(user.id);
      console.error("Failed to update like status in Supabase", err);
    }
  };

  const playSong = (song: Song, fromLibrary = false) => {
    if (!user || song.user_id !== user.id) return;
    if (!song.url) {
      setNotice('Audio unavailable. Reload your library to try again.');
      return;
    }
    if (fromLibrary) {
      setMixOrder(activeTab === 'mix' && !searching);
      setPlayOrder(displayedSongs.map(item => item.id));
    }
    if (currentSong?.id === song.id) {
      togglePlay();
      return;
    }

    ensurePlaybackAudioSession();

    setCurrentSong(song);

    const updatedPlays = (song.plays || 0) + 1;
    setSongs(prev =>
      prev.map(s => s.id === song.id ? { ...s, plays: updatedPlays } : s)
    );

    if (audioRef.current) {
      audioRef.current.src = song.url;
      const playPromise = audioRef.current.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          setIsPlaying(false);
          console.warn("Playback could not start", err);
        });
      }
    }

    void supabase
      .from('songs')
      .update({ plays: updatedPlays })
      .eq('id', song.id)
      .eq('user_id', user.id)
      .then(({ error }) => {
        if (error) console.error("Failed to update play count in Supabase", error);
      });
  };

  const togglePlay = () => {
    if (!audioRef.current || !currentSong) return;
    ensurePlaybackAudioSession();
    if (!audioRef.current.paused) {
      audioRef.current.pause();
    } else {
      audioRef.current.play().catch((err) => {
        setIsPlaying(false);
        console.warn("Playback could not resume", err);
      });
    }
  };

  const addToQueue = (song: Song, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setQueue(prev => [...prev, song]);
    setNotice('Added to queue');
  };

  const removeFromQueue = (index: number) => {
    setQueue(prev => prev.filter((_, i) => i !== index));
  };

  const moveQueueItem = (index: number, direction: 'up' | 'down') => {
    setQueue(prev => {
      const newQ = [...prev];
      const targetIdx = direction === 'up' ? index - 1 : index + 1;
      if (targetIdx < 0 || targetIdx >= newQ.length) return prev;
      const temp = newQ[index];
      newQ[index] = newQ[targetIdx];
      newQ[targetIdx] = temp;
      return newQ;
    });
  };

  const skipForward10 = () => {
    if (audioRef.current) {
      audioRef.current.currentTime = Math.min(audioRef.current.duration || 0, audioRef.current.currentTime + 10);
    }
  };

  const skipBackward10 = () => {
    if (audioRef.current) {
      audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 10);
    }
  };

  const toggleRepeatMode = () => {
    setRepeatMode(prev => prev === 'off' ? 'all' : prev === 'all' ? 'track' : 'off');
  };

  const playingList = useMemo(() => {
    const byId = new Map(songs.map(song => [song.id, song]));
    return playOrder.length ? playOrder.map(id => byId.get(id)).filter((song): song is Song => !!song) : songs;
  }, [playOrder, songs]);

  function stepTrack(step: number, automatic = false) {
    if (!currentSong || !playingList.length) return;
    const index = playingList.findIndex(track => track.id === currentSong.id);
    const count = playingList.length;
    if (automatic && !isShuffle && repeatMode === 'off' && index === count - 1) return;
    const offset = isShuffle && step > 0 && count > 1 ? 1 + Math.floor(Math.random() * (count - 1)) : step;
    const track = playingList[(index + offset + count) % count];
    if (track.id === currentSong.id && audioRef.current) {
      audioRef.current.currentTime = 0;
      if (audioRef.current.paused) togglePlay();
    } else playSong(track);
  }

  function playQueuedTrack(index: number) {
    const track = queue[index];
    removeFromQueue(index);
    if (track.id === currentSong?.id && audioRef.current) {
      audioRef.current.currentTime = 0;
      if (audioRef.current.paused) togglePlay();
    } else playSong(track);
  }

  const nextSong = () => queue.length ? playQueuedTrack(0) : stepTrack(1);

  const prevSong = () => stepTrack(-1);

  const handleSongEnd = () => {
    if (repeatMode === 'track' && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch((err) => {
        setIsPlaying(false);
        console.warn("Track repeat playback could not restart", err);
      });
      return;
    }
    if (queue.length) nextSong();
    else stepTrack(1, true);
  };

  prevSongRef.current = prevSong;
  nextSongRef.current = nextSong;

  const syncMediaPositionState = () => {
    if (!audioRef.current) return;
    if (typeof window === 'undefined' || !('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) {
      return;
    }
    const cur = audioRef.current.currentTime;
    const dur = audioRef.current.duration;
    if (!Number.isFinite(dur) || dur <= 0 || !Number.isFinite(cur) || cur < 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: audioRef.current.playbackRate || 1,
        position: Math.min(cur, dur),
      });
      lastPositionSyncRef.current = Date.now();
    } catch {
      // Ignore browsers that reject position updates during track transitions.
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined' || !('mediaSession' in navigator)) return;
    if (!currentSong) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto'] as const) {
        safeSetActionHandler(action, null);
      }
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentSong.title,
        artist: currentSong.artist,
        album: currentSong.album || "Apollo 999",
        artwork: [
          { src: cover(currentSong) }
        ]
      });
    } catch (err) {
      console.warn("MediaSession metadata error", err);
    }

    safeSetActionHandler('play', () => {
      ensurePlaybackAudioSession();
      audioRef.current?.play().catch(() => setIsPlaying(false));
    });
    safeSetActionHandler('pause', () => {
      audioRef.current?.pause();
    });
    safeSetActionHandler('previoustrack', () => prevSongRef.current());
    safeSetActionHandler('nexttrack', () => nextSongRef.current());
    safeSetActionHandler('seekto', (details) => {
      if (!audioRef.current || details.seekTime == null) return;
      if (details.fastSeek && 'fastSeek' in audioRef.current) {
        audioRef.current.fastSeek(details.seekTime);
      } else {
        audioRef.current.currentTime = details.seekTime;
      }
      syncMediaPositionState();
    });
    safeSetActionHandler('seekbackward', null);
    safeSetActionHandler('seekforward', null);
    safeSetActionHandler('stop', null);
  }, [
    currentSong?.id,
    currentSong?.title,
    currentSong?.artist,
    currentSong?.album,
    currentSong?.cover_url,
  ]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (songToDelete) return;
      if (e.key === 'Escape') {
        if (isMobilePlayerExpanded) return;
        if (isModalOpen) { setIsModalOpen(false); setDroppedFiles([]); return; }
        if (isPlaylistModalOpen) { setIsPlaylistModalOpen(false); return; }
        if (isQueueOpen) setIsQueueOpen(false);
        else if (isAuthModalOpen) setIsAuthModalOpen(false);
        return;
      }
      if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A', 'SUMMARY'].includes((e.target as HTMLElement)?.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) nextSong();
        else skipForward10();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) prevSong();
        else skipBackward10();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentSong, isPlaying, playingList, isShuffle, queue, isMobilePlayerExpanded, isQueueOpen, isAuthModalOpen, isModalOpen, isPlaylistModalOpen, songToDelete]);

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      if (Date.now() - lastPositionSyncRef.current >= 1000) {
        syncMediaPositionState();
      }
    }
  };

  const handleAudioPlay = () => {
    ensurePlaybackAudioSession();
    setIsPlaying(true);
    broadcastPlaybackState(true);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    syncMediaPositionState();
  };

  const handleAudioPause = () => {
    setIsPlaying(false);
    broadcastPlaybackState(false);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    syncMediaPositionState();
  };

  const favorites = useMemo(() => new Set(likedSongIds), [likedSongIds]);
  const mix = useMemo(() => dailyMix(songs, day), [songs, day]);
  const activePlaylist = playlists.find(p => p.id === activePlaylistId);
  const collection = useMemo(() => {
    if (activeTab === 'mix') return mix;
    if (activeTab === 'favorites') return songs.filter(song => favorites.has(song.id));
    if (!activePlaylistId) return songs;
    const ids = new Set(playlists.find(p => p.id === activePlaylistId)?.songIds);
    return songs.filter(song => ids.has(song.id));
  }, [activeTab, activePlaylistId, playlists, favorites, songs, mix]);

  const availableFilters = useMemo(() => (Object.keys(filters) as (keyof typeof filters)[])
    .filter(key => key === vibeFilter || collection.some(filters[key])), [collection, vibeFilter]);

  const displayedSongs = useMemo(() => {
    const list = searchQuery.trim() ? songs.filter(song => matchesSong(song, searchQuery))
      : vibeFilter === 'all' ? collection : collection.filter(filters[vibeFilter]);

    if (activeTab === 'mix' && !searchQuery.trim()) return list;
    return [...list].sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'artist') return a.artist.localeCompare(b.artist);
      if (sortBy === 'plays') return (b.plays || 0) - (a.plays || 0);
      if (sortBy === 'oldest') return (a.created_at || '').localeCompare(b.created_at || '');
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  }, [activeTab, collection, songs, searchQuery, vibeFilter, sortBy]);

  const collectionTitle = activePlaylist?.name ?? (activeTab === 'mix' ? 'Daily Mix' :
    activeTab === 'favorites' ? 'Favorites' : 'Your library');
  const filtering = vibeFilter !== 'all';
  const searching = Boolean(searchQuery.trim());
  const firstTrack = displayedSongs[0];
  const playingFirst = firstTrack && isPlaying && firstTrack.id === currentSong?.id;
  function playCollection(shuffle: boolean) {
    if (!firstTrack) return;
    setIsShuffle(shuffle);
    const choices = shuffle && displayedSongs.length > 1 ?
      displayedSongs.filter(track => track.id !== currentSong?.id) : displayedSongs;
    playSong(shuffle ? choices[Math.floor(Math.random() * choices.length)] : firstTrack, true);
  }
  const home = activeTab === 'home' && !searching;
  const playingMix = isPlaying && mixOrder && mix.some(song => song.id === currentSong?.id);
  function playSelection(track: Song, selection: Song[], isMix = false, shuffle = false) {
    setPlayOrder(selection.map(song => song.id));
    setIsShuffle(shuffle);
    setMixOrder(isMix);
    if (isMix && isPlaying && track.id === currentSong?.id) {
      if (audioRef.current) audioRef.current.currentTime = 0;
    } else playSong(track);
  }
  function playDailyMix(shuffle: boolean) {
    if (!shuffle && mixOrder && mix.some(song => song.id === currentSong?.id)) {
      togglePlay();
      return;
    }
    const choices = shuffle && mix.length > 1 ? mix.filter(song => song.id !== currentSong?.id) : mix;
    if (choices.length) playSelection(choices[shuffle ? Math.floor(Math.random() * choices.length) : 0], mix, true, shuffle);
  }
  function focusSearch() {
    flushSync(() => setSearchOpen(true));
    contentRef.current?.scrollTo(0, 0);
    searchRef.current?.focus({ preventScroll: true });
  }
  function closeSearch() {
    setSearchQuery('');
    setSearchOpen(false);
    searchRef.current?.blur();
    contentRef.current?.scrollTo(0, 0);
  }
  function showAccount() {
    setAuthMode('signin');
    setAuthError(null);
    setIsAuthModalOpen(true);
  }

  const loading = !authReady || (!!user && loadedLibrary !== user.id && !libraryError);
  const visibleSongs = displayedSongs.slice(0, limit);
  useEffect(() => {
    setLimit(40);
  }, [searchQuery, activePlaylistId, activeTab, vibeFilter, sortBy, userId]);

  useEffect(() => {
    if (!moreRef.current || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting) setLimit(value => value + 40);
    }, { root: contentRef.current, rootMargin: '500px' });
    observer.observe(moreRef.current);
    return () => observer.disconnect();
  }, [displayedSongs.length, limit, home]);

  function switchLibrary(tab: Tab, playlist: string | null = null) {
    closeSearch();
    setVibeFilter('all');
    setActivePlaylistId(playlist);
    setActiveTab(tab);
  }
  function goHome() {
    switchLibrary('home');
    setSortBy('newest');
  }
  const navigation = <>
    <button aria-current={home && !searchOpen ? 'page' : undefined} onClick={goHome}><House/>Home</button>
    <button className={ui.searchTab} aria-pressed={searchOpen || searching} onClick={focusSearch}><Search/>Search</button>
    <button aria-current={!searchOpen && !searching && (activeTab === 'my-library' || activeTab === 'mix') ? 'page' : undefined}
      onClick={() => switchLibrary('my-library')}><Library/>Library</button>
    <button aria-current={!searchOpen && !searching && activeTab === 'favorites' ? 'page' : undefined}
      onClick={() => switchLibrary('favorites')}><Heart/>Favorites</button>
  </>;

  return (
    <>
      {/* Full-Page Cyber Drag & Drop Overlay */}
      {isDraggingOverPage && (
        <div className={styles.fullPageDragOverlay}>
          <div className={styles.dragOverlayContent}>
            <div className={styles.dragPulseIcon}>
              <Upload size={54} style={{ color: 'var(--neon-cyan)' }} />
            </div>
            <h2 className="gradient-text-flashy" style={{ fontSize: '2.5rem', fontWeight: 800, margin: 0 }}>
              DROP AUDIO FILES TO IMPORT
            </h2>
            <p style={{ fontSize: '1.1rem', color: 'var(--text-secondary)', margin: 0 }}>
              Drop single tracks or full album folders directly into Apollo Audio Engine
            </p>
          </div>
        </div>
      )}

      <div className={ui.shell}>
        <header ref={headerRef} className={ui.header} data-search={searchOpen || searching}>
          <div className={ui.bar}>
            <button className={ui.logo} onClick={goHome} aria-label="Apollo home" title="Home">
              <img alt="" src={'/brands/' + appearance.design + '-header.svg'}/>
            </button>
            <nav className={ui.desktopNav} aria-label="Music navigation">{navigation}</nav>
            <div className={ui.find}>
              <Search size={19}/>
              <input ref={searchRef} aria-label="Search library and YouTube" maxLength={150} type="search"
                enterKeyHint="search" autoComplete="off" placeholder="Search songs or artists"
                value={searchQuery} onChange={event => {
                  setSearchQuery(event.target.value);
                  contentRef.current?.scrollTo(0, 0);
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') closeSearch();
                }} />
              {(searchOpen || searchQuery) && <button aria-label="Clear search" onClick={closeSearch}><X size={17}/></button>}
            </div>
            <button className={ui.add} aria-label="Add music" title="Add music" onClick={openUpload}><Plus size={20}/><span>Add music</span></button>
            <button aria-label="View queue" title="Queue" className={ui.queue} onClick={() => setIsQueueOpen(true)}>
              <ListMusic size={22}/>{queue.length > 0 && <span>{queue.length}</span>}
            </button>
            <button className={ui.profile} aria-label={user ? "Account settings" : "Account"} title={user ? "Settings" : "Account"} onClick={showAccount}>
              {user ? (user.user_metadata?.username?.[0] || user.email?.[0] || 'A').toUpperCase() : <UserIcon size={20}/>}
            </button>
          </div>
        </header>
        <div ref={contentRef} className={ui.scroll} data-playing={!!currentSong}>
          <div className={ui.page}>
          {(!searching || loading || libraryError || displayedSongs.length > 0) && saves.banner()}
          {home ? <MusicHome mix={mix} songs={songs} playlists={playlists} signedIn={!!user}
            currentId={currentSong?.id} playing={isPlaying} playingMix={playingMix} loading={loading}
            error={libraryError} retry={() => fetchSongs()} playMix={playDailyMix} onPlay={playSelection}
            onQueue={addToQueue} onLibrary={() => {setSortBy('newest'); switchLibrary('my-library');}}
            onPlaylist={id => switchLibrary('my-library', id)} onNewPlaylist={() => openPlaylist()}
            onViewMix={() => switchLibrary('mix')} onFavorites={() => switchLibrary('favorites')}
            onSignIn={showAccount} onAdd={openUpload} onSearch={focusSearch}
          /> : <section id="music-library">
            {!searching && <>
              <div className={ui.collection}>
                <div className={ui.stack}>
                  {collection.length ? collection.slice(0,3).reverse().map(track =>
                    <img key={track.id} {...trackArt(track)} alt="" />) :
                    activeTab === 'favorites' ? <Heart size={38}/> : <Library size={38}/>}
                </div>
                <div>
                  <h1>{collectionTitle}</h1>
                  <span>{displayedSongs.length} {displayedSongs.length === 1 ? 'track' : 'tracks'}</span>
                </div>
                <div className={ui.actions}>
                  {firstTrack && <>
                    <button onClick={() => playCollection(false)}>
                      {playingFirst ? <><Pause size={17} fill="currentColor"/>Pause</> : <><Play size={17} fill="currentColor"/>Play all</>}
                    </button>
                    <button onClick={() => playCollection(true)} aria-label="Shuffle"><Shuffle size={18}/></button>
                  </>}
                  {activePlaylist && <button onClick={() => openPlaylist(activePlaylist)}><Pencil size={15}/>Edit</button>}
                </div>
              </div>
              {activeTab === 'my-library' && user && <div className={ui.lists}>
                <button aria-pressed={!activePlaylistId} onClick={() => switchLibrary('my-library')}>All tracks</button>
                {playlists.map(playlist => <button key={playlist.id} aria-pressed={playlist.id === activePlaylistId}
                  onClick={() => switchLibrary('my-library', playlist.id)}>{playlist.name}</button>)}
                <button onClick={() => openPlaylist()}><Plus size={15}/>New playlist</button>
              </div>}
            </>}
            {!searching && activeTab !== 'mix' && (filtering || availableFilters.length > 1) &&
              <div className={styles.genres} role="group" aria-label="Filter tracks">
                <button aria-pressed={!filtering} onClick={() => setVibeFilter('all')}>All</button>
                {availableFilters.map(key =>
                  <button key={key} aria-pressed={vibeFilter === key}
                    onClick={() => setVibeFilter(vibeFilter === key ? 'all' : key)}>{key}</button>)}
              </div>}
            {displayedSongs.length > 0 && <div className={styles.trackTools}>
              <h2>{searching ? 'In your library' : 'Tracks'}</h2>
              {(activeTab !== 'mix' || searching) && <label className={styles.sortControl}>
                <ArrowDownUp size={15}/>
                <select aria-label="Sort tracks" value={sortBy}
                  onChange={event => setSortBy(event.target.value as typeof sortBy)}>
                  <option value="newest">Newest</option>
                  <option value="oldest">Oldest</option>
                  <option value="title">Title</option>
                  <option value="artist">Artist</option>
                  <option value="plays">Most played</option>
                </select>
              </label>}
              <button aria-label={viewMode === 'list' ? 'Grid View' : 'List View'}
                onClick={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')}>
                {viewMode === 'list' ? <Grid size={18}/> : <List size={20}/>}
              </button>
            </div>}
            {loading ? <div className={styles.skeleton} role="status" aria-label="Loading tracks">
              <div/><div/><div/>
            </div> : searching && !libraryError && displayedSongs.length === 0 ? (
              !user ? <button className="btn-neon" onClick={showAccount}>Sign in to search YouTube</button>
              : <SongSearch key={user.id + ':' + searchQuery.trim()} query={searchQuery.trim()}
                  saves={saves} songs={songs} apifyConnected={apifyConnected} apifyChecking={!activeApifyAccount} apifyError={activeApifyAccount?.error}
                  onApifyChange={token => updateApifyConnection(user.id, token)} youtKey={youtKey} setYoutKey={setYoutKey} />
            ) : displayedSongs.length === 0 ? (
              <div className={styles.libraryEmpty}>
                <div className={styles.emptyRecord}>{activeTab === 'favorites' ? <Heart size={25}/> : <AudioLines size={25}/>}</div>
                <h3>{libraryError ? 'Library unavailable' : filtering ? 'No matching tracks' :
                  activeTab === 'favorites' ? 'No favorites yet' : activePlaylistId ? 'This playlist is empty' :
                  user ? 'Find your first track' : 'Your music, in one place'}</h3>
                <p>{libraryError || (filtering ? 'Try another filter or search by title.' : activeTab === 'favorites' ?
                  'Tap the heart beside a track to save it here.' : user ?
                  'Search YouTube by title or artist, or add an audio file.' :
                  'Sign in to save tracks and access your collection across devices.')}</p>
                <button className="btn-cyber-outline" onClick={() => {
                  if (libraryError) fetchSongs();
                  else if (filtering || activeTab === 'favorites' || activePlaylistId) switchLibrary('my-library');
                  else if (user) focusSearch();
                  else { setAuthMode('signin'); setIsAuthModalOpen(true); }
                }}>
                  {libraryError ? 'Retry' : filtering || activeTab === 'favorites' || activePlaylistId ? 'Browse library' :
                    user ? <><Search size={16}/>Search music</> : 'Sign in'}
                </button>
              </div>
            ) : (
              <div className={ui.tracks} data-view={viewMode}>
                {visibleSongs.map((song, index) => {
                  const active = song.id === currentSong?.id && isPlaying;
                  const liked = favorites.has(song.id);
                  return <div key={song.id} className={ui.track} data-active={active}>
                    <button className={ui.play} onClick={() => playSong(song, true)}
                      aria-label={(active ? 'Pause ' : 'Play ') + song.title}>
                      <span className={ui.index}>{active ? <AudioLines size={17}/> : index + 1}</span>
                      <span className={ui.art}>
                        <img {...trackArt(song)} alt="" loading="lazy" decoding="async" />
                        <span>{active ? <Pause size={18} fill="white"/> : <Play size={18} fill="white"/>}</span>
                      </span>
                      <span className={ui.trackMeta}><strong>{song.title}</strong><small>{song.artist}</small></span>
                      <span className={ui.album}>{song.album}</span>
                    </button>
                    <button aria-label="Add to queue" title="Add to queue" onClick={() => addToQueue(song)}><Plus size={19}/></button>
                    <button aria-pressed={liked} aria-label={liked ? 'Remove from favorites' : 'Add to favorites'}
                      title={liked ? 'Remove from favorites' : 'Add to favorites'} onClick={() => toggleLike(song.id)}>
                      <Heart size={18} fill={liked ? 'currentColor' : 'none'}/>
                    </button>
                    <button aria-label={'Delete ' + song.title} title="Delete song" onClick={() => {
                      setDeleteError('');
                      setSongToDelete(song);
                    }}>
                      <Trash2 size={17} />
                    </button>
                  </div>;
                })}
              </div>
            )}
            {visibleSongs.length < displayedSongs.length &&
              <button className="btn-cyber-outline" ref={moreRef} onClick={() => setLimit(n => n + 40)}>Show more tracks</button>}
          </section>}
          </div>
        </div>
        <div ref={bottomBarRef} className={ui.bottomBar}>
          {currentSong && (
            <div className={styles.mobileMiniPlayer}>
              <PlaybackTime mode="mini" audio={audioRef} />
              <button type="button" className={styles.miniPlayerTrackInfo} aria-label="Open Now Playing"
                onClick={() => setIsMobilePlayerExpanded(true)}>
                <img {...trackArt(currentSong)} alt="" className={styles.miniPlayerArt} />
                <span className={styles.miniPlayerMeta}>
                  <strong>{currentSong.title}</strong>
                  <small>{currentSong.artist}</small>
                </span>
              </button>
              <div className={styles.miniPlayerControls}>
                <button
                  className={styles.miniPlayerBtn} aria-label="Favorite" aria-pressed={favorites.has(currentSong.id)}
                  onClick={(e) => { e.stopPropagation(); toggleLike(currentSong.id); }}
                  style={{ color: likedSongIds.includes(currentSong.id) ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                >
                  <Heart size={20} fill={likedSongIds.includes(currentSong.id) ? 'var(--neon-pink)' : 'none'} />
                </button>

                <button
                  className={styles.miniPlayerPlayBtn} aria-label={isPlaying ? "Pause" : "Play"}
                  onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                >
                  {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: '2px' }} />}
                </button>

                <button
                  className={styles.miniPlayerBtn} aria-label="Next track"
                  onClick={(e) => { e.stopPropagation(); nextSong(); }}
                >
                  <SkipForward size={20} fill="currentColor" />
                </button>
              </div>
            </div>
          )}
          <nav className={ui.dock} aria-label="Music navigation">{navigation}</nav>
          {notice && <div role="status" className={styles.notice}>{notice}</div>}
        </div>
      </div>

      {currentSong && (
        <>
          {/* Desktop Cyberdeck Player Bar */}
          <div className={styles.cyberPlayer}>

            
            <button aria-label="Open Now Playing" className={styles.playerTrackMeta} onClick={() => setIsMobilePlayerExpanded(true)}>
              <div className={styles.playerArtWrap}>
                <img {...trackArt(currentSong)} alt="" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className={styles.playerTitleText}>{currentSong.title}</div>
                <div className={styles.playerArtistText}>{currentSong.artist}</div>
              </div>
            </button>

            <div className={styles.playerCenterControls}>
              <div className={styles.controlButtons} style={{ gap: '0.6rem' }}>
                <button 
                  className={styles.btnControlIcon} 
                  onClick={() => setIsShuffle(!isShuffle)}
                  style={{ color: isShuffle ? 'var(--neon-cyan)' : 'var(--text-muted)' }}
                  title={isShuffle ? "Shuffle On" : "Shuffle Off"}
                >
                  <Shuffle size={16} />
                </button>

                <button className={styles.btnControlIcon} onClick={skipBackward10} title="Rewind 10s">
                  <RotateCcw size={17} />
                </button>

                <button className={styles.btnControlIcon} onClick={prevSong} title="Previous Song">
                  <SkipBack size={20} fill="currentColor" />
                </button>

                <button className={styles.btnPlayMain} onClick={togglePlay} title={isPlaying ? "Pause" : "Play"}>
                  {isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: '2px' }} />}
                </button>

                <button className={styles.btnControlIcon} onClick={nextSong} title="Next Song">
                  <SkipForward size={20} fill="currentColor" />
                </button>

                <button className={styles.btnControlIcon} onClick={skipForward10} title="Skip 10s">
                  <RotateCw size={17} />
                </button>

                <button 
                  className={styles.btnControlIcon} 
                  onClick={toggleRepeatMode}
                  style={{ color: repeatMode !== 'off' ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                  title={`Repeat: ${repeatMode}`}
                >
                  {repeatMode === 'track' ? <Repeat1 size={17} /> : <Repeat size={17} />}
                </button>
              </div>
              
              <PlaybackTime mode="desktop" audio={audioRef} />
            </div>

            <div className={styles.playerRightExtras}>
              <button 
                className={styles.btnControlIcon} 
                onClick={() => setIsQueueOpen(true)}
                style={{ color: queue.length > 0 ? 'var(--neon-amber)' : 'inherit' }}
                title="View Queue"
              >
                <ListMusic size={18} />
              </button>

              <div className={styles.volumeBar}>
                <Volume2 size={18} style={{ color: 'var(--neon-cyan)' }} />
                <div 
                  className={styles.progressTrackCyber} 
                  style={{ height: '5px' }}
                  onClick={(e) => {
                    if(!audioRef.current) return;
                    const bounds = e.currentTarget.getBoundingClientRect();
                    audioRef.current.volume = Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width));
                  }}
                >
                  <div className={styles.progressFillCyber} style={{ width: `${(audioRef.current?.volume ?? 1) * 100}%` }}></div>
                </div>
              </div>

            </div>
          </div>

          {/* Full-Screen Mobile Player Sheet */}
          {isMobilePlayerExpanded && (
            <dialog ref={element => { if (element && !element.open) element.showModal(); }}
              onCancel={() => setIsMobilePlayerExpanded(false)} aria-label="Now Playing" className={styles.mobileExpandedSheet}>
              <img className={styles.artBackdrop} alt="" {...trackArt(currentSong)} />
              <div className={styles.mobileSheetHeader}>
                <button 
                  className={styles.mobileSheetCloseBtn} aria-label="Close player"
                  onClick={() => setIsMobilePlayerExpanded(false)}
                >
                  <ChevronDown size={28} />
                </button>
                <div className={styles.mobileSheetHeaderTitle}>
                  Now Playing
                </div>
                <button 
                  className={styles.mobileSheetCloseBtn} aria-label="Favorite" aria-pressed={favorites.has(currentSong.id)}
                  onClick={() => toggleLike(currentSong.id)}
                  style={{ color: likedSongIds.includes(currentSong.id) ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                >
                  <Heart size={22} fill={likedSongIds.includes(currentSong.id) ? 'var(--neon-pink)' : 'none'} />
                </button>
              </div>

              <div className={styles.mobileSheetBody}>
                <div className={styles.mobileSheetArtWrap}>
                  <img 
                    {...trackArt(currentSong)}
                    alt={currentSong.title} 
                    className={`${styles.mobileSheetArt} ${isPlaying ? styles.isVinylSpinning : ''}`} 
                  />
                  <div className={styles.mobileSheetArtGlow} />
                </div>

                <div className={styles.mobileSheetMeta}>
                  <h2 className="gradient-text-flashy" style={{ fontSize: '1.6rem', fontWeight: 800, margin: 0 }}>
                    {currentSong.title}
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '1rem', marginTop: '0.25rem' }}>
                    {currentSong.artist} {currentSong.album ? `• ${currentSong.album}` : ''}
                  </p>
                </div>

                <PlaybackTime audio={audioRef} mode="full" />
                <div className={styles.mobileSheetControlsRow}>
                  <button 
                    className={styles.btnControlIcon} 
                    aria-label="Shuffle" aria-pressed={isShuffle} onClick={() => setIsShuffle(!isShuffle)}
                    style={{ color: isShuffle ? 'var(--neon-cyan)' : 'var(--text-muted)' }}
                  >
                    <Shuffle size={22} />
                  </button>

                  <button className={styles.btnControlIcon} aria-label="Previous track" onClick={prevSong}>
                    <SkipBack size={32} fill="currentColor" />
                  </button>

                  <button className={styles.mobileSheetPlayBtnMain} aria-label={isPlaying ? "Pause" : "Play"} onClick={togglePlay}>
                    {isPlaying ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" style={{ marginLeft: '4px' }} />}
                  </button>

                  <button className={styles.btnControlIcon} aria-label="Next track" onClick={nextSong}>
                    <SkipForward size={32} fill="currentColor" />
                  </button>

                  <button 
                    className={styles.btnControlIcon} 
                    aria-label={'Repeat ' + repeatMode} onClick={toggleRepeatMode}
                    style={{ color: repeatMode !== 'off' ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                  >
                    {repeatMode === 'track' ? <Repeat1 size={22} /> : <Repeat size={22} />}
                  </button>
                </div>

                <div className={styles.mobileSheetToolsRow}>
                  <button 
                    className="btn-cyber-outline" 
                    style={{ flex: 1, fontSize: '0.8rem', padding: '0.55rem' }} 
                    onClick={() => { setIsMobilePlayerExpanded(false); setIsQueueOpen(true); }}
                  >
                    <ListMusic size={18} /> Queue ({queue.length})
                  </button>
                </div>
              </div>
            </dialog>
          )}
        </>
      )}

      {appearance.chooser}

      {/* USER AUTHENTICATION MODAL */}
      {isAuthModalOpen && (
        <div className={styles.modalBackdrop} onClick={() => setIsAuthModalOpen(false)}>
          <div role="dialog" aria-label="Account" aria-modal="true" className={styles.modalWindow} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <h3 className="gradient-text-flashy">
                {authMode === 'recovery' ? "Set a new password" : user ? "Settings" : authMode === 'signin' ? "Sign in to Apollo" : authMode === 'forgot' ? "Reset your password" : "Create your private account"}
              </h3>
              <button aria-label="Close dialog" className="btn-cyber-outline" style={{ padding: '0.4rem' }} onClick={() => setIsAuthModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            {authMode === 'recovery' ? (
              <div>
                {authError && (
                  <div style={{ marginBottom: '1rem', padding: '0.75rem', background: 'var(--soft)', border: '1px solid var(--neon-pink)', borderRadius: 'var(--radius-md)', color: 'var(--text-primary)', fontSize: '0.85rem' }}>
                    {authError}
                  </div>
                )}

                <form onSubmit={handleUpdatePassword}>
                  <div style={{ marginBottom: '1.5rem' }}>
                    <label htmlFor="auth-new-password" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>New Password</label>
                    <input
                      id="auth-new-password"
                      type="password"
                      className="input-cyber"
                      placeholder="••••••••••••"
                      value={authPassword}
                      onChange={(e) => setAuthPassword(e.target.value)}
                      minLength={8}
                      autoComplete="new-password"
                      required
                    />
                  </div>

                  <button type="submit" className="btn-neon" style={{ width: '100%' }} disabled={authLoading}>
                    {authLoading ? "Please wait..." : "Save new password"}
                  </button>
                </form>
              </div>
            ) : user ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', textAlign: 'center', padding: '1rem 0' }}>
                <div className={styles.userAvatarWrap} style={{ width: '64px', height: '64px', margin: '0 auto', fontSize: '1.6rem' }}>
                  {user.user_metadata?.username?.[0]?.toUpperCase() || user.email?.[0]?.toUpperCase() || "I"}
                  <div className={styles.userAvatarBadge} style={{ width: '16px', height: '16px' }}></div>
                </div>

                <div>
                  <h4 style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                    {user.user_metadata?.username || user.email?.split('@')[0]}
                  </h4>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{user.email}</p>
                </div>
                {appearance.settings}
                <button className="btn-cyber-outline" aria-pressed={isPartyMode} onClick={() => setIsPartyMode(!isPartyMode)}>
                  <Radio size={16}/> Party Sync · {isPartyMode ? 'On' : 'Off'}
                </button>
                <button 
                  className="btn-cyber-outline" 
                  style={{ width: '100%', color: 'var(--neon-pink)', marginTop: '0.5rem' }}
                  onClick={handleSignOut}
                >
                  <LogOut size={16} /> Sign out
                </button>
              </div>
            ) : (
              <div>
                {(authMode === 'signin' || authMode === 'signup') && (
                  <div className={styles.authTabs}>
                    <button 
                      className={`${styles.authTab} ${authMode === 'signin' ? styles.authTabActive : ''}`}
                      onClick={() => { setAuthMode('signin'); setAuthError(null); }}
                    >
                      Sign In
                    </button>
                    <button 
                      className={`${styles.authTab} ${authMode === 'signup' ? styles.authTabActive : ''}`}
                      onClick={() => { setAuthMode('signup'); setAuthError(null); }}
                    >
                      Register Account
                    </button>
                  </div>
                )}

                {authError && (
                  <div style={{ marginBottom: '1rem', padding: '0.75rem', background: 'var(--soft)', border: '1px solid var(--neon-pink)', borderRadius: 'var(--radius-md)', color: 'var(--text-primary)', fontSize: '0.85rem' }}>
                    {authError}
                  </div>
                )}

                <form onSubmit={authMode === 'signin' ? handleSignIn : authMode === 'forgot' ? handleForgotPassword : handleSignUp}>
                  {authMode === 'signup' && (
                    <div style={{ marginBottom: '1rem' }}>
                      <label htmlFor="auth-username" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Username</label>
                      <input 
                        id="auth-username"
                        type="text" 
                        className="input-cyber" 
                        placeholder="e.g. Juice999" 
                        value={authUsername}
                        onChange={(e) => setAuthUsername(e.target.value)}
                        required={authMode === 'signup'}
                      />
                    </div>
                  )}

                  <div style={{ marginBottom: '1rem' }}>
                    <label htmlFor="auth-email" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Email Address</label>
                    <input 
                      id="auth-email"
                      type="email" 
                      className="input-cyber" 
                      placeholder="you@domain.com" 
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      autoComplete="email"
                      required
                    />
                  </div>

                  {authMode !== 'forgot' && (
                    <div style={{ marginBottom: '1.5rem' }}>
                      <label htmlFor="auth-password" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Password</label>
                      <input 
                        id="auth-password"
                        type="password" 
                        className="input-cyber" 
                        placeholder="••••••••••••" 
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        minLength={8}
                        autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                        required
                      />
                    </div>
                  )}

                  <button type="submit" className="btn-neon" style={{ width: '100%' }} disabled={authLoading}>
                    {authLoading ? "Please wait..." : authMode === 'signin' ? "Sign in" : authMode === 'forgot' ? "Send reset link" : "Create private account"}
                  </button>

                  {authMode === 'signin' && (
                    <div style={{ marginTop: '0.85rem', textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={() => { setAuthMode('forgot'); setAuthError(null); }}
                        style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', fontSize: '0.8rem', cursor: 'pointer', textDecoration: 'underline' }}
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}

                  {authMode === 'forgot' && (
                    <div style={{ marginTop: '0.85rem', textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={() => { setAuthMode('signin'); setAuthError(null); }}
                        style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', fontSize: '0.8rem', cursor: 'pointer', textDecoration: 'underline' }}
                      >
                        Back to sign in
                      </button>
                    </div>
                  )}
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* UP NEXT QUEUE DRAWER */}
      {isQueueOpen && (
        <div className={styles.queueDrawerOverlay} onClick={() => setIsQueueOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Play queue" className={styles.queueDrawer} onClick={(e) => e.stopPropagation()}>
            <div className={styles.queueHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <ListMusic size={22} style={{ color: 'var(--neon-amber)' }} />
                <h3 className="gradient-text-flashy" style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0 }}>
                  Next up ({queue.length})
                </h3>
              </div>
              <button className="btn-cyber-outline" style={{ padding: '0.35rem 0.6rem' }} aria-label="Close queue" onClick={() => setIsQueueOpen(false)}>
                <X size={16} />
              </button>
            </div>

            {/* Currently Playing Card */}
            {currentSong && (
              <button className={styles.queuedNow} onClick={togglePlay}>
                <img {...trackArt(currentSong)} alt="" />
                <span><small>Now playing</small><strong>{currentSong.title}</strong>{currentSong.artist}</span>
                {isPlaying ? <Pause size={21} fill="currentColor"/> : <Play size={21} fill="currentColor"/>}
              </button>
            )}
            <div className={styles.queueList}>
              {queue.length === 0 ? (
                <div className={styles.queueHint}>
                  Tap the plus beside a track to add it here.
                </div>
              ) : queue.map((item, idx) => (
                <div key={item.id + '-' + idx} className={styles.queueRow}>
                  <button className={styles.queuedTrack} aria-label={'Play ' + item.title} onClick={() => playQueuedTrack(idx)}>
                    <img {...trackArt(item)} alt="" />
                    <span><strong>{item.title}</strong>{item.artist}</span>
                  </button>
                  <button className={styles.btnControlIcon} aria-label="Move up" onClick={() => moveQueueItem(idx, 'up')} disabled={idx === 0}><ArrowUp size={17} /></button>
                  <button className={styles.btnControlIcon} aria-label="Move down" onClick={() => moveQueueItem(idx, 'down')} disabled={idx === queue.length - 1}><ArrowDown size={17} /></button>
                  <button className={styles.btnControlIcon} aria-label="Remove from queue" onClick={() => removeFromQueue(idx)}><Trash2 size={17} /></button>
                </div>
              ))}
            </div>

            {queue.length > 0 && (
              <button 
                className="btn-cyber-outline" 
                style={{ width: '100%', marginTop: '1rem', fontSize: '0.8rem', color: 'var(--neon-pink)' }}
                onClick={() => setQueue([])}
              >
                Clear Queue
              </button>
            )}
          </div>
        </div>
      )}

      {songToDelete && (
        <dialog className={ui.deleteDialog} aria-labelledby="delete-song-title"
          aria-describedby="delete-song-description"
          ref={node => { if (node && !node.open) node.showModal(); }}
          onCancel={event => {
            event.preventDefault();
            if (!deleting) setSongToDelete(null);
          }}>
          <h2 id="delete-song-title">Delete song?</h2>
          <p id="delete-song-description">
            <strong>{songToDelete.title}</strong> will be permanently removed from your Apollo library.
          </p>
          {deleteError && <p className={ui.deleteError} role="alert">{deleteError}</p>}
          <div className={ui.deleteActions}>
            <button type="button" className="btn-cyber-outline" autoFocus disabled={deleting}
              onClick={() => setSongToDelete(null)}>Cancel</button>
            <button type="button" className={ui.deleteButton} disabled={deleting}
              onClick={() => void confirmDeleteSong()}>{deleting ? 'Deleting…' : 'Delete song'}</button>
          </div>
        </dialog>
      )}

      {isPlaylistModalOpen && (
        <dialog className={ui.editor} aria-label="Playlist editor" onCancel={() => setIsPlaylistModalOpen(false)}
          ref={node => { if (node && !node.open) node.showModal(); }}>
          <div><h2>{editingList ? 'Edit playlist' : 'New playlist'}</h2>
            <button aria-label="Close playlist editor" onClick={() => setIsPlaylistModalOpen(false)}><X/></button>
          </div>
          <input className="input-cyber" aria-label="Playlist name" placeholder="Playlist name" maxLength={65}
            value={newPlaylistName} onChange={event => setNewPlaylistName(event.target.value)} />
          <small>Saved on this device for your account.</small>
          <input className="input-cyber" aria-label="Filter songs" placeholder="Find tracks to add"
            value={playlistQuery} onChange={event => setPlaylistQuery(event.target.value)}/>
          <section>
            {songs.filter(track => !playlistQuery || matchesSong(track, playlistQuery)).map(track =>
              <button key={track.id} aria-pressed={selection.includes(track.id)}
                onClick={() => setSelection(ids => ids.includes(track.id) ? ids.filter(id => id !== track.id) : [...ids, track.id])}>
                <img {...trackArt(track)} alt="" loading="lazy"/><span>{track.title}<small>{track.artist}</small></span>
                {selection.includes(track.id) ? <Check size={18}/> : <Plus size={18}/>}
              </button>)}
          </section>
          <button className="btn-neon" disabled={!newPlaylistName.trim()} onClick={savePlaylist}>
            Save playlist · {selection.length} {selection.length === 1 ? 'track' : 'tracks'}
          </button>
        </dialog>
      )}

      {/* Upload Modal */}
      {isModalOpen && user && (
        <UploadModal 
          onSearch={() => {
            setIsModalOpen(false);
            setSearchQuery('');
            focusSearch();
          }}
          initialFiles={droppedFiles}
          apifyConnected={apifyConnected}
          user={user}
          onClose={() => {
            setIsModalOpen(false);
            setDroppedFiles([]);
          }} 
          onSuccess={() => {
            setIsModalOpen(false);
            setDroppedFiles([]);
            fetchSongs();
          }} 
        />
      )}

      <audio 
        ref={audioRef}
        preload="auto"
        playsInline
        onPlay={handleAudioPlay}
        onPause={handleAudioPause}
        onLoadedMetadata={syncMediaPositionState}
        onSeeked={syncMediaPositionState}
        onRateChange={syncMediaPositionState}
        onTimeUpdate={handleTimeUpdate}
        onError={() => { if (audioRef.current?.hasAttribute('src')) setNotice('Playback failed. Try another track or refresh.'); }}
        onEnded={handleSongEnd}
      />
    </>
  );
}

type ParsedTrackItem = {
  file: File;
  title: string;
  artist: string;
  album: string;
  year: number | null;
  coverBlob: Blob | null;
  coverPreviewUrl: string | null;
};

function UploadModal({ 
  onSearch,
  initialFiles = [],
  apifyConnected,
  user,
  onClose, 
  onSuccess 
}: { 
  onSearch: () => void,
  initialFiles?: File[],
  apifyConnected: boolean,
  user: any,
  onClose: () => void, 
  onSuccess: () => void 
}) {
  const [isUploading, setIsUploading] = useState(false);
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [cover, setCover] = useState<File | null>(null);
  const [isDropzoneActive, setIsDropzoneActive] = useState(false);
  
  const [parsedTracks, setParsedTracks] = useState<ParsedTrackItem[]>([]);
  const [isParsingMetadata, setIsParsingMetadata] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ completed: number; total: number; currentName: string }>({
    completed: 0,
    total: 0,
    currentName: ""
  });

  useEffect(() => {
    if (initialFiles.length > 0) {
      setFiles(initialFiles);
    }
  }, [initialFiles]);

  useEffect(() => {
    let active = true;
    const urls: string[] = [];
    if (files.length > 0) {
      setIsParsingMetadata(true);
      Promise.all(files.map(async (file) => {
        const meta = await extractAudioMetadata(file);
        return {
          file,
          title: meta.title || file.name.replace(/\.[^/.]+$/, ""),
          artist: meta.artist || "Unknown Artist",
          album: meta.album || "",
          year: meta.year || null,
          coverBlob: meta.coverBlob,
          coverPreviewUrl: meta.coverPreviewUrl
        };
      })).then((results) => {
        for (const track of results) {
          if (!track.coverPreviewUrl) continue;
          if (active) urls.push(track.coverPreviewUrl);
          else URL.revokeObjectURL(track.coverPreviewUrl);
        }
        if (!active) return;
        setParsedTracks(results);
        setIsParsingMetadata(false);
      }).catch(err => {
        if (!active) return;
        console.error("Failed to parse metadata", err);
        setIsParsingMetadata(false);
      });
    } else {
      setParsedTracks([]);
    }
    return () => {
      active = false;
      urls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [files]);

  function sanitizeStorageKey(name: string): string {
    return name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_.-]/g, '_')
      .replace(/_+/g, '_');
  }

  const handleUpload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user || authData.user.id !== user.id) {
      alert("Your session has expired. Please sign in again before uploading.");
      onClose();
      return;
    }
    if (files.length === 0) return alert("Please select one or more audio files (.mp3 / .wav)");
    
    const globalTitle = formData.get('title') as string;
    const globalArtist = formData.get('artist') as string;
    const globalAlbum = formData.get('album') as string;
    const globalYear = formData.get('year') as string;

    setIsUploading(true);
    setUploadProgress({ completed: 0, total: parsedTracks.length, currentName: "Initializing batch engine..." });

    try {
      let globalCoverUrl = null;
      if (cover) {
        const cleanCoverName = sanitizeStorageKey(cover.name);
        const coverPath = `${user.id}/covers/${Date.now()}-global-${cleanCoverName}`;
        const { error: coverError } = await supabase.storage
          .from('media')
          .upload(coverPath, cover, { upsert: true });
          
        if (coverError) throw coverError;
        globalCoverUrl = coverPath;
      }

      let completedCount = 0;
      const CONCURRENCY_LIMIT = 5;

      const processTrack = async (item: ParsedTrackItem, i: number) => {
        try {
          const cleanFileName = sanitizeStorageKey(item.file.name);
          const musicPath = `${user.id}/music/${Date.now()}-${i}-${cleanFileName}`;
          
          const { error: musicError } = await supabase.storage
            .from('media')
            .upload(musicPath, item.file, { upsert: true });
            
          if (musicError) {
            console.error(`Error uploading file ${item.title}:`, musicError);
            return null;
          }
          
          let trackCoverUrl = globalCoverUrl;
          if (item.coverBlob && !globalCoverUrl) {
            try {
              const coverPath = `${user.id}/covers/${Date.now()}-${i}-embedded.jpg`;
              const { error: itemCoverErr } = await supabase.storage
                .from('media')
                .upload(coverPath, item.coverBlob, { contentType: item.coverBlob.type || 'image/jpeg', upsert: true });
              
              if (!itemCoverErr) {
                trackCoverUrl = coverPath;
              }
            } catch (err) {
              console.warn("Failed to upload embedded cover for track:", item.title, err);
            }
          }

          const finalTitle = files.length === 1 && globalTitle ? globalTitle : item.title;
          const finalArtist = globalArtist || item.artist || "Unknown Artist";
          const finalAlbum = globalAlbum || item.album || null;
          const finalYear = globalYear ? parseInt(globalYear, 10) : item.year;

          completedCount++;
          setUploadProgress({
            completed: completedCount,
            total: parsedTracks.length,
            currentName: finalTitle
          });

          return {
            title: finalTitle,
            artist: finalArtist,
            album: finalAlbum,
            year: finalYear,
            url: musicPath,
            cover_url: trackCoverUrl,
            user_email: user.email,
            user_id: user.id
          };
        } catch (err) {
          console.error("Track upload failed:", item.title, err);
          completedCount++;
          setUploadProgress({
            completed: completedCount,
            total: parsedTracks.length,
            currentName: item.title
          });
          return null;
        }
      };

      const queue = [...parsedTracks.map((item, index) => ({ item, index }))];
      const validResults: Array<{
        title: string;
        artist: string;
        album: string | null;
        year: number | null;
        url: string;
        cover_url: string | null;
        user_email: string;
        user_id: string;
      }> = [];

      const worker = async () => {
        while (queue.length > 0) {
          const next = queue.shift();
          if (next) {
            const res = await processTrack(next.item, next.index);
            if (res) validResults.push(res);
          }
        }
      };

      const workers = Array(Math.min(CONCURRENCY_LIMIT, parsedTracks.length)).fill(0).map(() => worker());
      await Promise.all(workers);

      if (!validResults.length) throw new Error("No tracks could be saved. Check your connection and retry.");
      if (validResults.length > 0) {
        const chunkSize = 50;
        for (let i = 0; i < validResults.length; i += chunkSize) {
          const chunk = validResults.slice(i, i + chunkSize);
          const { error: dbError } = await supabase.from('songs').insert(chunk);
          if (dbError) throw dbError;
        }
      }

      onSuccess();
    } catch (err: any) {
      console.error("Batch upload error:", err);
      const msg = err?.message || err?.error_description || JSON.stringify(err);
      alert(`Batch upload encountered an issue: ${msg}`);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className={styles.modalBackdrop}>
      <div role="dialog" aria-modal="true" aria-label="Add music" className={styles.modalWindow}>
        <div className={styles.modalHead}>
          <h3 className="gradient-text-flashy">
            {files.length > 1 ? `Add ${files.length} tracks` : "Add music"}
          </h3>
          <button aria-label="Close dialog" className="btn-cyber-outline" style={{ padding: '0.4rem' }} onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        
        {!files.length && <button className={styles.addSearch} onClick={onSearch}>
          <Search size={22} />
          <span>Search for a song<small>Find it in your library or on YouTube</small></span>
        </button>}
        <details className={styles.addLink}>
          <summary>Import a YouTube link</summary>
          <YouTubeImport apifyConnected={apifyConnected} disabled={isUploading} onImport={(file) => setFiles([file])} />
        </details>
        <form onSubmit={handleUpload}>
          <div 
            className={`${styles.dropzoneCyber} ${isDropzoneActive ? styles.dropzoneActive : ''}`} 
            role="button" tabIndex={0}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                document.getElementById('musicFileInput')?.click();
              }
            }}
            onClick={() => document.getElementById('musicFileInput')?.click()}
            onDragOver={(e) => { e.preventDefault(); setIsDropzoneActive(true); }}
            onDragLeave={() => setIsDropzoneActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDropzoneActive(false);
              if (e.dataTransfer.files) {
                const dropped = Array.from(e.dataTransfer.files).filter(f => 
                  f.type.startsWith('audio/') || /\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(f.name)
                );
                if (dropped.length > 0) setFiles(dropped);
              }
            }}
          >
            <Music size={36} style={{ color: 'var(--neon-cyan)', margin: '0 auto 0.75rem' }} />
            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
              {files.length > 0 
                ? `${files.length} ${files.length === 1 ? "file" : "files"} selected`
                : "Choose audio files"}
            </div>
            <input 
              id="musicFileInput"
              type="file" 
              accept="audio/*" 
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files) {
                  setFiles(Array.from(e.target.files));
                }
              }}
              required={files.length === 0}
            />
          </div>

          {files.length > 0 && <>
          {isParsingMetadata ? (
            <div style={{ padding: '0.85rem', textAlign: 'center', color: 'var(--neon-cyan)', fontSize: '0.85rem', marginBottom: '1rem' }}>
              <div className="animate-spin-slow" style={{ display: 'inline-block', marginRight: '0.5rem' }}>
                <Sparkles size={16} />
              </div>
              Extracting track names & embedded cover artwork...
            </div>
          ) : parsedTracks.length > 0 && (
            <div style={{ marginBottom: '1.2rem', maxHeight: '180px', overflowY: 'auto', background: 'var(--bg-deep)', padding: '0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--line)' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--neon-pink)', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Detected Tracks ({parsedTracks.length} Songs)
              </div>
              {parsedTracks.map((item, idx) => (
                <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.4rem 0', borderBottom: idx < parsedTracks.length - 1 ? '1px solid var(--line)' : 'none' }}>
                  {item.coverPreviewUrl ? (
                    <img src={item.coverPreviewUrl} alt="Cover" style={{ width: '36px', height: '36px', borderRadius: '6px', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ width: '36px', height: '36px', borderRadius: '6px', background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Music size={18} style={{ color: 'var(--text-muted)' }} />
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.title}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.artist || 'Unknown Artist'} {item.album ? `• ${item.album}` : ''}
                    </div>
                  </div>
                  {item.coverBlob && (
                    <span style={{ fontSize: '0.65rem', background: 'var(--accent-glow)', color: 'var(--neon-cyan)', padding: '0.15rem 0.45rem', borderRadius: '10px', border: '1px solid var(--border-neon)' }}>
                      Own Cover
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          <div style={{ marginBottom: '1.2rem' }}>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
              Album Cover Art (Optional)
            </label>
            <div className={styles.dropzoneCyber} style={{ padding: '1rem' }} onClick={() => document.getElementById('coverFileInput')?.click()}>
              <ImageIcon size={22} style={{ color: 'var(--neon-pink)', margin: '0 auto 0.4rem' }} />
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                {cover ? cover.name : "Choose cover artwork"}
              </div>
              <input 
                id="coverFileInput"
                type="file" 
                accept="image/*" 
                style={{ display: 'none' }}
                onChange={(e) => setCover(e.target.files?.[0] || null)}
              />
            </div>
          </div>

          {files.length <= 1 && (
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Title</label>
              <input 
                name="title" 
                className="input-cyber" 
                placeholder="Song Title" 
                required={files.length === 1}
                key={parsedTracks[0]?.title}
                defaultValue={parsedTracks[0]?.title || ""}
              />
            </div>
          )}
          
          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Artist</label>
            <input 
              name="artist" 
              className="input-cyber" 
              placeholder={files.length > 1 ? "Keep original artists" : "Artist name"}
              key={parsedTracks[0]?.artist}
              defaultValue={files.length === 1 && parsedTracks[0]?.artist !== "Unknown Artist" ? parsedTracks[0]?.artist : ""}
            />
          </div>

          <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem' }}>
            <div style={{ flex: 1 }}>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Album / Era</label>
              <input 
                name="album" 
                className="input-cyber" 
                placeholder="Album name"
                key={parsedTracks[0]?.album}
                defaultValue={files.length === 1 ? parsedTracks[0]?.album : ""}
              />
            </div>
            <div style={{ flex: 1 }}>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Year</label>
              <input 
                name="year" 
                type="number" 
                className="input-cyber" 
                placeholder="Year"
                key={parsedTracks[0]?.year}
                defaultValue={files.length === 1 ? parsedTracks[0]?.year ?? "" : ""}
              />
            </div>
          </div>

          {/* LIVE BATCH UPLOAD PROGRESS BAR */}
          {isUploading && uploadProgress.total > 0 && (
            <div style={{ marginBottom: '1.2rem', padding: '1rem', background: 'var(--accent-glow)', borderRadius: 'var(--radius-md)', border: '1px solid var(--neon-cyan)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.5rem' }}>
                <span>Uploading Tracks ({uploadProgress.completed} / {uploadProgress.total})</span>
                <span style={{ color: 'var(--neon-pink)' }}>{Math.round((uploadProgress.completed / uploadProgress.total) * 100)}%</span>
              </div>
              
              <div className={styles.progressTrackCyber} style={{ height: '8px', marginBottom: '0.5rem' }}>
                <div 
                  className={styles.progressFillCyber} 
                  style={{ width: `${Math.round((uploadProgress.completed / uploadProgress.total) * 100)}%`, transition: 'width 0.2s ease' }}
                ></div>
              </div>
              
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Uploading: <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{uploadProgress.currentName}</span>
              </div>
            </div>
          )}

          <button type="submit" className="btn-neon" style={{ width: '100%' }} disabled={isUploading || isParsingMetadata || parsedTracks.length === 0}>
            {isUploading ? `Uploading ${uploadProgress.completed} / ${uploadProgress.total} Tracks (${Math.round((uploadProgress.completed / (uploadProgress.total || 1)) * 100)}%)` : files.length > 1 ? `Upload ${files.length} Tracks (Full Album)` : "Add to Apollo Library"}
          </button>
          </>}
        </form>
      </div>
    </div>
  );
}

