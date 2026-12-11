import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { stickerForNote } from '@/lib/noteStickers';

/**
 * Banner pengumuman host di kanan atas layar live (mis. "🚻 Ke toilet sebentar"): kaca transparan bergradasi ungu-pink
 * dengan tepi emas-pink tipis, ikon pengeras suara berdenyut, kilau yang menyapu pelan, dan melayang halus.
 * Masuk dari kanan, hilang sendiri saat waktunya habis atau saat host menghapusnya.
 */
export function LiveNotePill({ note, top }: { note: { text: string; until: string | null } | null | undefined; top: number }) {
  const [now, setNow] = useState(Date.now());
  const [w, setW] = useState(200);
  const slide = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const sheen = useRef(new Animated.Value(0)).current;
  const float = useRef(new Animated.Value(0)).current;
  const text = note?.text ?? '';
  const until = note?.until ? new Date(note.until).getTime() : null;
  const active = !!text && (until === null || until > now);

  useEffect(() => {
    if (until === null) return;
    const ms = until - Date.now();
    if (ms <= 0) {
      setNow(Date.now());
      return;
    }
    const t = setTimeout(() => setNow(Date.now()), ms + 200);
    return () => clearTimeout(t);
  }, [until, text]);

  useEffect(() => {
    if (!active) return;
    slide.setValue(0);
    Animated.spring(slide, { toValue: 1, friction: 7, tension: 90, useNativeDriver: true }).start();
    const loops = [
      // denyut cincin di belakang ikon
      Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1700, easing: Easing.out(Easing.quad), useNativeDriver: true })),
      // kilau menyapu, jeda sebentar tiap putaran
      Animated.loop(
        Animated.sequence([
          Animated.timing(sheen, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
          Animated.delay(1800),
          Animated.timing(sheen, { toValue: 0, duration: 0, useNativeDriver: true }),
        ])
      ),
      // melayang naik turun sangat halus
      Animated.loop(
        Animated.sequence([
          Animated.timing(float, { toValue: 1, duration: 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(float, { toValue: 0, duration: 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ])
      ),
    ];
    pulse.setValue(0);
    sheen.setValue(0);
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [active, text, slide, pulse, sheen, float]);

  if (!active) return null;
  const sticker = stickerForNote(text);
  if (sticker) {
    // Sticker pengumuman: besar, masuk memantul dari kanan, goyang kecil, melayang halus (teks sudah ada di gambar)
    return (
      <View pointerEvents="none" style={[s.wrap, { top }]}>
        <Animated.View
          style={{
            opacity: slide,
            transform: [
              { translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [110, 0] }) },
              { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) },
              { rotate: float.interpolate({ inputRange: [0, 1], outputRange: ['-3deg', '3deg'] }) },
              { scale: slide.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) },
            ],
          }}
        >
          <View style={s.glow} />
          <Image source={sticker.img} style={s.sticker} resizeMode="contain" />
        </Animated.View>
      </View>
    );
  }
  return (
    <View pointerEvents="none" style={[s.wrap, { top }]}>
      <Animated.View style={{ opacity: slide, transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [90, 0] }) }, { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) }] }}>
        <LinearGradient colors={['rgba(245,196,81,0.9)', 'rgba(236,72,153,0.7)', 'rgba(139,92,246,0.85)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.border}>
          <LinearGradient
            colors={['rgba(91,33,182,0.62)', 'rgba(157,23,77,0.34)', 'rgba(30,16,64,0.58)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={s.pill}
            onLayout={(e) => setW(e.nativeEvent.layout.width)}
          >
            <View style={s.iconBox}>
              <Animated.View style={[s.ring, { opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 2.3] }) }] }]} />
              <View style={s.icon}>
                <Ionicons name="megaphone" size={9} color="#3B2A00" />
              </View>
            </View>
            <Text style={s.text} numberOfLines={1} ellipsizeMode="tail">
              {text}
            </Text>
            <Animated.View pointerEvents="none" style={[s.sheen, { transform: [{ translateX: sheen.interpolate({ inputRange: [0, 1], outputRange: [-70, w + 30] }) }, { rotate: '18deg' }] }]}>
              <LinearGradient colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.3)', 'rgba(255,255,255,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />
            </Animated.View>
          </LinearGradient>
        </LinearGradient>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  sticker: { width: 76, height: 76 },
  glow: { position: 'absolute', left: 6, right: 6, top: 10, bottom: 4, borderRadius: 38, backgroundColor: 'rgba(168,85,247,0.28)', shadowColor: '#A855F7', shadowOpacity: 0.8, shadowRadius: 18, shadowOffset: { width: 0, height: 0 } },
  wrap: { position: 'absolute', right: 10, alignItems: 'flex-end', zIndex: 40 },
  border: { borderRadius: 14, padding: 1, maxWidth: 170, shadowColor: '#EC4899', shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 6, paddingRight: 10, paddingVertical: 4, borderRadius: 13, overflow: 'hidden' },
  iconBox: { width: 15, height: 15, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 15, height: 15, borderRadius: 8, backgroundColor: '#FCD34D' },
  icon: { width: 15, height: 15, borderRadius: 8, backgroundColor: '#FCD34D', alignItems: 'center', justifyContent: 'center' },
  text: { color: '#fff', fontSize: 11, fontWeight: '600', flexShrink: 1, textShadowColor: 'rgba(0,0,0,0.35)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
  sheen: { position: 'absolute', top: -10, bottom: -10, left: 0, width: 36 },
});
