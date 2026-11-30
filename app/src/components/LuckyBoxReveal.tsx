import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { setBoxRevealListener, type BoxReveal } from '@/lib/luckyFx';

const ND = true;

/** Animasi buka Lucky Box di tengah layar: kotak bergoyang -> terbuka -> gift hasil undian muncul -> efek gift diputar. */
export function LuckyBoxReveal() {
  const [cur, setCur] = useState<BoxReveal | null>(null);
  const queue = useRef<BoxReveal[]>([]);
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
    return () => setBoxRevealListener(null);
  }, []);

  if (!cur) return null;
  return <Reveal key={id} r={cur} onDone={() => { cur.then(); next(); }} />;
}

function Reveal({ r, onDone }: { r: BoxReveal; onDone: () => void }) {
  const pop = useRef(new Animated.Value(0)).current; // kotak muncul
  const wig = useRef(new Animated.Value(0)).current; // goyang
  const open = useRef(new Animated.Value(0)).current; // kotak membesar lalu hilang
  const prize = useRef(new Animated.Value(0)).current; // gift muncul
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
      Animated.spring(prize, { toValue: 1, friction: 5, tension: 130, useNativeDriver: ND }),
      Animated.delay(900),
      Animated.timing(prize, { toValue: 0, duration: 220, useNativeDriver: ND }),
    ]).start(({ finished }) => {
      if (finished) done.current();
      else done.current();
    });
  }, [pop, wig, open, prize]);

  return (
    <View pointerEvents="none" style={s.wrap}>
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
      <Animated.View style={[s.prize, { opacity: prize, transform: [{ scale: prize.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }] }]}>
        <GiftIcon icon={r.icon} imageUrl={r.imageUrl} size={110} />
        <Text style={s.name}>{r.name}</Text>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 55 },
  box: { width: 150, height: 150 },
  prize: { position: 'absolute', alignItems: 'center', gap: 6 },
  name: { color: '#fff', fontSize: 15, fontWeight: '600', textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 4 },
});
