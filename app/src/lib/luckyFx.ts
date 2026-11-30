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
