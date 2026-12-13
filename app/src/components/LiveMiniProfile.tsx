import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Diamond } from '@/components/ui';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LevelBadge, VipBadge } from '@/components/Badges';
import { FramedAvatar } from '@/components/FramedAvatar';
import { RawText, Text } from '@/components/I18nText';
import { Verified } from '@/components/Verified';
import { api, errorMessage } from '@/lib/api';
import { emitBlockChange } from '@/lib/blockEvents';
import { ReportSheet } from '@/components/SafetyMenu';
import { countryName, flag } from '@/lib/countries';
import { compact } from '@/lib/format';

interface Mini {
  id: number;
  displayName: string;
  avatarUrl: string | null;
  verified: boolean;
  level: number;
  vip: number;
  checkinFrame: number;
  frameChoice: 'vip' | 'checkin' | null;
  countryCode: string | null;
  age: number | null;
  bio: string | null;
  followers: number;
  following: number;
  contribution: number;
  unit: 'coin' | 'diamond';
  bot?: boolean;
}

/**
 * Profil mini penonton live (bottom sheet): avatar berbingkai, nama, ID, lencana level + VIP, negara, umur, bio,
 * pengikut, dan kontribusi gift di siaran ini. Host bisa lanjut ke profil lengkap.
 */
export function LiveMiniProfile({ liveId, userId, onClose, canOpenFull }: { liveId: number; userId: number | null; onClose: () => void; canOpenFull?: boolean }) {
  const insets = useSafeAreaInsets();
  const [d, setD] = useState<Mini | null>(null);
  const [failed, setFailed] = useState(false);
  const [menu, setMenu] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setD(null);
    setFailed(false);
    setBlocked(false);
    setMenu(false);
    if (userId == null) return;
    let alive = true;
    api
      .get<Mini>(`/api/live/${liveId}/viewers/${userId}`)
      .then((r) => alive && setD(r))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [liveId, userId]);

  // Host: blokir penonton (langsung dikeluarkan dan tidak bisa masuk lagi) / buka blokir
  const doBlock = async () => {
    if (!d || busy) return;
    setBusy(true);
    try {
      await api.post(`/api/live/${liveId}/block`, { userId: d.id });
      setBlocked(true);
      emitBlockChange();
      Alert.alert(`${d.displayName} diblokir`, 'Penonton ini sudah dikeluarkan dan tidak bisa masuk ke live kamu lagi. Buka blokir kapan saja dari menu ⋯ ini atau Pengaturan > Daftar hitam.');
    } catch (e) {
      Alert.alert('Gagal memblokir', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const confirmBlock = () => {
    if (!d) return;
    setMenu(false);
    Alert.alert(`Blokir ${d.displayName}?`, 'Penonton ini langsung dikeluarkan dari room dan tidak bisa masuk ke live atau mengirim pesan ke kamu sampai blokir dibuka.', [
      { text: 'Batal', style: 'cancel' },
      { text: 'Blokir', style: 'destructive', onPress: doBlock },
    ]);
  };
  const unblock = async () => {
    if (!d || busy) return;
    setMenu(false);
    setBusy(true);
    try {
      await api.del(`/api/blocks/${d.id}`);
      setBlocked(false);
      emitBlockChange();
      Alert.alert('Blokir dibuka', `${d.displayName} bisa masuk ke live kamu lagi.`);
    } catch (e) {
      Alert.alert('Gagal membuka blokir', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const canModerate = !!canOpenFull && !!d && !d.bot;

  return (
    <Modal visible={userId != null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1 }} onPress={onClose} />
      <View style={[s.sheet, { paddingBottom: insets.bottom + 18 }]}>
        <View style={s.handle} />
        {canModerate ? (
          <Pressable onPress={() => setMenu(true)} hitSlop={12} style={s.more}>
            <Ionicons name="ellipsis-vertical" size={20} color="rgba(255,255,255,0.85)" />
          </Pressable>
        ) : null}
        {failed ? (
          <Text style={s.muted}>Penonton sudah tidak berada di room ini.</Text>
        ) : !d ? (
          <ActivityIndicator color="#fff" style={{ marginVertical: 50 }} />
        ) : (
          <View style={{ alignItems: 'center' }}>
            <View style={{ marginTop: 22, marginBottom: 22 }}>
              <FramedAvatar uri={d.avatarUrl} name={d.displayName} size={64} vip={d.vip} checkinFrame={d.checkinFrame} worn={d.frameChoice} />
            </View>
            <View style={s.nameRow}>
              <Text style={s.name} numberOfLines={1}>
                {d.displayName}
                {d.age ? <Text style={s.age}>  {d.age}</Text> : null}
              </Text>
              {d.verified ? <Verified size={14} /> : null}
            </View>
            <Text style={s.id}>ID:{d.id}</Text>
            <View style={s.badges}>
              <LevelBadge level={d.level} size={14} style={{ alignSelf: 'center' }} />
              {d.vip ? <VipBadge vip={d.vip} size={16.5} /> : null}
              {d.countryCode ? (
                <View style={s.chip}>
                  <Text style={{ fontSize: 11 }}>{flag(d.countryCode)}</Text>
                  <Text style={s.chipText}>{countryName(d.countryCode)}</Text>
                </View>
              ) : null}
            </View>

            {d.bio ? (
              <RawText style={s.bio} numberOfLines={3}>
                {d.bio}
              </RawText>
            ) : null}

            <View style={s.stats}>
              <Stat value={compact(d.followers)} label="Pengikut" />
              <View style={s.div} />
              <Stat value={compact(d.following)} label="Mengikuti" />
              <View style={s.div} />
              <Stat value={<>{compact(d.contribution)} {d.unit === 'diamond' ? <Diamond size={14} /> : 'koin'}</>} label="Kontribusi di live ini" gold />
            </View>

            {blocked ? (
              <View style={s.blockedTag}>
                <Ionicons name="ban-outline" size={13} color="#FCA5A5" />
                <Text style={s.blockedText}>Diblokir dari live kamu</Text>
              </View>
            ) : null}

            {canOpenFull && !d.bot ? (
              <Pressable
                onPress={() => {
                  onClose();
                  router.push({ pathname: '/member/[id]', params: { id: String(d.id) } });
                }}
                style={s.btn}
              >
                <Ionicons name="person-circle-outline" size={16} color="#fff" />
                <Text style={s.btnText}>Lihat profil lengkap</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>

      <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)} statusBarTranslucent>
        <Pressable style={s.menuBack} onPress={() => setMenu(false)}>
          <View style={s.menu}>
            <Text style={s.menuTitle} numberOfLines={1}>
              {d?.displayName}
            </Text>
            <Pressable
              style={s.menuItem}
              onPress={() => {
                setMenu(false);
                setReporting(true);
              }}
            >
              <Ionicons name="flag-outline" size={20} color="#fff" />
              <Text style={s.menuText}>Laporkan</Text>
            </Pressable>
            {blocked ? (
              <Pressable style={s.menuItem} onPress={unblock}>
                <Ionicons name="lock-open-outline" size={20} color="#fff" />
                <Text style={s.menuText}>Buka blokir</Text>
              </Pressable>
            ) : (
              <Pressable style={s.menuItem} onPress={confirmBlock}>
                <Ionicons name="ban-outline" size={20} color="#F87171" />
                <Text style={[s.menuText, { color: '#F87171' }]}>Blokir</Text>
              </Pressable>
            )}
            <Pressable style={[s.menuItem, { justifyContent: 'center' }]} onPress={() => setMenu(false)}>
              <Text style={[s.menuText, { color: 'rgba(255,255,255,0.6)' }]}>Batal</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {d ? <ReportSheet visible={reporting} onClose={() => setReporting(false)} userId={d.id} name={d.displayName} onBlockAlso={blocked ? () => {} : confirmBlock} /> : null}
    </Modal>
  );
}

function Stat({ value, label, gold }: { value: ReactNode; label: string; gold?: boolean }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 3 }}>
      <Text style={[s.statNum, gold && { color: '#FDE047' }]}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  sheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 8 },
  handle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)' },
  muted: { color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: '400', textAlign: 'center', marginVertical: 40 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  name: { color: '#fff', fontSize: 15, fontWeight: '500', maxWidth: 240 },
  age: { color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: '400' },
  id: { color: 'rgba(255,255,255,0.55)', fontSize: 11, fontWeight: '400', marginTop: 2 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, flexWrap: 'wrap', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.1)', paddingHorizontal: 8, height: 20, borderRadius: 10 },
  chipText: { color: 'rgba(255,255,255,0.85)', fontSize: 10.5, fontWeight: '400' },
  bio: { color: 'rgba(255,255,255,0.75)', fontSize: 12, lineHeight: 17, fontWeight: '400', textAlign: 'center', marginTop: 12 },
  stats: { flexDirection: 'row', alignItems: 'center', width: '100%', marginTop: 16, paddingVertical: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.07)' },
  div: { width: 1, height: 26, backgroundColor: 'rgba(255,255,255,0.15)' },
  statNum: { color: '#fff', fontSize: 14, fontWeight: '400' },
  statLabel: { color: 'rgba(255,255,255,0.55)', fontSize: 10, fontWeight: '400', textAlign: 'center' },
  btn: { marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#8B5CF6', borderRadius: 22, height: 42, paddingHorizontal: 24 },
  btnText: { color: '#fff', fontSize: 13, fontWeight: '500' },
  more: { position: 'absolute', top: 14, right: 14, zIndex: 2, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
  blockedTag: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 12, paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: 'rgba(248,113,113,0.15)' },
  blockedText: { color: '#FCA5A5', fontSize: 11, fontWeight: '500' },
  menuBack: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 32 },
  menu: { backgroundColor: '#241A3D', borderRadius: 20, paddingVertical: 6, overflow: 'hidden' },
  menuTitle: { textAlign: 'center', color: 'rgba(255,255,255,0.6)', fontSize: 12, fontWeight: '500', paddingVertical: 10, paddingHorizontal: 16 },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 22, height: 50 },
  menuText: { color: '#fff', fontSize: 14, fontWeight: '500' },
});
