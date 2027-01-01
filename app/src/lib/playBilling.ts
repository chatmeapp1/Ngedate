/**
 * Pembelian koin lewat Google Play Billing (khusus versi Play Store, IS_PLAY).
 * Alur: requestPurchase -> Google mengirim pembelian ke listener -> token dikirim ke server (/api/packages/play/verify),
 * server memeriksa ke Google dan menambah koin -> barulah pembelian di-consume (finishTransaction) supaya bisa dibeli lagi.
 * Pembelian yang belum sempat diproses (app tertutup, internet putus) diproses ulang lewat recover().
 *
 * Modul native dimuat saat dipakai saja: APK biasa / build lama tanpa modul ini tidak ikut error.
 */
import { api, errorMessage } from './api';

type Iap = typeof import('expo-iap');
type Purchase = import('expo-iap').Purchase;

export type VerifyResult = { ok: boolean; pending: boolean; credited: boolean; coins: number; bonus: number };
type Listener = (e: { type: 'done'; result: VerifyResult } | { type: 'pending' } | { type: 'cancelled' } | { type: 'error'; message: string }) => void;

let mod: Iap | null | undefined;
function iap(): Iap | null {
  if (mod !== undefined) return mod;
  try {
    mod = require('expo-iap') as Iap;
  } catch {
    mod = null;
  }
  return mod;
}

let connected: Promise<boolean> | null = null;
let listener: Listener | null = null;
const busy = new Set<string>();

/** Dipanggil layar Top up untuk menerima hasil pembelian. */
export function setPurchaseListener(fn: Listener | null) {
  listener = fn;
}

async function deliver(p: Purchase): Promise<VerifyResult | null> {
  const m = iap();
  const token = p.purchaseToken;
  if (!m || !token || busy.has(token)) return null;
  if (p.purchaseState === 'pending') {
    listener?.({ type: 'pending' });
    return null;
  }
  if (p.purchaseState !== 'purchased') return null;
  busy.add(token);
  try {
    const r = await api.post<VerifyResult>('/api/packages/play/verify', { productId: p.productId, purchaseToken: token });
    if (r.ok) await m.finishTransaction({ purchase: p, isConsumable: true }).catch(() => {});
    return r;
  } finally {
    busy.delete(token);
  }
}

/** Sambungkan ke Google Play (sekali) dan pasang listener pembelian. false = Google Play Billing tidak tersedia di HP/build ini. */
export function connect(): Promise<boolean> {
  if (connected) return connected;
  const m = iap();
  if (!m) return Promise.resolve(false);
  connected = (async () => {
    try {
      await m.initConnection();
      m.purchaseUpdatedListener((p) => {
        deliver(p)
          .then((r) => r && listener?.({ type: 'done', result: r }))
          .catch((e) => listener?.({ type: 'error', message: errorMessage(e) }));
      });
      m.purchaseErrorListener((e) => {
        if (String(e.code) === 'user-cancelled') listener?.({ type: 'cancelled' });
        else listener?.({ type: 'error', message: e.message || 'Pembelian gagal' });
      });
      return true;
    } catch {
      connected = null;
      return false;
    }
  })();
  return connected;
}

/** Harga dari Google Play per ID produk (mis. "Rp 15.000"), sesuai mata uang akun Google pengguna. */
export async function prices(productIds: string[]): Promise<Record<string, string>> {
  const m = iap();
  if (!m || !productIds.length || !(await connect())) return {};
  try {
    const list = (await m.fetchProducts({ skus: productIds, type: 'in-app' })) || [];
    const out: Record<string, string> = {};
    for (const p of list as { id: string; displayPrice: string }[]) out[p.id] = p.displayPrice;
    return out;
  } catch {
    return {};
  }
}

/** Mulai pembelian. Hasilnya datang lewat setPurchaseListener. */
export async function buy(productId: string, userId: number) {
  const m = iap();
  if (!m || !(await connect())) throw new Error('Google Play Billing tidak tersedia. Perbarui aplikasi dari Play Store.');
  await m.requestPurchase({ request: { google: { skus: [productId], obfuscatedAccountId: String(userId) } }, type: 'in-app' });
}

/** Proses pembelian yang sudah dibayar tapi belum sempat dikirim ke server. Mengembalikan jumlah koin yang baru masuk. */
export async function recover(): Promise<number> {
  const m = iap();
  if (!m || !(await connect())) return 0;
  let coins = 0;
  try {
    const list = (await m.getAvailablePurchases()) || [];
    for (const p of list) {
      const r = await deliver(p).catch(() => null);
      if (r && r.credited) coins += r.coins + r.bonus;
    }
  } catch {
    // diabaikan: dicoba lagi saat layar Top up dibuka berikutnya
  }
  return coins;
}
