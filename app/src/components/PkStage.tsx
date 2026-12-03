import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, Pressable, Share, StyleSheet, View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/context/auth';
import type { ImageSource } from 'expo-image';
import { Text } from '@/components/I18nText';
import { PK_BAR, pkClock, pkImage, pkLayout, type PkState } from '@/lib/pk';

const fmt = (n: number) => n.toLocaleString('id-ID');

/** Sisa detik PK, dihitung dari jam server supaya semua layar sama. */
export function usePkSeconds(pk: PkState | null | undefined) {
  const offset = useRef(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (pk) offset.current = new Date(pk.serverNow).getTime() - Date.now();
  }, [pk?.serverNow, pk]);
  useEffect(() => {
    if (!pk || pk.status !== 'active') return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [pk?.status, pk]);
  if (!pk || pk.status !== 'active' || !pk.endsAt) return 0;
  return Math.max(0, (new Date(pk.endsAt).getTime() - (Date.now() + offset.current)) / 1000);
}


/** Muncul membesar dari kecil dengan efek memantul. Dipasang ulang (key) untuk memutar lagi. */
function PopIn({ source, style, hold }: { source: ImageSource; style: object; hold?: number }) {
  const sc = useRef(new Animated.Value(0.2)).current;
  const op = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.spring(sc, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }),
      Animated.timing(op, { toValue: 1, duration: 180, useNativeDriver: true }),
    ]).start();
    if (hold) {
      const t = setTimeout(() => Animated.timing(op, { toValue: 0, duration: 450, useNativeDriver: true }).start(), hold);
      return () => clearTimeout(t);
    }
  }, [sc, op, hold]);
  return (
    <Animated.View pointerEvents="none" style={[style, { opacity: op, transform: [{ scale: sc }] }]}>
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" />
    </Animated.View>
  );
}

/** Angka hitung mundur: muncul besar lalu mengecil ke ukuran normal. */
function Tick({ source, style }: { source: ImageSource; style: object }) {
  const sc = useRef(new Animated.Value(1.7)).current;
  const op = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(sc, { toValue: 1, duration: 320, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }),
      Animated.timing(op, { toValue: 1, duration: 140, useNativeDriver: true }),
    ]).start();
  }, [sc, op]);
  return (
    <Animated.View pointerEvents="none" style={[style, { opacity: op, transform: [{ scale: sc }] }]}>
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" />
    </Animated.View>
  );
}

/** Banner hasil: jatuh dari atas dan memantul (menang) atau muncul perlahan (kalah/seri). */
function ResultBanner({ source, drop, style }: { source: ImageSource; drop: boolean; style: object }) {
  const y = useRef(new Animated.Value(drop ? -160 : 0)).current;
  const op = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(op, { toValue: 1, duration: drop ? 150 : 500, useNativeDriver: true }).start();
    if (drop) Animated.spring(y, { toValue: 0, friction: 4.5, tension: 70, useNativeDriver: true }).start();
  }, [y, op, drop]);
  return (
    <Animated.View pointerEvents="none" style={[style, { opacity: op, transform: [{ translateY: y }] }]}>
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" />
    </Animated.View>
  );
}

/** Sisi yang kalah meredup perlahan. */
function FadeDim({ style }: { style: object }) {
  const op = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(op, { toValue: 1, duration: 700, useNativeDriver: true }).start();
  }, [op]);
  return <Animated.View pointerEvents="none" style={[s.dim, style, { opacity: op }]} />;
}

/** Angka skor yang "melompat" setiap kali nilainya naik. */
function Score({ value, size }: { value: number; size: number }) {
  const sc = useRef(new Animated.Value(1)).current;
  const prev = useRef(value);
  useEffect(() => {
    if (value > prev.current) {
      sc.setValue(1.35);
      Animated.spring(sc, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }).start();
    }
    prev.current = value;
  }, [value, sc]);
  return (
    <Animated.Text style={[s.score, { fontSize: size, transform: [{ scale: sc }] }]} numberOfLines={1}>
      {fmt(value)}
    </Animated.Text>
  );
}

