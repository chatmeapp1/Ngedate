import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';

let modeSet = false;

// Browser audio must be unlocked by a real user gesture before gift sounds can play.
// Keep this web-only so the existing Android Expo Audio path remains unchanged.
let webAudioUnlocked = false;
const pendingWebSounds: string[] = [];
const activeWebAudios = new Set<HTMLAudioElement>();

function playWebSound(url: string) {
  if (!webAudioUnlocked) {
    // Keep a small queue in case a gift arrives before the host taps the PWA.
    if (pendingWebSounds.length < 8) pendingWebSounds.push(url);
    return;
  }

  const audio = new Audio(url);
  audio.preload = 'auto';
  audio.volume = 1;
  activeWebAudios.add(audio);

  const cleanup = () => {
    activeWebAudios.delete(audio);
    audio.onended = null;
    audio.onerror = null;
    try {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    } catch {
      /* abaikan */
    }
  };

  audio.onended = cleanup;
  audio.onerror = cleanup;
  audio.play().catch(() => {
    // Browser policy/network errors must not interrupt the gift animation.
    cleanup();
  });
}

/** Web: pengguna sudah menyentuh layar, jadi browser mengizinkan suara (dipakai video gift). */
export function webAudioReady() {
  return webAudioUnlocked;
}

function unlockWebAudio() {
  if (webAudioUnlocked) return;
  webAudioUnlocked = true;

  if (typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', unlockWebAudio, true);
    document.removeEventListener('touchstart', unlockWebAudio, true);
    document.removeEventListener('keydown', unlockWebAudio, true);
  }

  const queued = pendingWebSounds.splice(0);
  queued.forEach(playWebSound);
}

// Register before the first gift arrives. The first real tap/key press unlocks
// later programmatic gift playback on mobile browsers (including installed PWA).
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', unlockWebAudio, true);
  document.addEventListener('touchstart', unlockWebAudio, true);
  document.addEventListener('keydown', unlockWebAudio, true);
}

/** Putar suara gift sekali (dari admin). Gagal diam-diam supaya tidak mengganggu animasi. */
export function playGiftSound(url: string | null | undefined) {
  if (!url) return;

  // PWA: use the browser's native audio element; expo-audio is retained for Android.
  if (typeof document !== 'undefined') {
    playWebSound(url);
    return;
  }

  try {
    if (!modeSet) {
      modeSet = true;
      setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' }).catch(() => {});
    }
    const player = createAudioPlayer({ uri: url });
    player.volume = 1;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        sub.remove();
        player.release();
      } catch {
        /* sudah dilepas */
      }
    };
    const sub = player.addListener('playbackStatusUpdate', (st) => {
      if (st.didJustFinish) cleanup();
    });
    player.play();
    setTimeout(cleanup, 12_000); // jaga-jaga jika event selesai tidak datang
  } catch {
    /* abaikan */
  }
}

/** Suara "cring cring" saat Lucky Gift menang (bawaan app, tanpa unduhan). */
export function playCring() {
  try {
    if (!modeSet) {
      modeSet = true;
      setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' }).catch(() => {});
    }
    const player = createAudioPlayer(require('../../assets/cring.wav'));
    player.volume = 1;
    const sub = player.addListener('playbackStatusUpdate', (st) => {
      if (st.didJustFinish) {
        try {
          sub.remove();
          player.release();
        } catch {
          /* sudah dilepas */
        }
      }
    });
    player.play();
    setTimeout(() => {
      try {
        sub.remove();
        player.release();
      } catch {
        /* sudah dilepas */
      }
    }, 5000);
  } catch {
    /* abaikan */
  }
}