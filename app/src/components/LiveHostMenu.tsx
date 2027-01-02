import { Ionicons } from '@expo/vector-icons';
import { Image, type ImageSource } from 'expo-image';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { BEAUTY_PRESETS, NO_BEAUTY, RESOLUTIONS, sameBeauty, type Beauty, type ResolutionKey } from '@/lib/agoraLive';
import { api } from '@/lib/api';
import { NOTE_STICKERS } from '@/lib/noteStickers';
import type { Gift } from '@/lib/types';
import { GiftIcon } from '@/components/GiftIcon';
import { MAKEUP_CATS, makeupSupported, useMakeup, type MakeupKind } from '@/lib/makeup';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const PK_ICON = require('../../assets/pk/pk-icon.webp');

type View_ = 'main' | 'beauty' | 'gpu' | 'filter' | 'res' | 'edit' | 'note' | 'lock' | 'share';

/** Aplikasi tujuan bagikan: tautan disalin lebih dulu, lalu app langsung dibuka (skema dicoba berurutan). */
const SHARE_TARGETS: { key: string; label: string; note: string; icon: keyof typeof Ionicons.glyphMap; color: string; urls: string[] }[] = [
  { key: 'ig', label: 'Instagram', note: 'Buka kamera Story, tempel tautan di stiker', icon: 'logo-instagram', color: '#E1306C', urls: ['instagram://story-camera', 'instagram://app'] },
  { key: 'tt', label: 'TikTok', note: 'Buka TikTok, tempel tautan di bio atau video', icon: 'logo-tiktok', color: '#25F4EE', urls: ['snssdk1233://', 'tiktok://'] },
  { key: 'wa', label: 'WhatsApp Status', note: 'Buka WhatsApp, tempel tautan di Status', icon: 'logo-whatsapp', color: '#25D366', urls: ['whatsapp://'] },
];
const BEAUTY_ROWS: { key: keyof Beauty; label: string; icon: keyof typeof Ionicons.glyphMap; gpu?: boolean; agora?: boolean; pro?: boolean; cat?: 'skin' | 'shape' }[] = [
  { key: 'smooth', label: 'Mulus', icon: 'water-outline', cat: 'skin' },
  { key: 'bright', label: 'Cerah', icon: 'sunny-outline', cat: 'skin' },
  { key: 'red', label: 'Merona', icon: 'heart-outline', cat: 'skin' },
  { key: 'sharp', label: 'Tajam', icon: 'triangle-outline', cat: 'skin' },
  { key: 'thin', label: 'Tirus', icon: 'ellipse-outline', cat: 'shape', gpu: true },
  { key: 'eye', label: 'Mata besar', icon: 'eye-outline', cat: 'shape', gpu: true },
  { key: 'lip', label: 'Lipstik', icon: 'color-palette-outline', cat: 'skin', gpu: true },
  // Khusus mesin Tencent
  { key: 'teeth', label: 'Gigi putih', icon: 'happy-outline', cat: 'skin', gpu: true, pro: true },
  { key: 'circle', label: 'Lingkar mata', icon: 'contrast-outline', cat: 'skin', gpu: true, pro: true },
  { key: 'nose', label: 'Hidung', icon: 'triangle-outline', cat: 'shape', gpu: true, pro: true },
  { key: 'chin', label: 'Dagu', icon: 'chevron-down-circle-outline', cat: 'shape', gpu: true, pro: true },
  { key: 'jaw', label: 'Rahang', icon: 'remove-circle-outline', cat: 'shape', gpu: true, pro: true },
];

/** Slider 0..1: ketuk atau geser. */
function Slider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [w, setW] = useState(1);
  const wRef = useRef(1);
  const cb = useRef(onChange);
  cb.current = onChange;
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => cb.current(Math.round(Math.max(0, Math.min(1, e.nativeEvent.locationX / wRef.current)) * 20) / 20),
      onPanResponderMove: (e) => cb.current(Math.round(Math.max(0, Math.min(1, e.nativeEvent.locationX / wRef.current)) * 20) / 20),
    })
  ).current;
  return (
    <View
      style={s.sliderWrap}
      onLayout={(e) => {
        wRef.current = e.nativeEvent.layout.width || 1;
        setW(wRef.current);
      }}
      {...pan.panHandlers}
    >
      <View style={s.sliderTrack} pointerEvents="none">
        <View style={[s.sliderFill, { width: value * w }]} />
      </View>
      <View style={[s.sliderThumb, { left: Math.max(0, Math.min(w - 22, value * w - 11)) }]} pointerEvents="none" />
    </View>
  );
}

