"use client";

import { flushSync } from "react-dom";
import { useEffect, useState, useRef, useMemo } from "react";
import {
  House, Pencil, Play, Pause, SkipBack, SkipForward, Upload, Music,
  Plus, X, ChevronDown, ChevronRight, Image as ImageIcon, Search,
  Heart, List, Grid, ArrowDownUp, Library, Check,
  RotateCcw, RotateCw, Shuffle, Repeat, Repeat1, ListMusic, ListPlus,
  ArrowUp, ArrowDown, User as UserIcon, LogOut, MonitorPlay, MonitorSpeaker,
} from "lucide-react";
import PlaybackTime from '@/components/PlaybackTime';
import { DeviceConnectDrawer, DeviceIcon, RemoteDeviceBanner } from '@/components/DeviceConnect';
import {
  acceptRemote,
  changeRemote,
  claimTabDevice,
  groupOtherDevices,
  interpolatePosition,
  isSameBrowser,
  saveDeviceName,
  sharedNow,
  syncClock,
  type ConnectCommand,
  type ConnectedDevice,
  type RemotePlaybackState,
  type RepeatMode,
} from '@/lib/device-connect';
import { usePlaylists, forgetPlaylists, PlaylistGoneError } from '@/lib/use-playlists';
import { LINK_SECONDS, MediaLinks, forgetLibrary, readAllRows, readLibrary, saveLibrary } from '@/lib/library-cache';
import { coverExtension, shrinkCover } from '@/lib/cover-image';
import { DEFAULT_PLAYLIST_COLOR } from '@/lib/playlists';
import { useConnectChannel } from '@/lib/use-connect-channel';
import { shortTitle } from '@/lib/song-title';
import { resolveMedia } from '@/lib/private-media';
import {
  PRELOAD_LEAD_SECONDS,
  PRELOAD_MAX_BYTES,
  STALL_RESTART_MS,
  audioMimeType,
  chooseAutoNext,
  chooseShuffled,
  recoveryStep,
  storagePathFromSignedUrl,
} from '@/lib/playback-recovery';
import { deleteSong, removeUnusedSongMedia } from '@/lib/delete-song';
import { useBackgroundSaves } from '@/components/BackgroundSaves';
import { useMissingCovers } from '@/components/MissingCovers';
import SongSearch from '@/components/SongSearch';
import { apifyConnection } from '@/lib/apify-connection';
import { matchesSong } from '@/lib/song-search';
import YouTubeImport from "@/components/YouTubeImport";
import { supabase } from "@/lib/supabase";
import { extractAudioMetadata } from "@/lib/id3";
import styles from "./page.module.css";

import { useAppearance } from '@/components/Appearance';
import MusicHome from '@/components/MusicHome';
import Playing from '@/components/Playing';
import Sheet from '@/components/Sheet';
import Toast, { type Notice } from '@/components/Toast';
import TrackList from '@/components/TrackList';
import EditSong, { type SongDetails } from '@/components/EditSong';
import Volume from '@/components/Volume';
import { cover, spokenName, trackArt, type Song, type Playlist } from '@/components/track-art';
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

