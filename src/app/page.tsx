"use client";

import { useEffect, useState, useRef, useMemo } from "react";
import { 
  Play, Pause, SkipBack, SkipForward, Volume2, Upload, Music, Plus, X, ChevronDown,
  Image as ImageIcon, Search, Disc, Flame, Sparkles, Maximize2, Zap, 
  Radio, Heart, List, Grid, ArrowDownUp, Orbit, Library, AudioLines, Check, Clock, BarChart3, Bookmark, Compass, ShieldCheck,
  RotateCcw, RotateCw, Shuffle, Repeat, Repeat1, Smartphone, ListMusic,
  Sliders, Activity, FolderPlus, ArrowUp, ArrowDown, Trash2, Layers, VolumeX,
  User as UserIcon, LogIn, LogOut, UserPlus, KeyRound, Mail, Crown
} from "lucide-react";
import PlaybackTime from '@/components/PlaybackTime';
import { resolveMedia } from '@/lib/private-media';
import SongSearch from '@/components/SongSearch';
import { apifyConnection } from '@/lib/apify-connection';
import { matchesSong } from '@/lib/song-search';
import YouTubeImport from "@/components/YouTubeImport";
import { supabase } from "@/lib/supabase";
import { extractAudioMetadata } from "@/lib/id3";
import styles from "./page.module.css";

type Song = {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  year: number | null;
  url: string;
  cover_url: string | null;
  is_liked?: boolean;
  plays?: number;
  created_at?: string;
  genre?: string;
  user_id?: string | null;
  user_email?: string | null;
};

const filters = {
  Unplayed: (s: Song) => !s.plays,
  Played: (s: Song) => !!s.plays,
  YouTube: (s: Song) => s.cover_url?.startsWith('https://i.ytimg.com/') ?? false,
  Chill: (s: Song) => /chill|ambient|lo[ -]?fi/i.test([s.genre, s.album, s.title].join(' ')),
  Synthwave: (s: Song) => /synth|cyber/i.test([s.genre, s.album, s.title].join(' ')),
  Unreleased: (s: Song) => /unreleased|vault/i.test([s.album, s.title].join(' ')),
};

type Playlist = {
  id: string;
  name: string;
  color: string;
  songIds: string[];
};



function isMobilePlaybackDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    window.matchMedia('(any-pointer: coarse)').matches ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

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

function cover(song: Song) {
  return song.cover_url || sleeve(song);
}

