"use client";

import { flushSync } from "react-dom";
import { useEffect, useState, useRef, useMemo } from "react";
import {
  House, Pencil, Play, Pause, SkipBack, SkipForward, Volume2, Upload, Music,
  Plus, X, ChevronDown, Image as ImageIcon, Search, Sparkles,
  Heart, List, Grid, ArrowDownUp, Library, AudioLines, Check,
  RotateCcw, RotateCw, Shuffle, Repeat, Repeat1, ListMusic,
  ArrowUp, ArrowDown, Trash2, User as UserIcon, LogOut, MonitorSpeaker,
} from "lucide-react";
import PlaybackTime from '@/components/PlaybackTime';
import { DeviceConnectDrawer, DeviceIcon, RemoteDeviceBanner } from '@/components/DeviceConnect';
import {
  claimTabDevice,
  groupOtherDevices,
  interpolatePosition,
  isSameBrowser,
  saveDeviceName,
  type ConnectCommand,
  type ConnectedDevice,
  type RemotePlaybackState,
  type RepeatMode,
} from '@/lib/device-connect';
import { useConnectChannel } from '@/lib/use-connect-channel';
import { resolveMedia } from '@/lib/private-media';
import {
  PRELOAD_LEAD_SECONDS,
  PRELOAD_MAX_BYTES,
  STALL_RESTART_MS,
  audioMimeType,
  chooseAutoNext,
  recoveryStep,
  storagePathFromSignedUrl,
} from '@/lib/playback-recovery';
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

  // Apollo Connect (Spotify Connect-style multi-device playback)
  const [selfDevice, setSelfDevice] = useState<ConnectedDevice | null>(null);
  const [remoteState, setRemoteState] = useState<RemotePlaybackState | null>(null);
  const [isDevicesOpen, setIsDevicesOpen] = useState(false);
  const [localVolume, setLocalVolume] = useState(1);
  const pendingSeekRef = useRef<{ songId: string; positionSec: number } | null>(null);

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
  // Background playback: the next track, chosen and downloaded before the current one ends.
  const upNextRef = useRef<{ afterId: string; songId: string } | null>(null);
  const preloadRef = useRef<{ songId: string; objectUrl: string } | null>(null);
  /** The downloaded copy currently loaded in the audio element, freed once another track replaces it. */
  const activeBlobRef = useRef<{ songId: string; objectUrl: string } | null>(null);
  const preloadingRef = useRef<string | null>(null);
  const failuresRef = useRef(new Map<string, number>());
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    let mounted = true;
    void claimTabDevice().then(device => { if (mounted) setSelfDevice(device); });
    return () => { mounted = false; };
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
    setRemoteState(null);
    setIsDevicesOpen(false);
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

  // Apollo Connect: the transport lives in useConnectChannel; this component
  // owns the player and decides what each state change or command does.
  const connect = useConnectChannel(userId, selfDevice, {
    localState: () => (remoteStateRef.current || !currentSongRef.current ? null : buildLocalState()),
    isPlayingLocally: () => isPlayingRef.current,
    isRemoteActive: () => Boolean(remoteStateRef.current),
    onRemote: state => {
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
    const position = player && Number.isFinite(player.currentTime) && player.currentTime >= 0 ? player.currentTime : 0;
    return {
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
      updatedAt: Date.now(),
      ...overrides,
    };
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

    const now = Date.now();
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
      updatedAt: Date.now(),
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


  // Persist local playback position periodically while playing so locked phones
  // remain visible to laptops opening Apollo later.
  useEffect(() => {
    if (!userId || !selfDevice || isRemoteActive || !isPlaying || !currentSong) return;
    const timer = setInterval(() => {
      publishLocalState({}, true);
    }, 15_000);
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

    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      if (isRemoteDeviceOnline) {
        if (remote.songId === song.id) {
          togglePlay();
          return;
        }
        sendCommand(remote.activeDeviceId, { type: 'play_song', songId: song.id, autoPlay: true });
        const nextRemote: RemotePlaybackState = {
          ...remote,
          songId: song.id,
          positionSec: 0,
          isPlaying: true,
          updatedAt: Date.now(),
        };
        remoteStateRef.current = nextRemote;
        setRemoteState(nextRemote);
        return;
      }
      // Active device is locked/offline — claim playback smoothly on this device.
      connect.claimedAtRef.current = Date.now();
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

    const updatedPlays = (song.plays || 0) + 1;
    setSongs(prev =>
      prev.map(s => s.id === song.id ? { ...s, plays: updatedPlays } : s)
    );

    const claimNow = Date.now();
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
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      if (isRemoteDeviceOnline) {
        const nextPlaying = !remote.isPlaying;
        const pos = interpolatePosition(remote);
        sendCommand(remote.activeDeviceId, { type: nextPlaying ? 'play' : 'pause' });
        const nextRemote: RemotePlaybackState = { ...remote, isPlaying: nextPlaying, positionSec: pos, updatedAt: Date.now() };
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

  const addToQueue = (song: Song, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      sendCommand(remote.activeDeviceId, { type: 'add_queue', songId: song.id });
      const nextRemote = { ...remote, queueIds: [...remote.queueIds, song.id], updatedAt: Date.now() };
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      setNotice('Added to queue');
      return;
    }
    setQueue(prev => {
      const updated = [...prev, song];
      queueRef.current = updated;
      if (currentSongRef.current) publishLocalState({ queueIds: updated.map(item => item.id) }, true);
      return updated;
    });
    setNotice('Added to queue');
  };

  const removeFromQueue = (index: number) => {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      sendCommand(remote.activeDeviceId, { type: 'remove_queue', index });
      const nextRemote = { ...remote, queueIds: remote.queueIds.filter((_, i) => i !== index), updatedAt: Date.now() };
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
      const nextRemote = { ...remote, queueIds: nextIds, updatedAt: Date.now() };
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
      const nextRemote = { ...remote, queueIds: [], updatedAt: Date.now() };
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
    const nextRemote = { ...remote, positionSec: clamped, updatedAt: Date.now() };
    remoteStateRef.current = nextRemote;
    setRemoteState(nextRemote);
  };

  const handleVolumeChange = (volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id) {
      sendCommand(remote.activeDeviceId, { type: 'set_volume', volume: clamped });
      const nextRemote = { ...remote, volume: clamped, updatedAt: Date.now() };
      remoteStateRef.current = nextRemote;
      setRemoteState(nextRemote);
      return;
    }
    setLocalVolume(clamped);
    localVolumeRef.current = clamped;
    if (audioRef.current) audioRef.current.volume = clamped;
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
      const nextRemote = { ...remote, isShuffle: nextShuffle, updatedAt: Date.now() };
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
      const nextRemote = { ...remote, repeatMode: nextMode, updatedAt: Date.now() };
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

  function stepTrack(step: number, automatic = false) {
    if (!currentSong || !playingList.length) return;
    const index = playingList.findIndex(track => track.id === currentSong.id);
    const count = playingList.length;
    if (automatic && !isShuffle && repeatMode === 'off' && index === count - 1) return;
    const offset = isShuffle && step > 0 && count > 1 ? 1 + Math.floor(Math.random() * (count - 1)) : step;
    // Play the track that was already chosen and downloaded, so shuffle and the download agree.
    const planned = automatic && upNextRef.current?.afterId === currentSong.id
      ? playingList.find(item => item.id === upNextRef.current?.songId)
      : undefined;
    const track = planned ?? playingList[(index + offset + count) % count];
    if (track.id === currentSong.id && audioRef.current) {
      audioRef.current.currentTime = 0;
      if (audioRef.current.paused) togglePlay();
    } else playSong(track);
  }

  function playQueuedTrack(index: number) {
    const remote = remoteStateRef.current;
    const dev = selfDeviceRef.current;
    if (remote && dev && remote.activeDeviceId !== dev.id && isRemoteDeviceOnline) {
      const songId = remote.queueIds[index];
      if (!songId) return;
      sendCommand(remote.activeDeviceId, { type: 'play_queued', index });
      const nextRemote: RemotePlaybackState = {
        ...remote,
        songId,
        positionSec: 0,
        isPlaying: true,
        queueIds: remote.queueIds.filter((_, i) => i !== index),
        updatedAt: Date.now(),
      };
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
    stepTrack(-1);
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
        stepTrack(-1);
        break;
      case 'play_song': {
        const track = songsByIdRef.current.get(command.songId);
        if (track?.url) {
          startLocalPlayback(track, 0, command.autoPlay !== false);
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
          const updated = [...queueRef.current, track];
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
          publishLocalState({ songId: track.id, positionSec: 0, isPlaying: true, queueIds: updated.map(item => item.id) }, true);
        }
        break;
      }
      case 'transfer_here': {
        const restoredQueue = command.queueIds
          .map(id => songsByIdRef.current.get(id))
          .filter((item): item is Song => Boolean(item));
        const track = command.songId ? songsByIdRef.current.get(command.songId) ?? null : null;
        const now = Date.now();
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
      if (e.key === 'Escape') {
        if (isMobilePlayerExpanded) return;
        if (isModalOpen) { setIsModalOpen(false); setDroppedFiles([]); return; }
        if (isPlaylistModalOpen) { setIsPlaylistModalOpen(false); return; }
        if (isDevicesOpen) { setIsDevicesOpen(false); return; }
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
  }, [currentSong, isPlaying, playingList, isShuffle, queue, isMobilePlayerExpanded, isQueueOpen, isDevicesOpen, isAuthModalOpen, isModalOpen, isPlaylistModalOpen, songToDelete, isRemoteActive, remoteState]);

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
    const { data, error } = await supabase.storage.from('media').createSignedUrl(path, 86400);
    if (error || !data?.signedUrl) return null;
    const url = data.signedUrl;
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
    const next = chooseAutoNext(queue, playingList, current.id, { shuffle: isShuffle, repeat: repeatMode });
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
    connect.claimedAtRef.current = Date.now();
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
  };

  const handleAudioWaiting = () => {
    if ('mediaSession' in navigator && audioRef.current && !audioRef.current.paused) {
      navigator.mediaSession.playbackState = 'paused';
    }
    watchForStall();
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
          {(!searching || loading || libraryError || displayedSongs.length > 0) && saves.banner()}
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
                  'Search for a song by title or artist, or add an audio file.' :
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
                  const active = song.id === displaySong?.id && displayPlaying;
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
          {displaySong && (
            <div className={styles.mobileMiniPlayer}>
              <PlaybackTime
                mode="mini"
                audio={audioRef}
                remote={isRemoteActive && remoteState ? {
                  positionSec: remoteState.positionSec,
                  durationSec: remoteState.durationSec,
                  isPlaying: remoteState.isPlaying,
                  updatedAt: remoteState.updatedAt,
                  onSeek: handleRemoteSeek,
                } : undefined}
              />
              <button type="button" className={styles.miniPlayerTrackInfo} aria-label="Open Now Playing"
                onClick={() => setIsMobilePlayerExpanded(true)}>
                <img {...trackArt(displaySong)} alt="" className={styles.miniPlayerArt} />
                <span className={styles.miniPlayerMeta}>
                  <strong>{displaySong.title}</strong>
                  <small>{isRemoteActive ? `On ${activeDeviceName} · ` : ''}{displaySong.artist}</small>
                </span>
              </button>
              <div className={styles.miniPlayerControls}>
                <button
                  className={styles.miniPlayerBtn}
                  aria-label="Connect to a device"
                  onClick={(e) => { e.stopPropagation(); setIsDevicesOpen(true); }}
                  style={{ color: isRemoteActive ? 'var(--accent)' : 'var(--text-muted)' }}
                >
                  <MonitorSpeaker size={19} />
                </button>

                <button
                  className={styles.miniPlayerBtn} aria-label="Favorite" aria-pressed={favorites.has(displaySong.id)}
                  onClick={(e) => { e.stopPropagation(); toggleLike(displaySong.id); }}
                  style={{ color: likedSongIds.includes(displaySong.id) ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                >
                  <Heart size={19} fill={likedSongIds.includes(displaySong.id) ? 'var(--neon-pink)' : 'none'} />
                </button>

                <button
                  className={styles.miniPlayerPlayBtn} aria-label={displayPlaying ? "Pause" : "Play"}
                  onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                >
                  {displayPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: '2px' }} />}
                </button>

                <button
                  className={styles.miniPlayerBtn} aria-label="Next track"
                  onClick={(e) => { e.stopPropagation(); nextSong(); }}
                >
                  <SkipForward size={19} fill="currentColor" />
                </button>
              </div>
            </div>
          )}
          <nav className={ui.dock} aria-label="Music navigation">{navigation}</nav>
          {notice && <div role="status" className={styles.notice}>{notice}</div>}
        </div>
      </div>

      {displaySong && (
        <>
          {/* Desktop Cyberdeck Player Bar */}
          <div className={styles.cyberPlayer} data-remote={isRemoteActive}>
            <div className={styles.playerMainRow}>
              <button aria-label="Open Now Playing" className={styles.playerTrackMeta} onClick={() => setIsMobilePlayerExpanded(true)}>
                <div className={styles.playerArtWrap}>
                  <img {...trackArt(displaySong)} alt="" />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className={styles.playerTitleText}>{displaySong.title}</div>
                  <div className={styles.playerArtistText}>{displaySong.artist}</div>
                </div>
              </button>

              <div className={styles.playerCenterControls}>
                <div className={styles.controlButtons} style={{ gap: '0.6rem' }}>
                  <button 
                    className={styles.btnControlIcon} 
                    onClick={toggleShuffle}
                    style={{ color: displayShuffle ? 'var(--neon-cyan)' : 'var(--text-muted)' }}
                    title={displayShuffle ? "Shuffle On" : "Shuffle Off"}
                  >
                    <Shuffle size={16} />
                  </button>

                  <button className={styles.btnControlIcon} onClick={skipBackward10} title="Rewind 10s">
                    <RotateCcw size={17} />
                  </button>

                  <button className={styles.btnControlIcon} onClick={prevSong} title="Previous Song">
                    <SkipBack size={20} fill="currentColor" />
                  </button>

                  <button className={styles.btnPlayMain} onClick={togglePlay} title={displayPlaying ? "Pause" : "Play"}>
                    {displayPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: '2px' }} />}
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
                    style={{ color: displayRepeat !== 'off' ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                    title={`Repeat: ${displayRepeat}`}
                  >
                    {displayRepeat === 'track' ? <Repeat1 size={17} /> : <Repeat size={17} />}
                  </button>
                </div>
                
                <PlaybackTime
                  mode="desktop"
                  audio={audioRef}
                  remote={isRemoteActive && remoteState ? {
                    positionSec: remoteState.positionSec,
                    durationSec: remoteState.durationSec,
                    isPlaying: remoteState.isPlaying,
                    updatedAt: remoteState.updatedAt,
                    onSeek: handleRemoteSeek,
                  } : undefined}
                />
              </div>

              <div className={styles.playerRightExtras}>
                <button
                  className={styles.btnControlIcon}
                  onClick={() => setIsDevicesOpen(true)}
                  style={{ color: isRemoteActive ? 'var(--accent)' : 'inherit' }}
                  aria-label="Connect to a device"
                  title={isRemoteActive ? `Playing on ${activeDeviceName}` : 'Connect to a device'}
                >
                  <MonitorSpeaker size={18} />
                </button>

                <button 
                  className={styles.btnControlIcon} 
                  onClick={() => setIsQueueOpen(true)}
                  style={{ color: displayQueue.length > 0 ? 'var(--neon-amber)' : 'inherit' }}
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
                      const bounds = e.currentTarget.getBoundingClientRect();
                      handleVolumeChange((e.clientX - bounds.left) / bounds.width);
                    }}
                  >
                    <div className={styles.progressFillCyber} style={{ width: `${displayVolume * 100}%` }}></div>
                  </div>
                </div>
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

          {/* Full-Screen Mobile Player Sheet */}
          {isMobilePlayerExpanded && (
            <dialog ref={element => { if (element && !element.open) element.showModal(); }}
              onCancel={() => setIsMobilePlayerExpanded(false)} aria-label="Now Playing" className={styles.mobileExpandedSheet}>
              <img className={styles.artBackdrop} alt="" {...trackArt(displaySong)} />
              <div className={styles.mobileSheetHeader}>
                <button 
                  className={styles.mobileSheetCloseBtn} aria-label="Close player"
                  onClick={() => setIsMobilePlayerExpanded(false)}
                >
                  <ChevronDown size={28} />
                </button>
                <div className={styles.mobileSheetHeaderTitle}>
                  {isRemoteActive ? `On ${activeDeviceName}` : 'Now Playing'}
                </div>
                <button 
                  className={styles.mobileSheetCloseBtn} aria-label="Favorite" aria-pressed={favorites.has(displaySong.id)}
                  onClick={() => toggleLike(displaySong.id)}
                  style={{ color: likedSongIds.includes(displaySong.id) ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                >
                  <Heart size={22} fill={likedSongIds.includes(displaySong.id) ? 'var(--neon-pink)' : 'none'} />
                </button>
              </div>

              <div className={styles.mobileSheetBody}>
                <div className={styles.mobileSheetArtWrap}>
                  <img 
                    {...trackArt(displaySong)}
                    alt={displaySong.title} 
                    className={`${styles.mobileSheetArt} ${displayPlaying ? styles.isVinylSpinning : ''}`} 
                  />
                  <div className={styles.mobileSheetArtGlow} />
                </div>

                <div className={styles.mobileSheetMeta}>
                  <h2 className="gradient-text-flashy" style={{ fontSize: '1.6rem', fontWeight: 800, margin: 0 }}>
                    {displaySong.title}
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '1rem', marginTop: '0.25rem' }}>
                    {displaySong.artist} {displaySong.album ? `• ${displaySong.album}` : ''}
                  </p>
                </div>

                <PlaybackTime
                  audio={audioRef}
                  mode="full"
                  remote={isRemoteActive && remoteState ? {
                    positionSec: remoteState.positionSec,
                    durationSec: remoteState.durationSec,
                    isPlaying: remoteState.isPlaying,
                    updatedAt: remoteState.updatedAt,
                    onSeek: handleRemoteSeek,
                  } : undefined}
                />
                <div className={styles.mobileSheetControlsRow}>
                  <button 
                    className={styles.btnControlIcon} 
                    aria-label="Shuffle" aria-pressed={displayShuffle} onClick={toggleShuffle}
                    style={{ color: displayShuffle ? 'var(--neon-cyan)' : 'var(--text-muted)' }}
                  >
                    <Shuffle size={22} />
                  </button>

                  <button className={styles.btnControlIcon} aria-label="Previous track" onClick={prevSong}>
                    <SkipBack size={32} fill="currentColor" />
                  </button>

                  <button className={styles.mobileSheetPlayBtnMain} aria-label={displayPlaying ? "Pause" : "Play"} onClick={togglePlay}>
                    {displayPlaying ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" style={{ marginLeft: '4px' }} />}
                  </button>

                  <button className={styles.btnControlIcon} aria-label="Next track" onClick={nextSong}>
                    <SkipForward size={32} fill="currentColor" />
                  </button>

                  <button 
                    className={styles.btnControlIcon} 
                    aria-label={'Repeat ' + displayRepeat} onClick={toggleRepeatMode}
                    style={{ color: displayRepeat !== 'off' ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                  >
                    {displayRepeat === 'track' ? <Repeat1 size={22} /> : <Repeat size={22} />}
                  </button>
                </div>

                <div className={styles.mobileSheetToolsRow}>
                  <button
                    className="btn-cyber-outline"
                    style={{ flex: 1, fontSize: '0.8rem', padding: '0.55rem', color: isRemoteActive ? 'var(--accent)' : undefined, borderColor: isRemoteActive ? 'var(--border-neon)' : undefined }}
                    onClick={() => { setIsMobilePlayerExpanded(false); setIsDevicesOpen(true); }}
                  >
                    <DeviceIcon kind={activeDeviceKind} size={17} /> {isRemoteActive ? activeDeviceName : 'Devices'}
                  </button>
                  <button 
                    className="btn-cyber-outline" 
                    style={{ flex: 1, fontSize: '0.8rem', padding: '0.55rem' }} 
                    onClick={() => { setIsMobilePlayerExpanded(false); setIsQueueOpen(true); }}
                  >
                    <ListMusic size={18} /> Queue ({displayQueue.length})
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
                </div>

                <div>
                  <h4 style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                    {user.user_metadata?.username || user.email?.split('@')[0]}
                  </h4>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{user.email}</p>
                </div>
                {appearance.settings}
                <button className="btn-cyber-outline" onClick={() => { setIsAuthModalOpen(false); setIsDevicesOpen(true); }}>
                  <MonitorSpeaker size={16}/> Connected devices · {otherDevices.length + 1}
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
                  Next up ({displayQueue.length})
                </h3>
              </div>
              <button className="btn-cyber-outline" style={{ padding: '0.35rem 0.6rem' }} aria-label="Close queue" onClick={() => setIsQueueOpen(false)}>
                <X size={16} />
              </button>
            </div>

            {/* Currently Playing Card */}
            {displaySong && (
              <button className={styles.queuedNow} onClick={togglePlay}>
                <img {...trackArt(displaySong)} alt="" />
                <span><small>{isRemoteActive ? `Playing on ${activeDeviceName}` : 'Now playing'}</small><strong>{displaySong.title}</strong>{displaySong.artist}</span>
                {displayPlaying ? <Pause size={21} fill="currentColor"/> : <Play size={21} fill="currentColor"/>}
              </button>
            )}
            <div className={styles.queueList}>
              {displayQueue.length === 0 ? (
                <div className={styles.queueHint}>
                  Tap the plus beside a track to add it here.
                </div>
              ) : displayQueue.map((item, idx) => (
                <div key={item.id + '-' + idx} className={styles.queueRow}>
                  <button className={styles.queuedTrack} aria-label={'Play ' + item.title} onClick={() => playQueuedTrack(idx)}>
                    <img {...trackArt(item)} alt="" />
                    <span><strong>{item.title}</strong>{item.artist}</span>
                  </button>
                  <button className={styles.btnControlIcon} aria-label="Move up" onClick={() => moveQueueItem(idx, 'up')} disabled={idx === 0}><ArrowUp size={17} /></button>
                  <button className={styles.btnControlIcon} aria-label="Move down" onClick={() => moveQueueItem(idx, 'down')} disabled={idx === displayQueue.length - 1}><ArrowDown size={17} /></button>
                  <button className={styles.btnControlIcon} aria-label="Remove from queue" onClick={() => removeFromQueue(idx)}><Trash2 size={17} /></button>
                </div>
              ))}
            </div>

            {displayQueue.length > 0 && (
              <button 
                className="btn-cyber-outline" 
                style={{ width: '100%', marginTop: '1rem', fontSize: '0.8rem', color: 'var(--neon-pink)' }}
                onClick={clearQueue}
              >
                Clear Queue
              </button>
            )}
          </div>
        </div>
      )}

      {isDevicesOpen && user && selfDevice && (
        <DeviceConnectDrawer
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
        />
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

