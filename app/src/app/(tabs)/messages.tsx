import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, Empty, Loading } from '@/components/ui';
import { Verified } from '@/components/Verified';
import { useAuth } from '@/context/auth';
import { api, errorMessage } from '@/lib/api';
import { onBlockChange } from '@/lib/blockEvents';
import { countryName, flag } from '@/lib/countries';
import { openChatWithMember } from '@/lib/openChat';
import { useRealtime } from '@/context/realtime';
import { onRealtime, onRealtimeConnect } from '@/lib/realtime';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';
import { gradients, radius } from '@/lib/theme';
import type { Conversation, Host, Message, User } from '@/lib/types';

function time(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toTimeString().slice(0, 5);
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

// Barisan host yang sedang online (hanya untuk user): bulat dengan cincin gradien & titik hijau
function OnlineStrip({ hosts }: { hosts: Host[] }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  if (!hosts.length) return null;
  return (
    <View style={s.stripWrap}>
      <View style={s.stripHead}>
        <View style={s.liveDot} />
        <Text style={s.stripTitle}>Host online</Text>
        <Text style={s.stripCount}>{hosts.length}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
        {hosts.map((h) => (
          <Pressable
            key={h.id}
            style={s.stripItem}
            onPress={() => router.push({ pathname: '/host/[id]', params: { id: String(h.id) } })}
          >
            <LinearGradient colors={['#F5C453', '#A855F7', '#F5C453']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.ring}>
              <View style={s.ringInner}>
                <Avatar uri={h.avatarUrl} name={h.displayName} size={56} />
              </View>
            </LinearGradient>
            <View style={s.stripDot} />
            <Text style={s.stripName} numberOfLines={1}>
              {h.displayName}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

type Visitor = User & { views: number; viewedAt: string };

function agoText(iso: string) {
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  if (m < 1) return 'baru saja';
  if (m < 60) return `${Math.round(m)} mnt lalu`;
  if (m < 1440) return `${Math.round(m / 60)} jam lalu`;
  return `${Math.round(m / 1440)} hari lalu`;
}

export default function Messages() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { notifUnread } = useRealtime();
  const [online, setOnline] = useState<Host[]>([]);
  const isUser = user?.role === 'user';
  const isHost = user?.role === 'host';
  const [tab, setTab] = useState<'chats' | 'strangers'>('chats');
  const [visitors, setVisitors] = useState<Visitor[] | null>(null);

  const loadOnline = useCallback(() => {
    if (!isUser) return;
    api
      .get<Host[]>('/api/hosts?tab=online&page=1')
      .then((h) => setOnline(h.slice(0, 20)))
      .catch(() => {});
  }, [isUser]);

  // Status online berubah-ubah: segarkan tiap 30 detik selama layar terbuka
  useFocusEffect(
    useCallback(() => {
      loadOnline();
      const t = setInterval(loadOnline, 30_000);
      return () => clearInterval(t);
    }, [loadOnline])
  );
  // Host: orang asing = pengguna yang melihat profilnya tetapi belum pernah chat
  const loadVisitors = useCallback(async () => {
    if (!isHost) return;
    try {
      setVisitors(await api.get<Visitor[]>('/api/members/visitors'));
    } catch {
      setVisitors((v) => v ?? []);
    }
  }, [isHost]);
  useFocusEffect(
    useCallback(() => {
      if (tab === 'strangers') loadVisitors();
    }, [tab, loadVisitors])
  );

  const [list, setList] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await api.get<Conversation[]>('/api/conversations'));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
      setList((l) => l ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const clearRead = () =>
    Alert.alert('Hapus pesan yang sudah dibaca?', 'Obrolan yang sudah dibaca disembunyikan dari daftar. Obrolan yang belum dibaca atau masih ada pesan berbayar tertahan tidak dihapus. Pesan baru akan memunculkan obrolan lagi.', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Hapus',
        style: 'destructive',
        onPress: async () => {
          try {
            const r = await api.post<{ cleared: number }>('/api/conversations/clear-read');
            await load();
            Alert.alert('Selesai', r.cleared > 0 ? `${r.cleared} obrolan dihapus.` : 'Tidak ada obrolan yang bisa dihapus.');
          } catch (e) {
            Alert.alert('Gagal', errorMessage(e));
          }
        },
      },
    ]);

  useEffect(() => onBlockChange(() => load()), [load]);

  // Socket tersambung ulang (mis. kembali dari latar belakang): muat ulang daftar supaya tidak ada pesan yang terlewat
  useEffect(() => onRealtimeConnect(() => load()), [load]);

  // Pesan baru: perbarui percakapan itu & pindahkan ke paling atas
  useEffect(
    () =>
      onRealtime<{ conversation: Conversation; message: Message }>('message:new', (e) => {
        if (!e.conversation) return;
        setList((cur) => [e.conversation, ...(cur ?? []).filter((c) => c.id !== e.conversation.id)]);
      }),
    []
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#140B2A' }}>
      <Image source={require('../../../assets/home/bg.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" pointerEvents="none" />
      <DarkStatus />
      <View style={[s.hero, { paddingTop: insets.top + 12 }]}>
        <View style={s.titleRow}>
          <Text style={[s.title, { marginBottom: 0, flex: 1 }]}>Pesan</Text>
          {tab === 'chats' && list && list.length > 0 ? (
            <Pressable hitSlop={10} onPress={clearRead} style={s.trash}>
              <Ionicons name="trash-outline" size={22} color={colors.text} />
            </Pressable>
          ) : null}
        </View>
        <OnlineStrip hosts={online} />
      </View>
      {isHost ? (
        <View style={s.chips}>
          {(
            [
              ['chats', 'chatbubbles', 'Obrolan'],
              ['strangers', 'heart-circle', 'Orang asing'],
            ] as const
          ).map(([k, icon, label]) => (
            <Pressable key={k} onPress={() => setTab(k)} style={[s.chip, tab === k && s.chipOn]}>
              <Ionicons name={icon} size={18} color={tab === k ? '#4A2A00' : '#F5C453'} />
              <Text style={[s.chipText, tab === k && { color: '#4A2A00', fontWeight: '800' }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <View style={s.tabRow}>
          <Text style={s.tabOn}>Obrolan</Text>
          <View style={s.tabBar} />
        </View>
      )}
      {isHost && tab === 'strangers' ? (
        visitors === null ? (
          <Loading />
        ) : (
          <FlatList
            data={visitors}
            keyExtractor={(u) => String(u.id)}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={async () => {
                  setRefreshing(true);
                  await loadVisitors();
                  setRefreshing(false);
                }}
                colors={['#A855F7']} tintColor="#F5C453"
              />
            }
            ListEmptyComponent={<Empty dark={colors.dark} icon="eye-outline" title="Belum ada orang asing" subtitle="Pengguna yang melihat profilmu dan belum pernah chat akan muncul di sini" />}
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [s.row, pressed && { backgroundColor: 'rgba(90,35,160,0.55)' }]}
                onPress={() => router.push({ pathname: '/member/[id]', params: { id: String(item.id) } })}
              >
                <View>
                  <Avatar uri={item.avatarUrl} name={item.displayName} size={52} />
                  <View style={[s.statusDot, { backgroundColor: item.online ? colors.online : '#9CA3AF' }]} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text style={s.nameText} numberOfLines={1}>
                      {item.displayName}
                    </Text>
                    {item.verified ? <Verified size={13} /> : null}
                  </View>
                  <Text style={s.preview} numberOfLines={1}>
                    {item.countryCode ? `${flag(item.countryCode)} ${countryName(item.countryCode)} · ` : ''}melihat profilmu {agoText(item.viewedAt)}
                    {item.views > 1 ? ` · ${item.views}x` : ''}
                  </Text>
                </View>
                <Pressable onPress={() => openChatWithMember(item.id)} hitSlop={8} style={s.sapaBtn}>
                  <Ionicons name="chatbubble-ellipses" size={18} color="#fff" />
                </Pressable>
              </Pressable>
            )}
          />
        )
      ) : list === null ? (
        <Loading />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(c) => String(c.id)}
          ListHeaderComponent={
            <Pressable style={({ pressed }) => [s.row, pressed && { backgroundColor: 'rgba(90,35,160,0.55)' }]} onPress={() => router.push('/notifications')}>
              <LinearGradient colors={['#FFE08A', '#F5B83D']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.sysIcon}>
                <Ionicons name="notifications" size={24} color="#4A2A00" />
              </LinearGradient>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={s.nameText}>Notifikasi</Text>
                <Text style={s.preview} numberOfLines={1}>
                  {notifUnread > 0 ? `${notifUnread} pemberitahuan baru` : 'Top up, persetujuan foto, penarikan'}
                </Text>
              </View>
              {notifUnread > 0 ? (
                <View style={s.sysBadge}>
                  <Text style={s.sysBadgeText}>{notifUnread > 99 ? '99+' : notifUnread}</Text>
                </View>
              ) : null}
            </Pressable>
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                loadOnline();
                await load();
                setRefreshing(false);
              }}
              colors={['#A855F7']} tintColor="#F5C453"
            />
          }
          ListEmptyComponent={
            error ? (
              <Empty dark={colors.dark} icon="cloud-offline-outline" title={error} />
            ) : (
              <Empty dark
                icon="chatbubbles-outline"
                title="Belum ada pesan"
                subtitle={isUser ? 'Ketuk host online di atas atau cari dari Beranda' : 'Pesan dari pengguna akan muncul di sini'}
              />
            )
          }
          renderItem={({ item }) => (
            <Pressable
              style={({ pressed }) => [s.row, pressed && { backgroundColor: 'rgba(90,35,160,0.55)' }]}
              onPress={() => router.push({ pathname: '/chat/[id]', params: { id: String(item.id) } })}
            >
              <View>
                <Avatar uri={item.peer?.avatarUrl} name={item.peer?.displayName} size={52} />
                {item.peer?.online ? <View style={s.onlineDot} /> : null}
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <View style={s.line}>
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text style={s.nameText} numberOfLines={1}>
                      {item.peer?.displayName ?? 'Pengguna'}
                    </Text>
                    {item.peer?.verified ? <Verified size={14} /> : null}
                  </View>
                  <Text style={s.time}>{time(item.lastMessageAt)}</Text>
                </View>
                <View style={s.line}>
                  <Text style={[s.preview, item.unread > 0 && { color: colors.text, fontWeight: '700' }]} numberOfLines={1}>
                    {item.lastMessagePreview ?? ''}
                  </Text>
                  {item.unread > 0 ? (
                    <View style={s.badge}>
                      <Text style={s.badgeText}>{item.unread > 99 ? '99+' : item.unread}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  hero: { paddingBottom: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, paddingRight: 16 },
  trash: { padding: 6 },
  title: { fontSize: 22, fontWeight: '800', color: colors.text, letterSpacing: -0.3, paddingHorizontal: 16, marginBottom: 10 },
  stripWrap: { marginBottom: 6 },
  stripHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, marginBottom: 8 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.online },
  stripTitle: { fontSize: 13, fontWeight: '800', color: colors.textSub },
  stripCount: { fontSize: 12, fontWeight: '800', color: '#F5C453' },
  strip: { paddingHorizontal: 12, gap: 6 },
  stripItem: { width: 74, alignItems: 'center' },
  ring: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  ringInner: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#2A0F57', alignItems: 'center', justifyContent: 'center' },
  stripDot: {
    position: 'absolute',
    top: 48,
    right: 8,
    width: 15,
    height: 15,
    borderRadius: 8,
    backgroundColor: colors.online,
    borderWidth: 2.5,
    borderColor: '#2A0F57',
  },
  stripName: { marginTop: 5, fontSize: 12, fontWeight: '700', color: colors.text, maxWidth: 70 },
  sysIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  sysBadge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.pink, alignItems: 'center', justifyContent: 'center' },
  sysBadgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  chips: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 36, borderRadius: radius.pill, backgroundColor: 'rgba(60,20,110,0.55)', borderWidth: 1, borderColor: 'rgba(245,196,83,0.45)' },
  chipOn: { backgroundColor: '#F5C453', borderColor: '#F5C453' },
  chipText: { color: colors.text, fontWeight: '600', fontSize: 14 },
  statusDot: { position: 'absolute', right: 0, bottom: 0, width: 13, height: 13, borderRadius: 7, borderWidth: 2, borderColor: '#2A0F57' },
  sapaBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#7B2FF7', borderWidth: 1.5, borderColor: '#F5C453', alignItems: 'center', justifyContent: 'center' },
  tabRow: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  tabOn: { fontSize: 16, fontWeight: '800', color: colors.text },
  tabBar: { marginTop: 5, width: 26, height: 4, borderRadius: 2, backgroundColor: '#F5C453' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 11, marginHorizontal: 12, marginVertical: 4, borderRadius: 18, backgroundColor: 'rgba(40,12,80,0.55)', borderWidth: 1, borderColor: 'rgba(245,196,83,0.25)' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameText: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  time: { fontSize: 11, color: colors.textDim },
  preview: { flex: 1, color: colors.textSub, fontSize: 13 },
  onlineDot: {
    position: 'absolute',
    right: 1,
    bottom: 1,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: colors.online,
    borderWidth: 2,
    borderColor: '#2A0F57',
  },
  badge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: colors.pink, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