interface Props {
  /** Tautan bagikan live (https://.../share/live?id=...) dan teks ajakan; kosong = menu Bagikan disembunyikan */
  shareUrl?: string;
  shareText?: string;
  visible: boolean;
  onClose: () => void;
  bottomInset: number;
  muted: boolean;
  onToggleMute: () => void;
  onFlip: () => void;
  /** Hanya membalik preview host; video penonton tetap normal. */
  mirror?: boolean;
  onMirror?: (on: boolean) => void;
  /** Efek & resolusi hanya ada untuk siaran Agora */
  agoraTools: boolean;
  beauty: Beauty;
  beautyOk: boolean;
  /** true = kamera & beauty memakai Tencent (ada efek tambahan); gpuWanted = admin menyalakannya; gpuStatus = diagnosa */
  gpu?: boolean;
  gpuWanted?: boolean;
  /** mesin beauty eksternal yang dipakai: menampilkan slider tambahan khusus Tencent */
  gpuEngine?: 'tencent';
  gpuWhy?: string;
  gpuStatus?: () => string;
  filterList?: () => Promise<{ id: string; name: string; thumb: string; downloaded: boolean }[]>;
  filterApply?: (id: string) => Promise<string>;
  filterClear?: () => void;
  /** Tencent sedang aktif (Filter) */
  gpuAllowed?: boolean;
  /** HP ini boleh memakai Filter Tencent */
  filterOk?: boolean;
  fxOn?: boolean;
  onFx?: (on: boolean) => void;
  /** pindah mode: true = Beauty (Tencent), false = Kecantikan biasa. Mengembalikan false bila ditolak (sudah memberi tahu host). */
  onGpuMode?: (on: boolean) => boolean;
  onBeauty: (b: Beauty) => void;
  res: ResolutionKey;
  onRes: (r: ResolutionKey) => void;
  title: string;
  onSaveTitle: (t: string) => Promise<void>;
  /** pengumuman yang sedang tampil (null = tidak ada) dan fungsi untuk menampilkan / menghapusnya (teks kosong) */
  note: string | null;
  onSetNote: (text: string) => Promise<void>;
  /** room tiket: tiket yang sedang dipasang (null = tidak dikunci) dan fungsi mengunci dengan gift / membuka kunci (null) */
  ticket: { name: string; price: number } | null;
  onSetTicket: (giftId: number | null) => Promise<void>;
  /** Battle PK: buka daftar host untuk diajak (hanya siaran Agora) */
  onPk?: () => void;
  /** Pratinjau sebelum live: sembunyikan menu yang butuh siaran berjalan (kunci room, pengumuman) */
  previewOnly?: boolean;
  /** Buka langsung di tampilan ini (mis. dari layar persiapan). */
  startView?: 'beauty' | 'res';
}

