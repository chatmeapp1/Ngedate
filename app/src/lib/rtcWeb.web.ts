/**
 * Live di PWA: satu antarmuka untuk dua penyedia video.
 *   - 'agora'  : Agora Web SDK (dimuat dari CDN Agora, seperti sebelumnya).
 *   - 'livekit': server LiveKit sendiri lewat livekit-client, dibungkus supaya bentuknya sama dengan
 *                bagian Agora yang dipakai halaman host/penonton (track lokal, client, remoteUsers, event).
 * File ini khusus web (.web.ts), jadi tidak ikut ke bundle Android.
 */
import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrack, type LocalTrack } from 'livekit-client';

declare global {
  interface Window { AgoraRTC?: any; }
}

export type WebLiveProvider = 'agora' | 'livekit';

const AGORA_WEB_SDK = 'https://download.agora.io/sdk/release/AgoraRTC_N-4.24.10.js';

export function loadAgoraWeb(): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Agora Web hanya tersedia di browser.'));
  if (window.AgoraRTC) return Promise.resolve(window.AgoraRTC);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-amora-agora-web]');
    const script = existing ?? document.createElement('script');
    const fail = () => reject(new Error('Gagal memuat Agora Web SDK. Periksa koneksi internet lalu coba lagi.'));
    script.addEventListener('load', () => (window.AgoraRTC ? resolve(window.AgoraRTC) : fail()), { once: true });
    script.addEventListener('error', fail, { once: true });
    if (!existing) {
      script.src = AGORA_WEB_SDK;
      script.async = true;
      script.dataset.amoraAgoraWeb = '1';
      document.head.appendChild(script);
    }
  });
}

/** SDK untuk penyedia yang dipakai server. */
export function loadRtcWeb(provider: WebLiveProvider | null | undefined): Promise<any> {
  return provider === 'livekit' ? Promise.resolve(LiveKitWeb) : loadAgoraWeb();
}

// ---------------------------------------------------------------------------
// LiveKit: track lokal dari getUserMedia
// ---------------------------------------------------------------------------

type Encoding = { width: number; height: number; frameRate: number; bitrateMax: number };

const PRESETS: Record<string, Encoding> = {
  '360p_1': { width: 640, height: 360, frameRate: 15, bitrateMax: 600 },
  '480p_1': { width: 640, height: 480, frameRate: 24, bitrateMax: 1000 },
  '720p_1': { width: 1280, height: 720, frameRate: 30, bitrateMax: 2000 },
};

function fill(el: HTMLMediaElement) {
  Object.assign(el.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover' });
}

class LkLocalTrack {
  trackMediaType: 'audio' | 'video';
  private track: MediaStreamTrack;
  private els: HTMLVideoElement[] = [];
  encoding: Encoding | null;
  /** track LiveKit setelah dipublikasikan (untuk ganti kamera saat live) */
  published: LocalTrack | null = null;

  constructor(track: MediaStreamTrack, encoding: Encoding | null = null) {
    this.track = track;
    this.trackMediaType = track.kind === 'audio' ? 'audio' : 'video';
    this.encoding = encoding;
  }

  getMediaStreamTrack() {
    return this.track;
  }

  play(el: HTMLElement) {
    if (this.trackMediaType !== 'video') return;
    const v = document.createElement('video');
    v.muted = true;
    v.autoplay = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.srcObject = new MediaStream([this.track]);
    fill(v);
    el.appendChild(v);
    this.els.push(v);
    v.play().catch(() => {});
  }

  stop() {
    this.els.forEach((v) => {
      v.srcObject = null;
      v.remove();
    });
    this.els = [];
  }

  close() {
    this.stop();
    try {
      this.track.stop();
    } catch {
      /* sudah berhenti */
    }
  }

  setEnabled(on: boolean) {
    this.track.enabled = on;
  }

  async setEncoderConfiguration(cfg: Partial<Encoding>) {
    this.encoding = { ...(this.encoding || PRESETS['480p_1']), ...cfg } as Encoding;
    await this.track.applyConstraints({ width: { ideal: this.encoding.width }, height: { ideal: this.encoding.height }, frameRate: { ideal: this.encoding.frameRate } }).catch(() => {});
  }

  async setDevice(deviceId: string) {
    const enc = this.encoding || PRESETS['480p_1'];
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: deviceId }, width: { ideal: enc.width }, height: { ideal: enc.height }, frameRate: { ideal: enc.frameRate } },
    });
    const next = stream.getVideoTracks()[0];
    const old = this.track;
    this.track = next;
    if (this.published) await this.published.replaceTrack(next, true);
    this.els.forEach((v) => (v.srcObject = new MediaStream([next])));
    old.stop();
  }
}

