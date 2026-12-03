import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Dimensions, Easing, Pressable, Share, StyleSheet, View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import type { ImageSource } from 'expo-image';
import { Text } from '@/components/I18nText';
import { PK_BORDER, PK_HEAD, PK_M, pkClock, pkImage, pkLayout, type PkState } from '@/lib/pk';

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
  const pillW = (width - 2 * PK_M) / 2 - 20;

  const supporters = (side: typeof left, align: 'flex-start' | 'flex-end') => (
    <View style={{ position: 'absolute', bottom: 8, left: 6, right: 6, flexDirection: 'row', justifyContent: align, gap: 4 }}>
      {side.top.map((u, i) => (
        <View key={u.id} style={s.sup}>
          {u.avatarUrl ? <Image source={{ uri: u.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <Text style={s.supTxt}>{u.name.slice(0, 1)}</Text>}
          {i === 0 ? <Image source={img('crown')} style={s.supCrown} contentFit="contain" /> : null}
        </View>
      ))}
    </View>
  );

  const half = L.hole.width / 2;
  const bannerStyle = { position: 'absolute' as const, top: L.hole.top + L.hole.height * 0.32, width: half * 0.96, height: half * 0.5 };

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* nama host di sudut atas video */}
      <View pointerEvents="none" style={[s.nameL, { left: L.left.left + 6, top: L.left.top + 6 }]}>
        <Text style={s.name} numberOfLines={1}>{left.name}</Text>
      </View>
      <View pointerEvents="none" style={[s.nameR, { right: width - (L.right.left + L.right.width) + 6, top: L.right.top + 6 }]}>
        <Text style={s.name} numberOfLines={1}>{right.name}</Text>
      </View>
      {/* pendukung teratas tiap sisi */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill]}>
        <View style={{ position: 'absolute', ...L.left }}>{supporters(left, 'flex-start')}</View>
        <View style={{ position: 'absolute', ...L.right }}>{supporters(right, 'flex-end')}</View>
      </View>
      {/* sisi yang kalah diredupkan saat hasil keluar */}
      {ended && pk.result && pk.result !== 'draw' ? <FadeDim style={pk.result === 'win' ? L.right : L.left} /> : null}

      {/* bingkai sederhana: dua kotak skor, VS, dan garis tepi biru | pink */}
      <View pointerEvents="none" style={{ position: 'absolute', left: PK_M, top: top, width: pillW, height: PK_HEAD, borderRadius: PK_HEAD / 2, overflow: 'hidden' }}>
        <LinearGradient colors={['#2D5BE0', '#3B8CFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.pill}>
          <Score value={left.score} size={17} />
        </LinearGradient>
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', right: PK_M, top: top, width: pillW, height: PK_HEAD, borderRadius: PK_HEAD / 2, overflow: 'hidden' }}>
        <LinearGradient colors={['#FF7AB0', '#FF3D8B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.pill}>
          <Score value={right.score} size={17} />
        </LinearGradient>
      </View>
      <View pointerEvents="none" style={[s.vs, { left: width / 2 - 20, top: top - 2 }]}>
        <Text style={s.vsTxt}>VS</Text>
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: PK_M, top: L.hole.top - PK_BORDER, width: (width - 2 * PK_M) / 2, height: L.hole.height + 2 * PK_BORDER, overflow: 'hidden' }}>
        <View style={{ width: width - 2 * PK_M, height: '100%', borderRadius: 14, borderWidth: PK_BORDER, borderColor: '#3B8CFF' }} />
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: width / 2, top: L.hole.top - PK_BORDER, width: (width - 2 * PK_M) / 2, height: L.hole.height + 2 * PK_BORDER, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', right: 0, width: width - 2 * PK_M, height: '100%', borderRadius: 14, borderWidth: PK_BORDER, borderColor: '#FF3D8B' }} />
      </View>

      {/* timer */}
      {active ? (
        <View pointerEvents="none" style={[s.timer, { top: L.hole.top - 14, left: width / 2 - 38 }]}>
          <Text style={s.timerTxt}>{pkClock(secs)}</Text>
        </View>
      ) : null}

      {/* progres PK di bawah video: bar, selisih poin, dan Top Gifter */}
      <View pointerEvents="none" style={{ position: 'absolute', left: PK_M, width: width - 2 * PK_M, top: L.bottom + 2, height: 12, borderRadius: 6, overflow: 'hidden', flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.35)' }}>
        <LinearGradient colors={['#2D5BE0', '#3B8CFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ width: `${Math.min(92, Math.max(8, ratio * 100))}%` }} />
        <LinearGradient colors={['#FF7AB0', '#FF3D8B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />
      </View>
      {active ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: PK_M, right: PK_M, top: L.bottom + 20, alignItems: 'center' }}>
          <Text style={s.diff} numberOfLines={1}>
            {lead ? `${(lead === 'left' ? right : left).name} butuh ${fmt(Math.abs(left.score - right.score) + 1)} poin lagi buat menang!` : 'Skor seri! Kirim gift untuk unggul'}
          </Text>
        </View>
      ) : null}
      <View pointerEvents="none" style={{ position: 'absolute', left: PK_M, right: PK_M, top: L.bottom + 42, flexDirection: 'row', gap: 8 }}>
        {[left, right].map((sd, i) => {
          const g = sd.top[0];
          return (
            <View key={i} style={[s.gifter, { borderColor: i === 0 ? '#3B8CFF' : '#FF3D8B' }]}>
              <Text style={s.gifterCrown}>👑</Text>
              {g?.avatarUrl ? <Image source={{ uri: g.avatarUrl }} style={s.gifterAv} contentFit="cover" /> : null}
              <Text style={s.gifterName} numberOfLines={1}>{g ? g.name : 'Top gifter'}</Text>
              {g ? <Text style={s.gifterCoins}>{fmt(g.coins)}</Text> : null}
            </View>
          );
        })}
      </View>

      {lead && active ? <PulseCrown key={lead} source={img('crown')} style={{ position: 'absolute', width: 34 * L.k * 1.6, height: 34 * L.k * 1.4, top: L.hole.top - 26 * L.k * 0.4 + 6, [lead === 'left' ? 'left' : 'right']: lead === 'left' ? L.hole.left + 4 : width - L.hole.left - L.hole.width + 4 }} /> : null}

      {/* PK dimulai (3 detik pertama) */}
      {active && elapsed < 3 ? <PopIn key="start" hold={2000} source={img('start')} style={{ position: 'absolute', alignSelf: 'center', top: L.hole.top + L.hole.height * 0.38, width: width * 0.78, height: width * 0.27 }} /> : null}
      {/* hitung mundur 3-2-1 di akhir */}
      {active && secs > 0 && secs <= 3 ? <Tick key={secs > 2 ? 'n3' : secs > 1 ? 'n2' : 'n1'} source={img(secs > 2 ? 'n3' : secs > 1 ? 'n2' : 'n1')} style={{ position: 'absolute', alignSelf: 'center', top: L.hole.top + L.hole.height * 0.32, width: width * 0.3, height: width * 0.3 }} /> : null}

      {/* hasil */}
      {ended && pk.result ? (
        <>
          <ResultBanner source={img(pk.result === 'win' ? 'win' : pk.result === 'draw' ? 'draw' : 'lose')} drop={pk.result === 'win'} style={{ ...bannerStyle, left: L.hole.left + 2 }} />
          <ResultBanner source={img(pk.result === 'lose' ? 'win' : pk.result === 'draw' ? 'draw' : 'lose')} drop={pk.result === 'lose'} style={{ ...bannerStyle, left: L.hole.left + half - 2 }} />
        </>
      ) : null}

      {ended && pk.result === 'win' && (pk.rewardHours ?? 0) > 0 ? (
        <View pointerEvents="none" style={[s.reward, { top: L.bottom + 76 }]}>
          <Text style={s.rewardTxt}>🏆 Hadiah: bingkai Juara PK {pk.rewardHours} jam</Text>
        </View>
      ) : null}

      {active && onStop ? (
        <Pressable onPress={onStop} hitSlop={8} style={[s.stop, { top: L.bottom + 76, right: 14 }]}>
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

/** Tombol penonton di bawah info PK: ikuti kedua host + bagikan. */
export function PkViewerActions({ pk, top }: { pk: PkState; top: number }) {
  const L = pkLayout(Dimensions.get('window').width, top);
  const [fol, setFol] = useState<Record<number, boolean>>({});
  useEffect(() => {
    [pk.left.hostId, pk.right.hostId].forEach((id) =>
      api
        .get<{ isFollowing?: boolean }>(`/api/hosts/${id}`)
        .then((h) => setFol((f) => ({ ...f, [id]: !!h.isFollowing })))
        .catch(() => {})
    );
  }, [pk.left.hostId, pk.right.hostId]);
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
  const btn = (sd: typeof pk.left, color: string) => (
    <Pressable key={sd.hostId} onPress={() => follow(sd.hostId)} style={[s.act, { borderColor: color }]}>
      <Text style={s.actTxt} numberOfLines={1}>{fol[sd.hostId] ? `✓ ${sd.name}` : `+ Follow ${sd.name}`}</Text>
    </Pressable>
  );
  return (
    <View style={{ position: 'absolute', left: PK_M, right: PK_M, top: L.bottom + 76, flexDirection: 'row', gap: 8 }}>
      {btn(pk.left, '#3B8CFF')}
      {btn(pk.right, '#FF3D8B')}
      <Pressable
        onPress={() => Share.share({ message: `Nonton PK seru ${pk.left.name} vs ${pk.right.name} di Amora Live! https://api.amoralive.net` }).catch(() => {})}
        style={[s.act, { flex: 0, width: 78, borderColor: '#F5C451' }]}
      >
        <Text style={s.actTxt}>↗ Share</Text>
      </Pressable>
    </View>
  );
}
