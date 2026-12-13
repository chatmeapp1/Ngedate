import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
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

/** Hasil undian combo: hanya ikon gift dan jumlahnya langsung di layar (tanpa panel); muncul bergantian lalu hilang, kemudian efek gift diputar. */
function Results({ r, onDone }: { r: BoxResults; onDone: () => void }) {
  const a = useRef(new Animated.Value(1)).current;
  const pops = useRef(r.items.map(() => new Animated.Value(0))).current;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const show = Math.min(3800, 2200 + r.items.length * 200);
    Animated.sequence([
      Animated.stagger(110, pops.map((p) => Animated.spring(p, { toValue: 1, friction: 5, tension: 150, useNativeDriver: ND }))),
      Animated.delay(show),
      Animated.timing(a, { toValue: 0, duration: 260, useNativeDriver: ND }),
    ]).start(() => done.current());
  }, [a, pops, r.items.length]);
  return (
    <View pointerEvents="none" style={s.wrap}>
      <Animated.View style={[s.items, { opacity: a }]}>
        {r.items.map((it, i) => (
          <Animated.View key={i} style={[s.item, { opacity: pops[i], transform: [{ scale: pops[i].interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }] }]}>
            <GiftIcon icon={it.icon} imageUrl={it.imageUrl} size={68} />
            <Text style={s.itemCount}>x{it.count}</Text>
          </Animated.View>
        ))}
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  items: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 14, maxWidth: 340 },
  item: { width: 76, alignItems: 'center' },
  itemCount: { color: '#FFD45A', fontSize: 20, fontWeight: '900', fontStyle: 'italic', marginTop: 2, textShadowColor: 'rgba(194,65,12,0.95)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
  wrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 55 },
  box: { width: 150, height: 150 },
});
