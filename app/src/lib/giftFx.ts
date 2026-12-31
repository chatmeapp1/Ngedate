import { api } from './api';
import { getLiveTools } from './liveTools';
import { playGiftSound } from './giftSound';
import type { Conversation, Message } from './types';

/**
 * Antrean animasi gift. Layar mana pun bisa memanggil playGift / playWaUnlocked,
 * lapisan <GiftOverlay /> di root akan memutarnya satu per satu.
 */
export const LUXURY_PRICE = 10_000;

export type GiftFx =
  | {
      kind: 'gift';
      key: string;
      giftId: number;
      name: string;
      icon: string | null;
      imageUrl: string | null;
      /** efek MP4 layar penuh (dari admin), diputar sepanjang video (maksimal 30 detik) */
      videoUrl: string | null;
      /** diamond yang diterima host (tampil di layar host sebagai pengganti harga) */
      hostIncome: number | null;
      /** suara gift (dari admin), diputar sekali saat gift tiba */
      soundUrl: string | null;
      /** video berlatar hitam: diputar dengan mode screen supaya tampak transparan */
      blend: boolean;
      /** video dua sisi asli (warna + mask) untuk pemutar alpha native; layout = sisi warna/mask */
      alphaUrl?: string | null;
      alphaLayout?: string | null;
      /** layar terang (obrolan): beri latar gelap di belakang efek bermode blend supaya tidak memutih */
      dim?: boolean;
      /** kepekatan lapisan gelap (0-1); bawaan 0.82 */
      dimAlpha?: number;
      count: number;
      price: number; // harga satuan
      luxury: boolean;
      /** hanya banner + angka combo (Lucky Gift): tidak masuk antrean efek layar */
      bannerOnly?: boolean;
      from?: string;
      fromAvatar?: string | null;
    }
  | { kind: 'wa'; key: string; hostName?: string; link?: string | null };

type Listener = (fx: GiftFx) => void;
let listener: Listener | null = null;
const played = new Set<string>();

export function setGiftFxListener(fn: Listener | null) {
  listener = fn;
}

function push(fx: GiftFx) {
  // Hindari animasi ganda (respons HTTP + event realtime untuk pesan yang sama)
  if (played.has(fx.key)) return;
  played.add(fx.key);
  if (played.size > 300) played.delete(played.values().next().value as string);
  // Menu ruang live: efek gift dimatikan, hanya banner (tanpa animasi layar penuh dan tanpa suara)
  if (fx.kind === 'gift' && getLiveTools().giftFxOff) {
    listener?.({ ...fx, bannerOnly: true });
    return;
  }
  listener?.(fx);
  // Suara diputar setelah animasi dimulai dan tidak boleh mengganggunya
  if (fx.kind === 'gift' && fx.soundUrl) setTimeout(() => playGiftSound(fx.soundUrl), 50);
}

export function playGift(args: {
  messageId: number | string;
  giftId: number;
  name: string;
  icon?: string | null;
  imageUrl?: string | null;
  videoUrl?: string | null;
  soundUrl?: string | null;
  hostIncome?: number | null;
  blend?: boolean;
  alphaUrl?: string | null;
  alphaLayout?: string | null;
  dim?: boolean;
  dimAlpha?: number;
  count: number;
  price?: number | null;
  category?: string | null;
  total?: number;
  bannerOnly?: boolean;
  from?: string;
  fromAvatar?: string | null;
}) {
  const unit = args.price ?? (args.total && args.count ? Math.round(args.total / args.count) : 0);
  push({
    kind: 'gift',
    key: `m${args.messageId}`,
    giftId: args.giftId,
    name: args.name,
    icon: args.icon ?? null,
    imageUrl: args.imageUrl ?? null,
    videoUrl: args.videoUrl ?? null,
    soundUrl: args.soundUrl ?? null,
    hostIncome: args.hostIncome ?? null,
    blend: !!args.blend,
    alphaUrl: args.alphaUrl ?? null,
    alphaLayout: args.alphaLayout ?? null,
    dim: !!args.dim,
    dimAlpha: args.dimAlpha,
    count: args.count,
    price: unit,
    bannerOnly: !!args.bannerOnly,
    luxury: args.category === 'luxury' || unit >= LUXURY_PRICE || unit * args.count >= LUXURY_PRICE * 5,
    from: args.from,
    fromAvatar: args.fromAvatar ?? null,
  });
}

export function playWaUnlocked(conversationId: number, hostName?: string, link?: string | null) {
  push({ kind: 'wa', key: `wa${conversationId}`, hostName, link });
}

/**
 * Obrolan DM yang sedang terbuka di layar. Efek gift DM hanya diputar di obrolan itu sendiri,
 * tidak di layar lain (misalnya room live), supaya gift DM tidak tampil di room.
 */
let openChatId: number | null = null;
export function setOpenChat(id: number | null) {
  openChatId = id;
}
export function isOpenChat(id: number) {
  return openChatId === id;
}

/** Putar efek untuk pesan gift (dari realtime / sinkron ulang). Hanya gift dari lawan bicara, dan hanya di obrolannya. */
export function playGiftMessage(m: Message, isHost: boolean, peerName?: string) {
  if (m.type !== 'gift' || !m.gift) return;
  if (openChatId == null || Number(m.conversationId) !== openChatId) return;
  const g = m.gift;
  playGift({
    messageId: m.id,
    giftId: g.id,
    name: g.name,
    icon: g.icon,
    imageUrl: g.imageUrl,
    videoUrl: g.animationUrl,
    soundUrl: g.soundUrl,
    hostIncome: isHost ? m.hostIncome ?? null : null,
    blend: g.animationBlend,
    alphaUrl: g.animationAlphaUrl,
    alphaLayout: g.animationAlphaLayout,
    dim: true,
    count: g.count,
    price: g.price,
    category: g.category,
    total: m.price,
    from: peerName ?? 'Seseorang',
  });
}

/** Gift yang masuk saat app di latar belakang / socket terputus: putar efeknya begitu app dibuka lagi. */
export async function replayMissedGifts(myId: number | undefined, isHost: boolean) {
  try {
    const convs = await api.get<Conversation[]>('/api/conversations');
    for (const c of convs.filter((x) => x.unread > 0).slice(0, 5)) {
      const msgs = await api.get<Message[]>(`/api/conversations/${c.id}/messages?limit=8`);
      for (const m of [...msgs].reverse()) {
        const fresh = Date.now() - new Date(m.createdAt).getTime() < 10 * 60_000;
        if (fresh && m.type === 'gift' && m.senderId !== myId) playGiftMessage(m, isHost, c.peer?.displayName);
      }
    }
  } catch {
    /* abaikan */
  }
}
