import { useCallback, useEffect, useState } from 'react';
import { tencentBeauty } from '../../modules/tencent-beauty';
import { storage } from '@/lib/storage';

/** Make-up Tencent Effect. Gambar (mask) sudah ikut di SDK Tencent (aset images/beauty), tanpa unduhan. */
export type MakeupKind = 'lips' | 'blush' | 'contour' | 'shadow' | 'liner' | 'lash' | 'brow' | 'eyeball';
export interface MakeupStyle {
  id: string; // nama berkas gambar di SDK
  label: string;
  color: string; // warna contoh di tombol
}
export interface MakeupCat {
  kind: MakeupKind;
  label: string;
  icon: 'color-palette-outline' | 'heart-circle-outline' | 'contrast-outline' | 'eye-outline' | 'create-outline' | 'brush-outline' | 'remove-outline' | 'ellipse-outline';
  def: number; // kekuatan awal saat gaya dipilih
  styles: MakeupStyle[];
}

export const MAKEUP_CATS: MakeupCat[] = [
  {
    kind: 'lips',
    label: 'Lipstik',
    icon: 'color-palette-outline',
    def: 0.5,
    styles: [
      { id: 'lips_wenroufen.png', label: 'Pink lembut', color: '#E8879A' },
      { id: 'lips_mitaose.png', label: 'Peach', color: '#F08A7A' },
      { id: 'lips_shanhuju.png', label: 'Koral', color: '#F06A4E' },
      { id: 'lips_huolicheng.png', label: 'Oranye', color: '#F2602B' },
      { id: 'lips_fuguhong.png', label: 'Merah klasik', color: '#B3263B' },
    ],
  },
  {
    kind: 'blush',
    label: 'Perona pipi',
    icon: 'heart-circle-outline',
    def: 0.5,
    styles: [
      { id: 'saihong_peach.png', label: 'Peach', color: '#F4A28C' },
      { id: 'saihong_rose.png', label: 'Mawar', color: '#E98AA2' },
      { id: 'saihong_strawberry.png', label: 'Stroberi', color: '#EE6F86' },
      { id: 'saihong_apricot.png', label: 'Aprikot', color: '#F3A76E' },
      { id: 'saihong_haixiu.png', label: 'Malu-malu', color: '#F29BB0' },
      { id: 'saihong_jianyue.png', label: 'Simpel', color: '#EDA3A3' },
    ],
  },
  {
    kind: 'contour',
    label: 'Kontur',
    icon: 'contrast-outline',
    def: 0.4,
    styles: [
      { id: 'liti_ziran.png', label: 'Natural', color: '#C9A68A' },
      { id: 'liti_qingxin.png', label: 'Segar', color: '#D8B79C' },
      { id: 'liti_junlang.png', label: 'Tegas', color: '#A98468' },
      { id: 'liti_guangmang.png', label: 'Berkilau', color: '#E7CDB4' },
    ],
  },
  {
    kind: 'shadow',
    label: 'Eyeshadow',
    icon: 'eye-outline',
    def: 0.5,
    styles: [
      { id: 'eyes_makeup_eye_shadow_11-blossom.png', label: 'Bunga', color: '#E3A0B5' },
      { id: 'eyes_makeup_eye_shadow_13-sunset.png', label: 'Senja', color: '#E48A5C' },
      { id: 'eyes_makeup_eye_shadow_15-tipsy.png', label: 'Merah muda', color: '#D9798D' },
      { id: 'eyes_makeup_eye_shadow_10-grapes.png', label: 'Anggur', color: '#8E5B8F' },
      { id: 'eyes_makeup_eye_shadow_14-smudging.png', label: 'Smokey', color: '#6E5A55' },
      { id: 'eyes_makeup_eye_shadow_2-flamingo.png', label: 'Flamingo', color: '#F08CA0' },
    ],
  },
  {
    kind: 'liner',
    label: 'Eyeliner',
    icon: 'create-outline',
    def: 0.5,
    styles: [
      { id: 'eyes_makeup_eye_liner_0.png', label: 'Tipis', color: '#3A3030' },
      { id: 'eyes_makeup_eye_liner_1.png', label: 'Sedang', color: '#2A2222' },
      { id: 'eyes_makeup_eye_liner_2.png', label: 'Tebal', color: '#151010' },
    ],
  },
  {
    kind: 'lash',
    label: 'Bulu mata',
    icon: 'brush-outline',
    def: 0.6,
    styles: [
      { id: 'eyes_makeup_eyelash_0.png', label: 'Natural', color: '#4A3B36' },
      { id: 'eyes_makeup_eyelash_2.png', label: 'Lentik', color: '#3A2D29' },
      { id: 'eyes_makeup_eyelash_5.png', label: 'Lebat', color: '#2A201D' },
      { id: 'eyes_makeup_eyelash_7.png', label: 'Dramatis', color: '#1A1412' },
    ],
  },
  {
    kind: 'brow',
    label: 'Alis',
    icon: 'remove-outline',
    def: 0.5,
    styles: [
      { id: 'eyes_makeup_eyebrow_0.png', label: 'Natural', color: '#6B5042' },
      { id: 'eyes_makeup_eyebrow_1.png', label: 'Lurus', color: '#5A4236' },
      { id: 'eyes_makeup_eyebrow_2.png', label: 'Melengkung', color: '#4B362C' },
      { id: 'eyes_makeup_eyebrow_3.png', label: 'Tegas', color: '#3A2A22' },
    ],
  },
  {
    kind: 'eyeball',
    label: 'Lensa mata',
    icon: 'ellipse-outline',
    def: 0.6,
    styles: [
      { id: 'eyes_makeup_eyeball_0.png', label: 'Cokelat', color: '#7A5233' },
      { id: 'eyes_makeup_eyeball_1.png', label: 'Hitam', color: '#2B2B2B' },
      { id: 'eyes_makeup_eyeball_2.png', label: 'Abu', color: '#8A8F98' },
      { id: 'eyes_makeup_eyeball_3.png', label: 'Biru', color: '#5C8FC8' },
      { id: 'eyes_makeup_eyeball_4.png', label: 'Hijau', color: '#6B9B73' },
      { id: 'eyes_makeup_eyeball_5.png', label: 'Ungu', color: '#8C6CB8' },
    ],
  },
];