function sleeve(song: Song) {
  let hash = 0;
  for (const char of song.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return '/sleeve-' + hash % 6 + '.webp';
}

function trackArt(song: Song) {
  return {
    src: cover(song),
    onError: (event: React.SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget;
      const fallback = sleeve(song);
      if (image.getAttribute('src') !== fallback) image.src = fallback;
    },
  };
}

export default function Home() {
  const [apifyAccount, setApifyAccount] = useState<{ id: string; connected: boolean; error?: string }>();
  const [youtKey, setYoutKey] = useState('');
  const [songs, setSongs] = useState<Song[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isVisualizerOpen, setIsVisualizerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'my-library' | 'favorites'>('my-library');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [likedSongIds, setLikedSongIds] = useState<string[]>([]);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'track'>('off');
  const [isMobilePlayerExpanded, setIsMobilePlayerExpanded] = useState(false);

  // Supabase is the only source of truth for authentication.
  const [user, setUser] = useState<any | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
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
  const [newPlaylistColor, setNewPlaylistColor] = useState("#00f0ff");

  // Visualizer Studio Tabs & Canvas Engine State
  const [visualizerTab, setVisualizerTab] = useState<'canvas' | 'eq'>('canvas');
  const [canvasMode, setCanvasMode] = useState<'circular'>('circular');

  // Web Audio API & DSP Equalizer / Speed State
  const [eqGains, setEqGains] = useState<number[]>([0, 0, 0, 0, 0]);
  const [activeEqPreset, setActiveEqPreset] = useState<string>('flat');
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [isSlowedAndReverb, setIsSlowedAndReverb] = useState(false);
  const [isNightcore, setIsNightcore] = useState(false);
  const [isBassBoost, setIsBassBoost] = useState(false);

  // Audio & Web Audio Refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserNodeRef = useRef<AnalyserNode | null>(null);
  const eqNodesRef = useRef<BiquadFilterNode[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const prevSongRef = useRef<() => void>(() => {});
  const nextSongRef = useRef<() => void>(() => {});
  const lastPositionSyncRef = useRef<number>(0);
  const [enableWebAudio, setEnableWebAudio] = useState(false);

  const libraryVersion = useRef(0);
  const contentRef = useRef<HTMLDivElement>(null);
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
  const activeApifyAccount = userId && apifyAccount?.id === userId ? apifyAccount : undefined;
  const apifyConnected = activeApifyAccount?.connected === true;

  const syncUser = (nextUser: any | null) => {
    setUser((prev: any) => {
      if (prev?.id === nextUser?.id && prev?.email === nextUser?.email) {
        return prev;
      }
      return nextUser;
    });
  };

  useEffect(() => {
    ensurePlaybackAudioSession();
    setEnableWebAudio(!isMobilePlaybackDevice());
  }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        audioContextRef.current?.state === 'suspended' &&
        audioRef.current &&
        !audioRef.current.paused
      ) {
        audioContextRef.current.resume().catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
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
      if (event === 'SIGNED_OUT') {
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
    setActiveTab('my-library');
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
        email: authEmail,
        password: authPassword,
      });
      
      if (error) throw error;

      if (data?.user) {
        setUser(data.user);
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
        email: authEmail,
        password: authPassword,
        options: {
          data: {
            username: authUsername || authEmail.split('@')[0],
          },
        },
      });
      if (error) throw error;
      if (data.session?.user) {
        setUser(data.session.user);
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

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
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
    } catch (e) {}
  };

  const handleCreatePlaylist = () => {
    if (!newPlaylistName.trim()) return;
    const newP: Playlist = {
      id: `pl-${Date.now()}`,
      name: newPlaylistName.trim(),
      color: newPlaylistColor || '#00f0ff',
      songIds: []
    };
    savePlaylists([...playlists, newP]);
    setNewPlaylistName("");
    setIsPlaylistModalOpen(false);
  };

  const toggleSongInPlaylist = (playlistId: string, songId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const updated = playlists.map(p => {
      if (p.id === playlistId) {
        const exists = p.songIds.includes(songId);
        return {
          ...p,
          songIds: exists ? p.songIds.filter(id => id !== songId) : [...p.songIds, songId]
        };
      }
      return p;
    });
    savePlaylists(updated);
  };

  // Web Audio API Setup
  const initWebAudio = () => {
    if (audioContextRef.current || !audioRef.current) return;
    // iOS and Android may suspend Web Audio when the screen locks. Keep the
    // native media pipeline on touch-first phones so playback can continue.
    if (isMobilePlaybackDevice()) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      audioContextRef.current = ctx;

      const source = ctx.createMediaElementSource(audioRef.current);
      sourceNodeRef.current = source;

      // 5 EQ Frequency Filters
      const freqs = [60, 250, 1000, 4000, 12000];
      const types: BiquadFilterType[] = ['lowshelf', 'peaking', 'peaking', 'peaking', 'highshelf'];

      const eqNodes = freqs.map((freq, i) => {
        const filter = ctx.createBiquadFilter();
        filter.type = types[i];
        filter.frequency.value = freq;
        filter.gain.value = eqGains[i] || 0;
        return filter;
      });
      eqNodesRef.current = eqNodes;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.85;
      analyserNodeRef.current = analyser;

      // Connect Node Chain
      let lastNode: AudioNode = source;
      eqNodes.forEach(filter => {
        lastNode.connect(filter);
        lastNode = filter;
      });
      lastNode.connect(analyser);
      analyser.connect(ctx.destination);
    } catch (err) {
      console.warn("Web Audio API node connection notice:", err);
    }
  };

  // Keep regular playback on the native media element so mobile operating
  // systems can continue it while Apollo is backgrounded or the screen locks.
  // The Web Audio graph is only needed while the sound studio is in use.
  useEffect(() => {
    if (!isVisualizerOpen) return;
    initWebAudio();
    if (audioContextRef.current?.state === 'suspended' && !audioRef.current?.paused) {
      audioContextRef.current.resume().catch(() => undefined);
    }
  }, [isVisualizerOpen]);

  // Sync EQ Gains to Audio Nodes
  useEffect(() => {
    if (eqNodesRef.current.length > 0) {
      eqGains.forEach((g, idx) => {
        if (eqNodesRef.current[idx]) {
          eqNodesRef.current[idx].gain.value = isBassBoost && idx === 0 ? g + 12 : g;
        }
      });
    }
  }, [eqGains, isBassBoost]);

  // Sync Playback Speed
  useEffect(() => {
    if (audioRef.current) {
      const speed = isNightcore ? 1.25 : playbackSpeed;
      audioRef.current.defaultPlaybackRate = speed;
      audioRef.current.playbackRate = speed;
    }
  }, [playbackSpeed, isNightcore]);

  const applyEqPreset = (presetKey: string) => {
    setActiveEqPreset(presetKey);
    if (presetKey === 'flat') {
      setEqGains([0, 0, 0, 0, 0]);
      setIsSlowedAndReverb(false);
      setIsNightcore(false);
      setIsBassBoost(false);
      setPlaybackSpeed(1.0);
    } else if (presetKey === 'bass-boost') {
      setEqGains([8, 5, 1, 0, 2]);
      setIsBassBoost(true);
    } else if (presetKey === 'cyber-club') {
      setEqGains([6, 3, -2, 4, 7]);
    } else if (presetKey === 'vocal') {
      setEqGains([-3, 2, 6, 4, 1]);
    } else if (presetKey === 'slowed-reverb') {
      setEqGains([7, 4, 2, -1, 4]);
      setIsSlowedAndReverb(true);
      setPlaybackSpeed(0.8);
    }
  };

  useEffect(() => {
    if (!isVisualizerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsVisualizerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVisualizerOpen]);

  // Match the drawing buffer to the displayed size so the spectrum stays circular
  // and text remains sharp at every viewport size and pixel density.
  useEffect(() => {
    if (!isVisualizerOpen || visualizerTab !== 'canvas' || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let running = true;
    let width = 0;
    let height = 0;
    const data = new Uint8Array(128);
    const resize = () => {
      const bounds = canvas.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      if (!animate) render();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animate = !reduceMotion && isPlaying && !!analyserNodeRef.current;
    const render = () => {
      if (!running) return;
      ctx.clearRect(0, 0, width, height);
      const centerX = width / 2;
      const centerY = height / 2;
      const size = Math.min(width, height);
      const radius = size * 0.25;
      const analyser = analyserNodeRef.current;
      if (analyser && isPlaying) analyser.getByteFrequencyData(data);
      else data.fill(0);

      ctx.strokeStyle = '#ff806918';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius - 10, 0, Math.PI * 2);
      ctx.stroke();
      const bars = 80;
      for (let i = 0; i < bars; i++) {
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const value = data[Math.floor(i * data.length / bars)] / 255;
        const length = 5 + value * size * 0.15;
        ctx.strokeStyle = i % 3 === 0 ? '#ffac93' : '#ad9bff';
        ctx.lineWidth = size < 280 ? 2 : 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius);
        ctx.lineTo(centerX + Math.cos(angle) * (radius + length), centerY + Math.sin(angle) * (radius + length));
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fitText = (text: string, y: number, fontSize: number, color: string, weight: number) => {
        ctx.font = `${weight} ${fontSize}px Arial, sans-serif`;
        let fitted = text;
        const maxWidth = radius * 1.65;
        while (fitted.length > 1 && ctx.measureText(fitted).width > maxWidth) fitted = fitted.slice(0, -1);
        if (fitted !== text) fitted = fitted.slice(0, -1) + '…';
        ctx.fillStyle = color;
        ctx.fillText(fitted, centerX, y, maxWidth);
      };
      fitText(currentSong?.title || 'Your listening room', centerY - 10, Math.max(12, size * 0.043), '#faf7fa', 600);
      fitText(currentSong?.artist || 'Pick a track to begin', centerY + 15, Math.max(10, size * 0.031), '#bab4c9', 400);
      if (animate) animationFrameRef.current = requestAnimationFrame(render);
    };
    resize();
    if (animate) render();
    return () => {
      running = false;
      observer.disconnect();
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [isVisualizerOpen, visualizerTab, isPlaying, currentSong]);

  // Realtime state is scoped to the signed-in account so track details never
  // cross account boundaries.
  useEffect(() => {
    if (isPartyMode && user) {
      const channel = supabase.channel(`apollo_party_${user.id}`, {
        config: { broadcast: { self: false } },
      });

      channel.on('broadcast', { event: 'sync_playback' }, ({ payload }) => {
        if (!payload) return;
        if (payload.song && payload.song.id !== currentSong?.id) {
          setCurrentSong(payload.song);
          if (audioRef.current) audioRef.current.src = payload.song.url;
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
          song: song,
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
        setSongs(privateSongs);
        setLoadedLibrary(userId);
        const likedIds = privateSongs.filter((s: Song) => s.is_liked).map((s: Song) => s.id);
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
    if (fromLibrary) setPlayOrder(displayedSongs.map(item => item.id));
    if (currentSong?.id === song.id) {
      togglePlay();
      return;
    }

    ensurePlaybackAudioSession();
    if (audioContextRef.current?.state === 'suspended') {
      audioContextRef.current.resume().catch(() => undefined);
    }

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
    if (audioContextRef.current?.state === 'suspended') {
      audioContextRef.current.resume().catch(() => undefined);
    }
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
    if (typeof window !== 'undefined' && 'mediaSession' in navigator && currentSong) {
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
        if (audioContextRef.current?.state === 'suspended') {
          audioContextRef.current.resume().catch(() => undefined);
        }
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
    }
  }, [
    currentSong?.id,
    currentSong?.title,
    currentSong?.artist,
    currentSong?.album,
    currentSong?.cover_url,
  ]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isMobilePlayerExpanded) return;
        if (isModalOpen) { setIsModalOpen(false); setDroppedFiles([]); return; }
        if (isPlaylistModalOpen) { setIsPlaylistModalOpen(false); return; }
        if (isQueueOpen) setIsQueueOpen(false);
        else if (isVisualizerOpen) setIsVisualizerOpen(false);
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
  }, [currentSong, isPlaying, playingList, isShuffle, queue, isMobilePlayerExpanded, isQueueOpen, isVisualizerOpen, isAuthModalOpen, isModalOpen, isPlaylistModalOpen]);

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      if (Date.now() - lastPositionSyncRef.current >= 1000) {
        syncMediaPositionState();
      }
    }
  };

  const handleAudioPlay = () => {
    ensurePlaybackAudioSession();
    if (audioContextRef.current?.state === 'suspended') {
      audioContextRef.current.resume().catch(() => undefined);
    }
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
  const collection = useMemo(() => {
    if (activeTab === 'favorites') return songs.filter(song => favorites.has(song.id));
    if (!activePlaylistId) return songs;
    const ids = new Set(playlists.find(p => p.id === activePlaylistId)?.songIds);
    return songs.filter(song => ids.has(song.id));
  }, [activeTab, activePlaylistId, playlists, favorites, songs]);

  const availableFilters = useMemo(() => (Object.keys(filters) as (keyof typeof filters)[])
    .filter(key => key === vibeFilter || collection.some(filters[key])), [collection, vibeFilter]);

  const displayedSongs = useMemo(() => {
    const list = searchQuery.trim() ? songs.filter(song => matchesSong(song, searchQuery))
      : vibeFilter === 'all' ? collection : collection.filter(filters[vibeFilter]);

    return [...list].sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'artist') return a.artist.localeCompare(b.artist);
      if (sortBy === 'plays') return (b.plays || 0) - (a.plays || 0);
      if (sortBy === 'oldest') return (a.created_at || '').localeCompare(b.created_at || '');
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  }, [collection, songs, searchQuery, vibeFilter, sortBy]);

  const totalLikesCount = favorites.size;
  const collectionTitle = activePlaylistId ? playlists.find(p => p.id === activePlaylistId)?.name :
    activeTab === 'favorites' ? 'Favorites' : 'My library';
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
  function focusSearch() {
    contentRef.current?.scrollTo(0, 0);
    searchRef.current?.focus({ preventScroll: true });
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
  }, [displayedSongs.length, limit]);

  function switchLibrary(tab: 'my-library' | 'favorites', playlist: string | null = null) {
    setSearchQuery('');
    setVibeFilter('all');
    setActivePlaylistId(playlist);
    setActiveTab(tab);
    contentRef.current?.scrollTo(0, 0);
  }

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

      <div className={styles.mainApp}>
        {/* MELO Structured Cyber Dock Sidebar */}
        <aside className={styles.cyberDock}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div className={styles.brandWrap}>
              <div className={styles.brandMark}><Orbit size={31} strokeWidth={1.8} /></div><div className={styles.brandText}>apollo</div>
            </div>

            {/* MAIN NAVIGATION */}
            <nav className={styles.navSection}>
              <div className={styles.navLabel}>MAIN</div>
              <button 
                className={`${styles.navItem} ${activeTab === 'my-library' && !activePlaylistId ? styles.navItemActive : ''}`}
                onClick={() => switchLibrary('my-library')}
              >
                <Disc size={18} /> Library
                <span className={styles.dockBadge}>{songs.length}</span>
              </button>

              <button 
                className={styles.navItem}
                onClick={() => setIsVisualizerOpen(true)}
              >
                <BarChart3 size={18} style={{ color: 'var(--neon-cyan)' }} /> Sound Studio
              </button>
            </nav>

            {/* YOUR MUSIC */}
            <nav className={styles.navSection}>
              <div className={styles.navLabel}>YOUR MUSIC</div>
              <button 
                className={`${styles.navItem} ${activeTab === 'favorites' ? styles.navItemActive : ''}`}
                onClick={() => switchLibrary('favorites')}
              >
                <Heart size={18} style={{ color: 'var(--neon-pink)' }} /> Favorites
                <span className={styles.dockBadge}>{totalLikesCount}</span>
              </button>

              <button 
                className={styles.navItem} 
                onClick={() => setIsQueueOpen(true)}
              >
                <ListMusic size={18} style={{ color: 'var(--neon-amber)' }} /> Next up
                {queue.length > 0 && <span className={styles.dockBadge} style={{ background: 'rgba(255,170,0,0.15)', color: 'var(--neon-amber)' }}>{queue.length}</span>}
              </button>
            </nav>

            {/* YOUR PLAYLISTS SECTION */}
            <div className={styles.navSection}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingRight: '0.5rem' }}>
                <div className={styles.navLabel}>YOUR PLAYLISTS</div>
                <button 
                  onClick={() => requireAccount(() => setIsPlaylistModalOpen(true))}
                  style={{ background: 'none', border: 'none', color: 'var(--neon-cyan)', cursor: 'pointer', padding: '2px' }}
                  title="Create New Playlist"
                >
                  <Plus size={14} />
                </button>
              </div>

              {playlists.map(p => (
                <button
                  key={p.id}
                  className={`${styles.navItem} ${activePlaylistId === p.id ? styles.navItemActive : ''}`}
                  onClick={() => switchLibrary('my-library', p.id)}
                >
                  <span className={styles.vibeDot} style={{ color: p.color }}></span> {p.name}
                  <span className={styles.dockBadge}>{p.songIds.length}</span>
                </button>
              ))}
            </div>

          </div>

          <div className={styles.dockFooter}>
            {/* USER ACCOUNT CARD WIDGET */}
            <div className={styles.userProfileCard} onClick={() => setIsAuthModalOpen(true)}>
              <div className={styles.userAvatarWrap}>
                {user ? (user.user_metadata?.username?.[0]?.toUpperCase() || user.email?.[0]?.toUpperCase() || "I") : <UserIcon size={20} />}
                {user && <div className={styles.userAvatarBadge}></div>}
              </div>
              <div className={styles.userInfo}>
                <div className={styles.userName}>
                  {user ? (user.user_metadata?.username || user.email?.split('@')[0]) : "Guest User"}
                </div>
                <div className={styles.userRole}>
                  <Crown size={12} /> {user ? "Private account" : "Sign in required"}
                </div>
              </div>
              {user && (
                <button 
                  onClick={(e) => { e.stopPropagation(); handleSignOut(); }}
                  style={{ background: 'none', border: 'none', color: 'var(--neon-pink)', cursor: 'pointer', padding: '4px' }}
                  title="Log Out"
                >
                  <LogOut size={16} />
                </button>
              )}
            </div>

            <button 
              className="btn-neon" 
              style={{ width: '100%', marginTop: '0.25rem', fontSize: '0.8rem', padding: '0.6rem 1rem' }} 
              onClick={openUpload}
            >
              <Upload size={16} /> Upload Track
            </button>
          </div>
        </aside>

        {/* Main Center Content View */}
        <div ref={contentRef} className={styles.contentArea} data-searching={searching} data-playing={!!currentSong}>
          <header className={styles.topBar}>
            <div className={styles.mobileBrandHeader}>
              <Orbit size={28} strokeWidth={1.8} aria-hidden="true" /> apollo
            </div>
            <div className={styles.topActions}>
              <button 
                className={isPartyMode ? "btn-neon" : "btn-cyber-outline"} 
                onClick={() => requireAccount(() => setIsPartyMode(!isPartyMode))}
                style={{ 
                  fontSize: '0.8rem', 
                  padding: '0.45rem 0.85rem',
                  background: isPartyMode ? 'linear-gradient(135deg, var(--neon-pink), var(--neon-violet))' : 'transparent' 
                }}
              >
                <Radio size={15} style={{ color: isPartyMode ? '#fff' : 'var(--neon-pink)' }} /> <span>Party Sync</span>
              </button>
              
              <button 
                className="btn-cyber-outline" 
                aria-label="Account" onClick={() => setIsAuthModalOpen(true)}
                style={{ fontSize: '0.8rem', padding: '0.45rem 0.85rem', color: user ? 'var(--neon-cyan)' : 'inherit' }}
              >
                <UserIcon size={15} /> <span>{user ? (user.user_metadata?.username || user.email?.split('@')[0]) : "Sign In"}</span>
              </button>

              <button 
                className="btn-cyber-outline" 
                onClick={() => setIsQueueOpen(true)}
                style={{ fontSize: '0.8rem', padding: '0.45rem 0.85rem' }}
              >
                <ListMusic size={15} style={{ color: 'var(--neon-amber)' }} /> Queue ({queue.length})
              </button>

              <button 
                className="btn-cyber-outline" 
                onClick={() => setIsVisualizerOpen(true)}
                style={{ fontSize: '0.8rem', padding: '0.45rem 0.85rem' }}
              >
                <Sparkles size={15} style={{ color: 'var(--neon-pink)' }} /> Studio
              </button>

              <button className="btn-neon" onClick={openUpload}
              >
                <Plus size={15} /> Add Track
              </button>
            </div>
          </header>

          {!searching && <section className={styles.dusk} aria-label="Collection">
            <div className={styles.collectionInfo}>
              <h1>{collectionTitle}</h1>
              <span>{loading ? 'Loading your music…' : libraryError ? 'Library unavailable' :
                displayedSongs.length + (displayedSongs.length === 1 ? ' track' : ' tracks')}
                {!loading && !libraryError && !filtering && !activePlaylistId && activeTab === 'my-library' && totalLikesCount > 0 &&
                  <> · {totalLikesCount} {totalLikesCount === 1 ? 'favorite' : 'favorites'}</>}
              </span>
              <div className={styles.collectionActions}>
                {firstTrack || loading ? <>
                  <button disabled={loading} onClick={() => playCollection(false)}>
                    {playingFirst ? <><Pause size={17} fill="currentColor"/>Pause</> : <><Play size={17} fill="currentColor"/>Play all</>}
                  </button>
                  <button disabled={loading} onClick={() => playCollection(true)}><Shuffle size={17} />Shuffle</button>
                </> : <button onClick={() => filtering || activeTab === 'favorites' || activePlaylistId ? switchLibrary('my-library') : openUpload()}>
                  {filtering || activeTab === 'favorites' || activePlaylistId ?
                    <><Library size={17}/>All tracks</> : <><Plus size={18}/>{user ? 'Add music' : 'Get started'}</>}
                </button>}
              </div>
            </div>
          </section>}

          <div className={styles.searchRail}>
            <div className={styles.searchBox}>
              <Search size={20} aria-hidden="true" />
              <input ref={searchRef} aria-label="Search library and YouTube" maxLength={150} type="search"
                enterKeyHint="search" autoComplete="off" placeholder="Search songs or artists"
                value={searchQuery} onChange={event => {
                  setSearchQuery(event.target.value);
                  contentRef.current?.scrollTo(0, 0);
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') setSearchQuery('');
                }} />
              {searchQuery && <button aria-label="Clear search" onClick={() => {
                setSearchQuery('');
                searchRef.current?.blur();
              }}><X size={18}/></button>}
            </div>
            <button aria-label="View queue" className={styles.queueShortcut} onClick={() => setIsQueueOpen(true)}>
              <ListMusic size={21}/>{queue.length > 0 && <span>{queue.length}</span>}
            </button>
          </div>

          <section id="music-library" className={styles.gridSection}>
            {!searching && (filtering || availableFilters.length > 0) &&
              <div className={styles.genres} role="group" aria-label="Filter tracks">
                <button aria-pressed={!filtering} onClick={() => setVibeFilter('all')}>All</button>
                {availableFilters.map(key =>
                  <button key={key} aria-pressed={vibeFilter === key}
                    onClick={() => setVibeFilter(vibeFilter === key ? 'all' : key)}>{key}</button>)}
              </div>}
            {displayedSongs.length > 0 && <div className={styles.trackTools}>
              <h2>{searching ? 'In your library' : 'Tracks'}</h2>
              <label className={styles.sortControl}>
                <ArrowDownUp size={15}/>
                <select aria-label="Sort tracks" value={sortBy}
                  onChange={event => setSortBy(event.target.value as typeof sortBy)}>
                  <option value="newest">Newest</option>
                  <option value="oldest">Oldest</option>
                  <option value="title">Title</option>
                  <option value="artist">Artist</option>
                  <option value="plays">Most played</option>
                </select>
              </label>
              <button aria-label={viewMode === 'list' ? 'Grid View' : 'List View'}
                onClick={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')}>
                {viewMode === 'list' ? <Grid size={18}/> : <List size={20}/>}
              </button>
            </div>}
            {loading ? <div className={styles.skeleton} role="status" aria-label="Loading tracks">
              <div/><div/><div/>
            </div> : searching && !libraryError && displayedSongs.length === 0 ? (
              !user ? <button className="btn-neon" onClick={() => requireAccount(() => {})}>Sign in to search YouTube</button>
              : <SongSearch key={user.id + ':' + searchQuery.trim()} query={searchQuery.trim()}
                  userId={user.id} apifyConnected={apifyConnected} apifyChecking={!activeApifyAccount} apifyError={activeApifyAccount?.error}
                  onApifyChange={token => updateApifyConnection(user.id, token)} youtKey={youtKey} setYoutKey={setYoutKey} onSaved={() => fetchSongs(user.id)} />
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
            ) : viewMode === 'list' ? (
              /* DETAILED TABLE LIST VIEW */
              <div className={styles.trackTable}>
                {visibleSongs.map((song, index) => {
                  const isPlayingThis = currentSong?.id === song.id && isPlaying;
                  const isLiked = favorites.has(song.id);
                  return (
                    <div 
                      key={song.id}
                      className={`${styles.tableRow} ${currentSong?.id === song.id ? styles.tableRowActive : ''}`}
                      onClick={() => playSong(song, true)}
                    >
                      <div className={styles.tableIndexCol}>
                        <span className={styles.tableIndexNum}>{isPlayingThis ? <AudioLines size={16}/> : index + 1}</span>
                        <img 
                          {...trackArt(song)} loading="lazy" decoding="async"
                          alt={song.title} 
                          className={styles.tableThumb} 
                        />
                      </div>

                      <div className={styles.tableMetaCol}>
                        <div className={styles.tableTitleText}>{isPlayingThis && <AudioLines size={14} />} {song.title}</div>
                        <div className={styles.tableArtistText}>{song.artist}</div>
                      </div>

                      <div className={styles.mobileHide} style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {song.album || 'Single Release'}
                      </div>

                      <div className={styles.mobileHide} style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        {song.year || '—'}
                      </div>

                      <div className={styles.tableActionsCol}>
                        <button 
                          className="btn-cyber-outline" 
                          style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem' }}
                          onClick={(e) => addToQueue(song, e)}
                          title="Add to Next up" aria-label="Add to queue"
                        >
                          <Plus size={16} /> <span>Queue</span>
                        </button>
                        <button 
                          className="btn-cyber-outline" 
                          style={{ padding: '0.4rem', border: 'none', background: 'transparent' }}
                          aria-pressed={isLiked} aria-label={isLiked ? "Remove from favorites" : "Add to favorites"} onClick={(e) => toggleLike(song.id, e)}
                        >
                          <Heart size={18} color={isLiked ? 'var(--neon-pink)' : 'var(--text-muted)'} fill={isLiked ? 'var(--neon-pink)' : 'none'} />
                        </button>
                        <button className={styles.tablePlayBtn} aria-label={(isPlayingThis ? "Pause " : "Play ") + song.title} title={isPlayingThis ? "Pause" : "Play"}>
                          {isPlayingThis ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" style={{ marginLeft: '1px' }} />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* 3D CYBER CARD GRID VIEW */
              <div className={styles.trackGrid}>
                {visibleSongs.map((song) => {
                  const isPlayingThis = currentSong?.id === song.id && isPlaying;
                  return (
                    <div 
                      key={song.id}
                      className={`${styles.cyberCard} ${currentSong?.id === song.id ? styles.cyberCardActive : ''}`}
                      onClick={() => playSong(song, true)}
                    >
                      <button className={styles.cardCoverBox} aria-label={(isPlayingThis ? "Pause " : "Play ") + song.title}>
                        <img {...trackArt(song)} loading="lazy" decoding="async" alt="" className={styles.cardImage} />
                        <div className={styles.cardPlayBtnOverlay}>
                          <div className={styles.playCircleBtn}>
                            {isPlayingThis ? <Pause size={24} /> : <Play size={24} fill="white" style={{ marginLeft: '3px' }} />}
                          </div>
                        </div>
                      </button>

                      <div className={styles.cardInfo}>
                        <div className={styles.cardTitle}>{song.title}</div>
                        <div className={styles.cardSub}>{song.artist}</div>
                      </div>

                      <button 
                        className="btn-cyber-outline" 
                        style={{ width: '100%', marginTop: '0.5rem', fontSize: '0.75rem', padding: '0.35rem' }}
                        onClick={(e) => addToQueue(song, e)}
                      >
                        <Plus size={14} /> Add to Queue
                      </button>

                      {isPlayingThis && (
                        <div className={styles.eqContainer} style={{ marginTop: '0.5rem' }}>
                          <div className={styles.eqBar}></div>
                          <div className={styles.eqBar}></div>
                          <div className={styles.eqBar}></div>
                          <div className={styles.eqBar}></div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {visibleSongs.length < displayedSongs.length &&
              <button className="btn-cyber-outline" ref={moreRef} onClick={() => setLimit(n => n + 40)}>Show more tracks</button>}
          </section>
        </div>
      </div>

      {/* Futuristic Cyberdeck Player (Desktop + Mobile Mini Player & Expanded Sheet) */}
      {currentSong && (
        <>
          {/* Mobile Mini Player Bar */}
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
                {isPlaying ? <Pause size={18} fill="black" /> : <Play size={18} fill="black" style={{ marginLeft: '2px' }} />}
              </button>

              <button 
                className={styles.miniPlayerBtn} aria-label="Next track"
                onClick={(e) => { e.stopPropagation(); nextSong(); }}
              >
                <SkipForward size={20} fill="currentColor" />
              </button>
            </div>
          </div>

          {/* Desktop Cyberdeck Player Bar */}
          <div className={styles.cyberPlayer}>

            
            <div className={styles.playerTrackMeta}>
              <div className={styles.playerArtWrap}>
                <img {...trackArt(currentSong)} alt="" />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className={styles.playerTitleText}>{currentSong.title}</div>
                <div className={styles.playerArtistText}>{currentSong.artist}</div>
              </div>
            </div>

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
                  {isPlaying ? <Pause size={22} fill="black" /> : <Play size={22} fill="black" style={{ marginLeft: '2px' }} />}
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

              <button className={styles.btnControlIcon} onClick={() => setIsVisualizerOpen(true)} title="Visualizer Studio">
                <Maximize2 size={18} style={{ color: 'var(--neon-pink)' }} />
              </button>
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
                    {isPlaying ? <Pause size={30} fill="black" /> : <Play size={30} fill="black" style={{ marginLeft: '4px' }} />}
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
                    onClick={() => { setIsMobilePlayerExpanded(false); setIsVisualizerOpen(true); }}
                  >
                    <BarChart3 size={16} style={{ color: 'var(--neon-cyan)' }} /> Studio
                  </button>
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

      {/* USER AUTHENTICATION MODAL */}
      {isAuthModalOpen && (
        <div className={styles.modalBackdrop} onClick={() => setIsAuthModalOpen(false)}>
          <div className={styles.modalWindow} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHead}>
              <h3 className="gradient-text-flashy">
                {user ? "Your private account" : authMode === 'signin' ? "Sign in to Apollo" : "Create your private account"}
              </h3>
              <button aria-label="Close dialog" className="btn-cyber-outline" style={{ padding: '0.4rem' }} onClick={() => setIsAuthModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            {user ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', textAlign: 'center', padding: '1rem 0' }}>
                <div className={styles.userAvatarWrap} style={{ width: '64px', height: '64px', margin: '0 auto', fontSize: '1.6rem' }}>
                  {user.user_metadata?.username?.[0]?.toUpperCase() || user.email?.[0]?.toUpperCase() || "I"}
                  <div className={styles.userAvatarBadge} style={{ width: '16px', height: '16px' }}></div>
                </div>

                <div>
                  <h4 style={{ fontSize: '1.3rem', fontWeight: 800, color: '#fff' }}>
                    {user.user_metadata?.username || user.email?.split('@')[0]}
                  </h4>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{user.email}</p>
                  <span style={{ display: 'inline-block', marginTop: '0.5rem', fontSize: '0.72rem', background: 'rgba(0, 240, 255, 0.15)', color: 'var(--neon-cyan)', padding: '0.2rem 0.75rem', borderRadius: '12px', border: '1px solid rgba(0, 240, 255, 0.3)' }}>
                    🔐 Private account active
                  </span>
                </div>

                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Your uploads and library are private to this account. Other users cannot see or access them.
                </p>

                <button 
                  className="btn-cyber-outline" 
                  style={{ width: '100%', color: 'var(--neon-pink)', marginTop: '0.5rem' }}
                  onClick={handleSignOut}
                >
                  <LogOut size={16} /> Sign Out of Account
                </button>
              </div>
            ) : (
              <div>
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

                {authError && (
                  <div style={{ marginBottom: '1rem', padding: '0.75rem', background: 'rgba(255, 0, 127, 0.15)', border: '1px solid var(--neon-pink)', borderRadius: 'var(--radius-md)', color: '#fff', fontSize: '0.85rem' }}>
                    {authError}
                  </div>
                )}

                <form onSubmit={authMode === 'signin' ? handleSignIn : handleSignUp}>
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

                  <button type="submit" className="btn-neon" style={{ width: '100%' }} disabled={authLoading}>
                    {authLoading ? "Authenticating..." : authMode === 'signin' ? "Sign in" : "Create private account"}
                  </button>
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

      {/* Visualizer Studio Overlay */}
      {isVisualizerOpen && (
        <div className={styles.visualizerOverlay} role="dialog" aria-modal="true" aria-labelledby="studio-title">
          <div className={styles.visualizerHeader}>
            <div className={styles.studioHeadingGroup}>
              <div className={styles.studioHeading}><span>THE LISTENING ROOM</span><h2 id="studio-title">Sound studio</h2></div>
              
              {/* Studio Tabs */}
              <div className={styles.modePills}>
                <button 
                  className={`${styles.modePill} ${visualizerTab === 'canvas' ? styles.modePillActive : ''}`}
                  aria-pressed={visualizerTab === 'canvas'}
                  onClick={() => setVisualizerTab('canvas')}
                >
                  <Activity size={15} /> {enableWebAudio ? "Visualizer" : "Artwork"}
                </button>
                <button 
                  className={`${styles.modePill} ${visualizerTab === 'eq' ? styles.modePillActive : ''}`}
                  aria-pressed={visualizerTab === 'eq'}
                  onClick={() => setVisualizerTab('eq')}
                >
                  <Sliders size={15} /> {enableWebAudio ? "Equalizer & speed" : "Speed"}
                </button>
              </div>
            </div>

            <button className="btn-cyber-outline" onClick={() => setIsVisualizerOpen(false)}>
              <X size={20} /> Close Studio
            </button>
          </div>

          <div className={styles.visualizerBody}>
            {visualizerTab === 'canvas' && !enableWebAudio && (
              <div className={styles.studioArt}>
                {currentSong ? <>
                  <img {...trackArt(currentSong)} alt="" />
                  <h3>{currentSong.title}</h3>
                  <p>{currentSong.artist}</p>
                  <PlaybackTime audio={audioRef} mode="full" />
                </> : <>
                  <img src="/sleeve-0.webp" alt="" />
                  <button className="btn-neon" onClick={() => { setIsVisualizerOpen(false); switchLibrary('my-library'); }}>Choose a track</button>
                </>}
              </div>
            )}
            {visualizerTab === 'canvas' && enableWebAudio && (
              <>
                {/* Canvas Render Window */}
                <div className={styles.canvasContainer}>
                  <span className={styles.canvasCaption}>{isPlaying ? "LIVE SPECTRUM" : "READY WHEN YOU ARE"}</span>
                  <canvas 
                    ref={canvasRef} 
                    width={800} 
                    height={260} 
                    className={styles.visualizerCanvas}
                  />
                </div>
              </>
            )}

            {visualizerTab === 'eq' && (
              <div className={styles.eqPanel}>
                {enableWebAudio ? <>
                <div className={styles.eqPanelHeader}>
                  <div>
                    <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#fff' }}>5-Band Graphic Equalizer</h3>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Adjust bass, mids and treble or choose a preset.</p>
                  </div>

                  <button 
                    className={`${styles.slowedToggleBtn} ${isSlowedAndReverb ? styles.slowedToggleBtnActive : ''}`}
                    onClick={() => {
                      if (isSlowedAndReverb) {
                        applyEqPreset('flat');
                      } else {
                        applyEqPreset('slowed-reverb');
                      }
                    }}
                  >
                    <Flame size={16} /> Slowed + bass
                  </button>
                </div>

                {/* EQ Presets */}
                <div className={styles.eqPresetsRow}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)' }}>PRESETS:</span>
                  <button className={`${styles.presetChip} ${activeEqPreset === 'flat' ? styles.presetChipActive : ''}`} onClick={() => applyEqPreset('flat')}>Flat</button>
                  <button className={`${styles.presetChip} ${activeEqPreset === 'bass-boost' ? styles.presetChipActive : ''}`} onClick={() => applyEqPreset('bass-boost')}>Bass Boost</button>
                  <button className={`${styles.presetChip} ${activeEqPreset === 'cyber-club' ? styles.presetChipActive : ''}`} onClick={() => applyEqPreset('cyber-club')}>Cyber Club</button>
                  <button className={`${styles.presetChip} ${activeEqPreset === 'vocal' ? styles.presetChipActive : ''}`} onClick={() => applyEqPreset('vocal')}>Vocal Polish</button>
                </div>

                {/* 5-Band Sliders Grid */}
                <div className={styles.eqSlidersGrid}>
                  {['60Hz', '250Hz', '1kHz', '4kHz', '12kHz'].map((label, i) => (
                    <div key={label} className={styles.eqCol}>
                      <span className={styles.eqVal}>{eqGains[i] > 0 ? `+${eqGains[i]}` : eqGains[i]}dB</span>
                      <input 
                        type="range"
                        aria-label={`${label} gain`}
                        min="-12" 
                        max="12" 
                        step="1"
                        value={eqGains[i]} 
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          setEqGains(prev => {
                            const updated = [...prev];
                            updated[i] = val;
                            return updated;
                          });
                          setActiveEqPreset('custom');
                        }}
                        className={styles.eqSliderVertical} 
                      />
                      <span className={styles.eqLabel}>{label}</span>
                    </div>
                  ))}
                </div>

                </> : <h3>Playback speed</h3>}
                {/* Speed & Pitch Control */}
                <div className={styles.studioEffects}>
                  {enableWebAudio && <div className={styles.studioQuickEffects}>
                    <span style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-secondary)' }}>Quick Effects:</span>
                    <button 
                      className={isNightcore ? "btn-neon" : "btn-cyber-outline"} 
                      onClick={() => setIsNightcore(!isNightcore)} 
                      style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem' }}
                    >
                      <Zap size={14} /> Nightcore (1.25x)
                    </button>
                    <button 
                      className={isBassBoost ? "btn-neon" : "btn-cyber-outline"} 
                      onClick={() => setIsBassBoost(!isBassBoost)} 
                      style={{ fontSize: '0.75rem', padding: '0.35rem 0.75rem' }}
                    >
                      <Radio size={14} /> Mega Bass Boost
                    </button>
                  </div>}

                  <div className={styles.modePills}>
                    {[0.8, 1.0, 1.25, 1.5].map(speed => (
                      <button 
                        key={speed} 
                        className={`${styles.modePill} ${playbackSpeed === speed && !isNightcore ? styles.modePillActive : ''}`}
                        onClick={() => { setIsNightcore(false); setPlaybackSpeed(speed); }}
                      >
                        {`${speed}x`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}



            {currentSong && (
              <div className={styles.studioTransport}>
                <button 
                  className={styles.btnControlIcon} 
                  onClick={() => setIsShuffle(!isShuffle)}
                  style={{ color: isShuffle ? 'var(--neon-cyan)' : 'var(--text-muted)' }}
                >
                  <Shuffle size={20} />
                </button>
                <button className={styles.btnControlIcon} onClick={skipBackward10}><RotateCcw size={22} /></button>
                <button className={styles.btnControlIcon} onClick={prevSong}><SkipBack size={26} /></button>
                <button className={styles.btnPlayMain} style={{ width: '64px', height: '64px' }} onClick={togglePlay}>
                  {isPlaying ? <Pause size={28} fill="black" /> : <Play size={28} fill="black" style={{ marginLeft: '3px' }} />}
                </button>
                <button className={styles.btnControlIcon} onClick={nextSong}><SkipForward size={26} /></button>
                <button className={styles.btnControlIcon} onClick={skipForward10}><RotateCw size={22} /></button>
                <button 
                  className={styles.btnControlIcon} 
                  onClick={toggleRepeatMode}
                  style={{ color: repeatMode !== 'off' ? 'var(--neon-pink)' : 'var(--text-muted)' }}
                >
                  {repeatMode === 'track' ? <Repeat1 size={20} /> : <Repeat size={20} />}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CREATE PLAYLIST MODAL */}
      {isPlaylistModalOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalWindow}>
            <div className={styles.modalHead}>
              <h3 className="gradient-text-flashy">Create Custom Playlist</h3>
              <button aria-label="Close dialog" className="btn-cyber-outline" style={{ padding: '0.4rem' }} onClick={() => setIsPlaylistModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Playlist Name</label>
                <input 
                  className="input-cyber" 
                  placeholder="e.g. 999 Midnight Vibe" 
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  autoFocus
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase' }}>Accent Color</label>
                <div style={{ display: 'flex', gap: '0.75rem' }}>
                  {['#00f0ff', '#ff007f', '#8b5cf6', '#ffaa00', '#00ffaa'].map(c => (
                    <button
                      key={c}
                      onClick={() => setNewPlaylistColor(c)}
                      style={{ 
                        width: '36px', 
                        height: '36px', 
                        borderRadius: '50%', 
                        background: c, 
                        border: newPlaylistColor === c ? '3px solid #fff' : 'none',
                        cursor: 'pointer'
                      }}
                    />
                  ))}
                </div>
              </div>

              <button className="btn-neon" style={{ marginTop: '1rem' }} onClick={handleCreatePlaylist}>
                Create Playlist
              </button>
            </div>
          </div>
        </div>
      )}

      <nav className={styles.mobileCyberDock} aria-label="Music navigation">
        <div className={styles.dockPill}>
          <button className={styles.mobileNavItem} aria-current={activeTab === 'my-library' && !searching ? 'page' : undefined}
            onClick={() => switchLibrary('my-library')}>
            <Library size={21}/><span>Library</span>
          </button>
          <button className={styles.mobileNavItem} aria-current={activeTab === 'favorites' && !searching ? 'page' : undefined}
            onClick={() => switchLibrary('favorites')}>
            <Heart size={20}/><span>Favorites</span>
          </button>
          <button className={styles.mobileNavItem} onClick={() => setIsVisualizerOpen(true)}>
            <AudioLines size={21}/><span>Studio</span>
          </button>
          <button className={styles.mobileNavItem} onClick={openUpload}>
            <Plus size={22}/><span>Add</span>
          </button>
        </div>
        <button className={styles.dockSearch} aria-label="Search music" aria-pressed={searching} onClick={focusSearch}>
          <Search size={24}/>
        </button>
      </nav>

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

      {notice && <div role="status" className={styles.notice}>{notice}</div>}
      <audio 
        ref={audioRef}
        preload="auto"
        playsInline
        crossOrigin={enableWebAudio ? "anonymous" : undefined}
        onPlay={handleAudioPlay}
        onPause={handleAudioPause}
        onLoadedMetadata={syncMediaPositionState}
        onSeeked={syncMediaPositionState}
        onRateChange={syncMediaPositionState}
        onTimeUpdate={handleTimeUpdate}
        onError={() => setNotice('Playback failed. Try another track or refresh.')}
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
            <div style={{ fontWeight: 600, color: '#fff' }}>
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
            <div style={{ marginBottom: '1.2rem', maxHeight: '180px', overflowY: 'auto', background: 'rgba(5, 8, 15, 0.65)', padding: '0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--neon-pink)', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Detected Tracks ({parsedTracks.length} Songs)
              </div>
              {parsedTracks.map((item, idx) => (
                <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.4rem 0', borderBottom: idx < parsedTracks.length - 1 ? '1px solid rgba(255,255,255,0.05)' : 'none' }}>
                  {item.coverPreviewUrl ? (
                    <img src={item.coverPreviewUrl} alt="Cover" style={{ width: '36px', height: '36px', borderRadius: '6px', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ width: '36px', height: '36px', borderRadius: '6px', background: 'var(--bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Music size={18} style={{ color: 'var(--text-muted)' }} />
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.title}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.artist || 'Unknown Artist'} {item.album ? `• ${item.album}` : ''}
                    </div>
                  </div>
                  {item.coverBlob && (
                    <span style={{ fontSize: '0.65rem', background: 'rgba(0, 240, 255, 0.15)', color: 'var(--neon-cyan)', padding: '0.15rem 0.45rem', borderRadius: '10px', border: '1px solid rgba(0, 240, 255, 0.3)' }}>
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
            <div style={{ marginBottom: '1.2rem', padding: '1rem', background: 'rgba(0, 240, 255, 0.08)', borderRadius: 'var(--radius-md)', border: '1px solid var(--neon-cyan)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: 700, color: '#fff', marginBottom: '0.5rem' }}>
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
                Uploading: <span style={{ color: '#fff', fontWeight: 600 }}>{uploadProgress.currentName}</span>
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

