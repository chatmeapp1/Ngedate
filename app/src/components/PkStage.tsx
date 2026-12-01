import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { pkClock, pkImage, pkLayout, type PkState } from '@/lib/pk';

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
  const pillH = 84 * L.k;
  const pillY = top + 395 * L.k;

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

  const Banner = ({ kind, style }: { kind: 'win' | 'lose' | 'draw'; style: object }) => <Image source={img(kind)} style={style} contentFit="contain" />;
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
      {ended && pk.result && pk.result !== 'draw' ? <View pointerEvents="none" style={[s.dim, pk.result === 'win' ? L.right : L.left]} /> : null}

      {/* bingkai */}
      <Image pointerEvents="none" source={img('frame')} style={{ position: 'absolute', ...L.frame }} contentFit="fill" />

      {/* skor di dua kotak berwarna */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 60 * L.k, top: pillY, width: 320 * L.k, height: pillH, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={[s.score, { fontSize: Math.max(11, 30 * L.k) }]} numberOfLines={1}>{fmt(left.score)}</Text>
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: 644 * L.k, top: pillY, width: 320 * L.k, height: pillH, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={[s.score, { fontSize: Math.max(11, 30 * L.k) }]} numberOfLines={1}>{fmt(right.score)}</Text>
      </View>

      {/* timer */}
      {active ? (
        <View pointerEvents="none" style={[s.timer, { top: L.hole.top - 22, left: width / 2 - 38 }]}>
          <Text style={s.timerTxt}>{pkClock(secs)}</Text>
        </View>
      ) : null}

      {/* bar perbandingan skor + mahkota di pemimpin */}
      <View pointerEvents="none" style={{ position: 'absolute', left: L.hole.left, width: L.hole.width, top: L.hole.top + L.hole.height - 14, height: 8, borderRadius: 4, overflow: 'hidden', flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.35)' }}>
        <LinearGradient colors={['#2D5BE0', '#3B8CFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ width: `${ratio * 100}%` }} />
        <LinearGradient colors={['#FF7AB0', '#FF3D8B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />
      </View>
      {lead && active ? <Image pointerEvents="none" source={img('crown')} style={{ position: 'absolute', width: 34 * L.k * 1.6, height: 34 * L.k * 1.4, top: L.hole.top - 26 * L.k * 0.4 + 6, [lead === 'left' ? 'left' : 'right']: lead === 'left' ? L.hole.left + 4 : width - L.hole.left - L.hole.width + 4 }} contentFit="contain" /> : null}

      {/* PK dimulai (3 detik pertama) */}
      {active && elapsed < 3 ? <Image pointerEvents="none" source={img('start')} style={{ position: 'absolute', alignSelf: 'center', top: L.hole.top + L.hole.height * 0.38, width: width * 0.78, height: width * 0.27 }} contentFit="contain" /> : null}
      {/* hitung mundur 3-2-1 di akhir */}
      {active && secs > 0 && secs <= 3 ? <Image pointerEvents="none" source={img(secs > 2 ? 'n3' : secs > 1 ? 'n2' : 'n1')} style={{ position: 'absolute', alignSelf: 'center', top: L.hole.top + L.hole.height * 0.32, width: width * 0.3, height: width * 0.3 }} contentFit="contain" /> : null}

      {/* hasil */}
      {ended && pk.result ? (
        <>
          <Banner kind={pk.result === 'win' ? 'win' : pk.result === 'draw' ? 'draw' : 'lose'} style={{ ...bannerStyle, left: L.hole.left + 2 }} />
          <Banner kind={pk.result === 'lose' ? 'win' : pk.result === 'draw' ? 'draw' : 'lose'} style={{ ...bannerStyle, left: L.hole.left + half - 2 }} />
        </>
      ) : null}

      {ended && pk.result === 'win' && (pk.rewardHours ?? 0) > 0 ? (
        <View pointerEvents="none" style={[s.reward, { top: L.bottom - 4 }]}>
          <Text style={s.rewardTxt}>🏆 Hadiah: bingkai Juara PK {pk.rewardHours} jam</Text>
        </View>
      ) : null}

      {active && onStop ? (
        <Pressable onPress={onStop} hitSlop={8} style={[s.stop, { top: L.bottom - 4, right: 14 }]}>
          <Text style={s.stopTxt}>Akhiri PK</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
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
