import { requireOptionalNativeModule } from 'expo-modules-core';
import { alphaVideoView } from '../../modules/alpha-video';

/**
 * Video gift disimpan di HP lebih dulu, supaya gift berdurasi panjang tetap tayang walau internet lambat.
 * APK lama tanpa modul FileSystem: semua fungsi diam saja dan video tetap diputar langsung dari internet.
 */
type FS = typeof import('expo-file-system');
let fs: FS | null | undefined;
function lib(): FS | null {
  if (fs !== undefined) return fs;
  try {
    fs = requireOptionalNativeModule('FileSystem') ? (require('expo-file-system') as FS) : null;
  } catch {
    fs = null;
  }
  return fs;
}

const ready = new Map<string, string>(); // url -> uri file lokal
const queue: string[] = [];
const queued = new Set<string>();
let running = false;

function fileName(url: string) {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (h * 31 + url.charCodeAt(i)) | 0;
  const ext = (url.split('?')[0].match(/\.(mp4|webm|mov)$/i)?.[1] ?? 'mp4').toLowerCase();
  return `gift_${(h >>> 0).toString(36)}_${url.length}.${ext}`;
}

function dir(f: FS) {
  const d = new f.Directory(f.Paths.cache, 'gift-video');
  if (!d.exists) d.create({ idempotent: true, intermediates: true });
  return d;
}

/** Uri file lokal kalau video gift sudah tersimpan, selain itu url aslinya. */
export function giftVideoUri(url: string): string {
  const hit = ready.get(url);
  if (hit) return hit;
  const f = lib();
  if (!f) return url;
  try {
    const file = new f.File(dir(f), fileName(url));
    if (file.exists && (file.size ?? 0) > 0) {
      ready.set(url, file.uri);
      return file.uri;
    }
  } catch {
    /* abaikan */
  }
  return url;
}

async function pump() {
  if (running) return;
  running = true;
  const f = lib();
  while (f && queue.length) {
    const url = queue.shift() as string;
    try {
      if (giftVideoUri(url) !== url) continue;
      const d = dir(f);
      const part = new f.File(d, fileName(url) + '.part');
      if (part.exists) part.delete();
      await f.File.downloadFileAsync(url, part);
      const done = new f.File(d, fileName(url));
      if (done.exists) done.delete();
      part.move(done);
      ready.set(url, done.uri);
    } catch {
      /* coba lagi lain kali */
    } finally {
      queued.delete(url);
    }
  }
  running = false;
}

/** Unduh video gift di latar (satu per satu). `first` = didahulukan (mis. gift yang sedang dipilih). */
export function prefetchGiftVideos(urls: (string | null | undefined)[], first = false) {
  if (!lib()) return;
  const list = urls.filter((u): u is string => !!u && /^https?:\/\//.test(u) && !ready.has(u));
  for (const u of first ? [...list].reverse() : list) {
    if (queued.has(u)) {
      const i = queue.indexOf(u);
      if (first && i > 0) {
        queue.splice(i, 1);
        queue.unshift(u);
      }
      continue;
    }
    queued.add(u);
    if (first) queue.unshift(u);
    else queue.push(u);
  }
  pump();
}

/** Video gift yang akan diputar di HP ini: versi alpha dua sisi (bila APK punya pemutarnya), selain itu versi biasa. */
export function giftVideosFor(gifts: { animationUrl: string | null; animationAlphaUrl?: string | null; animationAlphaLayout?: string | null }[]) {
  const alpha = !!alphaVideoView();
  return gifts.map((g) => (alpha && g.animationAlphaUrl && g.animationAlphaLayout ? g.animationAlphaUrl : g.animationUrl));
}
