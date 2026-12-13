/** Hasil kiriman Lucky Gift di live: dipakai efek kemenangan (hujan koin, lencana, suara) dan ringkasan di obrolan. */
export type LuckyResult = {
  giftName: string;
  price: number; // harga satu gift
  count: number; // jumlah undian pada kiriman ini
  win: number; // total koin kemenangan
  hits: number;
  best: number; // pengali terbesar
};

const listeners = new Set<(r: LuckyResult) => void>();

export function onLuckyResult(fn: (r: LuckyResult) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function emitLuckyResult(r: LuckyResult) {
  listeners.forEach((f) => f(r));
}

/** Animasi buka Lucky Box: kotak bergoyang, terbuka, lalu gift hasil undian muncul; setelah itu `then` dijalankan (memutar efek gift). */
export type BoxReveal = { name: string; icon: string | null; imageUrl: string | null; then: () => void };
let boxListener: ((r: BoxReveal) => void) | null = null;
export function setBoxRevealListener(fn: ((r: BoxReveal) => void) | null) {
  boxListener = fn;
}
export function playBoxReveal(r: BoxReveal) {
  if (boxListener) boxListener(r);
  else r.then();
}

/** Hasil Lucky Box beruntun (combo): daftar gift yang keluar beserta jumlahnya, lalu `then` (memutar efek gift ber-animasi). */
export type BoxResultItem = { name: string; icon: string | null; imageUrl: string | null; count: number };
export type BoxResults = { boxes: number; items: BoxResultItem[]; then: () => void };
let resultsListener: ((r: BoxResults) => void) | null = null;
export function setBoxResultsListener(fn: ((r: BoxResults) => void) | null) {
  resultsListener = fn;
}
export function playBoxResults(r: BoxResults) {
  if (resultsListener) resultsListener(r);
  else r.then();
}
