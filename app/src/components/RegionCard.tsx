import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { number } from '@/lib/format';
import { REGION_INFO } from '@/lib/regions';
import { radius } from '@/lib/theme';
import type { RegionCount } from '@/lib/types';

// Kartu wilayah: gradien + nama + jumlah host + foto host teratas di sisi kanan
const ART: Record<string, number> = {
  asia: require('../../assets/home/region_asia.webp'),
  arab: require('../../assets/home/region_arab.webp'),
  india: require('../../assets/home/region_barat.webp'),
};

export function RegionCard({ region, onPress }: { region: RegionCount; onPress: () => void }) {
  const info = REGION_INFO[region.key];
  const [from, to] = info.colors;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, pressed && { transform: [{ scale: 0.97 }] }]}>
      <LinearGradient colors={['#4B1A8F', '#2A0F57']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />

      {region.coverUrl ? (
        <View style={s.photoWrap}>
          <Image source={{ uri: region.coverUrl }} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" />
          {/* Foto memudar ke warna kartu di sisi kiri */}
          <LinearGradient colors={['#3A1478', '#3A147800']} start={{ x: 0, y: 0.5 }} end={{ x: 0.55, y: 0.5 }} style={StyleSheet.absoluteFill} />
        </View>
      ) : (
        // Belum ada foto host: ilustrasi wilayah
        <View style={s.photoWrap}>
          <Image source={ART[region.key] ?? ART.asia} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" />
        </View>
      )}

      <View style={s.text}>
        <Text style={s.title} numberOfLines={1}>
          {info.label}
        </Text>
        <View style={s.count}>
          <Ionicons name="people" size={12} color="rgba(255,255,255,0.92)" />
          <Text style={s.countText}>{number(region.count)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: { height: 64, borderRadius: radius.md, overflow: 'hidden', flexDirection: 'row', borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.75)' },
  photoWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, width: '50%' },
  silhouette: { position: 'absolute', right: 8, bottom: -3 },
  text: { flex: 1, paddingHorizontal: 12, paddingVertical: 9, justifyContent: 'space-between' },
  title: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.12)',
    textShadowRadius: 3,
    textShadowOffset: { width: 0, height: 1 },
  },
  count: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  countText: { color: 'rgba(255,255,255,0.9)', fontWeight: '600', fontSize: 11.5 },
});
