import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';

const GAMES = [
  { key: 'park', name: 'Greedy Park', icon: require('../../assets/game-gready-park.webp'), tint: ['#34D399', '#2563EB'] as const, full: true },
  { key: 'gem', name: 'Lucky Gem', icon: require('../../assets/game-lucky-gem.webp'), tint: ['#F59E0B', '#9F1239'] as const, full: true },
  { key: 'patti', name: 'Teen Pati', icon: require('../../assets/game-teen-pati.webp'), tint: ['#38BDF8', '#16A34A'] as const, full: true },
  { key: 'luck', name: 'Luck 77', icon: require('../../assets/game-luck-77.webp'), tint: ['#A855F7', '#DB2777'] as const, full: true },
  { key: 'candy', name: 'Sweet Candy', icon: require('../../assets/game-sweet-candy.webp'), tint: ['#EC4899', '#F59E0B'] as const, full: true },
  { key: 'slots', name: 'Slot 77', icon: require('../../assets/game-slot-77.webp'), tint: ['#3B82F6', '#7C3AED'] as const, full: true },
];

/** Daftar game di ruang live: setengah layar bawah. Pilih game untuk membukanya. */
/** onPick kosong = hanya lihat (host): game tidak bisa dibuka. */
export function GameList({ onClose, onPick }: { onClose: () => void; onPick?: (key: string) => void }) {
  const { height } = useWindowDimensions();
  return (
    <View style={[s.wrap, { height: Math.round(height * 0.5) }]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: '#1a0b52' }]} />
      <Image source={require('../../assets/game-list-bg.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="bottom" />
      <View style={s.handle} />
      <View style={s.head}>
        <View style={s.titleRow}>
          <Ionicons name="game-controller" size={18} color="#A78BFA" />
          <Text style={s.title}>Game</Text>
        </View>
        <Pressable onPress={onClose} hitSlop={10} style={s.close}>
          <Ionicons name="close" size={18} color="#E5E0F5" />
        </Pressable>
      </View>
      <Text style={s.section}>{onPick ? 'Pilih game' : 'Game yang bisa dimainkan penonton di live-mu'}</Text>
      <View style={s.grid}>
        {GAMES.map((g) => (
          <Pressable key={g.key} onPress={onPick ? () => onPick(g.key) : undefined} disabled={!onPick} style={s.item}>
            {g.full ? (
              <View style={s.tileFull}>
                <Image source={g.icon} style={s.iconFull} contentFit="contain" />
              </View>
            ) : (
              <LinearGradient colors={g.tint} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.tile}>
                <Image source={g.icon} style={s.icon} contentFit="contain" />
              </LinearGradient>
            )}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', zIndex: 40, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)' },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, height: 150 },
  handle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingTop: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { color: '#fff', fontSize: 16, fontWeight: '700' },
  close: { width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  section: { color: 'rgba(255,255,255,0.55)', fontSize: 12.5, fontWeight: '500', paddingHorizontal: 18, marginTop: 18, marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 14 },
  item: { width: '33.333%', alignItems: 'center', paddingHorizontal: 8, marginBottom: 16 },
  tile: { width: '100%', aspectRatio: 1, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  icon: { width: '86%', height: '86%' },
  tileFull: { width: '100%', aspectRatio: 1, borderRadius: 20, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 0 },
  iconFull: { width: '100%', height: '100%' },
  name: { color: '#fff', fontSize: 11.5, fontWeight: '500', marginTop: 7 },
});