function videoConstraints(cfg: any): MediaTrackConstraints {
  const enc = PRESETS[String(cfg?.encoderConfig)] || PRESETS['480p_1'];
  return { facingMode: cfg?.facingMode || 'user', width: { ideal: enc.width }, height: { ideal: enc.height }, frameRate: { ideal: enc.frameRate } };
}
const audioConstraints: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

// ---------------------------------------------------------------------------
// LiveKit: penonton (track dari host)
// ---------------------------------------------------------------------------

// Elemen dicatat sendiri: saat room ditutup, LiveKit sudah melepas track lebih dulu sehingga detach() kosong
class LkRemoteVideo {
  private els: HTMLMediaElement[] = [];
  constructor(private track: RemoteTrack) {}
  play(el: HTMLElement) {
    const v = this.track.attach() as HTMLVideoElement;
    v.playsInline = true;
    fill(v);
    el.appendChild(v);
    this.els.push(v);
  }
  stop() {
    this.track.detach();
    this.els.forEach((e) => e.remove());
    this.els = [];
  }
}

class LkRemoteAudio {
  private els: HTMLMediaElement[] = [];
  constructor(private track: RemoteTrack) {}
  play() {
    const a = this.track.attach();
    a.style.display = 'none';
    document.body.appendChild(a);
    this.els.push(a);
  }
  setVolume(v: number) {
    (this.track as any).setVolume?.(Math.max(0, Math.min(1, v / 100)));
  }
  stop() {
    this.track.detach();
    this.els.forEach((e) => e.remove());
    this.els = [];
  }
}

type RemoteUser = { uid: string; videoTrack?: LkRemoteVideo; audioTrack?: LkRemoteAudio };

class LkClient {
  room: Room | null = null;
  private users = new Map<string, RemoteUser>();
  private handlers = new Map<string, ((...a: any[]) => void)[]>();
  private unlock = () => {
    if (this.room && !this.room.canPlaybackAudio) this.room.startAudio().catch(() => {});
  };

  get remoteUsers() {
    return [...this.users.values()];
  }

  on(ev: string, cb: (...a: any[]) => void) {
    this.handlers.set(ev, [...(this.handlers.get(ev) || []), cb]);
  }
  removeAllListeners() {
    this.handlers.clear();
  }
  private emit(ev: string, ...a: any[]) {
    (this.handlers.get(ev) || []).forEach((cb) => cb(...a));
  }

  async setClientRole() {
    /* LiveKit: hak kirim/tonton ditentukan token dari server */
  }

  private user(p: RemoteParticipant) {
    let u = this.users.get(p.identity);
    if (!u) {
      u = { uid: p.identity };
      this.users.set(p.identity, u);
    }
    return u;
  }

