'use client';

import { useEffect, useRef, useState } from 'react';
import { RelayChannel } from './relay-channel';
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
 * Apollo Connect transport: a RelayChannel between the account's open
 * tabs for presence, state and commands, and the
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
  const channelRef = useRef<RelayChannel | null>(null);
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
        channelRef.current?.send('state_sync', state);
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
    if (!userId || !selfId || !selfDevice) {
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

    const receive = (event: string, payload: any) => {
      if (event === 'request_state') {
        const state = callbacksRef.current.localState();
        if (state) channel.send('state_sync', state);
      } else if (event === 'state_sync') {
        const incoming = payload as RemotePlaybackState;
        if (!incoming.activeDeviceId || incoming.activeDeviceId === selfId) return;
        if (outranksClaim(incoming, claimedAtRef.current, 'sync', callbacksRef.current.isRemoteActive())) takeOver(incoming);
      } else if (event === 'claim_playback') {
        if (!payload.state || payload.activeDeviceId === selfId) return;
        const incoming = payload.state as RemotePlaybackState;
        if (outranksClaim(incoming, claimedAtRef.current, 'claim', callbacksRef.current.isRemoteActive())) takeOver(incoming);
      } else if (event === 'playlists_changed') {
        callbacksRef.current.onPlaylists();
      } else if (event === 'library_changed') {
        callbacksRef.current.onLibrary(false);
      } else if (event === 'command') {
        if (payload.targetDeviceId === selfId && payload.command) callbacksRef.current.onCommand(payload.command as ConnectCommand);
      }
    };

    const channel = new RelayChannel(selfRef.current ?? selfDevice, {
      busy: () => callbacksRef.current.isPlayingLocally(),
      message: ({ event, payload }) => { if (active && payload) receive(event, payload); },
      devices: list => {
        if (!active) return;
        const seen = list.map(device => ({
          id: device.id,
          name: device.name || 'Web Player',
          kind: normalizeDeviceKind(device.kind),
          onlineAt: Number(device.onlineAt) || 0,
        })).sort((a, b) => a.onlineAt - b.onlineAt);
        setOnlineDevices(shown => (JSON.stringify(shown) === JSON.stringify(seen) ? shown : seen));
      },
      live: connected => {
        if (!active) return;
        setLive(connected);
        if (!connected) return;
        channel.send('request_state', { fromDeviceId: selfId });
        // Anything sent while this tab was offline was missed.
        callbacksRef.current.onPlaylists();
        callbacksRef.current.onLibrary(true);
      },
    });
    channelRef.current = channel;

    void loadPlaybackSession(userId).then(session => {
      if (!active || !session || !worthShowing(session)) return;
      if (!callbacksRef.current.isPlayingLocally()) takeOver(session, true);
    });

    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || !active) return;
      // The playing device answers with its exact position; the database copy covers a dropped connection.
      channel.send('request_state', { fromDeviceId: selfId });
      void loadPlaybackSession(userId).then(session => {
        if (active && session && worthShowing(session)) takeOver(session, true);
      });
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      publisher.cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      channel.close();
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
      channelRef.current?.send('claim_playback', { activeDeviceId: state.activeDeviceId, state });
      publisher.persistNow(state);
    },
    sendCommand: (targetDeviceId: string, command: ConnectCommand) => {
      if (!channelRef.current || !targetDeviceId) return;
      channelRef.current.send('command', { targetDeviceId, command });
    },
    /** Tells the account's other open devices to reload their playlists. */
    playlistsChanged: () => {
      channelRef.current?.send('playlists_changed', {});
    },
    /** Tells the account's other open devices to reload their songs. */
    libraryChanged: () => {
      channelRef.current?.send('library_changed', {});
    },
    /** Updates this tab's presence, e.g. after a rename. */
    track: (device: ConnectedDevice) => {
      channelRef.current?.track(device);
    },
  };
}
