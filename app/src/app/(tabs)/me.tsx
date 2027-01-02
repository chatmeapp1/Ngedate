import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HostLevelBadge, LevelBadge, VipBadge } from '@/components/Badges';
import { FramedAvatar } from '@/components/FramedAvatar';
import { Avatar, Coin, Diamond } from '@/components/ui';
import { Verified } from '@/components/Verified';
import { versionLabel } from '@/components/UpdateWatcher';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { useAuth } from '@/context/auth';
import { api } from '@/lib/api';
import { countryName, flag } from '@/lib/countries';
import { number } from '@/lib/format';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';
import { radius } from '@/lib/theme';

function Item({ icon, label, onPress, danger }: { icon: ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; danger?: boolean }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.item, pressed && { backgroundColor: 'rgba(90,35,160,0.55)' }]}>
      <Ionicons name={icon} size={22} color={danger ? colors.danger : '#F5C453'} />
      <Text style={[s.itemText, danger && { color: colors.danger }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={18} color={colors.textDim} />
    </Pressable>
  );
}

// Profil akun host: identitas + kartu "Pendapatan saya" (penghasilan hari ini, saldo diamond, level)
function HostHeader({ top }: { top: number }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { user } = useAuth();
  if (!user) return null;
  const m = user.membership;
  const copy = () => {
    Clipboard.setStringAsync(String(user.id))
      .then(() => Alert.alert('ID disalin', `ID ${user.id} sudah disalin.`))
      .catch(() => {});
  };
  return (
    <View style={{ paddingTop: top + 20, paddingHorizontal: 16, paddingBottom: 8 }}>
      <Pressable style={s.profile} onPress={() => router.push('/edit-profile')}>
        <Avatar uri={user.avatarUrl} name={user.displayName} size={78} />
        <View style={{ flex: 1, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[s.name, { flexShrink: 1 }]} numberOfLines={1}>
              {user.displayName}
            </Text>
            {user.verified ? <Verified size={20} /> : null}
            {m ? <HostLevelBadge level={m.level} size={16} style={{ alignSelf: 'center' }} /> : null}
          </View>
          <Pressable onPress={copy} hitSlop={8} style={s.idRow}>
            <Text style={s.idPlain}>ID: {user.id}</Text>
            <Ionicons name="copy-outline" size={16} color={colors.textDim} />
          </Pressable>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <View style={s.hostBadge}>
              <Ionicons name="star" size={12} color="#fff" />
              <Text style={s.hostBadgeText}>Host</Text>
            </View>
            {user.verified ? (
              <View style={s.verifiedChip}>
                <Ionicons name="checkmark-circle" size={13} color="#1D9BF0" />
                <Text style={s.verifiedText}>Terverifikasi</Text>
              </View>
            ) : user.gender === 'male' ? (
              user.hostStatus !== 'approved' ? (
                <View style={s.unverifiedChip}>
                  <Ionicons name="hourglass-outline" size={13} color="#B45309" />
                  <Text style={s.unverifiedText}>Menunggu persetujuan admin</Text>
                </View>
              ) : null
            ) : (
              <Pressable style={s.unverifiedChip} onPress={() => router.push('/verification')}>
                <Ionicons name="scan-outline" size={13} color="#B45309" />
                <Text style={s.unverifiedText}>{user.verificationStatus === 'pending' ? 'Sedang ditinjau' : 'Verifikasi wajah'}</Text>
              </Pressable>
            )}
          </View>
        </View>
        <Ionicons name="arrow-forward" size={22} color={colors.text} />
      </Pressable>

      {/* Pendapatan saya */}
      <LinearGradient colors={['#7C3AED', '#C026D3', '#F59E5B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.earnWrap}>
        <Pressable style={s.earnHead} onPress={() => router.push('/level')}>
          <Text style={{ fontSize: 16 }}>📈</Text>
          <Text style={s.earnTitle}>Pendapatan saya</Text>
          {m ? (
            <View style={s.earnPill}>
              <Text style={s.earnPillText}>Level {m.level}</Text>
            </View>
          ) : null}
          <Ionicons name="arrow-forward" size={16} color="#fff" />
        </Pressable>
        <View style={s.earnBody}>
          <Pressable style={s.earnCard} onPress={() => router.push('/wallet')}>
            <View style={s.earnCardHead}>
              <Text style={s.earnCardTitle}>Data hari ini</Text>
              <Text style={s.earnMore}>Lebih ›</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 }}>
              <Text style={s.earnValue}>{number(m?.earnedToday ?? 0)}</Text>
              <Diamond size={18} />
            </View>
            <Text style={s.earnSub}>Penghasilan hari ini [WIB]</Text>
            {m ? (
              <Text style={s.earnSub7}>
                7 hari: {number(m.topupTotal)} <Diamond size={14} /> ·{' '}
                {m.nextLevelAt === null ? 'level tertinggi' : `${number(Math.max(0, m.nextLevelAt - m.topupTotal))} lagi ke Lv ${m.level + 1}`}
              </Text>
            ) : null}
          </Pressable>
          <Pressable style={s.earnBalance} onPress={() => router.push('/wallet')}>
            <Diamond size={22} />
            <Text style={s.earnBalanceValue}>{number(user.diamonds ?? 0)}</Text>
            <Text style={s.earnBalanceLabel}>Saldo diamond</Text>
            <View style={{ flex: 1 }} />
            <Ionicons name="arrow-forward" size={18} color="#fff" />
          </Pressable>
        </View>
      </LinearGradient>

      {/* Koin: host juga bisa top up dan mengirim gift saat menonton live host lain */}
      <Pressable onPress={() => router.push('/topup')} style={{ marginTop: 10 }}>
        <LinearGradient colors={['#FFE9A8', '#FFC55C']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hostCoin}>
          <Coin size={20} />
          <Text style={s.hostCoinValue}>{number(user.coins ?? 0)}</Text>
          <Text style={s.hostCoinLabel}>Koin</Text>
          <View style={{ flex: 1 }} />
          <Text style={s.hostCoinAction}>Top up ›</Text>
        </LinearGradient>
      </Pressable>
    </View>
  );
}

export default function Me() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user, refreshMe } = useAuth();
  // Menu Gaji pokok hanya muncul untuk host yang ditambahkan admin ke program
  const [salaryOn, setSalaryOn] = useState(false);
  const isHostRole = user?.role === 'host';
  useFocusEffect(
    useCallback(() => {
      refreshMe();
      if (isHostRole) {
        api
          .get<{ enrolled: boolean }>('/api/salary')
          .then((r) => setSalaryOn(r.enrolled))
          .catch(() => {});
      }
    }, [refreshMe, isHostRole])
  );
  if (!user) return null;
  const isHost = user.role === 'host';
  const m = user.membership;

  return (
    <View style={{ flex: 1, backgroundColor: '#140B2A' }}>
    <Image source={require('../../../assets/home/bg.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" pointerEvents="none" />
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 32 }}>
      <DarkStatus />
      {isHost ? <HostHeader top={insets.top} /> : null}
      {isHost ? null : (
      <View style={{ paddingTop: insets.top + 20, paddingHorizontal: 16, paddingBottom: 8 }}>
        <View style={s.profile}>
          <FramedAvatar uri={user.avatarUrl} name={user.displayName} size={54} vip={m?.vip ?? 0} checkinFrame={m?.checkinFrame ?? 0} worn={m?.frameWorn} />
          <View style={{ flex: 1, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[s.name, { flexShrink: 1 }]} numberOfLines={1}>
                {user.displayName}
              </Text>
              {user.verified ? <Verified size={20} /> : null}
              {m ? (isHost ? <HostLevelBadge level={m.level} size={16} style={{ alignSelf: 'center' }} /> : <LevelBadge level={m.level} size={15} style={{ alignSelf: 'center' }} />) : null}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <View style={s.idChip}>
                <Text style={s.idLabel}>ID</Text>
                <Text style={s.idValue}>{user.id}</Text>
              </View>
              <Text style={s.meta}>
                {flag(user.countryCode)} {countryName(user.countryCode)}
              </Text>
              {!isHost && m && m.vip > 0 ? <VipBadge vip={m.vip} size={17} /> : null}
            </View>
            {isHost ? (
              <View style={s.hostBadge}>
                <Ionicons name="star" size={12} color="#fff" />
                <Text style={s.hostBadgeText}>Host</Text>
              </View>
            ) : null}
          </View>
        </View>

        {m ? (
          <Pressable onPress={() => router.push('/level')} style={{ marginTop: 14 }}>
            <LinearGradient colors={['#5B1FA8', '#2E0F5E']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.levelCard}>
              <View style={{ flex: 1, gap: 8 }}>
                <Text style={s.levelTitle}>Lv {m.level}</Text>
                <Text style={s.levelSub}>
                  {m.nextLevelAt === null
                    ? 'Tingkat tertinggi 👑'
                    : isHost
                      ? <>Dapatkan {number(m.nextLevelAt - m.topupTotal)} <Diamond size={13} /> lagi (7 hari terakhir) untuk Lv {m.level + 1}</>
                      : `Top up ${number(m.nextLevelAt - m.topupTotal)} koin lagi untuk Lv ${m.level + 1}`}
                </Text>
                <View style={s.track}>
                  <View style={[s.fill, { width: `${Math.max(3, Math.round(m.levelProgress * 100))}%` }]} />
                </View>
              </View>
              {isHost ? <HostLevelBadge level={m.level} size={20} /> : <LevelBadge level={m.level} size={18} />}
              <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.7)" />
            </LinearGradient>
          </Pressable>
        ) : null}

        <View style={s.balances}>
          {!isHost ? (
            <Pressable style={{ flex: 1 }} onPress={() => router.push('/topup')}>
              <LinearGradient colors={['#FFE9A8', '#FFC55C']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.balance}>
                <View style={s.balanceHead}>
                  <Text style={[s.balanceTitle, { color: '#78350F' }]}>Koin</Text>
                  <Text style={[s.balanceAction, { color: '#78350F' }]}>Top up ›</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Coin size={16} />
                  <Text style={s.balanceValue}>{number(user.coins ?? 0)}</Text>
                </View>
              </LinearGradient>
            </Pressable>
          ) : null}
          {!isHost ? (
            <Pressable style={{ flex: 1 }} onPress={() => router.push('/vip')}>
              <LinearGradient colors={['#E9D5FF', '#B98BFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.balance}>
                <View style={s.balanceHead}>
                  <Text style={[s.balanceTitle, { color: '#4C1D95' }]}>VIP</Text>
                  <Text style={[s.balanceAction, { color: '#4C1D95' }]}>{m && m.vip > 0 ? 'Lihat ›' : 'Beli ›'}</Text>
                </View>
                <Text style={[s.vipState, { color: '#3B0A6E' }]}>
                  {m && m.vip > 0 ? `VIP ${m.vip} · ${m.freeCardsLeft} kartu gratis` : 'Terkunci'}
                </Text>
              </LinearGradient>
            </Pressable>
          ) : (
            <Pressable style={{ flex: 1 }} onPress={() => router.push('/wallet')}>
              <LinearGradient colors={['#CFE8FF', '#9CCBFF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.balance}>
                <View style={s.balanceHead}>
                  <Text style={[s.balanceTitle, { color: '#1E40AF' }]}>Diamond</Text>
                  <Text style={[s.balanceAction, { color: '#1E40AF' }]}>Dompet ›</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Diamond size={18} />
                  <Text style={s.balanceValue}>{number(user.diamonds ?? 0)}</Text>
                </View>
              </LinearGradient>
            </Pressable>
          )}
        </View>
      </View>
      )}

      <View style={s.group}>
        <Item icon="person-circle-outline" label="Edit profil" onPress={() => router.push('/edit-profile')} />
        {isHost ? <Item icon="calendar-outline" label="Tugas harian" onPress={() => router.push('/tasks')} /> : null}
        <Item icon="heart-outline" label="Mengikuti" onPress={() => router.push('/following')} />
        {!isHost ? <Item icon="bag-handle-outline" label="Ransel saya" onPress={() => router.push('/backpack')} /> : null}
        {!isHost ? <Item icon="people-outline" label="Undang teman" onPress={() => router.push('/invite')} /> : null}
        {!isHost ? <Item icon="gift-outline" label="Imbalan tugas" onPress={() => router.push('/reward-tasks')} /> : null}
        {!isHost && user?.isSeller ? <Item icon="swap-horizontal-outline" label="TF Coin" onPress={() => router.push('/seller')} /> : null}
        <Item icon="receipt-outline" label="Detail penagihan" onPress={() => router.push('/billing')} />
        {isHost ? (
          <>
            <Item icon="eye-outline" label="Lihat profil saya" onPress={() => router.push({ pathname: '/host/[id]', params: { id: String(user.id) } })} />
            <Item icon="videocam-outline" label="Mulai live" onPress={() => router.push('/live/host')} />
            <Item icon="time-outline" label="Riwayat siaran" onPress={() => router.push('/live-history')} />
            <Item icon="stats-chart-outline" label="Pendapatan" onPress={() => router.push('/earnings')} />
            {salaryOn ? <Item icon="wallet-outline" label="Gaji pokok" onPress={() => router.push('/salary')} /> : null}
            <Item icon="options-outline" label="Pengaturan host (tarif & WhatsApp)" onPress={() => router.push('/host-settings')} />
            {!user.verified && user.gender !== 'male' ? (
              <Item
                icon="scan-outline"
                label={user.verificationStatus === 'pending' ? 'Verifikasi wajah (sedang ditinjau)' : 'Verifikasi wajah'}
                onPress={() => router.push('/verification')}
              />
            ) : null}
          </>
        ) : null}
      </View>

      <View style={s.group}>
        {isHost ? <Item icon="document-text-outline" label="Kebijakan host" onPress={() => router.push('/host-policy')} /> : null}
        <Item icon="chatbubble-ellipses-outline" label="Umpan balik" onPress={() => router.push('/feedback')} />
        <Item icon="settings-outline" label="Pengaturan sistem" onPress={() => router.push('/settings')} />
      </View>
      <Text style={s.version}>{versionLabel(Constants.expoConfig?.version)}</Text>
    </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { color: colors.textSub, fontSize: 13 },
  hostBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: '#7B2FF7', borderWidth: 1, borderColor: '#F5C453', paddingHorizontal: 8, height: 22, borderRadius: radius.pill },
  hostBadgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  idPlain: { color: colors.textSub, fontSize: 15, fontWeight: '600' },
  verifiedChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#E6F4FF', paddingHorizontal: 8, height: 22, borderRadius: radius.pill },
  verifiedText: { color: '#1D6FB8', fontSize: 11, fontWeight: '800' },
  unverifiedChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#FEF3C7', paddingHorizontal: 8, height: 22, borderRadius: radius.pill },
  unverifiedText: { color: '#B45309', fontSize: 11, fontWeight: '800' },
  earnWrap: { marginTop: 14, borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.7)', borderRadius: radius.md, paddingTop: 2, overflow: 'hidden' },
  earnHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, height: 38 },
  earnTitle: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '600' },
  earnPill: { backgroundColor: 'rgba(255,255,255,0.22)', paddingHorizontal: 10, height: 22, borderRadius: radius.pill, justifyContent: 'center' },
  earnPillText: { color: '#fff', fontWeight: '500', fontSize: 11 },
  earnBody: { backgroundColor: 'rgba(20,11,42,0.30)', borderRadius: radius.md, padding: 8, gap: 4 },
  earnCard: { backgroundColor: 'rgba(20,11,42,0.78)', borderRadius: radius.sm + 2, paddingHorizontal: 12, paddingVertical: 10 },
  earnCardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  earnCardTitle: { color: '#fff', fontSize: 13, fontWeight: '600' },
  earnMore: { color: '#CFC3F0', fontSize: 12, fontWeight: '500' },
  earnValue: { color: '#fff', fontSize: 21, fontWeight: '600' },
  earnSub: { color: '#B9ACE0', fontSize: 11, marginTop: 1 },
  earnSub7: { color: '#CFC3F0', fontSize: 11, marginTop: 5 },
  earnBalance: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 6, height: 36 },
  earnBalanceValue: { color: '#fff', fontSize: 19, fontWeight: '600' },
  earnBalanceLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontWeight: '500', marginTop: 3 },
  idChip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(255,255,255,0.8)', paddingHorizontal: 8, height: 24, borderRadius: radius.pill },
  idLabel: { color: '#F59E5B', fontWeight: '900', fontSize: 12 },
  idValue: { color: '#6E6280', fontWeight: '700', fontSize: 13 },
  levelCard: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.7)', borderRadius: radius.md + 2, paddingHorizontal: 14, paddingVertical: 11 },
  levelTitle: { color: '#FFE3A8', fontSize: 15, fontWeight: '500' },
  levelSub: { color: 'rgba(255,255,255,0.85)', fontSize: 11, fontWeight: '400' },
  track: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2, backgroundColor: '#FFD98A' },
  balances: { flexDirection: 'row', gap: 10, marginTop: 10 },
  hostCoin: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.8)', borderRadius: radius.md + 2, paddingHorizontal: 14, height: 50 },
  hostCoinValue: { fontSize: 16, fontWeight: '500', color: '#1F1233' },
  hostCoinLabel: { fontSize: 12, color: '#78350F' },
  hostCoinAction: { fontSize: 12, fontWeight: '500', color: '#78350F' },
  balance: { borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.8)', borderRadius: radius.md + 2, paddingHorizontal: 12, paddingVertical: 10, gap: 8, minHeight: 66, justifyContent: 'space-between' },
  balanceHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  balanceTitle: { fontSize: 13, fontWeight: '600' },
  balanceAction: { color: colors.textDim, fontSize: 11, fontWeight: '400' },
  balanceValue: { fontSize: 16, fontWeight: '500', color: '#1F1233' },
  vipState: { fontSize: 12, fontWeight: '500' },
  group: { backgroundColor: 'rgba(40,12,80,0.6)', borderWidth: 1, borderColor: 'rgba(245,196,83,0.35)', marginHorizontal: 16, marginTop: 16, borderRadius: radius.md, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 56 },
  itemText: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '600' },
  version: { textAlign: 'center', color: colors.textDim, fontSize: 12, marginTop: 20 },
});
