import { router } from 'expo-router';
import { memo, type ReactElement } from 'react';
import { StyleSheet, View, Pressable, FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import { Text } from '@/components/I18nText';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Avatar, Empty } from '@/components/ui';
import { LevelBadge, VipBadge } from '@/components/Badges';
import { Verified } from '@/components/Verified';
import { countryName, flag } from '@/lib/countries';
import { openChatWithMember } from '@/lib/openChat';
import { usePresence } from '@/lib/usePresence';
import { colors, gradients, radius } from '@/lib/theme';
import type { Member } from '@/lib/types';

// Kartu pengguna pria (dilihat oleh host): foto, nama, usia, negara, status online
const MemberCard = memo(function MemberCard({ member, online, onPress }: { member: Member; online?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, pressed && { transform: [{ scale: 0.98 }] }]}>
      {/* Bingkai tipis emas-ungu */}
      <LinearGradient colors={['#F5C453', '#A855F7', '#F5C453']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: radius.lg }]} />
      <View style={s.photo}>
      {member.avatarUrl ? (
        <Image source={{ uri: member.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
      ) : (
        <LinearGradient colors={gradients.soft} style={[StyleSheet.absoluteFill, s.placeholder]}>
          <Avatar name={member.displayName} size={72} />
        </LinearGradient>
      )}
      <LinearGradient colors={['rgba(20,6,50,0)', 'rgba(20,6,50,0.55)', 'rgba(20,6,50,0.92)']} locations={[0, 0.5, 1]} style={s.fade} />

      </View>

      <View style={s.top}>
        {/* Status: pil hijau "Online" bila online, titik abu-abu bila offline */}
        {(online ?? member.online) ? (
          <View style={s.online}>
            <View style={s.dot} />
            <Text style={s.onlineText}>Online</Text>
          </View>
        ) : (
          <View style={[s.statusDot, { backgroundColor: '#9CA3AF' }]} />
        )}
        {member.countryCode ? (
          <View style={s.country}>
            <Text style={{ fontSize: 13 }}>{flag(member.countryCode)}</Text>
            <Text style={s.countryText} numberOfLines={1}>
              {countryName(member.countryCode)}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={s.bottom}>
        <View style={{ flex: 1, gap: 3 }}>
          {member.level != null || member.vip ? (
            <View style={s.badges}>
              {member.level != null ? <LevelBadge level={member.level} size={12} /> : null}
              {member.vip ? <VipBadge vip={member.vip} size={12} /> : null}
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={[s.name, { flexShrink: 1 }]} numberOfLines={1}>
              {member.displayName}
              {member.age ? <Text style={s.age}>  {member.age}</Text> : null}
            </Text>
            {member.verified ? <Verified size={15} /> : null}
          </View>
        </View>
        <Pressable onPress={() => openChatWithMember(member.id)} hitSlop={8}>
          <LinearGradient colors={['#C04BFF', '#7B2FF7']} style={s.msgBtn}>
            <Ionicons name="chatbubble-ellipses" size={20} color="#fff" />
          </LinearGradient>
        </Pressable>
      </View>
    </Pressable>
  );
});

// Grid 2 kolom pengguna pria, dipakai di Beranda & pencarian akun host
export function MemberGrid({
  members,
  loading,
  refreshing,
  error,
  onRefresh,
  onEndReached,
  header,
  emptyText = 'Belum ada pengguna',
  onScroll,
  dark,
}: {
  members: Member[];
  loading: boolean;
  refreshing: boolean;
  error?: string | null;
  onRefresh: () => void;
  onEndReached: () => void;
  header?: ReactElement;
  emptyText?: string;
  onScroll?: (y: number) => void;
  dark?: boolean;
}) {
  const presence = usePresence(members.map((m) => m.id));
  return (
    <FlatList
      data={members}
      keyExtractor={(m) => String(m.id)}
      numColumns={2}
      columnWrapperStyle={{ gap: 12, paddingHorizontal: 16 }}
      contentContainerStyle={{ gap: 12, paddingBottom: 16 }}
      ListHeaderComponent={header}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.6}
      onScroll={onScroll ? (e) => onScroll(e.nativeEvent.contentOffset.y) : undefined}
      scrollEventThrottle={32}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F5C453" colors={['#A855F7']} />}
      renderItem={({ item }) => (
        <MemberCard member={item} online={presence[item.id]} onPress={() => router.push({ pathname: '/member/[id]', params: { id: String(item.id) } })} />
      )}
      ListEmptyComponent={
        loading ? null : error ? (
          <Empty dark={dark} icon="cloud-offline-outline" title={error} subtitle="Tarik ke bawah untuk mencoba lagi" />
        ) : (
          <Empty dark={dark} icon="people-outline" title={emptyText} />
        )
      }
      ListFooterComponent={
        loading ? (
          <View style={{ paddingVertical: 20 }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : null
      }
    />
  );
}

const s = StyleSheet.create({
  card: { flex: 1, aspectRatio: 0.78, borderRadius: radius.lg, backgroundColor: '#2A0F57', shadowColor: '#A855F7', shadowOpacity: 0.5, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  photo: { position: 'absolute', left: 2.5, right: 2.5, top: 2.5, bottom: 2.5, borderRadius: radius.lg - 2, overflow: 'hidden', backgroundColor: colors.surfaceAlt },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '50%' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 12, gap: 6 },
  statusDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: '#fff' },
  online: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(16,185,129,0.85)',
    paddingHorizontal: 8,
    height: 24,
    borderRadius: radius.pill,
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#fff' },
  onlineText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  country: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 8,
    height: 24,
    borderRadius: radius.pill,
    maxWidth: '62%',
  },
  countryText: { color: '#fff', fontSize: 11, fontWeight: '700', flexShrink: 1 },
  bottom: { position: 'absolute', left: 12, right: 10, bottom: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  msgBtn: { borderWidth: 1.5, borderColor: '#F5C453', width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { color: '#fff', fontSize: 14, fontWeight: '600' },
  age: { fontSize: 12, fontWeight: '500', color: 'rgba(255,255,255,0.85)' },
});
