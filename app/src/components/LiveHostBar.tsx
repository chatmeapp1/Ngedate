import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HostLevelBadge } from '@/components/Badges';
import { RawText, Text } from '@/components/I18nText';
import { SafetyMenu } from '@/components/SafetyMenu';
import { Avatar } from '@/components/ui';
import { FramedAvatar } from '@/components/FramedAvatar';
import { Verified } from '@/components/Verified';
import { api, errorMessage } from '@/lib/api';
import { countryName, flag } from '@/lib/countries';
import { compact } from '@/lib/format';
import { openChat } from '@/lib/openChat';
import { gradients } from '@/lib/theme';
import type { HostProfile } from '@/lib/types';

/**
 * Pil host di layar penonton: avatar + nama + judul, dengan tombol "+" bulat kecil untuk mengikuti.
 * Ketuk pil untuk membuka profil mini host (ikuti, pesan, lapor/blokir lewat ⋯).
 */
export function LiveHostBar({ host, title }: { host?: { id: number; displayName: string; avatarUrl: string | null; checkinFrame?: number; mystery?: boolean }; title?: string }) {
  const insets = useSafeAreaInsets();
  const [p, setP] = useState<HostProfile | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Host Misteri: profil host tidak dimuat / dibuka sampai misteri terbuka
  const hidden = !!host?.mystery;
  const hostId = hidden ? undefined : host?.id;
  const load = useCallback(() => {
    if (!hostId) return;
    api
      .get<HostProfile>(`/api/hosts/${hostId}`)
      .then(setP)
      .catch(() => {});
  }, [hostId]);
  useEffect(load, [load]);

  const follow = async () => {
    if (!p || busy || p.isFollowing) return;
    setBusy(true);
    setP({ ...p, isFollowing: true, followers: p.followers + 1 }); // tampil dulu, lalu cocokkan dengan server
    try {
      const r = await api.post<{ followers: number; likes: number }>(`/api/users/${p.id}/follow`);
      setP((h) => (h ? { ...h, followers: r.followers, likes: r.likes } : h));
    } catch (e) {
      load();
      Alert.alert('Gagal', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const following = !!p?.isFollowing;

  return (
    <>
      <View style={s.pill}>
        <Pressable onPress={() => !hidden && setOpen(true)} style={s.hit}>
          {hidden ? (
            <View style={s.maskAvatar}>
              <Text style={{ fontSize: 18 }}>🎭</Text>
            </View>
          ) : (
            <FramedAvatar uri={host?.avatarUrl} name={host?.displayName} size={34} checkinFrame={host?.checkinFrame ?? 0} />
          )}
          <View style={{ maxWidth: 110 }}>
            <Text style={s.name} numberOfLines={1}>
              {host?.displayName ?? ''}
            </Text>
            <Text style={s.sub} numberOfLines={1}>
              {title || 'Live'}
            </Text>
          </View>
        </Pressable>
        {p && !hidden ? (
          <Pressable onPress={follow} disabled={following} hitSlop={6} style={{ marginLeft: 6 }}>
            {following ? (
              <View style={[s.plus, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                <Ionicons name="checkmark" size={14} color="#fff" />
              </View>
            ) : (
              <LinearGradient colors={gradients.brand} style={s.plus}>
                <Ionicons name="add" size={16} color="#fff" />
              </LinearGradient>
            )}
          </Pressable>
        ) : null}
      </View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1 }} onPress={() => setOpen(false)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + 18 }]}>
          <View style={s.handle} />
          {host ? (
            <View style={s.more}>
              <SafetyMenu userId={host.id} name={host.displayName} light onBlocked={() => router.back()} />
            </View>
          ) : null}
          {!p ? (
            <ActivityIndicator color="#fff" style={{ marginVertical: 50 }} />
          ) : (
            <View style={{ alignItems: 'center' }}>
              <View style={s.ring}>
                <Avatar uri={p.avatarUrl} name={p.displayName} size={64} />
              </View>
              <View style={s.nameRow}>
                <Text style={s.sheetName} numberOfLines={1}>
                  {p.displayName}
                  {p.age ? <Text style={s.age}>  {p.age}</Text> : null}
                </Text>
                {p.verified ? <Verified size={14} /> : null}
              </View>
              <Text style={s.id}>ID:{p.id}</Text>
              <View style={s.badges}>
                {p.level != null ? <HostLevelBadge level={p.level} size={16} style={{ alignSelf: 'center' }} /> : null}
                {p.countryCode ? (
                  <View style={s.chip}>
                    <Text style={{ fontSize: 11 }}>{flag(p.countryCode)}</Text>
                    <Text style={s.chipText}>{countryName(p.countryCode)}</Text>
                  </View>
                ) : null}
              </View>
              {p.bio ? (
                <RawText style={s.bio} numberOfLines={3}>
                  {p.bio}
                </RawText>
              ) : null}

              <View style={s.stats}>
                <Stat value={compact(p.followers)} label="Pengikut" />
                <View style={s.div} />
                <Stat value={compact(p.following)} label="Mengikuti" />
                <View style={s.div} />
                <Stat value={compact(p.likes)} label="Disukai" />
              </View>

              <View style={s.actions}>
                <Pressable onPress={follow} disabled={following} style={{ flex: 1 }}>
                  {following ? (
                    <View style={[s.btn, { backgroundColor: 'rgba(255,255,255,0.14)' }]}>
                      <Ionicons name="checkmark" size={15} color="#fff" />
                      <Text style={s.btnText}>Diikuti</Text>
                    </View>
                  ) : (
                    <LinearGradient colors={gradients.brand} style={s.btn}>
                      <Ionicons name="add" size={16} color="#fff" />
                      <Text style={s.btnText}>Ikuti</Text>
                    </LinearGradient>
                  )}
                </Pressable>
                <Pressable
                  onPress={() => {
                    setOpen(false);
                    openChat(p.id);
                  }}
                  style={[s.btn, { flex: 1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' }]}
                >
                  <Ionicons name="chatbubble-ellipses-outline" size={15} color="#fff" />
                  <Text style={s.btnText}>Pesan</Text>
                </Pressable>
              </View>
              <Pressable
                onPress={() => {
                  setOpen(false);
                  router.push({ pathname: '/host/[id]', params: { id: String(p.id) } });
                }}
                hitSlop={8}
                style={{ marginTop: 12 }}
              >
                <Text style={s.link}>Lihat profil lengkap</Text>
              </Pressable>
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 3 }}>
      <Text style={s.statNum}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 24, padding: 4, paddingRight: 6 },
  maskAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#3B0A6E', alignItems: 'center', justifyContent: 'center' },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: '#fff', fontWeight: '500', fontSize: 12 },
  sub: { color: 'rgba(255,255,255,0.8)', fontSize: 10, fontWeight: '400' },
  plus: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  sheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 8 },
  handle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)' },
  more: { position: 'absolute', right: 14, top: 14, zIndex: 5 },
  ring: { marginTop: 22, borderRadius: 40, borderWidth: 2, borderColor: '#fff', padding: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 10 },
  sheetName: { color: '#fff', fontSize: 15, fontWeight: '500', maxWidth: 240 },
  age: { color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: '400' },
  id: { color: 'rgba(255,255,255,0.55)', fontSize: 11, fontWeight: '400', marginTop: 2 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, flexWrap: 'wrap', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.1)', paddingHorizontal: 8, height: 20, borderRadius: 10 },
  chipText: { color: 'rgba(255,255,255,0.85)', fontSize: 10.5, fontWeight: '400' },
  bio: { color: 'rgba(255,255,255,0.75)', fontSize: 12, lineHeight: 17, fontWeight: '400', textAlign: 'center', marginTop: 12 },
  stats: { flexDirection: 'row', alignItems: 'center', width: '100%', marginTop: 16, paddingVertical: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.07)' },
  div: { width: 1, height: 26, backgroundColor: 'rgba(255,255,255,0.15)' },
  statNum: { color: '#fff', fontSize: 14, fontWeight: '400' },
  statLabel: { color: 'rgba(255,255,255,0.55)', fontSize: 10, fontWeight: '400' },
  actions: { flexDirection: 'row', gap: 10, width: '100%', marginTop: 16 },
  btn: { height: 40, borderRadius: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  btnText: { color: '#fff', fontSize: 13, fontWeight: '500' },
  link: { color: '#C4B5FD', fontSize: 12, fontWeight: '400' },
});