export type MakeupState = Partial<Record<MakeupKind, { s: string; v: number }>>;
const KEY = 'amora.live.makeup';

function send(st: MakeupState) {
  const m = tencentBeauty();
  if (!m?.setMakeup) return;
  for (const c of MAKEUP_CATS) {
    const x = st[c.kind];
    try {
      m.setMakeup(c.kind, x?.s ?? '', x?.v ?? 0);
    } catch {
      /* APK lama */
    }
  }
}

/** true bila APK ini punya make-up Tencent */
export function makeupSupported(): boolean {
  return typeof tencentBeauty()?.setMakeup === 'function';
}

/** Kirim make-up tersimpan ke Tencent (dipanggil sekali saat layar host dibuka) */
export async function applySavedMakeup(): Promise<void> {
  try {
    const raw = await storage.get(KEY);
    if (raw) send(JSON.parse(raw) as MakeupState);
  } catch {
    /* abaikan */
  }
}

export function useMakeup(): [MakeupState, (kind: MakeupKind, style: string, value: number) => void, () => void] {
  const [st, setSt] = useState<MakeupState>({});
  useEffect(() => {
    storage
      .get(KEY)
      .then((raw) => {
        if (raw) setSt(JSON.parse(raw) as MakeupState);
      })
      .catch(() => {});
  }, []);
  const save = (n: MakeupState) => {
    storage.set(KEY, JSON.stringify(n)).catch(() => {});
  };
  const set = useCallback((kind: MakeupKind, style: string, value: number) => {
    setSt((old) => {
      const n: MakeupState = { ...old, [kind]: style ? { s: style, v: value } : undefined };
      if (!style) delete n[kind];
      save(n);
      try {
        tencentBeauty()?.setMakeup?.(kind, style, value);
      } catch {
        /* abaikan */
      }
      return n;
    });
  }, []);
  const reset = useCallback(() => {
    const n: MakeupState = {};
    save(n);
    send(n);
    setSt(n);
  }, []);
  return [st, set, reset];
}
