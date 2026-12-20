'use client';

import { useState } from 'react';
import { AudioLines, Check, Laptop, MonitorSpeaker, Pencil, Smartphone, Tablet, X } from 'lucide-react';
import type { ConnectedDevice, DeviceKind } from '@/lib/device-connect';
import styles from './DeviceConnect.module.css';

export function DeviceIcon({ kind, size = 18 }: { kind: DeviceKind; size?: number }) {
  if (kind === 'phone') return <Smartphone size={size} />;
  if (kind === 'tablet') return <Tablet size={size} />;
  return <Laptop size={size} />;
}

export function RemoteDeviceBanner({
  deviceName,
  deviceKind,
  isOtherTab = false,
  isPlaying,
  onSwitchHere,
  onOpenDevices,
}: {
  deviceName: string;
  deviceKind: DeviceKind;
  /** The music is playing in another Apollo tab of this same browser. */
  isOtherTab?: boolean;
  isPlaying: boolean;
  onSwitchHere: () => void;
  onOpenDevices: () => void;
}) {
  return (
    <div className={styles.banner} role="status" aria-live="polite">
      <div className={styles.bannerText}>
        <DeviceIcon kind={deviceKind} size={14} />
        <span>
          {isOtherTab
            ? (isPlaying ? 'Playing in another tab' : 'Paused in another tab')
            : `${isPlaying ? 'Playing on' : 'Paused on'} ${deviceName}`}
        </span>
      </div>
      <div className={styles.bannerActions}>
        <button type="button" className={`${styles.bannerBtn} ${styles.bannerBtnSolid}`} onClick={onSwitchHere}>
          {isOtherTab ? 'Play in this tab' : 'Switch to this device'}
        </button>
        <button type="button" className={styles.bannerBtn} onClick={onOpenDevices}>
          Devices
        </button>
      </div>
    </div>
  );
}