function readSetting(name: string) {
  try { return localStorage.getItem('apollo_' + name); } catch { return null; }
}
function saveSetting(name: string, value: string) {
  try { localStorage.setItem('apollo_' + name, value); } catch { /* Kept for this visit only. */ }
}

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
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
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
  /** A result to report in the account dialog that isn't an error. */
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  // Apollo Connect (Spotify Connect-style multi-device playback)
  const [selfDevice, setSelfDevice] = useState<ConnectedDevice | null>(null);
  const [remoteState, setRemoteState] = useState<RemotePlaybackState | null>(null);
  const [isDevicesOpen, setIsDevicesOpen] = useState(false);
  const [localVolume, setLocalVolume] = useState(1);
  /** Playback was asked for but sound has not started, so the position is not moving. */
  const bufferingRef = useRef(false);
  const pendingSeekRef = useRef<{ songId: string; positionSec: number } | null>(null);

  // Dynamic Search, Sort & Filtering State
  const [loadedLibrary, setLoadedLibrary] = useState<string>();
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'title' | 'artist' | 'plays'>('newest');
  /** Where a search looks. Until one is chosen: the library, or YouTube when the library has no match. */
  const [searchPlace, setSearchPlace] = useState<'library' | 'youtube' | null>(null);
  const [youtubeFor, setYoutubeFor] = useState('');
  const [vibeFilter, setVibeFilter] = useState<'all' | keyof typeof filters>('all');
  
  // Next up State
  const [queue, setQueue] = useState<Song[]>([]);
  const [isQueueOpen, setIsQueueOpen] = useState(false);

  // Custom Playlists State
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [editingList, setEditingList] = useState<Playlist>();
  const [selection, setSelection] = useState<string[]>([]);
  const [playlistQuery, setPlaylistQuery] = useState('');
  const [newPlaylistId, setNewPlaylistId] = useState('');
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  const [playlistError, setPlaylistError] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const prevSongRef = useRef<() => void>(() => {});
  const nextSongRef = useRef<() => void>(() => {});
  const lastPositionSyncRef = useRef<number>(0);
  // Background playback: the next track, chosen and downloaded before the current one ends.
  const upNextRef = useRef<{ afterId: string; songId: string } | null>(null);
  const preloadRef = useRef<{ songId: string; objectUrl: string } | null>(null);
  /** The downloaded copy currently loaded in the audio element, freed once another track replaces it. */
  const activeBlobRef = useRef<{ songId: string; objectUrl: string } | null>(null);
  const preloadingRef = useRef<string | null>(null);
  const failuresRef = useRef(new Map<string, number>());
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const libraryVersion = useRef(0);
  const libraryReadAt = useRef(0);
  const readingLibrary = useRef(false);
  const linksRef = useRef<{ owner: string; links: MediaLinks } | null>(null);
  /** Songs heard since the current list started, so shuffle doesn't repeat them. */
  const playedRef = useRef(new Set<string>());
  /** Songs in the order they played, for going back while shuffling. */
  const trailRef = useRef<string[]>([]);
  const accountRef = useRef<string | null>(null);
  const deletedSongs = useRef(new Set<string>());
  const [songToDelete, setSongToDelete] = useState<Song | null>(null);
  const [songToEdit, setSongToEdit] = useState<Song | null>(null);
  const [songToList, setSongToList] = useState<Song | null>(null);
  const [listing, setListing] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [notice, showNotice] = useState<Notice | null>(null);
  const setNotice = (text: string) => showNotice({ text, id: Date.now() });
  const [limit, setLimit] = useState(40);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [playOrder, setPlayOrder] = useState<string[]>([]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => showNotice(null), 2000 + notice.text.length * 35);
    return () => clearTimeout(timer);
  }, [notice]);

  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [isDraggingOverPage, setIsDraggingOverPage] = useState(false);

  const userId = user?.id ?? null;
  const appearance = useAppearance(userId, user?.user_metadata?.apollo_design, authReady);
  const activeApifyAccount = userId && apifyAccount?.id === userId ? apifyAccount : undefined;
  const apifyConnected = activeApifyAccount?.connected === true;

  const syncUser = (nextUser: any | null) => {
    accountRef.current = nextUser?.id ?? null;
    setUser((prev: any) => {
      if (prev?.id === nextUser?.id && prev?.email === nextUser?.email &&
          prev?.user_metadata?.apollo_design === nextUser?.user_metadata?.apollo_design &&
          prev?.user_metadata?.apollo_covers_checked === nextUser?.user_metadata?.apollo_covers_checked) {
        return prev;
      }
      return nextUser;
    });
  };

  // Remember how this browser likes its library and volume.
  useEffect(() => {
    if (readSetting('view') === 'grid') setViewMode('grid');
    const volume = parseFloat(readSetting('volume') ?? '');
    if (volume > 0 && volume <= 1) setLocalVolume(volume);
  }, []);

  useEffect(() => {
    ensurePlaybackAudioSession();
    let mounted = true;
    // Connect starts once this device's clock is measured, or after a moment without an answer.
    const clock = Promise.race([syncClock(), new Promise(resolve => setTimeout(resolve, 1500))]);
    void Promise.all([claimTabDevice(), clock]).then(([device]) => { if (mounted) setSelfDevice(device); });
    let measuredAt = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - measuredAt < 10 * 60_000) return;
      measuredAt = Date.now();
      void syncClock();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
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
    setSongToEdit(null);
    setSongToList(null);
    setDeleting(false);
    setDeleteError('');
    playedRef.current.clear();
    trailRef.current = [];
    libraryReadAt.current = 0;
    if (audioRef.current?.hasAttribute('src')) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    for (const held of [preloadRef.current, activeBlobRef.current]) {
      if (held) URL.revokeObjectURL(held.objectUrl);
    }
    preloadRef.current = null;
    activeBlobRef.current = null;
    upNextRef.current = null;
    failuresRef.current.clear();
    if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
    stallTimerRef.current = null;
    setLoadedLibrary(undefined);
    setLibraryError(null);
    setSongs([]);
    setLikedSongIds([]);
    setCurrentSong(null);
    setQueue([]);
    setPlayOrder([]);
    setActivePlaylistId(null);
    setRemoteState(null);
    setIsDevicesOpen(false);
    setIsModalOpen(false);
    setDroppedFiles([]);
    setVibeFilter('all');
    setSearchQuery('');
    setActiveTab('home');
    setSearchOpen(false);
    setMixOrder(false);
    setIsPlaylistModalOpen(false);
    setIsMobilePlayerExpanded(false);
    if (userId) {
      showCachedLibrary(userId);
      void fetchSongs(userId);
    }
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
      setAuthError(null);
      setAuthInfo('Create an account or sign in to add music to your library.');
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
    setAuthInfo(null);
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
    setAuthInfo(null);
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
        setAuthInfo('Account created. Check your email to confirm it, then sign in.');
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
    setAuthInfo(null);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(authEmail.trim(), {
        redirectTo: typeof window !== 'undefined' ? window.location.origin : 'https://apollo-sepia.vercel.app',
      });
      if (error) throw error;
      setAuthMode('signin');
      setAuthInfo('Password reset link sent. Check your email to choose a new password.');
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
    setAuthInfo(null);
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
    const account = userId;
    // Only this device: signing out of the website shouldn't sign out the phone.
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      setNotice('Couldn’t sign out. Check your connection and try again.');
      return;
    }
    if (account) {
      forgetLibrary(account);
      forgetPlaylists(account);
    }
    linksRef.current = null;
    syncUser(null);
    setSongs([]);
    setCurrentSong(null);
    setQueue([]);
    setRemoteState(null);
    setIsDevicesOpen(false);
    setIsAuthModalOpen(false);
  };

  function openPlaylist(playlist?: Playlist, first?: Song) {
    requireAccount(() => {
      setEditingList(playlist);
      setNewPlaylistName(playlist?.name ?? '');
      setSelection(playlist?.songIds ?? (first ? [first.id] : []));
      setPlaylistQuery('');
      setConfirmingDelete(false);
      setNewPlaylistId(crypto.randomUUID());
      setPlaylistError('');
      setIsPlaylistModalOpen(true);
    });
  }

  async function toggleInPlaylist(playlist: Playlist, song: Song) {
    if (listing) return;
    const has = playlist.songIds.includes(song.id);
    const songIds = has ? playlist.songIds.filter(id => id !== song.id) : [...playlist.songIds, song.id];
    setListing(playlist.id);
    setPlaylistError('');
    try {
      await library.save({ ...playlist, songIds }, false);
      if (accountRef.current !== song.user_id) return;
      connect.playlistsChanged();
      setNotice(`${has ? 'Removed from' : 'Added to'} ${playlist.name}`);
    } catch (error) {
      console.error('Playlist change failed', error);
      setPlaylistError(error instanceof PlaylistGoneError ? error.message : 'Couldn’t change this playlist. Check your connection and try again.');
    } finally {
      setListing('');
    }
  }

  /** Saves edited details. Throws when they did not reach the account. */
  async function saveSong(song: Song, details: SongDetails) {
    const account = userId;
    if (!account || song.user_id !== account) return;
    const media = supabase.storage.from('media');
    const { cover: chosenCover, ...changes } = details;
    let coverPath: string | null | undefined = chosenCover === null ? null : undefined;
    if (chosenCover) {
      const image = await shrinkCover(chosenCover);
      coverPath = `${account}/covers/${crypto.randomUUID()}.${coverExtension(image.type)}`;
      const { error } = await media.upload(coverPath, image, { contentType: image.type || 'image/jpeg', cacheControl: '31536000' });
      if (error) throw error;
    }
    const update = coverPath === undefined ? changes : { ...changes, cover_url: coverPath };
    await changeLibrary(async () => {
      const { data, error } = await supabase.from('songs').update(update).eq('id', song.id).eq('user_id', account).select('id').maybeSingle();
      if (!error && data) return;
      if (coverPath) void media.remove([coverPath]);
      throw error ?? new Error('This song was deleted on another device.');
    });
    if (accountRef.current !== account) return;
    setSongToEdit(null);
    setNotice('Song updated');
    const previous = song.cover_url && storagePathFromSignedUrl(song.cover_url);
    await fetchSongs(account);
    if (coverPath !== undefined && previous) {
      await removeUnusedSongMedia({ url: '', cover_url: previous }, account).catch(error => console.error('Old cover could not be removed', error));
    }
  }

  async function savePlaylist() {
    if (!newPlaylistName.trim() || savingPlaylist) return;
    const updated = {
      id: editingList?.id || newPlaylistId,
      name: newPlaylistName.trim(),
      color: editingList?.color || DEFAULT_PLAYLIST_COLOR,
      songIds: selection,
    };
    if (await changePlaylists(() => library.save(updated, !editingList), 'Couldn’t save this playlist. Check your connection and try again.')) {
      switchLibrary('my-library', updated.id);
    }
  }

  async function deletePlaylist() {
    if (!editingList || savingPlaylist) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    const { id } = editingList;
    if (await changePlaylists(() => library.remove(id), 'Couldn’t delete this playlist. Check your connection and try again.')) {
      if (activePlaylistId === id) switchLibrary('my-library');
      setNotice('Playlist deleted');
    }
  }

  /** Runs one change from the editor. The editor stays open, with a message, if it did not reach the account. */
  async function changePlaylists(change: () => Promise<void>, failure: string) {
    const account = userId;
    setSavingPlaylist(true);
    setPlaylistError('');
    try {
      await change();
      if (accountRef.current !== account) return false;
      connect.playlistsChanged();
      setIsPlaylistModalOpen(false);
      return true;
    } catch (error) {
      console.error('Playlist change failed', error);
      if (accountRef.current === account) setPlaylistError(error instanceof PlaylistGoneError ? error.message : failure);
      return false;
    } finally {
      setSavingPlaylist(false);
    }
  }

  const library = usePlaylists(userId);
  const { playlists } = library;

  // Apollo Connect: the transport lives in useConnectChannel; this component
  // owns the player and decides what each state change or command does.
  const connect = useConnectChannel(userId, selfDevice, {
    localState: () => (remoteStateRef.current || !currentSongRef.current ? null : buildLocalState()),
    isPlayingLocally: () => isPlayingRef.current,
    isRemoteActive: () => Boolean(remoteStateRef.current),
    onPlaylists: () => { void library.reload(); },
    onLibrary: missed => {
      if (missed && (readingLibrary.current || Date.now() - libraryReadAt.current < 30_000)) return;
      void fetchSongs(userId);
    },
    onRemote: (incoming, saved) => {
      const state = acceptRemote(remoteStateRef.current, incoming, saved);
      if (!state) return;
      pauseLocalForRemote();
      remoteStateRef.current = state;
      setRemoteState(state);
    },
    onCommand: command => commandHandlerRef.current(command),
  });
  const { onlineDevices } = connect;
  const songsById = useMemo(() => new Map(songs.map(song => [song.id, song])), [songs]);
  const isRemoteActive = Boolean(remoteState && selfDevice && remoteState.activeDeviceId !== selfDevice.id);
  // One entry per browser: other tabs of this browser are not listed as devices.
  const otherDevices = useMemo(
    () => groupOtherDevices(onlineDevices, selfDevice?.id, remoteState?.activeDeviceId),
    [onlineDevices, selfDevice?.id, remoteState?.activeDeviceId],
  );
  const isOtherTabActive = isRemoteActive && isSameBrowser(remoteState?.activeDeviceId, selfDevice?.id);
  const isRemoteDeviceOnline = Boolean(
    remoteState && onlineDevices.some(device => device.id === remoteState.activeDeviceId),
  );
  const displaySong = isRemoteActive
    ? (remoteState?.songId ? songsById.get(remoteState.songId) ?? null : null)
    : currentSong;
  const displayPlaying = isRemoteActive ? Boolean(remoteState?.isPlaying) : isPlaying;
  const displayShuffle = isRemoteActive ? Boolean(remoteState?.isShuffle) : isShuffle;
  const displayRepeat: RepeatMode = isRemoteActive ? (remoteState?.repeatMode ?? 'off') : repeatMode;
  const displayQueue = useMemo(
    () => (isRemoteActive
      ? (remoteState?.queueIds ?? []).map(id => songsById.get(id)).filter((item): item is Song => Boolean(item))
      : queue),
    [isRemoteActive, remoteState?.queueIds, songsById, queue],
  );
  const displayVolume = isRemoteActive ? (remoteState?.volume ?? 1) : localVolume;
  const activeDeviceId = isRemoteActive && remoteState ? remoteState.activeDeviceId : (selfDevice?.id ?? '');
  const activeDeviceName = isRemoteActive && remoteState
    ? (isOtherTabActive ? 'another tab' : remoteState.activeDeviceName)
    : (selfDevice?.name ?? 'This device');
  const activeDeviceKind = isRemoteActive && remoteState ? remoteState.activeDeviceKind : (selfDevice?.kind ?? 'desktop');

  const songsRef = useRef(songs);
  const songsByIdRef = useRef(songsById);
  const currentSongRef = useRef(currentSong);
  const isPlayingRef = useRef(isPlaying);
  const queueRef = useRef(queue);
  const isShuffleRef = useRef(isShuffle);
  const repeatModeRef = useRef(repeatMode);
  const localVolumeRef = useRef(localVolume);
  const remoteStateRef = useRef(remoteState);
  const selfDeviceRef = useRef(selfDevice);
  const userIdRef = useRef(userId);
  const commandHandlerRef = useRef<(command: ConnectCommand) => void>(() => {});

  useEffect(() => { songsRef.current = songs; }, [songs]);
  useEffect(() => { songsByIdRef.current = songsById; }, [songsById]);
  useEffect(() => { currentSongRef.current = currentSong; }, [currentSong]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { queueRef.current = queue; }, [queue]);
  useEffect(() => { isShuffleRef.current = isShuffle; }, [isShuffle]);
  useEffect(() => { repeatModeRef.current = repeatMode; }, [repeatMode]);
  useEffect(() => {
    localVolumeRef.current = localVolume;
    if (audioRef.current) audioRef.current.volume = localVolume;
  }, [localVolume]);
  useEffect(() => { remoteStateRef.current = remoteState; }, [remoteState]);
  useEffect(() => { selfDeviceRef.current = selfDevice; }, [selfDevice]);
  useEffect(() => { userIdRef.current = userId; }, [userId]);

  const buildLocalState = (overrides: Partial<RemotePlaybackState> = {}): RemotePlaybackState | null => {
    const dev = selfDeviceRef.current;
    if (!dev) return null;
    const player = audioRef.current;
    const song = currentSongRef.current;
    const duration = player && Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0;
    const waiting = pendingSeekRef.current;
    const position = waiting && waiting.songId === song?.id ? waiting.positionSec
      : player && Number.isFinite(player.currentTime) && player.currentTime >= 0 ? player.currentTime : 0;
    const state: RemotePlaybackState = {
      activeDeviceId: dev.id,
      activeDeviceName: dev.name,
      activeDeviceKind: dev.kind,
      songId: song?.id ?? null,
      positionSec: duration > 0 ? Math.min(position, duration) : position,
      durationSec: duration,
      isPlaying: isPlayingRef.current,
      volume: localVolumeRef.current,
      isShuffle: isShuffleRef.current,
      repeatMode: repeatModeRef.current,
      queueIds: queueRef.current.map(item => item.id),
      updatedAt: sharedNow(),
      ...overrides,
    };
    return { ...state, isBuffering: state.isPlaying && bufferingRef.current };
  };

  const publishLocalState = (overrides: Partial<RemotePlaybackState> = {}, persistNow = true) => {
    if (remoteStateRef.current) return;
    const state = buildLocalState(overrides);
    if (state) connect.publish(state, persistNow);
  };

  const broadcastClaim = (state: RemotePlaybackState) => connect.claim(state);

  const sendCommand = (targetDeviceId: string, command: ConnectCommand) => {
    if (connect.live === false && command.type !== 'pause') {
      setNotice('Live sync is unavailable, so the other device may not respond. Switch playback here instead.');
    }
    connect.sendCommand(targetDeviceId, command);
  };

  const pauseLocalForRemote = () => {
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    isPlayingRef.current = false;
  };

  /**
   * The source to load for a track: its downloaded copy when there is one,
   * otherwise its streaming link. Frees the copy of the track it replaces.
   */
  const takeSource = (song: Song) => {
    const held = preloadRef.current;
    let next: { songId: string; objectUrl: string } | null = null;
    if (held?.songId === song.id) {
      next = held;
      preloadRef.current = null;
    }
    const previous = activeBlobRef.current;
    if (previous && previous.objectUrl !== next?.objectUrl) URL.revokeObjectURL(previous.objectUrl);
    activeBlobRef.current = next;
    return next?.objectUrl ?? song.url;
  };

  const isLoaded = (player: HTMLAudioElement, song: Song) =>
    player.src === song.url ||
    (activeBlobRef.current?.songId === song.id && player.src === activeBlobRef.current.objectUrl);

  const startLocalPlayback = (
    song: Song,
    positionSec = 0,
    autoPlay = true,
    onBlocked?: () => void,
  ) => {
    const player = audioRef.current;
    setCurrentSong(song);
    currentSongRef.current = song;
    if (!player || !song.url) return;

    ensurePlaybackAudioSession();
    const sameTrack = isLoaded(player, song);
    if (!sameTrack) {
      pendingSeekRef.current = positionSec > 0 ? { songId: song.id, positionSec } : null;
      player.src = takeSource(song);
    } else if (positionSec >= 0) {
      try {
        player.currentTime = positionSec;
      } catch {
        pendingSeekRef.current = { songId: song.id, positionSec };
      }
    }
    player.volume = localVolumeRef.current;

    if (autoPlay) {
      setIsPlaying(true);
      isPlayingRef.current = true;
      const playPromise = player.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          setIsPlaying(false);
          isPlayingRef.current = false;
          if (onBlocked) onBlocked();
          else console.warn("Playback could not start", err);
        });
      }
    } else {
      player.pause();
      setIsPlaying(false);
      isPlayingRef.current = false;
    }
  };

  const switchToThisDevice = () => {
    const dev = selfDeviceRef.current;
    const remote = remoteStateRef.current;
    if (!dev || !remote) return;

    const targetPos = interpolatePosition(remote);
    const targetSong = remote.songId ? songsByIdRef.current.get(remote.songId) ?? null : null;
    const restoredQueue = remote.queueIds
      .map(id => songsByIdRef.current.get(id))
      .filter((item): item is Song => Boolean(item));

    sendCommand(remote.activeDeviceId, { type: 'pause' });

    const now = sharedNow();
    connect.claimedAtRef.current = now;
    remoteStateRef.current = null;
    setRemoteState(null);
    setQueue(restoredQueue);
    queueRef.current = restoredQueue;
    setIsShuffle(remote.isShuffle);
    isShuffleRef.current = remote.isShuffle;
    setRepeatMode(remote.repeatMode);
    repeatModeRef.current = remote.repeatMode;
    setLocalVolume(remote.volume);
    localVolumeRef.current = remote.volume;

    if (targetSong?.url) {
      startLocalPlayback(targetSong, targetPos, remote.isPlaying, () => {
        setNotice('Ready on this device — tap Play to start audio');
      });
    } else {
      setCurrentSong(null);
      currentSongRef.current = null;
      setIsPlaying(false);
      isPlayingRef.current = false;
    }

    const state = buildLocalState({
      songId: targetSong?.id ?? null,
      positionSec: targetPos,
      durationSec: remote.durationSec,
      isPlaying: Boolean(targetSong?.url && remote.isPlaying),
      volume: remote.volume,
      isShuffle: remote.isShuffle,
      repeatMode: remote.repeatMode,
      queueIds: restoredQueue.map(item => item.id),
      updatedAt: now,
    });
    if (state) broadcastClaim(state);
    setNotice(`Switched to ${dev.name}`);
  };

  const selectDevice = (device: ConnectedDevice) => {
    const dev = selfDeviceRef.current;
    if (!dev) return;
    if (device.id === dev.id) {
      switchToThisDevice();
      return;
    }

    const sourceState = remoteStateRef.current ?? buildLocalState();
    if (!sourceState) return;
    const positionSec = remoteStateRef.current ? interpolatePosition(remoteStateRef.current) : sourceState.positionSec;
    const prevActiveId = sourceState.activeDeviceId;

    if (prevActiveId === dev.id) {
      pauseLocalForRemote();
    } else {
      sendCommand(prevActiveId, { type: 'pause' });
    }

    sendCommand(device.id, {
      type: 'transfer_here',
      songId: sourceState.songId,
      positionSec,
      isPlaying: sourceState.isPlaying,
      volume: sourceState.volume,
      isShuffle: sourceState.isShuffle,
      repeatMode: sourceState.repeatMode,
      queueIds: sourceState.queueIds,
    });

    const nextRemote: RemotePlaybackState = {
      activeDeviceId: device.id,
      activeDeviceName: device.name,
      activeDeviceKind: device.kind,
      songId: sourceState.songId,
      positionSec,
      durationSec: sourceState.durationSec,
      isPlaying: sourceState.isPlaying,
      volume: sourceState.volume,
      isShuffle: sourceState.isShuffle,
      repeatMode: sourceState.repeatMode,
      queueIds: sourceState.queueIds,
      updatedAt: sharedNow(),
      isBuffering: true,
    };
    remoteStateRef.current = nextRemote;
    setRemoteState(nextRemote);
    setNotice(`Switched to ${device.name}`);
  };

  const handleRenameSelf = (rawName: string) => {
    const dev = selfDeviceRef.current;
    if (!dev) return;
    const name = saveDeviceName(rawName);
    const updated: ConnectedDevice = { ...dev, name };
    setSelfDevice(updated);
    selfDeviceRef.current = updated;
    connect.track(updated);
    if (!remoteStateRef.current && currentSongRef.current) {
      publishLocalState({ activeDeviceName: name }, true);
    }
  };


  // Send the exact position every few seconds while playing, so other devices
  // never drift. The publisher saves it to the database every 15 seconds, for
  // laptops that open Apollo later while the phone is locked.
  useEffect(() => {
    if (!userId || !selfDevice || isRemoteActive || !isPlaying || !currentSong) return;
    const timer = setInterval(() => {
      publishLocalState({}, false);
    }, 5_000);
    return () => clearInterval(timer);
  }, [userId, selfDevice, isRemoteActive, isPlaying, currentSong?.id]);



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
            setAuthError(null);
            setAuthInfo('Create an account or sign in to add music to your library.');
            setIsAuthModalOpen(true);
          }
        } else {
          setNotice('Those files aren’t audio. Try MP3, WAV, FLAC, M4A, OGG or AAC.');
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

  function mediaLinks(owner: string) {
    if (linksRef.current?.owner !== owner) linksRef.current = { owner, links: new MediaLinks(owner) };
    return linksRef.current!.links;
  }

  function showSongs(owner: string, list: Song[]) {
    const available = list.filter(song => !deletedSongs.current.has(song.id));
    // Nothing new: keep the same objects, so the page has nothing to redraw.
    setSongs(shown => (JSON.stringify(shown) === JSON.stringify(available) ? shown : available));
    setLoadedLibrary(owner);
    setLikedSongIds(available.filter(song => song.is_liked).map(song => song.id));
  }

  /** Opens with the library from the last visit while the account's own copy loads. */
  function showCachedLibrary(owner: string) {
    const rows = readLibrary(owner);
    if (!rows.length) return;
    const version = libraryVersion.current;
    const links = mediaLinks(owner);
    void resolveMedia<Song>(rows, async paths => links.known(paths)).then(list => {
      if (libraryVersion.current !== version + 1 || accountRef.current !== owner || libraryReadAt.current) return;
      // Links from the last visit may have run out. Without any, wait for the new ones.
      if (list.some(song => song.url)) showSongs(owner, list);
    });
  }

  const fetchSongs = async (userId = user?.id) => {
    if (!userId) return;
    const version = ++libraryVersion.current;
    readingLibrary.current = true;
    setLibraryError(null);
    try {
      const rows = await readAllRows<Song>(async (from, to) => {
        const { data, error } = await supabase
          .from('songs')
          .select('id, title, artist, album, year, genre, url, cover_url, is_liked, plays, created_at, user_id')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to);
        if (error) throw error;
        return data;
      });
      if (libraryVersion.current !== version) return;
      const links = mediaLinks(userId);
      const used = new Set<string>();
      const media = supabase.storage.from('media');
      const privateSongs = await resolveMedia<Song>(rows, paths => {
        for (const path of paths) used.add(path);
        return links.sign(paths, async stale => {
          const result = await media.createSignedUrls(stale, LINK_SECONDS);
          if (result.error) throw result.error;
          return result.data;
        });
      });
      if (libraryVersion.current !== version) return;
      libraryReadAt.current = Date.now();
      showSongs(userId, privateSongs);
      links.save(used);
      saveLibrary(userId, rows);
    } catch (e) {
      if (libraryVersion.current !== version) return;
      console.error("Failed to fetch songs from Supabase", e);
      // Music already on the screen stays there: one dropped request must not empty the library.
      if (songsRef.current.length) return;
      setLibraryError(e instanceof Error ? e.message : 'Your library could not be loaded.');
    } finally {
      if (libraryVersion.current === version) readingLibrary.current = false;
    }
  };

  /** Saves a change to the library. A read that started before it would undo it on screen, so that read is repeated. */
  async function changeLibrary<T>(change: () => Promise<T>): Promise<T> {
    const owner = accountRef.current;
    const interrupted = readingLibrary.current;
    libraryVersion.current++;
    readingLibrary.current = false;
    try {
      const result = await change();
      if (accountRef.current === owner) connect.libraryChanged();
      return result;
    } finally {
      if (interrupted && owner && accountRef.current === owner) void fetchSongs(owner);
    }
  }

  // Music added or changed on another device shows up when this one is opened again.
  useEffect(() => {
    if (!userId) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible' || readingLibrary.current) return;
      if (Date.now() - libraryReadAt.current > 60_000) void fetchSongs(userId);
    };
    const offline = () => setNotice('You’re offline. Music needs an internet connection.');
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', offline);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', offline);
    };
  }, [userId]);

  // Keep the player and queue on the newest title, cover and link of each song.
  useEffect(() => {
    const byId = new Map(songs.map(song => [song.id, song]));
    setQueue(list => (list.some(song => byId.has(song.id) && byId.get(song.id) !== song)
      ? list.map(song => byId.get(song.id) ?? song) : list));
    setCurrentSong(current => {
      const fresh = current && byId.get(current.id);
      if (!fresh || !current || (['title', 'artist', 'album', 'year', 'cover_url'] as const).every(key => fresh[key] === current[key])) return current;
      return { ...fresh, url: current.url };
    });
  }, [songs]);

  const saves = useBackgroundSaves(userId, () => {
    if (userId && accountRef.current === userId) {
      void fetchSongs(userId).then(() => connect.libraryChanged());
      setNotice('Saved to Apollo');
    }
  });

  const missingCovers = useMissingCovers({
    owner: userId, songs, finished: !!user?.user_metadata?.apollo_covers_checked,
    onFound: () => {
      if (userId && accountRef.current === userId) void fetchSongs(userId).then(() => connect.libraryChanged());
    },
    onNotice: setNotice,
  });

  async function confirmDeleteSong() {
    if (!songToDelete || !userId || songToDelete.user_id !== userId || deleting) return;
    const id = songToDelete.id;
    setDeleting(true);
    setDeleteError('');

    let removed: Awaited<ReturnType<typeof deleteSong>>;
    try {
      removed = await changeLibrary(() => deleteSong(id, userId));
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
    library.forgetSong(id);
    connect.playlistsChanged();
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
    const isCurrentlyLiked = likedSongIds.includes(id);
    const newLikedState = !isCurrentlyLiked;

    setLikedSongIds(prev =>
      newLikedState ? [...prev, id] : prev.filter(item => item !== id)
    );
    setSongs(prev =>
      prev.map(s => s.id === id ? { ...s, is_liked: newLikedState } : s)
    );

    try {
      await changeLibrary(async () => {
        const { error } = await supabase.from('songs').update({ is_liked: newLikedState }).eq('id', id).eq('user_id', user.id);
        if (error) throw error;
      });
    } catch (err) {
      if (accountRef.current !== user.id) return;
      setNotice('Couldn’t update your favorites. Check your connection and try again.');
      setLikedSongIds(prev => (newLikedState ? prev.filter(item => item !== id) : [...prev, id]));
      setSongs(prev => prev.map(s => s.id === id ? { ...s, is_liked: isCurrentlyLiked } : s));
      console.error("Failed to update like status in Supabase", err);
    }
  };

  /** Counts one more play, here and in the account. */
  const countPlay = (id: string) => {
    const account = userIdRef.current;
    const plays = (songsByIdRef.current.get(id)?.plays || 0) + 1;
    setSongs(prev => prev.map(s => s.id === id ? { ...s, plays } : s));
    if (account) void supabase.from('songs').update({ plays }).eq('id', id).eq('user_id', account).then(({ error }) => {
      if (error) console.error('Failed to update play count in Supabase', error);
    });
  };

  const playSong = (chosen: Song, fromLibrary = false) => {
    if (!user || chosen.user_id !== user.id) return;
    const song = songsByIdRef.current.get(chosen.id) ?? chosen;
    if (!song.url) {
      setNotice('Audio unavailable. Reload your library to try again.');
      return;
    }
    if (fromLibrary) {
      setMixOrder(activeTab === 'mix' && !searching);
      setPlayOrder(displayedSongs.map(item => item.id));
    }

    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      if (isRemoteDeviceOnline) {
        if (remote.songId === song.id) {
          togglePlay();
          return;
        }
        sendCommand(remote.activeDeviceId, { type: 'play_song', songId: song.id, autoPlay: true });
        const nextRemote = changeRemote(remote, {
          songId: song.id,
          positionSec: 0,
          isPlaying: true,
          isBuffering: true,
        });
        remoteStateRef.current = nextRemote;
        setRemoteState(nextRemote);
        return;
      }
      // Active device is locked/offline — claim playback smoothly on this device.
      connect.claimedAtRef.current = sharedNow();
      remoteStateRef.current = null;
      setRemoteState(null);
    }

    if (currentSong?.id === song.id) {
      togglePlay();
      return;
    }

    ensurePlaybackAudioSession();

    setCurrentSong(song);
    currentSongRef.current = song;

    const claimNow = sharedNow();
    connect.claimedAtRef.current = claimNow;
    if (audioRef.current) {
      pendingSeekRef.current = null;
      audioRef.current.src = takeSource(song);
      audioRef.current.volume = localVolumeRef.current;
      const playPromise = audioRef.current.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          setIsPlaying(false);
          console.warn("Playback could not start", err);
        });
      }
    }

    const claimed = buildLocalState({
      songId: song.id,
      positionSec: 0,
      isPlaying: true,
      updatedAt: claimNow,
    });
    if (claimed) broadcastClaim(claimed);

    countPlay(song.id);
  };

  const togglePlay = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      if (isRemoteDeviceOnline) {
        const nextPlaying = !remote.isPlaying;
        sendCommand(remote.activeDeviceId, { type: nextPlaying ? 'play' : 'pause' });
        const nextRemote = changeRemote(remote, { isPlaying: nextPlaying });
        remoteStateRef.current = nextRemote;
        setRemoteState(nextRemote);
      } else {
        switchToThisDevice();
      }
      return;
    }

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

  const addToQueue = (song: Song, next = false) => {
    const place = <T,>(list: T[], item: T) => (next ? [item, ...list] : [...list, item]);
    const added = next ? 'Playing next' : 'Added to queue';
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      sendCommand(remote.activeDeviceId, { type: 'add_queue', songId: song.id, next });
      const nextRemote = changeRemote(remote, { queueIds: place(remote.queueIds, song.id) });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      setNotice(added);
      return;
    }
    setQueue(prev => {
      const updated = place(prev, song);
      queueRef.current = updated;
      if (currentSongRef.current) publishLocalState({ queueIds: updated.map(item => item.id) }, true);
      return updated;
    });
    setNotice(added);
  };

  const removeFromQueue = (index: number) => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      sendCommand(remote.activeDeviceId, { type: 'remove_queue', index });
      const nextRemote = changeRemote(remote, { queueIds: remote.queueIds.filter((_, i) => i !== index) });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    setQueue(prev => {
      const updated = prev.filter((_, i) => i !== index);
      queueRef.current = updated;
      if (currentSongRef.current) publishLocalState({ queueIds: updated.map(item => item.id) }, true);
      return updated;
    });
  };

  const moveQueueItem = (index: number, direction: 'up' | 'down') => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      const targetIdx = direction === 'up' ? index - 1 : index + 1;
      if (targetIdx < 0 || targetIdx >= remote.queueIds.length) return;
      sendCommand(remote.activeDeviceId, { type: 'move_queue', index, direction });
      const nextIds = [...remote.queueIds];
      const temp = nextIds[index];
      nextIds[index] = nextIds[targetIdx];
      nextIds[targetIdx] = temp;
      const nextRemote = changeRemote(remote, { queueIds: nextIds });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    setQueue(prev => {
      const newQ = [...prev];
      const targetIdx = direction === 'up' ? index - 1 : index + 1;
      if (targetIdx < 0 || targetIdx >= newQ.length) return prev;
      const temp = newQ[index];
      newQ[index] = newQ[targetIdx];
      newQ[targetIdx] = temp;
      queueRef.current = newQ;
      if (currentSongRef.current) publishLocalState({ queueIds: newQ.map(item => item.id) }, true);
      return newQ;
    });
  };

  const clearQueue = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      sendCommand(remote.activeDeviceId, { type: 'clear_queue' });
      const nextRemote = changeRemote(remote, { queueIds: [] });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    setQueue([]);
    queueRef.current = [];
    if (currentSongRef.current) publishLocalState({ queueIds: [] }, true);
  };

  const handleRemoteSeek = (seconds: number) => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (!remote || !dev || remote.activeDeviceId === dev.id) return;
    const clamped = remote.durationSec > 0 ? Math.max(0, Math.min(remote.durationSec, seconds)) : Math.max(0, seconds);
    sendCommand(remote.activeDeviceId, { type: 'seek', positionSec: clamped });
    const nextRemote = changeRemote(remote, { positionSec: clamped });
    remoteStateRef.current = nextRemote;
    setRemoteState(nextRemote);
  };

  const handleVolumeChange = (volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      sendCommand(remote.activeDeviceId, { type: 'set_volume', volume: clamped });
      const nextRemote = changeRemote(remote, { volume: clamped });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    setLocalVolume(clamped);
    localVolumeRef.current = clamped;
    if (audioRef.current) audioRef.current.volume = clamped;
    if (clamped > 0) saveSetting('volume', String(clamped));
    if (currentSongRef.current) publishLocalState({ volume: clamped }, false);
  };

  const skipForward10 = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      handleRemoteSeek(interpolatePosition(remote) + 10);
      return;
    }
    if (audioRef.current) {
      audioRef.current.currentTime = Math.min(audioRef.current.duration || 0, audioRef.current.currentTime + 10);
      publishLocalState({}, true);
    }
  };

  const skipBackward10 = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      handleRemoteSeek(interpolatePosition(remote) - 10);
      return;
    }
    if (audioRef.current) {
      audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 10);
      publishLocalState({}, true);
    }
  };

  const toggleShuffle = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      const nextShuffle = !remote.isShuffle;
      sendCommand(remote.activeDeviceId, { type: 'set_shuffle', isShuffle: nextShuffle });
      const nextRemote = changeRemote(remote, { isShuffle: nextShuffle });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    setIsShuffle(prev => {
      const next = !prev;
      isShuffleRef.current = next;
      if (currentSongRef.current) publishLocalState({ isShuffle: next }, true);
      return next;
    });
  };

  const toggleRepeatMode = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      const nextMode: RepeatMode = remote.repeatMode === 'off' ? 'all' : remote.repeatMode === 'all' ? 'track' : 'off';
      sendCommand(remote.activeDeviceId, { type: 'set_repeat', repeatMode: nextMode });
      const nextRemote = changeRemote(remote, { repeatMode: nextMode });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    setRepeatMode(prev => {
      const next: RepeatMode = prev === 'off' ? 'all' : prev === 'all' ? 'track' : 'off';
      repeatModeRef.current = next;
      if (currentSongRef.current) publishLocalState({ repeatMode: next }, true);
      return next;
    });
  };

  const playingList = useMemo(() => {
    const byId = new Map(songs.map(song => [song.id, song]));
    return playOrder.length ? playOrder.map(id => byId.get(id)).filter((song): song is Song => !!song) : songs;
  }, [playOrder, songs]);

  // A new order means a new choice of next track.
  useEffect(() => { upNextRef.current = null; }, [isShuffle, repeatMode, playOrder]);
  useEffect(() => { playedRef.current.clear(); }, [playOrder]);
  useEffect(() => {
    const id = currentSong?.id;
    if (!id) return;
    playedRef.current.add(id);
    if (trailRef.current.at(-1) !== id) trailRef.current = [...trailRef.current.slice(-199), id];
  }, [currentSong?.id, playOrder]);

  function stepTrack(step: number, automatic = false) {
    if (!currentSong || !playingList.length) return;
    const index = playingList.findIndex(track => track.id === currentSong.id);
    const count = playingList.length;
    if (automatic && !isShuffle && repeatMode === 'off' && index === count - 1) return;
    // Play the track that was already chosen and downloaded, so shuffle and the download agree.
    const planned = (automatic || (isShuffle && step > 0)) && upNextRef.current?.afterId === currentSong.id
      ? playingList.find(item => item.id === upNextRef.current?.songId)
      : undefined;
    const track = planned ?? (isShuffle && step > 0 ? chooseShuffled(playingList, currentSong.id, playedRef.current) : null)
      ?? playingList[(index + step + count) % count];
    if (track.id === currentSong.id && audioRef.current) {
      audioRef.current.currentTime = 0;
      if (audioRef.current.paused) togglePlay();
    } else playSong(track);
  }

  /** Back to the start of a song that is under way, otherwise to the one before it. */
  function stepBack() {
    const player = audioRef.current;
    if (player && currentSong && player.currentTime > 3) {
      player.currentTime = 0;
      return;
    }
    const trail = trailRef.current;
    if (isShuffle && trail.at(-1) === currentSong?.id) {
      // Songs deleted since they played are passed over.
      let at = trail.length - 2;
      while (at >= 0 && (!songsById.has(trail[at]) || trail[at] === currentSong?.id)) at--;
      const before = at >= 0 ? songsById.get(trail[at]) : undefined;
      if (before) {
        trailRef.current = trail.slice(0, at + 1);
        playSong(before);
        return;
      }
    }
    stepTrack(-1);
  }

  function playQueuedTrack(index: number) {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      const songId = remote.queueIds[index];
      if (!songId) return;
      sendCommand(remote.activeDeviceId, { type: 'play_queued', index });
      const nextRemote = changeRemote(remote, {
        songId,
        positionSec: 0,
        isPlaying: true,
        queueIds: remote.queueIds.filter((_, i) => i !== index),
        isBuffering: true,
      });
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    const track = queue[index];
    if (!track) return;
    removeFromQueue(index);
    if (track.id === currentSong?.id && audioRef.current) {
      audioRef.current.currentTime = 0;
      if (audioRef.current.paused) togglePlay();
    } else playSong(track);
  }

  const nextSong = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      sendCommand(remote.activeDeviceId, { type: 'next' });
      return;
    }
    if (queue.length) playQueuedTrack(0);
    else stepTrack(1);
  };

  const prevSong = () => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      sendCommand(remote.activeDeviceId, { type: 'prev' });
      return;
    }
    stepBack();
  };

  const handleSongEnd = () => {
    if (repeatMode === 'track' && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch((err) => {
        setIsPlaying(false);
        console.warn("Track repeat playback could not restart", err);
      });
      return;
    }
    if (queue.length) playQueuedTrack(0);
    else stepTrack(1, true);
  };

  commandHandlerRef.current = (command: ConnectCommand) => {
    const player = audioRef.current;
    switch (command.type) {
      case 'play':
        if (player && currentSongRef.current) {
          ensurePlaybackAudioSession();
          player.play().catch(() => {
            setIsPlaying(false);
            publishLocalState({ isPlaying: false }, true);
          });
        }
        break;
      case 'pause':
        if (player && !player.paused) player.pause();
        break;
      case 'toggle':
        togglePlay();
        break;
      case 'seek':
        if (player && Number.isFinite(command.positionSec)) {
          const target = player.duration > 0 ? Math.min(player.duration, Math.max(0, command.positionSec)) : Math.max(0, command.positionSec);
          player.currentTime = target;
          publishLocalState({ positionSec: target }, true);
        }
        break;
      case 'next':
        if (queueRef.current.length) playQueuedTrack(0);
        else stepTrack(1);
        break;
      case 'prev':
        stepBack();
        break;
      case 'play_song': {
        const track = songsByIdRef.current.get(command.songId);
        if (track?.url) {
          startLocalPlayback(track, 0, command.autoPlay !== false);
          if (command.autoPlay !== false) countPlay(track.id);
          publishLocalState({ songId: track.id, positionSec: 0, isPlaying: command.autoPlay !== false }, true);
        }
        break;
      }
      case 'set_volume': {
        const clamped = Math.max(0, Math.min(1, command.volume));
        setLocalVolume(clamped);
        localVolumeRef.current = clamped;
        if (player) player.volume = clamped;
        publishLocalState({ volume: clamped }, false);
        break;
      }
      case 'set_shuffle':
        setIsShuffle(Boolean(command.isShuffle));
        isShuffleRef.current = Boolean(command.isShuffle);
        publishLocalState({ isShuffle: Boolean(command.isShuffle) }, true);
        break;
      case 'set_repeat':
        setRepeatMode(command.repeatMode);
        repeatModeRef.current = command.repeatMode;
        publishLocalState({ repeatMode: command.repeatMode }, true);
        break;
      case 'add_queue': {
        const track = songsByIdRef.current.get(command.songId);
        if (track) {
          const updated = command.next ? [track, ...queueRef.current] : [...queueRef.current, track];
          setQueue(updated);
          queueRef.current = updated;
          publishLocalState({ queueIds: updated.map(item => item.id) }, true);
        }
        break;
      }
      case 'clear_queue':
        setQueue([]);
        queueRef.current = [];
        publishLocalState({ queueIds: [] }, true);
        break;
      case 'remove_queue': {
        const updated = queueRef.current.filter((_, i) => i !== command.index);
        setQueue(updated);
        queueRef.current = updated;
        publishLocalState({ queueIds: updated.map(item => item.id) }, true);
        break;
      }
      case 'move_queue': {
        const updated = [...queueRef.current];
        const targetIdx = command.direction === 'up' ? command.index - 1 : command.index + 1;
        if (targetIdx >= 0 && targetIdx < updated.length) {
          const temp = updated[command.index];
          updated[command.index] = updated[targetIdx];
          updated[targetIdx] = temp;
          setQueue(updated);
          queueRef.current = updated;
          publishLocalState({ queueIds: updated.map(item => item.id) }, true);
        }
        break;
      }
      case 'play_queued': {
        const track = queueRef.current[command.index];
        if (track?.url) {
          const updated = queueRef.current.filter((_, i) => i !== command.index);
          setQueue(updated);
          queueRef.current = updated;
          startLocalPlayback(track, 0, true);
          countPlay(track.id);
          publishLocalState({ songId: track.id, positionSec: 0, isPlaying: true, queueIds: updated.map(item => item.id) }, true);
        }
        break;
      }
      case 'transfer_here': {
        const restoredQueue = command.queueIds
          .map(id => songsByIdRef.current.get(id))
          .filter((item): item is Song => Boolean(item));
        const track = command.songId ? songsByIdRef.current.get(command.songId) ?? null : null;
        const now = sharedNow();
        connect.claimedAtRef.current = now;
        remoteStateRef.current = null;
        setRemoteState(null);
        setQueue(restoredQueue);
        queueRef.current = restoredQueue;
        setIsShuffle(command.isShuffle);
        isShuffleRef.current = command.isShuffle;
        setRepeatMode(command.repeatMode);
        repeatModeRef.current = command.repeatMode;
        setLocalVolume(command.volume);
        localVolumeRef.current = command.volume;
        if (track?.url) {
          startLocalPlayback(track, command.positionSec, command.isPlaying, () => {
            setNotice('Playback switched here — tap Play to start audio');
          });
        }
        const state = buildLocalState({
          songId: track?.id ?? null,
          positionSec: command.positionSec,
          isPlaying: Boolean(track?.url && command.isPlaying),
          volume: command.volume,
          isShuffle: command.isShuffle,
          repeatMode: command.repeatMode,
          queueIds: restoredQueue.map(item => item.id),
          updatedAt: now,
        });
        if (state) broadcastClaim(state);
        break;
      }
    }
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
    if (!currentSong || isRemoteActive) {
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
        album: currentSong.album || 'Apollo',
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
      publishLocalState({}, true);
    });
    safeSetActionHandler('seekbackward', null);
    safeSetActionHandler('seekforward', null);
    safeSetActionHandler('stop', null);
  }, [
    isRemoteActive,
    currentSong?.id,
    currentSong?.title,
    currentSong?.artist,
    currentSong?.album,
    currentSong?.cover_url,
  ]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (songToDelete) return;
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
  }, [currentSong, isPlaying, playingList, isShuffle, queue, songToDelete, isRemoteActive, remoteState]);

  const handleLoadedMetadata = () => {
    const player = audioRef.current;
    const pending = pendingSeekRef.current;
    if (player && pending && currentSongRef.current?.id === pending.songId) {
      const target = Number.isFinite(player.duration) && player.duration > 0
        ? Math.min(player.duration, Math.max(0, pending.positionSec))
        : Math.max(0, pending.positionSec);
      try {
        player.currentTime = target;
      } catch {
        // Ignore seek errors on unseekable streams.
      }
      pendingSeekRef.current = null;
    }
    syncMediaPositionState();
    publishLocalState({}, true);
  };

  /** A fresh link for a track whose link expired or failed, saved for later plays too. */
  const resignSong = async (song: Song): Promise<string | null> => {
    const path = storagePathFromSignedUrl(song.url);
    if (!path) return null;
    const { data, error } = await supabase.storage.from('media').createSignedUrl(path, LINK_SECONDS);
    if (error || !data?.signedUrl) return null;
    const url = data.signedUrl;
    if (song.user_id) mediaLinks(song.user_id).set(path, url);
    setSongs(prev => prev.map(item => item.id === song.id ? { ...item, url } : item));
    if (currentSongRef.current?.id === song.id) currentSongRef.current = { ...currentSongRef.current, url };
    return url;
  };

  // Near the end of a track, download the next one. On a locked phone the
  // page only runs while audio plays, so the next track has to be ready
  // before this one ends rather than fetched at that moment.
  const preloadNext = async () => {
    const current = currentSongRef.current;
    if (!current || remoteStateRef.current) return;
    const next = chooseAutoNext(queue, playingList, current.id, { shuffle: isShuffle, repeat: repeatMode, played: playedRef.current });
    if (!next) {
      upNextRef.current = null;
      return;
    }
    if (upNextRef.current?.afterId !== current.id) upNextRef.current = { afterId: current.id, songId: next.id };
    const planned = upNextRef.current.songId;
    const plannedSong = queue.find(item => item.id === planned) ?? playingList.find(item => item.id === planned);
    if (!plannedSong?.url || preloadRef.current?.songId === planned || preloadingRef.current === planned) return;

    preloadingRef.current = planned;
    try {
      const get = (url: string) => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(60_000) });
      let response = await get(plannedSong.url);
      if (!response.ok) {
        await response.body?.cancel();
        const fresh = await resignSong(plannedSong);
        if (!fresh) return;
        response = await get(fresh);
      }
      const size = Number(response.headers.get('Content-Length'));
      if (!response.ok || size > PRELOAD_MAX_BYTES) {
        await response.body?.cancel();
        return;
      }
      const data = await response.blob();
      if (upNextRef.current?.songId !== planned || data.size > PRELOAD_MAX_BYTES) return;
      const blob = new Blob([data], { type: audioMimeType(plannedSong.url, data.type) });
      if (preloadRef.current) URL.revokeObjectURL(preloadRef.current.objectUrl);
      preloadRef.current = { songId: planned, objectUrl: URL.createObjectURL(blob) };
    } catch {
      // Not downloaded: the track streams normally when its turn comes.
    } finally {
      if (preloadingRef.current === planned) preloadingRef.current = null;
    }
  };

  // A track that fails to load gets a fresh link and one retry at the same
  // position, then Apollo moves to the next track instead of stopping.
  const handleAudioError = async () => {
    const player = audioRef.current;
    const song = currentSongRef.current;
    if (!player?.hasAttribute('src') || !song) return;
    const attempts = failuresRef.current.get(song.id) ?? 0;
    failuresRef.current.set(song.id, attempts + 1);

    if (recoveryStep(attempts) === 'retry') {
      const position = Number.isFinite(player.currentTime) ? player.currentTime : 0;
      const fresh = await resignSong(song);
      if (currentSongRef.current?.id !== song.id) return;
      pendingSeekRef.current = position > 0 ? { songId: song.id, positionSec: position } : null;
      // Retry from the network, not from a downloaded copy that may be the problem.
      if (activeBlobRef.current) URL.revokeObjectURL(activeBlobRef.current.objectUrl);
      activeBlobRef.current = null;
      player.src = fresh ?? currentSongRef.current.url;
      player.play().catch(() => setIsPlaying(false));
      return;
    }

    const hasNext = queue.length > 0 ||
      chooseAutoNext(queue, playingList, song.id, { shuffle: isShuffle, repeat: repeatMode === 'track' ? 'all' : repeatMode }) !== null;
    if (hasNext) {
      setNotice(`Couldn't play "${song.title}". Playing the next song.`);
      if (queue.length) playQueuedTrack(0);
      else stepTrack(1, true);
    } else {
      setNotice('Playback failed. Try another track or refresh.');
    }
  };

  const handleTimeUpdate = () => {
    const player = audioRef.current;
    if (player) {
      if (bufferingRef.current && !player.paused && !player.seeking && player.readyState >= 3) setBuffering(false);
      if (Date.now() - lastPositionSyncRef.current >= 1000) {
        syncMediaPositionState();
      }
      const left = player.duration - player.currentTime;
      if (Number.isFinite(left) && left > 0 && left <= PRELOAD_LEAD_SECONDS && !player.paused) {
        void preloadNext();
      }
    }
  };

  const handleAudioPlay = () => {
    ensurePlaybackAudioSession();
    setIsPlaying(true);
    isPlayingRef.current = true;
    connect.claimedAtRef.current = sharedNow();
    bufferingRef.current = (audioRef.current?.readyState ?? 0) < 3;
    // The lock screen is told "playing" once sound actually starts (onPlaying),
    // so it never counts seconds for a track that is still loading.
    watchForStall();
    const state = buildLocalState({ isPlaying: true, updatedAt: connect.claimedAtRef.current });
    if (state) broadcastClaim(state);
  };

  const clearStallWatch = () => {
    if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
    stallTimerRef.current = null;
  };

  // A track meant to be playing that makes no progress (stuck loading, often
  // on a locked phone) is reloaded from a fresh link, then skipped if it
  // stays stuck, instead of sitting silent until the app is opened.
  const watchForStall = () => {
    clearStallWatch();
    const player = audioRef.current;
    const song = currentSongRef.current;
    if (!player || !song || player.paused) return;
    const startedAt = player.currentTime;
    stallTimerRef.current = setTimeout(() => {
      stallTimerRef.current = null;
      const now = audioRef.current;
      if (!now || now.paused || currentSongRef.current?.id !== song.id) return;
      if (now.currentTime > startedAt + 0.5) return;
      console.warn('Playback stalled; reloading the track');
      void handleAudioError();
    }, STALL_RESTART_MS);
  };

  const handleAudioPlaying = () => {
    clearStallWatch();
    const playing = currentSongRef.current?.id;
    if (playing) failuresRef.current.delete(playing);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    syncMediaPositionState();
    setBuffering(false);
  };

  /** Other devices hold their song bar still while this one loads. */
  const setBuffering = (buffering: boolean) => {
    if (bufferingRef.current === buffering) return;
    bufferingRef.current = buffering;
    if (!remoteStateRef.current && currentSongRef.current && isPlayingRef.current) publishLocalState({}, false);
  };

  const handleAudioWaiting = () => {
    if ('mediaSession' in navigator && audioRef.current && !audioRef.current.paused) {
      navigator.mediaSession.playbackState = 'paused';
    }
    watchForStall();
    if (audioRef.current && !audioRef.current.paused) setBuffering(true);
  };

  const handleAudioPause = () => {
    clearStallWatch();
    setIsPlaying(false);
    isPlayingRef.current = false;
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    syncMediaPositionState();
    if (!remoteStateRef.current && currentSongRef.current) {
      publishLocalState({ isPlaying: false }, true);
    }
  };

  const pageTitle = displaySong && displayPlaying ? `${displaySong.title} · ${displaySong.artist}` : 'Apollo';
  useEffect(() => { document.title = pageTitle; }, [pageTitle]);

  const favorites = useMemo(() => new Set(likedSongIds), [likedSongIds]);
  const mix = useMemo(() => dailyMix(songs, day), [songs, day]);
  const activePlaylist = playlists.find(p => p.id === activePlaylistId);
  // Deleted on another device while open here: fall back to the whole library.
  const playlistGone = !!activePlaylistId && !activePlaylist;
  useEffect(() => { if (playlistGone) setActivePlaylistId(null); }, [playlistGone]);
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
  const playingFirst = firstTrack && displayPlaying && firstTrack.id === displaySong?.id;
  function playCollection(shuffle: boolean) {
    if (!firstTrack) return;
    if (isRemoteActive && remoteState && isRemoteDeviceOnline) {
      sendCommand(remoteState.activeDeviceId, { type: 'set_shuffle', isShuffle: shuffle });
    } else {
      setIsShuffle(shuffle);
      isShuffleRef.current = shuffle;
    }
    const choices = shuffle && displayedSongs.length > 1 ?
      displayedSongs.filter(track => track.id !== displaySong?.id) : displayedSongs;
    playSong(shuffle ? choices[Math.floor(Math.random() * choices.length)] : firstTrack, true);
  }
  const home = activeTab === 'home' && !searching;
  const playingMix = displayPlaying && mixOrder && mix.some(song => song.id === displaySong?.id);
  function playSelection(track: Song, selection: Song[], isMix = false, shuffle = false) {
    setPlayOrder(selection.map(song => song.id));
    if (isRemoteActive && remoteState && isRemoteDeviceOnline) {
      sendCommand(remoteState.activeDeviceId, { type: 'set_shuffle', isShuffle: shuffle });
    } else {
      setIsShuffle(shuffle);
      isShuffleRef.current = shuffle;
    }
    setMixOrder(isMix);
    if (isMix && displayPlaying && track.id === displaySong?.id) {
      if (isRemoteActive) handleRemoteSeek(0);
      else if (audioRef.current) audioRef.current.currentTime = 0;
    } else playSong(track);
  }
  function playDailyMix(shuffle: boolean) {
    if (!shuffle && mixOrder && mix.some(song => song.id === displaySong?.id)) {
      togglePlay();
      return;
    }
    const choices = shuffle && mix.length > 1 ? mix.filter(song => song.id !== displaySong?.id) : mix;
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
  function changeAuthMode(mode: typeof authMode) {
    setAuthMode(mode);
    setAuthError(null);
    setAuthInfo(null);
  }
  function showAccount() {
    changeAuthMode('signin');
    setIsAuthModalOpen(true);
  }

  const query = searchQuery.trim();
  const noMatch = searching && !displayedSongs.length;
  const onYouTube = searching && !!user && (searchPlace ? searchPlace === 'youtube' : noMatch || youtubeFor === query);
  const loading = !authReady || (!!user && loadedLibrary !== user.id && !libraryError);

  // YouTube's results stay when a song saved from them turns the search into a match.
  useEffect(() => {
    if (!searching) { setSearchPlace(null); setYoutubeFor(''); }
    else if (noMatch && !loading) setYoutubeFor(query);
  }, [searching, noMatch, loading, query]);
  const visibleSongs = displayedSongs.slice(0, limit);
  // A new view fades in; typing in search stays in the same one.
  const viewKey = searching ? 'search' : activePlaylistId ?? activeTab;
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
  }, [displayedSongs.length, limit, viewKey]);

  function switchLibrary(tab: Tab, playlist: string | null = null) {
    closeSearch();
    setVibeFilter('all');
    setActivePlaylistId(playlist);
    setActiveTab(tab);
  }
  // The iPhone app's lock screen shortcuts. It asks again until this answers true.
  const openShortcutRef = useRef<(screen: string) => boolean>(() => false);
  openShortcutRef.current = screen => {
    if (loading) return false;
    setIsMobilePlayerExpanded(false);
    setIsQueueOpen(false);
    setIsDevicesOpen(false);
    if (!user) showAccount();
    else {
      setIsAuthModalOpen(false);
      if (screen === 'search') focusSearch();
      if (screen === 'favorites') switchLibrary('favorites');
      if (screen === 'mix') {
        switchLibrary('mix');
        const inMix = mixOrder && mix.some(song => song.id === displaySong?.id);
        if (!inMix || !displayPlaying) playDailyMix(false);
      }
    }
    return true;
  };
  useEffect(() => {
    const host = window as Window & { apolloOpen?: (screen: string) => boolean };
    host.apolloOpen = screen => openShortcutRef.current(screen);
    return () => { delete host.apolloOpen; };
  }, []);

  function goHome() {
    switchLibrary('home');
    setSortBy('newest');
  }
  function changeView() {
    const next = viewMode === 'list' ? 'grid' : 'list';
    setViewMode(next);
    saveSetting('view', next);
  }
  const remoteTime = isRemoteActive && remoteState ? {
    positionSec: remoteState.positionSec,
    durationSec: remoteState.durationSec,
    isPlaying: remoteState.isPlaying,
    updatedAt: remoteState.updatedAt,
    isBuffering: remoteState.isBuffering,
    onSeek: handleRemoteSeek,
  } : undefined;
  const nowTitle = displaySong ? shortTitle(displaySong.title, displaySong.artist) : '';
  const nowTitleSize = { '--word': Math.max(1, ...nowTitle.split(/\s+/).map(word => word.length)) } as React.CSSProperties;
  const upcomingNote = displayRepeat === 'track' ? 'This song is on repeat.'
    : !displayQueue.length && displayShuffle ? 'Shuffle is on. The next song is a surprise.' : '';
  // The queue plays first. Without one, the current list carries on; another device's list isn't known here.
  const upcoming = useMemo(() => {
    if (displayQueue.length) return displayQueue.slice(0, 3);
    const at = isRemoteActive ? -1 : playingList.findIndex(track => track.id === currentSong?.id);
    if (at < 0) return [];
    const rest = repeatMode === 'all' ? [...playingList.slice(at + 1), ...playingList.slice(0, at)] : playingList.slice(at + 1);
    return rest.slice(0, 3);
  }, [displayQueue, isRemoteActive, playingList, currentSong?.id, repeatMode]);
  const displayLiked = !!displaySong && favorites.has(displaySong.id);
  const likeButton = displaySong && <button className={styles.icon} aria-pressed={displayLiked}
    aria-label={displayLiked ? 'Remove from favorites' : 'Add to favorites'} title={displayLiked ? 'Remove from favorites' : 'Add to favorites'}
    onClick={() => toggleLike(displaySong.id)}><Heart size={20} fill={displayLiked ? 'currentColor' : 'none'}/></button>;
  const playButton = (size: number) => <button className={styles.playMain} aria-label={displayPlaying ? 'Pause' : 'Play'}
    title={displayPlaying ? 'Pause' : 'Play'} onClick={togglePlay}>
    {displayPlaying ? <Pause size={size} fill="currentColor"/> : <Play data-play size={size} fill="currentColor"/>}
  </button>;
  const shuffleButton = (size: number) => <button className={styles.icon} aria-label="Shuffle" title="Shuffle"
    aria-pressed={displayShuffle} data-dot={displayShuffle} onClick={toggleShuffle}><Shuffle size={size}/></button>;
  const repeatButton = (size: number) => <button className={styles.icon} aria-label={'Repeat: ' + (displayRepeat === 'track' ? 'one track' : displayRepeat)}
    title={'Repeat: ' + (displayRepeat === 'track' ? 'one track' : displayRepeat)} data-on={displayRepeat !== 'off'} data-dot={displayRepeat !== 'off'}
    onClick={toggleRepeatMode}>{displayRepeat === 'track' ? <Repeat1 size={size}/> : <Repeat size={size}/>}</button>;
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
      {isDraggingOverPage && (
        <div className={styles.drop}>
          <Upload size={44}/>
          <h2>Drop to add music</h2>
          <p>Drop songs or a whole album at once.</p>
        </div>
      )}

      <div className={ui.shell}>
        <header ref={headerRef} className={ui.header} data-search={searchOpen || searching}>
          <div className={ui.bar}>
            <button className={ui.logo} onClick={goHome} aria-label="Apollo home" title="Home">
              <span/>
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
            {user && (
              <button
                aria-label="Connect to a device"
                title={isRemoteActive ? `Playing on ${activeDeviceName}` : 'Devices'}
                className={ui.devices}
                data-remote={isRemoteActive}
                data-alone={!isRemoteActive && otherDevices.length === 0}
                onClick={() => setIsDevicesOpen(true)}
              >
                <MonitorSpeaker size={21} />
                {(isRemoteActive || otherDevices.length > 0) && <i className={ui.devicesDot} aria-hidden="true" />}
              </button>
            )}
            {(displaySong || displayQueue.length > 0) && (
              <button aria-label="View queue" title="Queue" className={ui.queue} onClick={() => setIsQueueOpen(true)}>
                <ListMusic size={22}/>{displayQueue.length > 0 && <span>{displayQueue.length}</span>}
              </button>
            )}
            <button className={ui.profile} data-signed-in={!!user} aria-label={user ? "Account settings" : "Account"} title={user ? "Settings" : "Account"} onClick={showAccount}>
              {user ? (user.user_metadata?.username?.[0] || user.email?.[0] || 'A').toUpperCase() : <UserIcon size={20}/>}
            </button>
          </div>
        </header>
        <div ref={contentRef} className={ui.scroll} data-playing={!!displaySong}>
          <div className={ui.page}>
          {(!onYouTube || loading || libraryError) && saves.banner()}
          {!searching && !loading && !libraryError && (home || (activeTab === 'my-library' && !activePlaylistId)) && missingCovers}
          <div key={viewKey} className={ui.view}>
          {home ? <MusicHome mix={mix} songs={songs} playlists={playlists} signedIn={!!user}
            currentId={displaySong?.id} playing={displayPlaying} playingMix={playingMix} loading={loading}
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
                {availableFilters.map(key =>
                  <button key={key} aria-pressed={vibeFilter === key}
                    onClick={() => setVibeFilter(vibeFilter === key ? 'all' : key)}>{key}</button>)}
              </div>}
            {searching && <h1 className={ui.spoken}>Search results</h1>}
            {searching && user && !loading && !libraryError && <div className={ui.lists} role="group" aria-label="Search in">
              <button aria-pressed={!onYouTube} onClick={() => setSearchPlace('library')}>Your library ({displayedSongs.length})</button>
              <button aria-pressed={onYouTube} onClick={() => setSearchPlace('youtube')}><MonitorPlay size={16}/>YouTube</button>
            </div>}
            {displayedSongs.length > 0 && !onYouTube && <div className={styles.trackTools}>
              <h2>Tracks</h2>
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
              <button aria-label={viewMode === 'list' ? 'Grid view' : 'List view'}
                title={viewMode === 'list' ? 'Grid view' : 'List view'} onClick={changeView}>
                {viewMode === 'list' ? <Grid size={18}/> : <List size={20}/>}
              </button>
            </div>}
            {loading ? <div className={styles.skeleton} role="status" aria-label="Loading tracks">
              {[0,1,2,3,4,5].map(row => <div key={row}><i className="shimmer"/><span><b className="shimmer"/><b className="shimmer"/></span></div>)}
            </div> : noMatch && !libraryError && !user ? (
              <button className="btn-neon" onClick={showAccount}>Sign in to search YouTube</button>
            ) : onYouTube && !libraryError ? (
              <SongSearch key={user.id + ':' + query} query={query}
                  saves={saves} songs={songs} apifyConnected={apifyConnected} apifyChecking={!activeApifyAccount} apifyError={activeApifyAccount?.error}
                  onApifyChange={token => updateApifyConnection(user.id, token)} youtKey={youtKey} setYoutKey={setYoutKey} />
            ) : displayedSongs.length === 0 ? (
              <div className={styles.empty}>
                {activeTab === 'favorites' ? <Heart size={34}/> : <Music size={34}/>}
                <h2>{libraryError ? 'Library unavailable' : noMatch ? 'Not in your library' : filtering ? 'No matching tracks' :
                  activeTab === 'favorites' ? 'No favorites yet' : activePlaylistId ? 'This playlist is empty' :
                  user ? 'Find your first track' : 'Your music, in one place'}</h2>
                <p>{libraryError || (noMatch ? 'Try another title or artist, or look for it on YouTube.' : filtering ? 'Try another filter or search by title.' : activeTab === 'favorites' ?
                  'Tap the heart beside a track to save it here.' : activePlaylist ? 'Pick songs from your library to put in it.' : user ?
                  'Search for a song by title or artist, or add an audio file.' :
                  'Sign in to save tracks and access your collection across devices.')}</p>
                <button className="btn-cyber-outline" onClick={() => {
                  if (libraryError) fetchSongs();
                  else if (noMatch) setSearchPlace('youtube');
                  else if (activePlaylist && !filtering) openPlaylist(activePlaylist);
                  else if (filtering || activeTab === 'favorites') switchLibrary('my-library');
                  else if (user) focusSearch();
                  else showAccount();
                }}>
                  {libraryError ? 'Retry' : noMatch ? 'Search YouTube' : activePlaylist && !filtering ? <><Plus size={16}/>Add songs</> :
                    filtering || activeTab === 'favorites' ? 'Browse library' :
                    user ? <><Search size={16}/>Search music</> : 'Sign in'}
                </button>
              </div>
            ) : (
              <TrackList songs={visibleSongs} view={viewMode} currentId={displaySong?.id} playing={displayPlaying} favorites={favorites}
                onPlay={song => playSong(song, true)} onQueue={addToQueue} onLike={toggleLike}
                onNext={song => addToQueue(song, true)} onList={setSongToList} onEdit={setSongToEdit}
                onDelete={song => { setDeleteError(''); setSongToDelete(song); }}/>
            )}
            {visibleSongs.length < displayedSongs.length && !onYouTube &&
              <button className={'btn-cyber-outline ' + styles.more} ref={moreRef} onClick={() => setLimit(n => n + 40)}>Show more tracks</button>}
          </section>}
          </div>
          </div>
        </div>
        <div ref={bottomBarRef} className={ui.bottomBar}>
          {displaySong && (
            <div className={styles.miniPlayer}>
              <PlaybackTime mode="mini" audio={audioRef} remote={remoteTime}/>
              <button type="button" className={styles.miniTrack} aria-label="Open Now Playing" onClick={() => setIsMobilePlayerExpanded(true)}>
                <img {...trackArt(displaySong)} alt=""/>
                <span>
                  <strong>{displaySong.title}</strong>
                  <small>{isRemoteActive ? `On ${activeDeviceName} · ` : ''}{displaySong.artist}</small>
                </span>
              </button>
              {(isRemoteActive || otherDevices.length > 0) && <button className={styles.icon} data-on={isRemoteActive}
                aria-label="Connect to a device" onClick={() => setIsDevicesOpen(true)}><MonitorSpeaker size={19}/></button>}
              {likeButton}
              {playButton(18)}
              <button className={styles.icon} data-strong="true" aria-label="Next track" onClick={nextSong}><SkipForward size={20} fill="currentColor"/></button>
            </div>
          )}
          <nav className={ui.dock} aria-label="Music navigation">{navigation}</nav>
        </div>

        {displaySong && (
          <div className={styles.player} role="region" aria-label="Player">
            <div className={styles.playerRow}>
              <div className={styles.playerTrack}>
                <button aria-label="Open Now Playing" title="Open Now Playing" className={styles.playerOpen} onClick={() => setIsMobilePlayerExpanded(true)}>
                  <img {...trackArt(displaySong)} alt=""/>
                  <span><strong>{displaySong.title}</strong><small>{displaySong.artist}</small></span>
                </button>
                {likeButton}
              </div>

              <div className={styles.playerCenter}>
                <div className={styles.transport}>
                  {shuffleButton(17)}
                  <button className={`${styles.icon} ${styles.skipTen}`} onClick={skipBackward10} aria-label="Back 10 seconds" title="Back 10 seconds"><RotateCcw size={17}/></button>
                  <button className={styles.icon} data-strong="true" onClick={prevSong} aria-label="Previous track" title="Previous track"><SkipBack size={20} fill="currentColor"/></button>
                  {playButton(20)}
                  <button className={styles.icon} data-strong="true" onClick={nextSong} aria-label="Next track" title="Next track"><SkipForward size={20} fill="currentColor"/></button>
                  <button className={`${styles.icon} ${styles.skipTen}`} onClick={skipForward10} aria-label="Forward 10 seconds" title="Forward 10 seconds"><RotateCw size={17}/></button>
                  {repeatButton(17)}
                </div>
                <PlaybackTime mode="desktop" audio={audioRef} remote={remoteTime}/>
              </div>

              <div className={styles.playerExtras}>
                <button className={styles.icon} data-on={isRemoteActive} onClick={() => setIsDevicesOpen(true)} aria-label="Connect to a device"
                  title={isRemoteActive ? `Playing on ${activeDeviceName}` : 'Connect to a device'}><MonitorSpeaker size={18}/></button>
                <button className={styles.icon} data-on={displayQueue.length > 0} onClick={() => setIsQueueOpen(true)} aria-label="Open queue" title="Queue"><ListMusic size={19}/></button>
                <Volume value={displayVolume} onChange={handleVolumeChange} className={styles.volume} buttonClass={styles.icon}/>
              </div>
            </div>

            {isRemoteActive && (
              <RemoteDeviceBanner
                deviceName={activeDeviceName}
                deviceKind={activeDeviceKind}
                isOtherTab={isOtherTabActive}
                isPlaying={displayPlaying}
                onSwitchHere={switchToThisDevice}
                onOpenDevices={() => setIsDevicesOpen(true)}
              />
            )}
          </div>
        )}
      </div>

      <Toast notice={notice} raised={!!displaySong}/>

      <Sheet variant="full" label="Now Playing" className={styles.now} open={isMobilePlayerExpanded && !!displaySong}
        onClose={() => setIsMobilePlayerExpanded(false)}>
        {displaySong && <>
          <div className={styles.nowBackdrop} aria-hidden="true"><img key={displaySong.id} alt="" {...trackArt(displaySong)}/></div>
          <div className={styles.nowHeader} data-sheet-drag>
            <button className={styles.icon} data-strong="true" aria-label="Close player" onClick={() => setIsMobilePlayerExpanded(false)}><ChevronDown size={28}/></button>
            <span>{isRemoteActive ? `On ${activeDeviceName}` : 'Now playing'}</span>
            <i aria-hidden="true"/>
          </div>
          <div className={styles.nowBody}>
            <div className={styles.nowArt} data-playing={displayPlaying} data-sheet-drag>
              <div className={styles.disc} aria-hidden="true"><div><img key={displaySong.id} {...trackArt(displaySong)} alt=""/></div></div>
              <img className={styles.sleeve} key={displaySong.id} {...trackArt(displaySong)} alt="" draggable={false}/>
            </div>
            <div className={styles.nowSide}>
              <div className={styles.nowMeta}>
                <div>
                  <h2 title={displaySong.title} style={nowTitleSize} data-size={nowTitle.length > 44 ? 'small' : nowTitle.length > 20 ? 'medium' : 'large'}>{nowTitle}</h2>
                  <p>{displaySong.artist}{displaySong.album ? `, ${displaySong.album}` : ''}</p>
                </div>
                <button className={styles.icon} aria-label="Add to playlist" title="Add to playlist"
                  onClick={() => { setIsMobilePlayerExpanded(false); setSongToList(displaySong); }}><ListPlus size={22}/></button>
                {likeButton}
              </div>
              <PlaybackTime mode="full" audio={audioRef} remote={remoteTime}/>
              <div className={styles.nowControls}>
                {shuffleButton(22)}
                <button className={styles.icon} data-strong="true" aria-label="Previous track" onClick={prevSong}><SkipBack size={30} fill="currentColor"/></button>
                {playButton(30)}
                <button className={styles.icon} data-strong="true" aria-label="Next track" onClick={nextSong}><SkipForward size={30} fill="currentColor"/></button>
                {repeatButton(22)}
                <Volume value={displayVolume} onChange={handleVolumeChange} className={styles.nowVolume} buttonClass={styles.icon}/>
              </div>
              <div className={styles.nowTools}>
                <button className="btn-cyber-outline" data-on={isRemoteActive} onClick={() => { setIsMobilePlayerExpanded(false); setIsDevicesOpen(true); }}>
                  <DeviceIcon kind={activeDeviceKind} size={17}/>{isRemoteActive ? activeDeviceName : 'Devices'}
                </button>
                <button className="btn-cyber-outline" onClick={() => { setIsMobilePlayerExpanded(false); setIsQueueOpen(true); }}>
                  <ListMusic size={18}/>Queue{displayQueue.length > 0 && ` (${displayQueue.length})`}
                </button>
              </div>
              {(upcoming.length > 0 || upcomingNote) && <section className={styles.nowNext} aria-label="Up next">
                <h3>Up next</h3>
                {upcomingNote ? <p>{upcomingNote}</p> : upcoming.map((track, index) => <button key={index + track.id}
                  aria-label={`Play ${spokenName(track)}`} onClick={() => (displayQueue.length ? playQueuedTrack(index) : playSong(track))}>
                  <img {...trackArt(track)} alt=""/>
                  <span><strong>{shortTitle(track.title, track.artist)}</strong>{track.artist}</span>
                </button>)}
              </section>}
            </div>
          </div>
        </>}
      </Sheet>

      <Sheet label="Account" open={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)}>
        <div className={styles.head} data-sheet-drag>
          <h2>{authMode === 'recovery' ? 'Set a new password' : user ? 'Settings' : authMode === 'signin' ? 'Sign in to Apollo' :
            authMode === 'forgot' ? 'Reset your password' : 'Create your account'}</h2>
          <button className={styles.close} aria-label="Close dialog" onClick={() => setIsAuthModalOpen(false)}><X size={20}/></button>
        </div>

        {user && authMode !== 'recovery' ? (
          <div className={styles.account}>
            <div className={styles.profile}>
              <span>{(user.user_metadata?.username?.[0] || user.email?.[0] || 'A').toUpperCase()}</span>
              <div><strong>{user.user_metadata?.username || user.email?.split('@')[0]}</strong><small>{user.email}</small></div>
            </div>
            {appearance.settings}
            <button className={ui.setting} onClick={() => { setIsAuthModalOpen(false); setIsDevicesOpen(true); }}>
              <MonitorSpeaker size={22}/>
              <span>Connected devices<small>{otherDevices.length ? `${otherDevices.length + 1} online` : 'Only this one'}</small></span>
              <ChevronRight size={19}/>
            </button>
            <button className={`btn-cyber-outline ${styles.btnWide} ${styles.signOut}`} onClick={handleSignOut}><LogOut size={16}/>Sign out</button>
          </div>
        ) : (
          <div>
            {!user && (authMode === 'signin' || authMode === 'signup') && (
              <div className={styles.tabs}>
                <button aria-pressed={authMode === 'signin'} onClick={() => changeAuthMode('signin')}>Sign in</button>
                <button aria-pressed={authMode === 'signup'} onClick={() => changeAuthMode('signup')}>Create account</button>
              </div>
            )}
            <form className={styles.form} onSubmit={authMode === 'recovery' ? handleUpdatePassword : authMode === 'signin' ? handleSignIn :
              authMode === 'forgot' ? handleForgotPassword : handleSignUp}>
              {authError ? <div className={styles.message} role="alert">{authError}</div> :
                authInfo && <div className={styles.message} role="status">{authInfo}</div>}
              {authMode === 'signup' && <label className={styles.field}>Username
                <input type="text" className="input-cyber" autoComplete="username" value={authUsername} required
                  onChange={event => setAuthUsername(event.target.value)}/>
              </label>}
              {authMode !== 'recovery' && <label className={styles.field}>Email
                <input type="email" className="input-cyber" placeholder="you@example.com" autoComplete="email" value={authEmail} required
                  onChange={event => setAuthEmail(event.target.value)}/>
              </label>}
              {authMode !== 'forgot' && <label className={styles.field}>{authMode === 'recovery' ? 'New password' : 'Password'}
                <input type="password" className="input-cyber" value={authPassword} minLength={authMode === 'signin' ? undefined : 8} required
                  placeholder={authMode === 'signin' ? undefined : 'At least 8 characters'}
                  autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                  onChange={event => setAuthPassword(event.target.value)}/>
              </label>}
              <button type="submit" className={`btn-neon ${styles.btnWide}`} disabled={authLoading}>
                {authLoading ? 'Please wait…' : authMode === 'recovery' ? 'Save new password' : authMode === 'signin' ? 'Sign in' :
                  authMode === 'forgot' ? 'Send reset link' : 'Create account'}
              </button>
              {authMode === 'signin' && <button type="button" className={styles.textButton} onClick={() => changeAuthMode('forgot')}>Forgot password?</button>}
              {authMode === 'forgot' && <button type="button" className={styles.textButton} onClick={() => changeAuthMode('signin')}>Back to sign in</button>}
            </form>
          </div>
        )}
      </Sheet>

      <Sheet variant="drawer" label="Play queue" open={isQueueOpen} onClose={() => setIsQueueOpen(false)}>
        <div className={styles.head} data-sheet-drag>
          <h2>Next up{displayQueue.length > 0 && ` (${displayQueue.length})`}</h2>
          <button className={styles.close} aria-label="Close queue" onClick={() => setIsQueueOpen(false)}><X size={20}/></button>
        </div>
        {displaySong && (
          <button className={styles.queuedNow} style={{ marginTop: 0 }} aria-label={(displayPlaying ? 'Pause ' : 'Play ') + spokenName(displaySong)} onClick={togglePlay}>
            <img {...trackArt(displaySong)} alt=""/>
            <span><small>{isRemoteActive ? `Playing on ${activeDeviceName}` : 'Now playing'}</small><strong>{displaySong.title}</strong>{displaySong.artist}</span>
            <Playing moving={displayPlaying}/>
          </button>
        )}
        <div className={styles.queueList} style={{ marginTop: 0 }}>
          {displayQueue.length === 0 ? (
            <div className={styles.queueHint}><ListMusic size={30}/>Nothing queued yet.<br/>Add a song from its options to play it next.</div>
          ) : displayQueue.map((item, idx) => (
            <div key={item.id + '-' + idx} className={styles.queueRow}>
              <button className={styles.queuedTrack} aria-label={'Play ' + spokenName(item)} onClick={() => playQueuedTrack(idx)}>
                <img {...trackArt(item)} alt="" loading="lazy"/>
                <span><strong>{item.title}</strong>{item.artist}</span>
              </button>
              <button className={styles.icon} aria-label={`Move ${item.title} up`} title="Move up" onClick={() => moveQueueItem(idx, 'up')} disabled={idx === 0}><ArrowUp size={17}/></button>
              <button className={styles.icon} aria-label={`Move ${item.title} down`} title="Move down" onClick={() => moveQueueItem(idx, 'down')} disabled={idx === displayQueue.length - 1}><ArrowDown size={17}/></button>
              <button className={styles.icon} aria-label={`Remove ${item.title} from queue`} title="Remove" onClick={() => removeFromQueue(idx)}><X size={18}/></button>
            </div>
          ))}
        </div>
        {displayQueue.length > 0 && <button className="btn-cyber-outline" onClick={clearQueue}>Clear queue</button>}
      </Sheet>

      <Sheet variant="drawer" label="Connect to a device" open={isDevicesOpen && !!user && !!selfDevice} onClose={() => setIsDevicesOpen(false)}>
        {selfDevice && <DeviceConnectDrawer
          selfDevice={selfDevice}
          otherDevices={otherDevices}
          activeDeviceId={activeDeviceId}
          activeDeviceName={activeDeviceName}
          activeDeviceKind={activeDeviceKind}
          isRemoteActive={isRemoteActive}
          isOtherTabActive={isOtherTabActive}
          isLiveSyncDown={connect.live === false}
          isRemoteOnline={isRemoteDeviceOnline}
          isPlaying={displayPlaying}
          songTitle={displaySong?.title}
          songArtist={displaySong?.artist}
          onClose={() => setIsDevicesOpen(false)}
          onSelectDevice={selectDevice}
          onRenameSelf={handleRenameSelf}
        />}
      </Sheet>

      <Sheet label="Delete song" className={ui.deleteDialog} open={!!songToDelete} dismissable={!deleting}
        onClose={() => { if (!deleting) setSongToDelete(null); }}>
        {songToDelete && <>
          <h2>Delete song?</h2>
          <p><strong>{songToDelete.title}</strong> will be permanently removed from your Apollo library.</p>
          {deleteError && <p className={ui.deleteError} role="alert">{deleteError}</p>}
          <div className={ui.deleteActions}>
            <button type="button" className="btn-cyber-outline" autoFocus disabled={deleting} onClick={() => setSongToDelete(null)}>Cancel</button>
            <button type="button" className={ui.deleteButton} disabled={deleting}
              onClick={() => void confirmDeleteSong()}>{deleting ? 'Deleting…' : 'Delete song'}</button>
          </div>
        </>}
      </Sheet>

      <Sheet label="Edit song" open={!!songToEdit} dismissable={false} onClose={() => setSongToEdit(null)}>
        {songToEdit && <EditSong key={songToEdit.id} song={songToEdit} onClose={() => setSongToEdit(null)} onSave={details => saveSong(songToEdit, details)}/>}
      </Sheet>

      <Sheet label="Add to playlist" className={ui.editor} open={!!songToList} onClose={() => setSongToList(null)}>
        {songToList && <>
          <div className={styles.head} data-sheet-drag>
            <h2>Add to playlist</h2>
            <button className={styles.close} aria-label="Close" onClick={() => setSongToList(null)}><X size={20}/></button>
          </div>
          <div className={ui.listing}>
            <img {...trackArt(songToList)} alt=""/><span>{songToList.title}<small>{songToList.artist}</small></span>
          </div>
          {playlists.length > 0 && <section>
            {playlists.map(playlist => {
              const chosen = playlist.songIds.includes(songToList.id);
              return <button key={playlist.id} aria-pressed={chosen} disabled={!!listing} onClick={() => void toggleInPlaylist(playlist, songToList)}>
                <b><ListMusic size={20}/></b>
                <span>{playlist.name}<small>{playlist.songIds.length} {playlist.songIds.length === 1 ? 'track' : 'tracks'}</small></span>
                <i>{chosen ? <Check size={15} strokeWidth={3}/> : <Plus size={15}/>}</i>
              </button>;
            })}
          </section>}
          {playlistError && <p className={ui.deleteError} role="alert">{playlistError}</p>}
          <button className="btn-cyber-outline" onClick={() => { const song = songToList; setSongToList(null); openPlaylist(undefined, song); }}><Plus size={16}/>New playlist</button>
        </>}
      </Sheet>

      <Sheet label="Playlist editor" className={ui.editor} open={isPlaylistModalOpen} dismissable={false} onClose={() => setIsPlaylistModalOpen(false)}>
        <div className={styles.head}>
          <h2>{editingList ? 'Edit playlist' : 'New playlist'}</h2>
          <button className={styles.close} aria-label="Close playlist editor" onClick={() => setIsPlaylistModalOpen(false)}><X size={20}/></button>
        </div>
        <label className={styles.field}>Name
          <input className="input-cyber" maxLength={65} value={newPlaylistName} onChange={event => setNewPlaylistName(event.target.value)}/>
        </label>
        <input className="input-cyber" type="search" aria-label="Filter songs" placeholder="Find tracks to add"
          value={playlistQuery} onChange={event => setPlaylistQuery(event.target.value)}/>
        <section>
          {songs.filter(track => !playlistQuery || matchesSong(track, playlistQuery)).map(track => {
            const chosen = selection.includes(track.id);
            return <button key={track.id} aria-pressed={chosen}
              onClick={() => setSelection(ids => ids.includes(track.id) ? ids.filter(id => id !== track.id) : [...ids, track.id])}>
              <img {...trackArt(track)} alt="" loading="lazy"/><span>{track.title}<small>{track.artist}</small></span>
              <i>{chosen ? <Check size={15} strokeWidth={3}/> : <Plus size={15}/>}</i>
            </button>;
          })}
        </section>
        {playlistError && <p className={ui.deleteError} role="alert">{playlistError}</p>}
        <button className="btn-neon" disabled={!newPlaylistName.trim() || savingPlaylist} onClick={savePlaylist}>
          {savingPlaylist ? 'Saving…' : <>Save playlist ({selection.length} {selection.length === 1 ? 'track' : 'tracks'})</>}
        </button>
        <footer>
          <small>Playlists sync to every device you’re signed in on.</small>
          {editingList && <button disabled={savingPlaylist} onClick={deletePlaylist}>{confirmingDelete ? 'Tap again to delete' : 'Delete playlist'}</button>}
        </footer>
      </Sheet>

      <Sheet label="Add music" open={isModalOpen && !!user} dismissable={false}
        onClose={() => { setIsModalOpen(false); setDroppedFiles([]); }}>
        {user && <UploadModal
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
          onSuccess={(added, failed) => {
            setIsModalOpen(false);
            setDroppedFiles([]);
            void fetchSongs().then(() => connect.libraryChanged());
            setNotice(`Added ${added} ${added === 1 ? 'track' : 'tracks'}.` + (failed ? ` ${failed} couldn’t be uploaded. Try adding ${failed === 1 ? 'it' : 'them'} again.` : ''));
          }}
        />}
      </Sheet>

      {appearance.chooser}

      <audio 
        ref={audioRef}
        preload="auto"
        playsInline
        onPlay={handleAudioPlay}
        onPause={handleAudioPause}
        onLoadedMetadata={handleLoadedMetadata}
        onSeeked={() => {
          syncMediaPositionState();
          if (!remoteStateRef.current && currentSongRef.current) publishLocalState({}, true);
        }}
        onRateChange={syncMediaPositionState}
        onTimeUpdate={handleTimeUpdate}
        onError={() => { void handleAudioError(); }}
        onPlaying={handleAudioPlaying}
        onWaiting={handleAudioWaiting}
        onStalled={watchForStall}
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
  onSuccess: (added: number, failed: number) => void 
}) {
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);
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
      setError('Your session has expired. Sign in again to upload.');
      return;
    }
    if (files.length === 0) return;

    const globalTitle = formData.get('title') as string;
    const globalArtist = formData.get('artist') as string;
    const globalAlbum = formData.get('album') as string;
    const globalYear = formData.get('year') as string;

    setError('');
    setIsUploading(true);
    setUploadProgress({ completed: 0, total: parsedTracks.length, currentName: '' });

    try {
      let globalCoverUrl = null;
      if (cover) {
        const image = await shrinkCover(cover);
        const coverPath = `${user.id}/covers/${crypto.randomUUID()}.${coverExtension(image.type)}`;
        const { error: coverError } = await supabase.storage
          .from('media')
          .upload(coverPath, image, { contentType: image.type || 'image/jpeg', cacheControl: '31536000' });
          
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
            .upload(musicPath, item.file, { contentType: item.file.type || audioMimeType(item.file.name, ''), cacheControl: '31536000' });
            
          if (musicError) {
            throw musicError;
          }
          
          let trackCoverUrl = globalCoverUrl;
          if (item.coverBlob && !globalCoverUrl) {
            try {
              const image = await shrinkCover(item.coverBlob);
              const coverPath = `${user.id}/covers/${crypto.randomUUID()}.${coverExtension(image.type)}`;
              const { error: itemCoverErr } = await supabase.storage
                .from('media')
                .upload(coverPath, image, { contentType: image.type || 'image/jpeg', cacheControl: '31536000' });
              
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
          const { error: dbError, status } = await supabase.from('songs').insert(chunk);
          if (dbError) {
            // Clearly refused, so nothing in the library uses these files. After a dropped connection it might.
            if (status >= 400 && status < 500) {
              const unused = validResults.slice(i).flatMap(item => [item.url, item.cover_url]).filter((path): path is string => !!path);
              void supabase.storage.from('media').remove([...new Set(unused)]);
            }
            throw dbError;
          }
        }
      }

      onSuccess(validResults.length, parsedTracks.length - validResults.length);
    } catch (err: any) {
      console.error("Batch upload error:", err);
      setError(err?.message || err?.error_description || 'The upload stopped. Check your connection and try again.');
    } finally {
      setIsUploading(false);
    }
  };

  const percent = Math.round((uploadProgress.completed / (uploadProgress.total || 1)) * 100);
  const first = files.length === 1 ? parsedTracks[0] : undefined;
  return <>
    <div className={styles.head}>
      <h2>{files.length > 1 ? `Add ${files.length} tracks` : 'Add music'}</h2>
      <button className={styles.close} aria-label="Close dialog" onClick={onClose}><X size={20}/></button>
    </div>
    <div>
      {!files.length && <button className={styles.addSearch} onClick={onSearch}>
        <Search size={22}/>
        <span>Search for a song<small>Find it in your library or on YouTube</small></span>
      </button>}
      {/* Stays mounted after an import: it holds the download link for the finished MP3. */}
      <details className={styles.addLink}>
        <summary>Import a YouTube link</summary>
        <YouTubeImport apifyConnected={apifyConnected} disabled={isUploading} onImport={(file) => setFiles([file])}/>
      </details>
      <form className={styles.form} onSubmit={handleUpload}>
        <input ref={fileInput} type="file" accept="audio/*" multiple hidden onChange={event => {
          if (event.target.files?.length) setFiles(Array.from(event.target.files));
        }}/>
        <button type="button" className={styles.dropzone} data-active={isDropzoneActive} data-compact={files.length > 0} disabled={isUploading}
          onClick={() => fileInput.current?.click()}
          onDragOver={event => { event.preventDefault(); setIsDropzoneActive(true); }}
          onDragLeave={() => setIsDropzoneActive(false)}
          onDrop={event => {
            event.preventDefault();
            setIsDropzoneActive(false);
            const dropped = Array.from(event.dataTransfer.files).filter(file =>
              file.type.startsWith('audio/') || /\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(file.name));
            if (dropped.length > 0) setFiles(dropped);
          }}>
          <Music size={files.length ? 18 : 30}/>
          {files.length > 0 ? 'Choose different files' : <span>Choose audio files<br/><small>MP3, FLAC, M4A, WAV or OGG</small></span>}
        </button>

        {files.length > 0 && <>
          {isParsingMetadata ? <div className={styles.message} role="status">Reading track names and covers…</div> :
            parsedTracks.length > 0 && <div className={styles.found}>
              {parsedTracks.map((item, index) => <div key={index}>
                {item.coverPreviewUrl ? <img src={item.coverPreviewUrl} alt=""/> : <i><Music size={17}/></i>}
                <span><strong>{item.title}</strong><small>{item.artist || 'Unknown Artist'}{item.album ? ` · ${item.album}` : ''}</small></span>
              </div>)}
            </div>}

          {files.length === 1 && <label className={styles.field}>Title
            <input name="title" className="input-cyber" required key={first?.title} defaultValue={first?.title || ''}/>
          </label>}
          <label className={styles.field}>Artist
            <input name="artist" className="input-cyber" placeholder={files.length > 1 ? 'Keep each track’s artist' : undefined}
              key={first?.artist} defaultValue={first && first.artist !== 'Unknown Artist' ? first.artist : ''}/>
          </label>
          <div className={styles.pair}>
            <label className={styles.field}>Album
              <input name="album" className="input-cyber" key={first?.album} defaultValue={first?.album ?? ''}/>
            </label>
            <label className={styles.field}>Year
              <input name="year" type="number" inputMode="numeric" className="input-cyber" key={first?.year} defaultValue={first?.year ?? ''}/>
            </label>
          </div>
          <input ref={coverInput} type="file" accept="image/*" hidden onChange={event => setCover(event.target.files?.[0] || null)}/>
          <button type="button" className={styles.dropzone} data-compact="true" disabled={isUploading} onClick={() => coverInput.current?.click()}>
            <ImageIcon size={18}/>{cover ? cover.name : 'Choose a cover (optional)'}
          </button>

          {isUploading && uploadProgress.total > 0 && <div className={styles.progress} role="progressbar" aria-label="Upload progress"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <div><strong>{uploadProgress.currentName || 'Starting upload…'}</strong><span>{uploadProgress.completed} of {uploadProgress.total}</span></div>
            <div className={styles.bar}><div style={{ transform: `scaleX(${percent / 100})` }}/></div>
          </div>}
          {error && <div className={styles.message} role="alert">{error}</div>}
          <button type="submit" className={`btn-neon ${styles.btnWide}`} disabled={isUploading || isParsingMetadata || parsedTracks.length === 0}>
            {isUploading ? 'Uploading…' : files.length > 1 ? `Add ${files.length} tracks` : 'Add to library'}
          </button>
        </>}
      </form>
    </div>
  </>;
}
