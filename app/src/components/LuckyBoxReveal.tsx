import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { PopImage } from '@/components/GiftEffects';
import { setBoxResultsListener, setBoxRevealListener, type BoxResults, type BoxReveal } from '@/lib/luckyFx';

const ND = true;

/** Animasi buka Lucky Box di tengah layar: kotak bergoyang -> terbuka -> gift hasil undian muncul -> efek gift diputar. */
type Job = BoxReveal | (BoxResults & { results: true });

export function LuckyBoxReveal() {
  const [cur, setCur] = useState<Job | null>(null);
  const queue = useRef<Job[]>([]);
  const busy = useRef(false);
  const seq = useRef(0);
  const [id, setId] = useState(0);

  const next = () => {
    const n = queue.current.shift();
    if (n) {
      busy.current = true;
      seq.current += 1;
      setId(seq.current);
      setCur(n);
    } else {
      busy.current = false;
      setCur(null);
    }
  };

  useEffect(() => {
    setBoxRevealListener((r) => {
      queue.current.push(r);
      if (!busy.current) next();
    });
    setBoxResultsListener((r) => {
      queue.current.push({ ...r, results: true });
      if (!busy.current) next();
    });
    return () => {
      setBoxRevealListener(null);
      setBoxResultsListener(null);
    };
  }, []);

  if (!cur) return null;
  const done = () => {
    cur.then();
    next();
  };
  if ('results' in cur) return <Results key={id} r={cur} onDone={done} />;
  return <Reveal key={id} r={cur} onDone={done} />;
}

function Reveal({ r, onDone }: { r: BoxReveal; onDone: () => void }) {
  const pop = useRef(new Animated.Value(0)).current; // kotak muncul
  const wig = useRef(new Animated.Value(0)).current; // goyang
  const open = useRef(new Animated.Value(0)).current; // kotak membesar lalu hilang
  const [showPrize, setShowPrize] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, friction: 6, tension: 140, useNativeDriver: ND }),
      Animated.loop(
        Animated.sequence([
          Animated.timing(wig, { toValue: 1, duration: 90, easing: Easing.linear, useNativeDriver: ND }),
          Animated.timing(wig, { toValue: -1, duration: 180, easing: Easing.linear, useNativeDriver: ND }),
          Animated.timing(wig, { toValue: 0, duration: 90, easing: Easing.linear, useNativeDriver: ND }),
        ]),
        { iterations: 3 }
      ),
      Animated.timing(open, { toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: ND }),
    ]).start(() => setShowPrize(true));
  }, [pop, wig, open]);

  return (
    <View pointerEvents="none" style={s.wrap}>
      {!showPrize ? (
        <Animated.View
          style={{
            position: 'absolute',
            opacity: open.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
            transform: [
              { scale: Animated.multiply(pop, open.interpolate({ inputRange: [0, 1], outputRange: [1, 1.5] })) },
              { rotate: wig.interpolate({ inputRange: [-1, 1], outputRange: ['-9deg', '9deg'] }) },
            ],
          }}
        >
          <Image source={require('../../assets/lucky-box-open.png')} style={s.box} resizeMode="contain" />
        </Animated.View>
      ) : (
        <PopImage icon={r.icon} imageUrl={r.imageUrl} size={130} onDone={() => done.current()} />
      )}
    </View>
  );
}

/** Daftar gift hasil undian combo di atas cahaya keemasan; hilang sendiri lalu efek gift diputar. */
function Results({ r, onDone }: { r: BoxResults; onDone: () => void }) {
  const a = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const spin = Animated.loop(Animated.timing(glow, { toValue: 1, duration: 2400, easing: Easing.inOut(Easing.sin), useNativeDriver: ND }));
    spin.start();
    const show = Math.min(4200, 2400 + r.items.length * 250);
    Animated.sequence([
      Animated.spring(a, { toValue: 1, friction: 6, tension: 120, useNativeDriver: ND }),
      Animated.delay(show),
      Animated.timing(a, { toValue: 0, duration: 260, useNativeDriver: ND }),
    ]).start(() => {
      spin.stop();
      done.current();
    });
  }, [a, glow, r.items.length]);
  const pulse = glow.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.85, 1.08, 0.85] });
  return (
    <View pointerEvents="none" style={s.wrap}>
      <Animated.View style={{ alignItems: 'center', justifyContent: 'center', opacity: a, transform: [{ scale: a.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }}>
        <Animated.View style={[s.halo, { transform: [{ scale: pulse }] }]} />
        <Animated.View style={[s.halo2, { transform: [{ scale: pulse }] }]} />
        {STARS.map((st, i) => (
          <Animated.Text key={i} style={[s.star, { left: st[0], top: st[1], fontSize: st[2], opacity: glow.interpolate({ inputRange: [0, 0.5, 1], outputRange: i % 2 ? [0.4, 1, 0.4] : [1, 0.4, 1] }) }]}>✦</Animated.Text>
        ))}
        <LinearGradient colors={['rgba(255,214,102,0.95)', 'rgba(255,153,51,0.95)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.ribbon}>
          <Text style={s.ribbonText}>Lucky Box x{r.boxes}</Text>
        </LinearGradient>
        <View style={s.items}>
          {r.items.map((it, i) => (
            <View key={i} style={s.item}>
              <GiftIcon icon={it.icon} imageUrl={it.imageUrl} size={48} />
              <Text style={s.itemName} numberOfLines={1}>{it.name}</Text>
              <Text style={s.itemCount}>x{it.count}</Text>
            </View>
          ))}
        </View>
      </Animated.View>
    </View>
  );
}

const STARS: [number, number, number][] = [[-150, -70, 16], [140, -90, 12], [-120, 60, 10], [150, 40, 18], [-40, -120, 11], [60, 110, 13]];

const s = StyleSheet.create({
  halo: { position: 'absolute', width: 340, height: 340, borderRadius: 170, backgroundColor: 'rgba(255,196,64,0.22)' },
  halo2: { position: 'absolute', width: 220, height: 220, borderRadius: 110, backgroundColor: 'rgba(255,230,150,0.28)' },
  star: { position: 'absolute', color: '#FFE08A', textShadowColor: 'rgba(255,170,40,0.9)', textShadowRadius: 8 },
  ribbon: { paddingHorizontal: 18, paddingVertical: 5, borderRadius: 999, marginBottom: 10 },
  ribbonText: { color: '#5B2300', fontWeight: '900', fontStyle: 'italic', fontSize: 15 },
  items: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, maxWidth: 300, padding: 10, borderRadius: 20, backgroundColor: 'rgba(40,16,70,0.72)', borderWidth: 1, borderColor: 'rgba(255,214,102,0.55)' },
  item: { width: 64, alignItems: 'center' },
  itemName: { color: '#fff', fontSize: 10, fontWeight: '600', marginTop: 2, maxWidth: 64 },
  itemCount: { color: '#FFD45A', fontSize: 14, fontWeight: '900', fontStyle: 'italic', textShadowColor: '#C2410C', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
  wrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 55 },
  box: { width: 150, height: 150 },
});