export function DeviceConnectDrawer({
  selfDevice,
  otherDevices,
  activeDeviceId,
  activeDeviceName,
  activeDeviceKind,
  isRemoteActive,
  isOtherTabActive = false,
  isLiveSyncDown = false,
  isRemoteOnline,
  isPlaying,
  songTitle,
  songArtist,
  onClose,
  onSelectDevice,
  onRenameSelf,
}: {
  selfDevice: ConnectedDevice;
  otherDevices: ConnectedDevice[];
  activeDeviceId: string;
  activeDeviceName: string;
  activeDeviceKind: DeviceKind;
  isRemoteActive: boolean;
  /** Another Apollo tab of this same browser is the active player. */
  isOtherTabActive?: boolean;
  /** The live channel could not connect: other devices only see changes through the database. */
  isLiveSyncDown?: boolean;
  isRemoteOnline: boolean;
  isPlaying: boolean;
  songTitle?: string | null;
  songArtist?: string | null;
  onClose: () => void;
  onSelectDevice: (device: ConnectedDevice) => void;
  onRenameSelf: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(selfDevice.name);

  const isCurrentThisDevice = !isRemoteActive;
  // Nothing else to switch to: one card for this device, without listing it again below.
  const alone = isCurrentThisDevice && otherDevices.length === 0;
  const activeSubtitle = songTitle
    ? `${songTitle}${songArtist ? ' · ' + songArtist : ''}`
    : isRemoteActive && !isRemoteOnline
    ? 'Background / locked'
    : 'Ready to play';

  function handleSaveRename(event: React.FormEvent) {
    event.preventDefault();
    onRenameSelf(draftName);
    setEditing(false);
  }

  const renameButton = (
    <button
      type="button"
      className={styles.editBtn}
      aria-label="Rename this device"
      title="Rename this device"
      aria-expanded={editing}
      onClick={() => {
        setDraftName(selfDevice.name);
        setEditing(value => !value);
      }}
    >
      <Pencil size={15} />
    </button>
  );

  const renameForm = editing && (
    <form className={styles.renameForm} onSubmit={handleSaveRename}>
      <input
        type="text"
        className="input-cyber"
        aria-label="Device name"
        maxLength={36}
        placeholder="Device name"
        value={draftName}
        onChange={event => setDraftName(event.target.value)}
        autoFocus
      />
      <button type="submit" className="btn-neon">Save</button>
    </form>
  );

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Connect to a device"
        className={styles.drawer}
        onClick={event => event.stopPropagation()}
      >
        <div className={styles.header}>
          <div className={styles.headerTitle}>
            <MonitorSpeaker size={22} />
            <h3>Connect to a device</h3>
          </div>
          <button type="button" className={styles.closeBtn} aria-label="Close devices" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className={styles.currentCard}>
          <div className={styles.currentTop}>
            <div className={styles.iconCircle}>
              <DeviceIcon kind={activeDeviceKind} size={22} />
            </div>
            <div className={styles.currentMeta}>
              <div className={styles.currentLabel}>
                {isPlaying && <AudioLines size={14} />}
                <span>
                  {isCurrentThisDevice
                    ? 'Current device'
                    : isPlaying
                    ? 'Playing on'
                    : 'Active device'}
                </span>
              </div>
              <div className={styles.currentName}>
                {isOtherTabActive ? `${selfDevice.name} · another tab` : activeDeviceName}
              </div>
              <div className={styles.currentSub}>
                {activeSubtitle}
                {isRemoteActive && !isRemoteOnline && songTitle ? ' · Background' : ''}
              </div>
            </div>
            {alone && renameButton}
          </div>
          {alone && renameForm}

          {!isCurrentThisDevice && (
            <button
              type="button"
              className={`btn-neon ${styles.switchPrimary}`}
              onClick={() => {
                onSelectDevice(selfDevice);
                onClose();
              }}
            >
              <DeviceIcon kind={selfDevice.kind} size={17} />
              <span>{isOtherTabActive ? 'Play in this tab' : `Switch to ${selfDevice.name}`}</span>
            </button>
          )}
        </div>

        {!alone && <div>
          <div className={styles.sectionLabel}>Select a device</div>
          <div className={styles.deviceList}>
            <div className={styles.deviceRow} data-active={activeDeviceId === selfDevice.id || isOtherTabActive}>
              <button
                type="button"
                className={styles.deviceButton}
                onClick={() => {
                  if (!isCurrentThisDevice) onSelectDevice(selfDevice);
                  onClose();
                }}
              >
                <span className={styles.deviceIcon}>
                  <DeviceIcon kind={selfDevice.kind} size={19} />
                </span>
                <span className={styles.deviceMeta}>
                  <strong>{selfDevice.name}</strong>
                  <small>
                    {isCurrentThisDevice
                      ? 'This device · Active'
                      : isOtherTabActive
                      ? 'This device · Playing in another tab'
                      : 'This device · Switch here'}
                  </small>
                </span>
                {isCurrentThisDevice && <Check size={17} style={{ color: 'var(--accent)' }} />}
              </button>
              {renameButton}
            </div>

            {renameForm}

            {otherDevices.map(device => {
              const isActive = isRemoteActive && activeDeviceId === device.id;
              return (
                <div key={device.id} className={styles.deviceRow} data-active={isActive}>
                  <button
                    type="button"
                    className={styles.deviceButton}
                    onClick={() => {
                      if (!isActive) onSelectDevice(device);
                      onClose();
                    }}
                  >
                    <span className={styles.deviceIcon}>
                      <DeviceIcon kind={device.kind} size={19} />
                    </span>
                    <span className={styles.deviceMeta}>
                      <strong>{device.name}</strong>
                      <small>{isActive ? 'Playing here' : 'Online · Switch playback'}</small>
                    </span>
                    {isActive && <AudioLines size={17} style={{ color: 'var(--accent)' }} />}
                  </button>
                </div>
              );
            })}
          </div>

        </div>}

        {isLiveSyncDown && (
          <div className={styles.emptyHint} role="status">
            Live sync isn&apos;t connected. Switching playback still works but can take a few seconds,
            and you can&apos;t control another device from here until it reconnects.
          </div>
        )}

        {alone && !isLiveSyncDown && (
          <div className={styles.emptyHint}>
            Open Apollo on your phone or another device signed into the same account to see what&apos;s playing and switch playback between devices.
          </div>
        )}
      </div>
    </div>
  );
}
