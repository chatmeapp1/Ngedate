import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VipBadge, vipColors } from '@/components/Badges';
import { Loading } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { number } from '@/lib/format';
import { DarkStatus } from '@/components/DarkStatus';
import { radius } from '@/lib/theme';

const GOLD = '#FFD98A';

// Layar VIP: tingkat VIP 1-5 dari total top up, beserta keuntungannya
export default function VipScreen() {
  const insets = useSafeAreaInsets();
  const { user, refreshMe } = useAuth();
  useFocusEffect(
    useCallback(() => {
      refreshMe();
    }, [refreshMe])
  );
  const m = user?.membership;
  if (!user || !m) return <Loading />;
  const perks: { icon: string; text: string; soon?: boolean }[] = [
    { icon: 'message-fast-outline', text: `${m.freeCardsPerDay} kartu pesan gratis per hari (host tetap dibayar)` },
    { icon: 'image-multiple-outline', text: 'Kirim foto di chat' },
    { icon: 'video-outline', text: 'Kirim video di chat (maks 15 MB)' },
    { icon: 'crown-outline', text: 'Lencana VIP di profil' },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: '#140B2A' }}>
      <DarkStatus />
      <View style={[s.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={s.back}>
          <Ionicons name="chevron-back" size={26} color="#fff" />
        </Pressable>
        <Text style={s.title}>VIP</Text>
        <View style={s.back} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 130, gap: 12 }}>
        <LinearGradient colors={m.vip > 0 ? vipColors(m.vip) : ['#4B3575', '#2B2040']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
          <MaterialCommunityIcons name="crown" size={28} color="#fff" />
          <Text style={s.heroTitle}>{m.vip > 0 ? `VIP ${m.vip}` : 'Belum VIP'}</Text>
          <Text style={s.heroText}>
            {m.nextVipAt === null
              ? 'Kamu sudah di VIP tertinggi'
              : `Top up ${number(m.nextVipAt - m.topupTotal)} koin lagi untuk ${m.vip > 0 ? `VIP ${m.vip + 1}` : 'jadi VIP 1'}`}
          </Text>
          <View style={s.track}>
            <View style={[s.fill, { width: `${Math.round(m.vipProgress * 100)}%` }]} />
          </View>
          {m.vip > 0 ? (
            <Text style={s.heroSub}>
              Kartu gratis hari ini: {m.freeCardsLeft} dari {m.freeCardsPerDay}
            </Text>
          ) : (
            <Text style={s.heroSub}>Total top up: {number(m.topupTotal)} koin</Text>
          )}
        </LinearGradient>

        <Text style={s.section}>Keuntungan VIP</Text>
        <View style={s.card}>
          {perks.map((p) => (
            <View key={p.text} style={s.perk}>
              <MaterialCommunityIcons name={p.icon as any} size={18} color={GOLD} />
              <Text style={s.perkText}>{p.text}</Text>
              {p.soon ? <Text style={s.soon}>Segera</Text> : null}
            </View>
          ))}
        </View>

        <Text style={s.section}>Tingkat VIP</Text>
        {m.vipThresholds.map((need, i) => {
          const vip = i + 1;
          const reached = m.vip >= vip;
          return (
            <View key={vip} style={[s.row, !reached && { opacity: 0.6 }]}>
              <VipBadge vip={vip} size={20} />
              <Text style={s.need}>
                {number(need)} <Text style={{ fontSize: 11, color: GOLD }}>koin</Text>
              </Text>
              {reached ? <Ionicons name="checkmark-circle" size={18} color="#4ADE9F" /> : <Ionicons name="lock-closed" size={14} color="#8E86A0" />}
            </View>
          );
        })}
        <Text style={s.hint}>VIP dihitung dari total koin yang kamu top up dan berlaku seterusnya.</Text>
      </ScrollView>

      <View style={[s.bottom, { paddingBottom: insets.bottom + 12 }]}>
        <Pressable onPress={() => router.push('/topup')} style={({ pressed }) => [s.cta, pressed && { opacity: 0.85 }]}>
          <Text style={s.ctaText}>Top up untuk naik VIP</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 10 },
  back: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', color: '#fff', fontSize: 15, fontWeight: '500' },
  hero: { borderRadius: radius.lg, padding: 14, gap: 7, alignItems: 'center' },
  heroTitle: { color: '#fff', fontSize: 20, fontWeight: '500' },
  heroText: { color: '#fff', fontSize: 12, fontWeight: '400', textAlign: 'center' },
  heroSub: { color: 'rgba(255,255,255,0.88)', fontSize: 11, fontWeight: '400' },
  track: { alignSelf: 'stretch', height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.28)', overflow: 'hidden' },
  fill: { height: 5, borderRadius: 3, backgroundColor: '#fff' },
  section: { color: '#fff', fontSize: 13, fontWeight: '500', marginTop: 4 },
  card: { backgroundColor: '#241C33', borderRadius: radius.md, padding: 6 },
  perk: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, minHeight: 40, paddingVertical: 4 },
  perkText: { flex: 1, color: '#fff', fontSize: 12.5, fontWeight: '400' },
  soon: { color: '#17121F', backgroundColor: GOLD, fontSize: 10, fontWeight: '900', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#241C33', borderRadius: radius.md, paddingHorizontal: 14, height: 46 },
  need: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '400', textAlign: 'right' },
  hint: { color: '#A79DB5', fontSize: 11, textAlign: 'center', marginTop: 4 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 14, backgroundColor: '#241C33' },
  cta: { backgroundColor: GOLD, borderRadius: radius.pill, height: 42, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#5B3A00', fontSize: 14, fontWeight: '500' },
});