  /** join(url, room, token, identity): urutan sama dengan Agora join(appId, channel, token, uid). */
  async join(url: string, _room: string, token: string) {
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    room
      .on(RoomEvent.TrackSubscribed, (track, _pub, p) => {
        const u = this.user(p);
        if (track.kind === Track.Kind.Video) u.videoTrack = new LkRemoteVideo(track);
        else if (track.kind === Track.Kind.Audio) u.audioTrack = new LkRemoteAudio(track);
        else return;
        this.emit('user-published', u, track.kind);
      })
      .on(RoomEvent.TrackUnsubscribed, (track, _pub, p) => {
        const u = this.users.get(p.identity);
        if (!u) return;
        if (track.kind === Track.Kind.Video) {
          u.videoTrack?.stop();
          u.videoTrack = undefined;
        } else if (track.kind === Track.Kind.Audio) {
          u.audioTrack?.stop();
          u.audioTrack = undefined;
        }
        this.emit('user-unpublished', u, track.kind);
      })
      .on(RoomEvent.ParticipantDisconnected, (p) => {
        const u = this.users.get(p.identity);
        this.users.delete(p.identity);
        if (!u) return;
        u.videoTrack?.stop();
        u.audioTrack?.stop();
        this.emit('user-left', u);
      })
      .on(RoomEvent.Disconnected, () => {
        // Room ditutup server (siaran berakhir) atau koneksi putus
        this.remoteUsers.forEach((u) => {
          u.videoTrack?.stop();
          u.audioTrack?.stop();
          this.emit('user-left', u);
        });
        this.users.clear();
      });
    // Browser HP menahan suara sampai layar disentuh: coba nyalakan lagi pada sentuhan berikutnya
    document.addEventListener('pointerdown', this.unlock, true);
    await room.connect(url, token, { autoSubscribe: true });
    this.unlock();
  }

  async subscribe() {
    /* autoSubscribe */
  }

  async publish(tracks: LkLocalTrack[]) {
    const room = this.room;
    if (!room) throw new Error('Belum tersambung ke server LiveKit.');
    for (const t of tracks) {
      const video = t.trackMediaType === 'video';
      const enc = t.encoding || PRESETS['480p_1'];
      const pub = await room.localParticipant.publishTrack(t.getMediaStreamTrack(), {
        source: video ? Track.Source.Camera : Track.Source.Microphone,
        ...(video ? { simulcast: true, videoEncoding: { maxBitrate: enc.bitrateMax * 1000, maxFramerate: enc.frameRate } } : {}),
      });
      t.published = (pub.track as LocalTrack) || null;
    }
  }

  async leave() {
    document.removeEventListener('pointerdown', this.unlock, true);
    this.users.forEach((u) => {
      u.videoTrack?.stop();
      u.audioTrack?.stop();
    });
    this.users.clear();
    const room = this.room;
    this.room = null;
    if (room) await room.disconnect();
  }
}

/** Bentuk mirip AgoraRTC: hanya bagian yang dipakai halaman live PWA. */
export const LiveKitWeb = {
  createClient: () => new LkClient(),
  async createMicrophoneAndCameraTracks(_mic: any, cam: any) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: videoConstraints(cam) });
    const enc = PRESETS[String(cam?.encoderConfig)] || PRESETS['480p_1'];
    return [new LkLocalTrack(stream.getAudioTracks()[0]), new LkLocalTrack(stream.getVideoTracks()[0], enc)];
  },
  async createMicrophoneAudioTrack() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    return new LkLocalTrack(stream.getAudioTracks()[0]);
  },
  /** Track dari kanvas beauty (WebGL) */
  createCustomVideoTrack(cfg: { mediaStreamTrack: MediaStreamTrack; frameRate?: number; width?: number; height?: number }) {
    const bitrateMax = (cfg.height || 848) >= 1280 ? 2000 : (cfg.height || 848) <= 640 ? 600 : 1000;
    return new LkLocalTrack(cfg.mediaStreamTrack, { width: cfg.width || 480, height: cfg.height || 848, frameRate: cfg.frameRate || 24, bitrateMax });
  },
  async getCameras() {
    const list = await navigator.mediaDevices.enumerateDevices();
    return list.filter((d) => d.kind === 'videoinput');
  },
};
