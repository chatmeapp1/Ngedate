import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import { PopImage } from '@/components/GiftEffects';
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

const s = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 55 },
  box: { width: 150, height: 150 },
});
