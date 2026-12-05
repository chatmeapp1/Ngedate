import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { darkHome } from '@/lib/theme';

/** Tombol "Live" besar di tengah bar bawah akun host: langsung ke layar persiapan siaran. */
export function GoLiveButton({ label }: { label: string }) {
  return (
    <Pressable onPress={() => router.push('/live/host')} style={s.wrap} hitSlop={6} accessibilityRole="button" accessibilityLabel={label}>
      <View style={s.shadow}>
        <LinearGradient colors={['#FF5FC4', '#8B5CF6']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.circle}>
          <Ionicons name="videocam" size={28} color="#fff" />
        </LinearGradient>
      </View>
      <Text style={s.label}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'flex-start' },
  shadow: { marginTop: -22, borderRadius: 30, borderWidth: 4, borderColor: darkHome.surface, shadowColor: '#EC4899', shadowOpacity: 0.5, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8, backgroundColor: darkHome.surface },
  circle: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 11, fontWeight: '700', color: darkHome.tabActive, marginTop: 2 },
});