/** Mahkota pemimpin: berdenyut pelan. */
function PulseCrown({ source, style }: { source: ImageSource; style: object }) {
  const sc = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(sc, { toValue: 1.14, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(sc, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [sc]);
  return (
    <Animated.View pointerEvents="none" style={[style, { transform: [{ scale: sc }] }]}>
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" />
    </Animated.View>
  );
}

/**
 * Lapisan depan tampilan Battle PK: bingkai, skor, timer, pendukung teratas, hitung mundur, dan hasil.
 * Video kedua host dipasang oleh layar induk di dalam lubang bingkai (lihat pkLayout).
 */
export function PkOverlay({ pk, width, top, onStop }: { pk: PkState; width: number; top: number; onStop?: () => void }) {
  const L = pkLayout(width, top);
  const left = pk.left;
  const right = pk.right;
  const secs = usePkSeconds(pk);
  const total = left.score + right.score;
  const ratio = total > 0 ? left.score / total : 0.5;
  const img = (k: Parameters<typeof pkImage>[1]) => pkImage(pk.assets, k);
  const active = pk.status === 'active';
  const elapsed = pk.seconds - secs;
  const ended = pk.status === 'ended';
  const lead = left.score === right.score ? null : left.score > right.score ? 'left' : 'right';

  const half = width / 2;
  const bannerStyle = { position: 'absolute' as const, top: L.hole.top + L.hole.height * 0.32, width: half * 0.96, height: half * 0.5 };

  const { user } = useAuth();
  const [fol, setFol] = useState<Record<number, boolean>>({});
  useEffect(() => {
    [left.hostId, right.hostId].forEach((id) => {
      if (id === user?.id) return;
      api
        .get<{ isFollowing?: boolean }>(`/api/hosts/${id}`)
        .then((h) => setFol((f) => ({ ...f, [id]: !!h.isFollowing })))
        .catch(() => {});
    });
  }, [left.hostId, right.hostId, user?.id]);
  const follow = async (id: number) => {
    if (fol[id]) return;
    setFol((f) => ({ ...f, [id]: true }));
    try {
      await api.post(`/api/users/${id}/follow`);
    } catch (e) {
      setFol((f) => ({ ...f, [id]: false }));
      Alert.alert('Gagal', errorMessage(e));
    }
  };
  // Avatar host di bawah video: ketuk = buka profil (penonton), tanda "+" = ikuti
  const hostChip = (sd: typeof left, x: object) => (
    <View style={[s.hostChip, x, { top: L.hole.top + L.hole.height - 52 }]}>
      <Pressable
        disabled={!!onStop}
        onPress={() => router.push({ pathname: '/host/[id]', params: { id: String(sd.hostId) } })}
        style={s.hostAv}
      >
        {sd.avatarUrl ? <Image source={{ uri: sd.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <Text style={s.supTxt}>{sd.name.slice(0, 1)}</Text>}
      </Pressable>
      {sd.hostId !== user?.id && !fol[sd.hostId] ? (
        <Pressable onPress={() => follow(sd.hostId)} hitSlop={8} style={s.plus}>
          <Text style={s.plusTxt}>+</Text>
        </Pressable>
      ) : null}
    </View>
  );
  const supRow = (sd: typeof left, align: 'flex-start' | 'flex-end') => (
    <View pointerEvents="none" style={{ position: 'absolute', top: L.hole.top + L.hole.height + 5, left: align === 'flex-start' ? 8 : width / 2, width: width / 2 - 8, flexDirection: 'row', justifyContent: align, gap: 4 }}>
      {sd.top.slice(0, 3).map((u, i) => (
        <View key={u.id} style={s.sup}>
          {u.avatarUrl ? <Image source={{ uri: u.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <Text style={s.supTxt}>{u.name.slice(0, 1)}</Text>}
          {i === 0 ? <Image source={img('crown')} style={s.supCrown} contentFit="contain" /> : null}
        </View>
      ))}
    </View>
  );

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* sisi yang kalah diredupkan saat hasil keluar */}
      {ended && pk.result && pk.result !== 'draw' ? <FadeDim style={pk.result === 'win' ? L.right : L.left} /> : null}

      {/* bar skor tipis di atas video: biru (kiri) | pink (kanan), angka di ujung */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top, width, height: PK_BAR, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.35)' }}>
        <LinearGradient colors={['#2D5BE0', '#3B8CFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ width: `${Math.min(92, Math.max(8, ratio * 100))}%` }} />
        <LinearGradient colors={['#FF7AB0', '#FF3D8B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: 8, top, height: PK_BAR, justifyContent: 'center' }}>
        <Score value={left.score} size={12} />
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', right: 8, top, height: PK_BAR, justifyContent: 'center' }}>
        <Score value={right.score} size={12} />
      </View>
      {lead && active ? <PulseCrown key={lead} source={img('crown')} style={{ position: 'absolute', width: 26, height: 20, top: top - 3, left: Math.min(width - 30, Math.max(4, (Math.min(92, Math.max(8, ratio * 100)) / 100) * width - 13)) }} /> : null}

      {/* timer */}
      {active ? (
        <View pointerEvents="none" style={[s.timer, { top: L.hole.top + 4, left: width / 2 - 38 }]}>
          <Text style={s.timerTxt}>{pkClock(secs)}</Text>
        </View>
      ) : null}

      {/* nama host di dalam video */}
      <View pointerEvents="none" style={[s.nameL, { left: 8, top: L.hole.top + 32 }]}>
        <Text style={s.name} numberOfLines={1}>{left.name}</Text>
      </View>
      <View pointerEvents="none" style={[s.nameR, { right: 8, top: L.hole.top + 32 }]}>
        <Text style={s.name} numberOfLines={1}>{right.name}</Text>
      </View>

      {/* tombol ikuti di tiap video */}
      {hostChip(left, { left: 10 })}
      {hostChip(right, { right: 10 })}

      {/* pendukung teratas di bawah video */}
      {supRow(left, 'flex-start')}
      {supRow(right, 'flex-end')}

      {/* PK dimulai (3 detik pertama) */}
      {active && elapsed < 3 ? <PopIn key="start" hold={2000} source={img('start')} style={{ position: 'absolute', alignSelf: 'center', top: L.hole.top + L.hole.height * 0.38, width: width * 0.78, height: width * 0.27 }} /> : null}
      {/* hitung mundur 3-2-1 di akhir */}
      {active && secs > 0 && secs <= 3 ? <Tick key={secs > 2 ? 'n3' : secs > 1 ? 'n2' : 'n1'} source={img(secs > 2 ? 'n3' : secs > 1 ? 'n2' : 'n1')} style={{ position: 'absolute', alignSelf: 'center', top: L.hole.top + L.hole.height * 0.32, width: width * 0.3, height: width * 0.3 }} /> : null}

      {/* hasil */}
      {ended && pk.result ? (
        <>
          <ResultBanner source={img(pk.result === 'win' ? 'win' : pk.result === 'draw' ? 'draw' : 'lose')} drop={pk.result === 'win'} style={{ ...bannerStyle, left: 2 }} />
          <ResultBanner source={img(pk.result === 'lose' ? 'win' : pk.result === 'draw' ? 'draw' : 'lose')} drop={pk.result === 'lose'} style={{ ...bannerStyle, left: half - 2 }} />
        </>
      ) : null}

      {ended && pk.result === 'win' && (pk.rewardHours ?? 0) > 0 ? (
        <View pointerEvents="none" style={[s.reward, { top: L.bottom + 2 }]}>
          <Text style={s.rewardTxt}>🏆 Hadiah: bingkai Juara PK {pk.rewardHours} jam</Text>
        </View>
      ) : null}

      {active && onStop ? (
        <Pressable onPress={onStop} hitSlop={8} style={[s.stop, { top: L.bottom + 2, right: 14 }]}>
          <Text style={s.stopTxt}>Akhiri PK</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  diff: { color: '#fff', fontSize: 12.5, fontWeight: '800', textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 3 },
  gifter: { flex: 1, height: 28, borderRadius: 14, borderWidth: 1.5, backgroundColor: 'rgba(15,8,35,0.6)', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 5 },
  gifterCrown: { fontSize: 12 },
  gifterAv: { width: 18, height: 18, borderRadius: 9 },
  gifterName: { flex: 1, color: '#fff', fontSize: 11.5, fontWeight: '700' },
  gifterCoins: { color: '#F5C451', fontSize: 11.5, fontWeight: '800' },
  act: { flex: 1, height: 34, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderWidth: 1.5, backgroundColor: 'rgba(15,8,35,0.55)' },
  actTxt: { color: '#fff', fontSize: 12, fontWeight: '800' },
  hostChip: { position: 'absolute', width: 44, height: 50, alignItems: 'center' },
  hostAv: { width: 42, height: 42, borderRadius: 21, overflow: 'hidden', borderWidth: 2, borderColor: '#fff', backgroundColor: '#3a2d63', alignItems: 'center', justifyContent: 'center' },
  plus: { position: 'absolute', bottom: 0, width: 20, height: 20, borderRadius: 10, backgroundColor: '#EF2D6B', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#fff' },
  plusTxt: { color: '#fff', fontSize: 14, fontWeight: '900', lineHeight: 16 },
  follow: { position: 'absolute', backgroundColor: '#EF2D6B', borderRadius: 13, paddingHorizontal: 10, height: 26, alignItems: 'center', justifyContent: 'center' },
  followTxt: { color: '#fff', fontSize: 12, fontWeight: '800' },
  pill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  vs: { position: 'absolute', width: 40, height: 40, borderRadius: 20, backgroundColor: '#1B0E3A', borderWidth: 2, borderColor: '#F5C451', alignItems: 'center', justifyContent: 'center' },
  vsTxt: { color: '#F5C451', fontWeight: '900', fontSize: 14 },
  nameL: { position: 'absolute', maxWidth: 140, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  nameR: { position: 'absolute', maxWidth: 140, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  name: { color: '#fff', fontSize: 11, fontWeight: '600' },
  score: { color: '#fff', fontWeight: '900', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
  timer: { position: 'absolute', width: 76, height: 22, borderRadius: 11, backgroundColor: 'rgba(15,10,30,0.85)', borderWidth: 1.5, borderColor: '#F5C451', alignItems: 'center', justifyContent: 'center' },
  timerTxt: { color: '#F5C451', fontWeight: '800', fontSize: 12 },
  sup: { width: 24, height: 24, borderRadius: 12, overflow: 'hidden', borderWidth: 1.5, borderColor: '#F5C451', backgroundColor: '#3a2d63', alignItems: 'center', justifyContent: 'center' },
  supTxt: { color: '#fff', fontSize: 11, fontWeight: '700' },
  supCrown: { position: 'absolute', top: -3, alignSelf: 'center', width: 14, height: 10 },
  dim: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' },
  reward: { position: 'absolute', alignSelf: 'center', backgroundColor: 'rgba(122,76,194,0.92)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 6 },
  rewardTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },
  stop: { position: 'absolute', backgroundColor: 'rgba(239,68,68,0.9)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5 },
  stopTxt: { color: '#fff', fontSize: 11, fontWeight: '700' },
});

