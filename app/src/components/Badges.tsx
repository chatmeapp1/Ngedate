import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type { ComponentProps } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { Text } from '@/components/I18nText';

type Icon = ComponentProps<typeof MaterialCommunityIcons>['name'];

/** Warna & lambang tiap level (0-10): makin tinggi makin mewah. */
export const LEVEL_STYLES: { colors: readonly [string, string]; ring: string; icon: Icon }[] = [
  { colors: ['#B4BAC6', '#6B7280'], ring: '#E5E7EB', icon: 'diamond-stone' }, // 0 perak
  { colors: ['#8EA0FF', '#4F46E5'], ring: '#C7D2FE', icon: 'diamond-stone' }, // 1 indigo
  { colors: ['#4ADE9F', '#059669'], ring: '#A7F3D0', icon: 'diamond-stone' }, // 2 zamrud
  { colors: ['#4CC9FF', '#2563EB'], ring: '#BAE6FD', icon: 'diamond' }, // 3 safir
  { colors: ['#FF7EC2', '#DB2777'], ring: '#FBCFE8', icon: 'diamond' }, // 4 pink
  { colors: ['#FF8A8A', '#DC2626'], ring: '#FECACA', icon: 'star-four-points' }, // 5 ruby
  { colors: ['#FFE066', '#F59E0B'], ring: '#FEF3C7', icon: 'star-circle' }, // 6 emas
  { colors: ['#C58BFF', '#7C3AED'], ring: '#E9D5FF', icon: 'star-circle' }, // 7 amethyst
  { colors: ['#FFB067', '#EA580C'], ring: '#FED7AA', icon: 'shield-star' }, // 8 oranye
  { colors: ['#FF5C7A', '#9F1239'], ring: '#FDE68A', icon: 'crown' }, // 9 kerajaan
  { colors: ['#A855F7', '#3B0764'], ring: '#FDE047', icon: 'crown' }, // 10 raja
];

export function levelStyle(level: number) {
  return LEVEL_STYLES[Math.max(0, Math.min(LEVEL_STYLES.length - 1, level))];
}

/** Lencana level pengguna: gambar dari desain (level 1-10, angka sudah ada di gambar). Level 0: pil abu-abu polos. */
const USER_LEVEL_IMG = [
  null,
  require('../../assets/userlevel/lv1.webp'),
  require('../../assets/userlevel/lv2.webp'),
  require('../../assets/userlevel/lv3.webp'),
  require('../../assets/userlevel/lv4.webp'),
  require('../../assets/userlevel/lv5.webp'),
  require('../../assets/userlevel/lv6.webp'),
  require('../../assets/userlevel/lv7.webp'),
  require('../../assets/userlevel/lv8.webp'),
  require('../../assets/userlevel/lv9.webp'),
  require('../../assets/userlevel/lv10.webp'),
];

/** `size` sama seperti lencana lama (tinggi pil); gambar 2:1 sedikit lebih tinggi supaya lambangnya terbaca. */
export function LevelBadge({ level, size = 26, style }: { level: number; size?: number; style?: ViewStyle }) {
  const img = USER_LEVEL_IMG[Math.max(0, Math.min(USER_LEVEL_IMG.length - 1, level))];
  const h = size * 1.25;
  if (!img) {
    return (
      <View style={[{ height: h * 0.72, width: h * 1.2, borderRadius: h, backgroundColor: 'rgba(160,165,180,0.45)', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' }, style]}>
        <Text style={{ color: '#fff', fontSize: h * 0.42, fontWeight: '500' }}>0</Text>
      </View>
    );
  }
  return <Image source={img} style={[{ height: h, width: h * 2, alignSelf: 'flex-start' }, style as object]} contentFit="contain" />;
}

/** Lencana level host: gambar dari desain (level 1-10). Level 0 (host baru) belum punya gambar: pil abu-abu polos. */
const HOST_LEVEL_IMG = [
  null,
  require('../../assets/hostlevel/lv1.png'),
  require('../../assets/hostlevel/lv2.png'),
  require('../../assets/hostlevel/lv3.png'),
  require('../../assets/hostlevel/lv4.png'),
  require('../../assets/hostlevel/lv5.png'),
  require('../../assets/hostlevel/lv6.png'),
  require('../../assets/hostlevel/lv7.png'),
  require('../../assets/hostlevel/lv8.png'),
  require('../../assets/hostlevel/lv9.png'),
  require('../../assets/hostlevel/lv10.png'),
];

/** Lencana level host: `size` = tinggi gambar kira-kira setara pil lama; lebar mengikuti perbandingan gambar (1,6:1). */
export function HostLevelBadge({ level, size = 18, style }: { level: number; size?: number; style?: ViewStyle }) {
  const img = HOST_LEVEL_IMG[Math.max(0, Math.min(HOST_LEVEL_IMG.length - 1, level))];
  const h = size * 1.25;
  if (!img) {
    return (
      <View style={[{ height: h * 0.72, width: h * 1.2, borderRadius: h, backgroundColor: 'rgba(160,165,180,0.45)', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' }, style]}>
        <Text style={{ color: '#fff', fontSize: h * 0.42, fontWeight: '500' }}>0</Text>
      </View>
    );
  }
  return <Image source={img} style={[{ height: h, width: h * 1.64, alignSelf: 'flex-start' }, style as object]} contentFit="contain" />;
}

const VIP_COLORS: readonly (readonly [string, string])[] = [
  ['#F3D58A', '#C9971C'], // VIP 1
  ['#F8D36A', '#D9801A'], // VIP 2
  ['#FFC857', '#E8590C'], // VIP 3
  ['#FF9F5A', '#D6336C'], // VIP 4
  ['#E599F7', '#7048E8'], // VIP 5
];

export function vipColors(vip: number) {
  return VIP_COLORS[Math.max(1, Math.min(VIP_COLORS.length, vip)) - 1];
}

/** Lencana VIP 1-5 (mahkota emas). */
export function VipBadge({ vip, size = 22 }: { vip: number; size?: number }) {
  if (vip < 1) return null;
  const c = vipColors(vip);
  return (
    <LinearGradient colors={c} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.vip, { height: size, borderRadius: size / 2, paddingHorizontal: size * 0.4, gap: size * 0.18 }]}>
      <MaterialCommunityIcons name="crown" size={size * 0.7} color="#fff" />
      <Text style={{ color: '#fff', fontWeight: '900', fontSize: size * 0.52, letterSpacing: 0.3 }}>VIP {vip}</Text>
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  vip: { flexDirection: 'row', alignItems: 'center' },
});
