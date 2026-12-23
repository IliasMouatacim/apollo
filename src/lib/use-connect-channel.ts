'use client';

import { useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import {
  PlaybackPublisher,
  isNewerClaimElsewhere,
  outranksClaim,
  isSameBrowser,
  loadPlaybackSession,
  normalizeDeviceKind,
  savePlaybackSession,
  type ConnectCommand,
  type ConnectedDevice,
  type RemotePlaybackState,
} from './device-connect';

export type ConnectCallbacks = {
  /** This tab's playback, or null when it has nothing to report. Answers other devices joining. */
  localState: () => RemotePlaybackState | null;
  isPlayingLocally: () => boolean;
  /** True while another device or tab is playing; queued updates from this tab are then dropped. */
  isRemoteActive: () => boolean;
  /** Another device or tab took over: pause here and show its state. */
  /** `saved`: read from the database rather than sent live. */
  onRemote: (state: RemotePlaybackState, saved: boolean) => void;
  /** The account's playlists may have changed on another device. */
  onPlaylists: () => void;
  /** Songs or favorites may have changed on another device. `missed`: this tab was offline, so it can't know. */
  onLibrary: (missed: boolean) => void;
  onCommand: (command: ConnectCommand) => void;
};

/**
 * Apollo Connect transport: one private Realtime channel per account with
 * Presence for online tabs, Broadcast for state and commands, and the
 * playback_sessions row for devices that open Apollo later. Payloads carry
 * only song IDs and transport state, never signed media URLs.
 */
export function useConnectChannel(
  userId: string | null,
  selfDevice: ConnectedDevice | null,
  callbacks: ConnectCallbacks,
) {
  const [onlineDevices, setOnlineDevices] = useState<ConnectedDevice[]>([]);
  /** Whether the live channel is connected. Null while connecting. */
  const [live, setLive] = useState<boolean | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const callbacksRef = useRef(callbacks);
  const selfRef = useRef(selfDevice);
  const userIdRef = useRef(userId);
  /** When this tab last took over playback. Older state from elsewhere is ignored. */
  const claimedAtRef = useRef(0);

  useEffect(() => {
    callbacksRef.current = callbacks;
    selfRef.current = selfDevice;
    userIdRef.current = userId;
  });

  const publisherRef = useRef<PlaybackPublisher | null>(null);
  if (!publisherRef.current) {
    publisherRef.current = new PlaybackPublisher({
      broadcast: state => {
        void channelRef.current?.send({ type: 'broadcast', event: 'state_sync', payload: state });
      },
      persist: (state, isClaim) => {
        const uid = userIdRef.current;
        if (!uid) return;
        if (isClaim) {
          void savePlaybackSession(uid, state);
          return;
        }
        // Routine saves check first: if another device took over and its live
        // message never arrived, stop here instead of overwriting its claim.
        void loadPlaybackSession(uid).then(saved => {
          if (isNewerClaimElsewhere(saved, selfRef.current?.id, claimedAtRef.current) && saved) {
            publisherRef.current?.cancel();
            callbacksRef.current.onRemote(saved, true);
          } else if (!callbacksRef.current.isRemoteActive()) {
            void savePlaybackSession(uid, state);
          }
        });
      },
      canPublish: () => !callbacksRef.current.isRemoteActive(),
    });
  }
  const publisher = publisherRef.current;

  const selfId = selfDevice?.id;
  useEffect(() => {
    if (!userId || !selfId) {
      setOnlineDevices([]);
      setLive(null);
      return;
    }

    let active = true;
    const takeOver = (state: RemotePlaybackState, saved = false) => {
      publisher.cancel();
      callbacksRef.current.onRemote(state, saved);
    };
    // A paused tab in this same browser is not worth a "Paused on" banner.
    const worthShowing = (session: RemotePlaybackState) =>
      session.activeDeviceId !== selfId &&
      session.updatedAt > claimedAtRef.current &&
      (session.isPlaying || !isSameBrowser(session.activeDeviceId, selfId));

    const channel = supabase.channel(`apollo_connect_${userId}`, {
      config: {
        // Private: Realtime checks the realtime.messages policies, so only this
        // signed-in account can join, read presence or send commands.
        private: true,
        broadcast: { self: false },
        presence: { key: selfId },
      },
    });

    const syncPresenceList = () => {
      if (!active) return;
      const seen = new Map<string, ConnectedDevice>();
      for (const [key, entries] of Object.entries(channel.presenceState<ConnectedDevice>())) {
        const entry = Array.isArray(entries) ? entries[0] : null;
        if (!entry) continue;
        const id = entry.id || key;
        seen.set(id, {
          id,
          name: entry.name || 'Web Player',
          kind: normalizeDeviceKind(entry.kind),
          onlineAt: Number(entry.onlineAt) || Date.now(),
        });
      }
      setOnlineDevices([...seen.values()].sort((a, b) => a.onlineAt - b.onlineAt));
    };

    channel.on('presence', { event: 'sync' }, syncPresenceList);
    channel.on('presence', { event: 'join' }, syncPresenceList);
    channel.on('presence', { event: 'leave' }, syncPresenceList);

    channel.on('broadcast', { event: 'request_state' }, () => {
      if (!active) return;
      const state = callbacksRef.current.localState();
      if (state) void channel.send({ type: 'broadcast', event: 'state_sync', payload: state });
    });

    channel.on('broadcast', { event: 'state_sync' }, ({ payload }) => {
      if (!active || !payload) return;
      const incoming = payload as RemotePlaybackState;
      if (!incoming.activeDeviceId || incoming.activeDeviceId === selfId) return;
      if (!outranksClaim(incoming, claimedAtRef.current, 'sync', callbacksRef.current.isRemoteActive())) return;
      takeOver(incoming);
    });

    channel.on('broadcast', { event: 'claim_playback' }, ({ payload }) => {
      if (!active || !payload?.state || payload.activeDeviceId === selfId) return;
      const incoming = payload.state as RemotePlaybackState;
      if (outranksClaim(incoming, claimedAtRef.current, 'claim', callbacksRef.current.isRemoteActive())) takeOver(incoming);
    });

    channel.on('broadcast', { event: 'playlists_changed' }, () => {
      if (active) callbacksRef.current.onPlaylists();
    });

    channel.on('broadcast', { event: 'library_changed' }, () => {
      if (active) callbacksRef.current.onLibrary(false);
    });

    channel.on('broadcast', { event: 'command' }, ({ payload }) => {
      if (!active || !payload || payload.targetDeviceId !== selfId) return;
      if (payload.command) callbacksRef.current.onCommand(payload.command as ConnectCommand);
    });

    channel.subscribe((status, err) => {
      if (!active) return;
      if (status === 'SUBSCRIBED') {
        setLive(true);
        if (selfRef.current) void channel.track(selfRef.current);
        void channel.send({ type: 'broadcast', event: 'request_state', payload: { fromDeviceId: selfId } });
        // Anything sent while this tab was offline was missed.
        callbacksRef.current.onPlaylists();
        callbacksRef.current.onLibrary(true);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        // Usually the realtime.messages policies are missing (see the
        // private_connect_channel migration). Switching still works through
        // the database below, more slowly; remote control does not.
        setLive(false);
        console.warn('Apollo Connect live sync unavailable:', err?.message || status);
      }
    });
    channelRef.current = channel;

    // Without live sync, read the saved session every few seconds so a
    // takeover from another device still pauses this one.
    const poll = setInterval(() => {
      if (!active || channel.state === 'joined') return;
      void loadPlaybackSession(userId).then(session => {
        if (active && session && worthShowing(session)) takeOver(session, true);
      });
    }, 5000);

    void loadPlaybackSession(userId).then(session => {
      if (!active || !session || !worthShowing(session)) return;
      if (!callbacksRef.current.isPlayingLocally()) takeOver(session, true);
    });

    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || !active) return;
      // The playing device answers with its exact position; the database copy covers a dropped connection.
      if (channel.state === 'joined') {
        void channel.send({ type: 'broadcast', event: 'request_state', payload: { fromDeviceId: selfId } });
      }
      void loadPlaybackSession(userId).then(session => {
        if (active && session && worthShowing(session)) takeOver(session, true);
      });
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      clearInterval(poll);
      publisher.cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      supabase.removeChannel(channel);
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, [userId, selfId, publisher]);

  return {
    onlineDevices,
    live,
    claimedAtRef,
    /** Shares this tab's state, rate-limited. persist asks for a database write within a second. */
    publish: (state: RemotePlaybackState, persist: boolean) => publisher.publish(state, persist),
    /** This tab takes over playback: other devices pause, and the database is updated at once. */
    claim: (state: RemotePlaybackState) => {
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'claim_playback',
        payload: { activeDeviceId: state.activeDeviceId, state },
      });
      publisher.persistNow(state);
    },
    sendCommand: (targetDeviceId: string, command: ConnectCommand) => {
      if (!channelRef.current || !targetDeviceId) return;
      void channelRef.current.send({ type: 'broadcast', event: 'command', payload: { targetDeviceId, command } });
    },
    /** Tells the account's other open devices to reload their playlists. */
    playlistsChanged: () => {
      void channelRef.current?.send({ type: 'broadcast', event: 'playlists_changed', payload: {} });
    },
    /** Tells the account's other open devices to reload their songs. */
    libraryChanged: () => {
      void channelRef.current?.send({ type: 'broadcast', event: 'library_changed', payload: {} });
    },
    /** Updates this tab's presence, e.g. after a rename. */
    track: (device: ConnectedDevice) => {
      void channelRef.current?.track(device);
    },
  };
}