/** Menu host saat live: balik kamera, mikropon, kecantikan, resolusi, dan edit judul ruang. */
export function LiveHostMenu(p: Props) {
  const [view, setView] = useState<View_>('main');
  const [draft, setDraft] = useState(p.title);
  const [saving, setSaving] = useState(false);
  const fx = p.fxOn !== false;
  const [sel, setSel] = useState<keyof Beauty>('smooth');
  useEffect(() => { if (!fx) { setSel('smooth'); setCat('filter'); } }, [fx]);
  const [showDiag, setShowDiag] = useState(false);
  const [cat, setCat] = useState<'skin' | 'shape' | 'makeup' | 'filter'>('filter');
  const [mk, setMk] = useState<MakeupKind>('lips');
  const [makeup, setMakeup, resetMakeup] = useMakeup();
  const mkOk = makeupSupported();
  useEffect(() => { setShowDiag(false); }, [view, cat]); // info diagnosa selalu ringkas saat panel/tab berganti
  const [fl, setFl] = useState<{ id: string; name: string; thumb: string; downloaded: boolean }[] | null>(null);
  const [flBusy, setFlBusy] = useState('');
  const [flOn, setFlOn] = useState('');
  const [flMsg, setFlMsg] = useState('');
  useEffect(() => {
    if (view !== 'gpu' || cat !== 'filter' || !fx || fl || !p.filterList) return;
    let live = true;
    setFlMsg('Memuat filter…');
    p.filterList().then((r) => { if (live) { setFl(r); setFlMsg(r.length ? '' : 'Belum ada filter. Pastikan HP online dan filter sudah ditambahkan ke proyek Tencent.'); } }).catch(() => { if (live) { setFl([]); setFlMsg('Gagal memuat filter.'); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, cat, fx]);
  const pickFilter = async (id: string) => {
    if (flBusy) return;
    if (id === flOn) { p.filterClear?.(); setFlOn(''); return; }
    setFlBusy(id);
    const err = (await p.filterApply?.(id)) ?? '';
    setFlBusy('');
    if (err) setFlMsg('Filter gagal: ' + err); else { setFlOn(id); setFlMsg(''); }
  };
  useEffect(() => { if (view === 'gpu' && !p.gpuAllowed) setView('beauty'); }, [view, p.gpuAllowed]);
  const [diag, setDiag] = useState('');
  useEffect(() => {
    if (view !== 'gpu' || !p.gpuStatus) return;
    const f = () => setDiag(p.gpuStatus?.() ?? '');
    f();
    const i = setInterval(f, 1500);
    return () => clearInterval(i);
  }, [view, p.gpuStatus]);
  const [noteDraft, setNoteDraft] = useState('');
  const [gifts, setGifts] = useState<Gift[] | null>(null);

  useEffect(() => {
    if (p.visible) {
      setView(p.startView === 'beauty' && p.gpuAllowed ? 'gpu' : p.startView ?? 'main');
      setDraft(p.title);
      setNoteDraft('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.visible]);

  const Item = ({ icon, label, onPress, image }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; image?: ImageSource }) => (
    <Pressable style={s.item} onPress={onPress}>
      <View style={s.icon}>
        {image ? <Image source={image} style={{ width: 50, height: 50 }} contentFit="contain" /> : <Ionicons name={icon} size={26} color="#fff" />}
      </View>
      <Text style={s.label} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );

  const openLock = () => {
    setView('lock');
    if (!gifts) {
      api
        .get<{ gifts: Gift[] }>('/api/live/ticket-options')
        .then((r) => setGifts(r.gifts))
        .catch(() => setGifts([]));
    }
  };
  const setLock = async (giftId: number | null) => {
    setSaving(true);
    try {
      await p.onSetTicket(giftId);
      p.onClose();
    } catch (e) {
      Alert.alert('Gagal', e instanceof Error ? e.message : 'Kunci room tidak bisa diubah');
    } finally {
      setSaving(false);
    }
  };

  const sendNote = async (text: string) => {
    setSaving(true);
    try {
      await p.onSetNote(text);
      p.onClose();
    } catch (e) {
      Alert.alert('Gagal', e instanceof Error ? e.message : 'Pengumuman tidak bisa ditampilkan');
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await p.onSaveTitle(draft.trim());
      p.onClose();
    } catch (e) {
      Alert.alert('Gagal', e instanceof Error ? e.message : 'Judul tidak bisa disimpan');
    } finally {
      setSaving(false);
    }
  };

  const shareTo = async (tg: (typeof SHARE_TARGETS)[number]) => {
    try {
      await Clipboard.setStringAsync(p.shareText ?? p.shareUrl ?? '');
    } catch {
      /* abaikan */
    }
    for (const u of tg.urls) {
      try {
        await Linking.openURL(u);
        return;
      } catch {
        /* coba skema berikutnya */
      }
    }
    Alert.alert(tg.label + ' belum terpasang', 'Tautan sudah disalin. Pasang ' + tg.label + ' dulu, lalu tempel tautannya.');
  };

  return (
    <Modal visible={p.visible} transparent animationType="slide" onRequestClose={p.onClose}>
      <Pressable style={{ flex: 1 }} onPress={p.onClose} />
      <View style={[s.sheet, { paddingBottom: p.bottomInset + 18 }]}>
        {view === 'main' ? (
          <View style={s.grid}>
            <Item
              icon="camera-reverse-outline"
              label="Balik kamera"
              onPress={() => {
                p.onFlip();
                p.onClose();
              }}
            />
            <Item
              icon={p.muted ? 'mic-off' : 'mic'}
              label={p.muted ? 'Nyalakan mikropon' : 'Mikropon'}
              onPress={() => {
                p.onToggleMute();
                p.onClose();
              }}
            />
            {p.agoraTools ? (
              <Item
                icon="sparkles-outline"
                label="Kecantikan"
                onPress={() => {
                  setView(p.gpuAllowed ? 'gpu' : 'beauty');
                }}
              />
            ) : null}
            {p.agoraTools ? <Item icon="contrast-outline" label="Resolusi" onPress={() => setView('res')} /> : null}
            {p.agoraTools && p.onMirror ? (
              <Item
                icon="swap-horizontal-outline"
                label={p.mirror ? 'Cermin preview: nyala' : 'Cermin preview: mati'}
                onPress={() => p.onMirror?.(!p.mirror)}
              />
            ) : null}
            {p.previewOnly ? null : <Item icon={p.ticket ? 'lock-closed' : 'lock-open-outline'} label={p.ticket ? 'Room terkunci' : 'Kunci room'} onPress={openLock} />}
            {p.onPk ? <Item icon="flash-outline" image={PK_ICON} label="Battle PK" onPress={() => { p.onClose(); p.onPk?.(); }} /> : null}
            {p.previewOnly ? null : <Item icon="megaphone-outline" label="Pengumuman" onPress={() => setView('note')} />}
            {!p.previewOnly && p.shareUrl ? <Item icon="share-social-outline" label="Bagikan" onPress={() => setView('share')} /> : null}
            <Item icon="create-outline" label="Edit ruang" onPress={() => setView('edit')} />
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            <Pressable onPress={() => setView('main')} onLongPress={() => { if (view === 'gpu' || view === 'beauty') Alert.alert('Info teknis', p.gpuStatus?.() ?? '-'); }} style={s.back} hitSlop={8}>
              <Ionicons name="chevron-back" size={18} color="#fff" />
              <Text style={s.title}>{view === 'beauty' || view === 'gpu' || view === 'filter' ? 'Kecantikan' : view === 'res' ? 'Resolusi' : view === 'note' ? 'Pengumuman' : view === 'lock' ? 'Kunci room' : view === 'share' ? 'Bagikan live' : 'Edit ruang'}</Text>
            </Pressable>

            {view === 'beauty' || view === 'gpu' || view === 'filter' ? (
              <>
                {view === 'gpu' || view === 'beauty' ? (
                  <View style={s.toggleRow}>
                    <Text style={s.toggleLabel}>Efek kecantikan</Text>
                    <Switch value={fx} onValueChange={(v) => { p.onFx?.(v); }} trackColor={{ false: 'rgba(255,255,255,0.25)', true: '#8B5CF6' }} thumbColor="#fff" />
                  </View>
                ) : null}
                {false && p.gpuAllowed !== undefined && p.filterOk ? (
                  <View style={s.tabs}>
                    {([['beauty', 'Kecantikan'], ['gpu', 'Efek Pro']] as const).map(([k, label]) => (
                      <Pressable
                        key={k}
                        style={[s.tab, view === k && s.tabOn]}
                        onLongPress={() => { if (k === 'gpu') Alert.alert('Info teknis', p.gpuStatus?.() ?? '-'); }}
                        onPress={() => {
                          if (view === k) return;
                          if (p.onGpuMode?.(k === 'gpu') === false) return;
                          setView(k);
                          if (k === 'gpu') { setCat('skin'); setSel('smooth'); }
                        }}
                      >
                        <Text style={[s.tabText, view === k && { color: '#fff' }]}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {view === 'gpu' && fx ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.tabs}>
                    {([['skin', 'Perawatan Kulit'], ['shape', 'Bentuk Wajah'], ...(mkOk ? ([['makeup', 'Make-up']] as const) : []), ['filter', 'Filter']] as const).map(([k, label]) => (
                      <Pressable
                        key={k}
                        style={[s.tab, cat === k && s.tabOn]}
                        onPress={() => {
                          setCat(k);
                          if (k === 'skin') setSel('smooth');
                          if (k === 'shape') setSel('thin');
                        }}
                      >
                        <Text style={[s.tabText, cat === k && { color: '#fff' }]}>{label}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : null}
                {view === 'gpu' && !fx ? (
                  <Text style={s.engine}>Kecantikan mati: kamera tampil asli. Pengaturanmu tetap tersimpan, nyalakan saklar untuk memakainya lagi.</Text>
                ) : view === 'gpu' && cat === 'makeup' ? (
                  (() => {
                    const c = MAKEUP_CATS.find((x) => x.kind === mk) ?? MAKEUP_CATS[0];
                    const cur = makeup[c.kind];
                    return (
                      <View>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 6 }}>
                          <Pressable onPress={() => setMakeup(c.kind, '', 0)} style={s.toolItem}>
                            <View style={[s.toolIcon, !cur && { backgroundColor: 'rgba(139,92,246,0.45)' }]}>
                              <Ionicons name="close-circle-outline" size={22} color="#fff" />
                            </View>
                            <Text style={s.toolLabel} numberOfLines={1}>Mati</Text>
                          </Pressable>
                          {c.styles.map((st) => {
                            const on = cur?.s === st.id;
                            return (
                              <Pressable key={st.id} onPress={() => setMakeup(c.kind, st.id, on ? cur!.v : cur?.v ?? c.def)} style={s.toolItem}>
                                <View style={[s.toolIcon, on && { borderWidth: 2, borderColor: '#C4B5FD' }]}>
                                  <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: st.color }} />
                                </View>
                                <Text style={[s.toolLabel, on && { color: '#C4B5FD' }]} numberOfLines={1}>{st.label}</Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                        {cur ? (
                          <View style={s.sliderRow}>
                            <Slider value={cur.v} onChange={(v) => setMakeup(c.kind, cur.s, v)} />
                            <Text style={s.sliderVal}>{Math.round(cur.v * 100)}</Text>
                          </View>
                        ) : (
                          <Text style={s.engine}>Pilih warna/gaya {c.label.toLowerCase()} di atas.</Text>
                        )}
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tools}>
                          <Pressable onPress={resetMakeup} style={s.toolItem}>
                            <View style={s.toolIcon}>
                              <Ionicons name="refresh" size={22} color="#fff" />
                            </View>
                            <Text style={s.toolLabel} numberOfLines={1}>Reset</Text>
                          </Pressable>
                          {MAKEUP_CATS.map((x) => (
                            <Pressable key={x.kind} onPress={() => setMk(x.kind)} style={s.toolItem}>
                              <View style={[s.toolIcon, mk === x.kind && { backgroundColor: 'rgba(139,92,246,0.45)' }]}>
                                <Ionicons name={x.icon} size={22} color={mk === x.kind ? '#C4B5FD' : '#fff'} />
                                {makeup[x.kind] ? <View style={s.toolDot} /> : null}
                              </View>
                              <Text numberOfLines={1} style={[s.toolLabel, mk === x.kind && { color: '#C4B5FD' }]}>{x.label}</Text>
                            </Pressable>
                          ))}
                        </ScrollView>
                      </View>
                    );
                  })()
                ) : view === 'gpu' && cat === 'filter' ? (
                  <View>
                    {!p.gpu ? <Text style={s.engine}>Menyiapkan Beauty…</Text> : null}
                    {flMsg ? <Text style={s.engine}>{flMsg}</Text> : null}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                      <Pressable onPress={() => { p.filterClear?.(); setFlOn(''); }} style={s.toolItem}>
                        <View style={[s.toolIcon, !flOn && { backgroundColor: 'rgba(139,92,246,0.45)' }]}>
                          <Ionicons name="close-circle-outline" size={22} color="#fff" />
                        </View>
                        <Text style={s.toolLabel} numberOfLines={1}>Asli</Text>
                      </Pressable>
                      {(fl ?? []).map((f) => (
                        <Pressable key={f.id} onPress={() => pickFilter(f.id)} style={s.toolItem}>
                          <View style={[s.toolIcon, flOn === f.id && { backgroundColor: 'rgba(139,92,246,0.45)' }]}>
                            {flBusy === f.id ? (
                              <ActivityIndicator color="#fff" />
                            ) : f.thumb ? (
                              <Image source={{ uri: f.thumb }} style={{ width: 42, height: 42, borderRadius: 21 }} contentFit="cover" />
                            ) : (
                              <Ionicons name="color-filter-outline" size={22} color="#fff" />
                            )}
                          </View>
                          <Text style={[s.toolLabel, flOn === f.id && { color: '#C4B5FD' }]} numberOfLines={1}>{f.name}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                ) : (
                  <>
                {!p.beautyOk ? (
                  <>
                    <Text style={s.warn}>Efek kecantikan belum didukung di HP atau versi app ini.</Text>
                    {p.gpuStatus ? <Text style={s.diagLine} selectable>Penyebab: {(() => { try { return p.gpuStatus!(); } catch { return '-'; } })()}</Text> : null}
                  </>
                ) : null}
                {view !== 'gpu' ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {[{ key: 'off', label: 'Mati', icon: 'close-circle-outline' as const, values: NO_BEAUTY }, ...BEAUTY_PRESETS].map((pr) => {
                    const on = sameBeauty(p.beauty, pr.values);
                    return (
                      <Pressable key={pr.key} onPress={() => p.onBeauty(pr.values)} style={[s.presetChip, on && s.presetChipOn]}>
                        <Ionicons name={pr.icon} size={16} color={on ? '#fff' : '#C4B5FD'} />
                        <Text style={[s.presetText, on && { color: '#fff' }]}>{pr.label}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                ) : null}
                <View style={s.sliderRow}>
                  <Slider value={p.beauty[sel] ?? 0} onChange={(v) => p.onBeauty({ ...p.beauty, [sel]: v })} />
                  <Text style={s.sliderVal}>{Math.round((p.beauty[sel] ?? 0) * 100)}</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tools}>
                  <Pressable onPress={() => p.onBeauty(NO_BEAUTY)} style={s.toolItem}>
                    <View style={s.toolIcon}>
                      <Ionicons name="refresh" size={22} color="#fff" />
                    </View>
                    <Text style={s.toolLabel} numberOfLines={1}>Reset</Text>
                  </Pressable>
                  {BEAUTY_ROWS.filter((r) => {
                    const nos = view === 'gpu';
                    return (r.pro ? nos && !!p.gpuEngine : r.gpu ? nos && !(p.gpuEngine === 'tencent' && r.key === 'lip') : r.agora ? !nos : true) && (!nos || r.cat === cat);
                  }).map((r) => (
                    <Pressable key={r.key} onPress={() => setSel(r.key)} style={s.toolItem}>
                      <View style={[s.toolIcon, sel === r.key && { backgroundColor: 'rgba(139,92,246,0.45)' }]}>
                        <Ionicons name={r.icon} size={22} color={sel === r.key ? '#C4B5FD' : '#fff'} />
                        {(p.beauty[r.key] ?? 0) > 0 ? <View style={s.toolDot} /> : null}
                      </View>
                      <Text numberOfLines={1} style={[s.toolLabel, sel === r.key && { color: '#C4B5FD' }]}>{r.label}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
                  </>
                )}
              </>
            ) : null}

            {view === 'share' && p.shareUrl ? (
              <>
                <Text style={s.noteHint}>{p.shareUrl}</Text>
                {SHARE_TARGETS.map((tg) => (
                  <Pressable key={tg.key} onPress={() => shareTo(tg)} style={s.opt}>
                    <Ionicons name={tg.icon} size={26} color={tg.color} style={{ marginRight: 12 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={s.optLabel}>{tg.label}</Text>
                      <Text style={s.optNote}>{tg.note}</Text>
                    </View>
                    <Ionicons name="open-outline" size={20} color="rgba(255,255,255,0.6)" />
                  </Pressable>
                ))}
                <Pressable
                  onPress={async () => {
                    await Clipboard.setStringAsync(p.shareText ?? p.shareUrl ?? '');
                    Alert.alert('Tersalin', 'Tautan live sudah disalin.');
                  }}
                  style={s.opt}
                >
                  <Ionicons name="copy-outline" size={26} color="#fff" style={{ marginRight: 12 }} />
                  <Text style={[s.optLabel, { flex: 1 }]}>Salin tautan</Text>
                </Pressable>
              </>
            ) : null}

            {view === 'res' ? (
              <>
                {(Object.keys(RESOLUTIONS) as ResolutionKey[]).map((k) => (
                  <Pressable key={k} onPress={() => p.onRes(k)} style={[s.opt, p.res === k && s.optOn]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.optLabel}>{RESOLUTIONS[k].label}</Text>
                      <Text style={s.optNote}>{RESOLUTIONS[k].note}</Text>
                    </View>
                    {p.res === k ? <Ionicons name="checkmark-circle" size={22} color="#A78BFA" /> : null}
                  </Pressable>
                ))}
              </>
            ) : null}

            {view === 'lock' ? (
              <>
                <Text style={s.noteHint}>
                  {p.ticket ? `Room terkunci: tiket ${p.ticket.name} (${p.ticket.price.toLocaleString('id-ID')} koin). ` : ''}Semua penonton yang sedang di dalam akan dikeluarkan dan harus mengirim gift tiket untuk masuk lagi; kamu menerima bagian gift seperti biasa (10%). Tiket tidak dikembalikan.
                </Text>
                {!gifts ? (
                  <ActivityIndicator color="#C4B5FD" style={{ marginVertical: 16 }} />
                ) : (
                  gifts.length === 0 ? (
                    <Text style={s.noteHint}>Belum ada gift yang cocok sebagai tiket. Minta admin cek harga tiket minimal/maksimal di Pengaturan.</Text>
                  ) : (
                    <ScrollView style={{ maxHeight: 230 }} contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                      {gifts.map((g) => {
                        const cur = p.ticket?.name === g.name;
                        return (
                          <Pressable key={g.id} onPress={() => setLock(g.id)} disabled={saving} style={{ width: '25%', padding: 3 }}>
                            <View style={{ alignItems: 'center', paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: cur ? '#FDE68A' : 'rgba(255,255,255,0.12)', backgroundColor: cur ? 'rgba(253,230,138,0.14)' : 'rgba(255,255,255,0.06)' }}>
                              <GiftIcon icon={g.icon} imageUrl={g.imageUrl} size={40} />
                              <Text style={{ color: '#fff', fontSize: 11, marginTop: 4 }} numberOfLines={1}>{g.name}</Text>
                              <Text style={{ color: '#FDE68A', fontSize: 10.5 }}>{(g.hostIncome ?? g.price).toLocaleString('id-ID')} 💎</Text>
                            </View>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )
                )}
                {p.ticket ? (
                  <Pressable onPress={() => setLock(null)} disabled={saving} style={[s.save, s.saveGhost, saving && { opacity: 0.6 }]}>
                    <Text style={s.saveText}>Buka kunci room</Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}

            {view === 'note' ? (
              <>
                <Text style={s.noteHint}>Tampil di kanan atas layar penonton. Pilih sticker, atau tulis pengumuman sendiri.{p.note ? ` Sekarang: "${p.note}"` : ''}</Text>
                <View style={s.stickerGrid}>
                  {NOTE_STICKERS.map((st) => (
                    <Pressable key={st.key} onPress={() => sendNote(st.text)} disabled={saving} style={({ pressed }) => [s.stickerCell, p.note === st.text && s.stickerOn, pressed && { opacity: 0.75 }]}>
                      <Image source={st.img} style={s.stickerImg} resizeMode="contain" />
                    </Pressable>
                  ))}
                </View>
                <TextInput value={noteDraft} onChangeText={setNoteDraft} placeholder="Tulis pengumuman sendiri (maks 24 huruf)" placeholderTextColor="rgba(255,255,255,0.5)" maxLength={24} style={s.input} />
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {p.note ? (
                    <Pressable onPress={() => sendNote('')} disabled={saving} style={[s.save, s.saveGhost, saving && { opacity: 0.6 }]}>
                      <Text style={s.saveText}>Hapus</Text>
                    </Pressable>
                  ) : null}
                  <Pressable onPress={() => sendNote(noteDraft.trim())} disabled={saving || !noteDraft.trim()} style={[s.save, { flex: 1 }, (saving || !noteDraft.trim()) && { opacity: 0.5 }]}>
                    <Text style={s.saveText}>Tampilkan</Text>
                  </Pressable>
                </View>
              </>
            ) : null}

            {view === 'edit' ? (
              <>
                <TextInput value={draft} onChangeText={setDraft} placeholder="Judul room live" placeholderTextColor="rgba(255,255,255,0.5)" maxLength={60} style={s.input} />
                <Pressable onPress={save} disabled={saving} style={[s.save, saving && { opacity: 0.6 }]}>
                  <Text style={s.saveText}>Simpan</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  sheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 16 },
  item: { width: '25%', alignItems: 'center', gap: 8 },
  icon: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  label: { color: '#fff', fontSize: 11, fontWeight: '400', textAlign: 'center' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { color: '#fff', fontSize: 14, fontWeight: '500' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  toggleLabel: { color: '#fff', fontSize: 14, fontWeight: '600' },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  tab: { paddingHorizontal: 16, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: '#8B5CF6' },
  tabText: { color: '#C4B5FD', fontSize: 13, fontWeight: '600' },
  engine: { color: 'rgba(255,255,255,0.6)', fontSize: 11, fontWeight: '400', marginBottom: 8 },
  diagLine: { color: 'rgba(255,255,255,0.6)', fontSize: 11, marginTop: -4, marginBottom: 8 },
  warn: { color: '#FCD34D', fontSize: 12, fontWeight: '400' },
  presetChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.12)' },
  presetChipOn: { backgroundColor: '#8B5CF6' },
  presetText: { color: '#C4B5FD', fontSize: 13, fontWeight: '600' },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sliderWrap: { flex: 1, height: 36, justifyContent: 'center' },
  sliderTrack: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.3)', overflow: 'hidden' },
  sliderFill: { height: 5, backgroundColor: '#60A5FA' },
  sliderThumb: { position: 'absolute', top: 7, width: 22, height: 22, borderRadius: 11, backgroundColor: '#60A5FA' },
  sliderVal: { color: '#fff', width: 30, textAlign: 'right', fontSize: 12, fontWeight: '400' },
  tools: { flexDirection: 'row', gap: 4, marginTop: 0 },
  toolItem: { width: 66, alignItems: 'center', gap: 3 },
  toolIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  toolDot: { position: 'absolute', top: 4, right: 4, width: 7, height: 7, borderRadius: 4, backgroundColor: '#60A5FA' },
  toolLabel: { color: '#fff', fontSize: 11, fontWeight: '400', textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowLabel: { color: '#fff', width: 56, fontSize: 13, fontWeight: '400' },
  dots: { flex: 1, flexDirection: 'row', justifyContent: 'space-between' },
  dot: { minWidth: 44, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  dotOn: { backgroundColor: '#8B5CF6' },
  dotText: { color: 'rgba(255,255,255,0.75)', fontSize: 11, fontWeight: '400' },
  reset: { alignSelf: 'flex-start' },
  resetText: { color: '#C4B5FD', fontSize: 12, fontWeight: '400' },
  opt: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 14, padding: 14 },
  optOn: { borderWidth: 1, borderColor: '#A78BFA' },
  optLabel: { color: '#fff', fontSize: 14, fontWeight: '500' },
  optNote: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '400', marginTop: 2 },
  input: { color: '#fff', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 12, paddingHorizontal: 14, height: 46, fontSize: 14, fontWeight: '400' },
  noteHint: { color: 'rgba(255,255,255,0.7)', fontSize: 12 },
  stickerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' },
  stickerCell: { width: '31%', aspectRatio: 1, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  stickerOn: { borderColor: '#F5C451', backgroundColor: 'rgba(245,196,81,0.14)' },
  stickerImg: { width: '88%', height: '88%' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: 'rgba(139,92,246,0.28)', borderRadius: 16, borderWidth: 1, borderColor: 'rgba(196,181,253,0.45)', paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { color: '#fff', fontSize: 12.5, fontWeight: '400' },
  saveGhost: { backgroundColor: 'rgba(255,255,255,0.14)', paddingHorizontal: 24 },
  save: { backgroundColor: '#8B5CF6', borderRadius: 24, height: 44, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontWeight: '500', fontSize: 14 },
});
