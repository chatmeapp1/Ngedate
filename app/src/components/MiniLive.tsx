import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/I18nText';
import { useAuth } from '@/context/auth';
import { AgoraRemoteView, hasAgora } from '@/lib/agoraLive';
import { hasLiveKit, LiveKitRemoteView } from '@/lib/livekitLive';
import { closeMiniLive, useMiniLive } from '@/lib/miniLive';
import { useLiveRoom } from '@/lib/useLiveRoom';

const W = 112;
const H = 200;

/**
 * Jendela live kecil: video host tetap jalan (dan terdengar) saat penonton berpindah layar.
 * Geser untuk memindah, ketuk untuk kembali ke room penuh, X untuk menutup.
 */
export function MiniLiveRoot() {
  const mini = useMiniLive();
  const { user } = useAuth();
  if (!mini || !user || !(hasAgora() || hasLiveKit())) return null;
  return <MiniWindow key={mini.liveId} liveId={mini.liveId} hostId={mini.hostId} avatar={mini.avatar} name={mini.name} />;
}

function MiniWindow({ liveId, hostId, avatar, name }: { liveId: number; hostId: number; avatar: string | null; name: string }) {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const { detail, ended, failed } = useLiveRoom(liveId);
  // Tunda sebentar: layar room penuh sedang melepas koneksinya, agar tidak saling memutus
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), 700);
    return () => clearTimeout(t);
  }, []);
  const [video, setVideo] = useState(false);

  // Siaran selesai / tidak ditemukan / terkunci tiket: tutup sendiri
  useEffect(() => {
    if (!ended && !failed && !detail?.locked) return;
    const t = setTimeout(closeMiniLive, ended ? 2500 : 300);
    return () => clearTimeout(t);
  }, [ended, failed, detail?.locked]);

  const pos = useRef(new Animated.ValueXY({ x: winW - W - 12, y: winH - H - insets.bottom - 110 })).current;
  const start = useRef({ x: 0, y: 0 });
  const expand = () => {
    closeMiniLive(); // lepas dulu koneksi jendela kecil, baru buka room penuh
    setTimeout(() => router.push({ pathname: '/live/[id]', params: { id: String(liveId), avatar: avatar ?? '' } }), 450);
  };
  const expandRef = useRef(expand);
  expandRef.current = expand;
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        pos.stopAnimation((v) => (start.current = { x: v.x, y: v.y }));
      },
      onPanResponderMove: (_e, g) => {
        const x = Math.min(Math.max(start.current.x + g.dx, 4), winW - W - 4);
        const y = Math.min(Math.max(start.current.y + g.dy, insets.top + 4), winH - H - insets.bottom - 4);
        pos.setValue({ x, y });
      },
      onPanResponderRelease: (_e, g) => {
        if (Math.abs(g.dx) < 6 && Math.abs(g.dy) < 6) expandRef.current();
      },
    })
  ).current;

  return (
    <Animated.View {...pan.panHandlers} style={[s.box, { transform: pos.getTranslateTransform() }]}>
      {avatar ? <Image source={{ uri: avatar }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={20} /> : null}
      {armed && (detail?.livekit || detail?.agora) && !ended && !detail.locked ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {detail.livekit && hasLiveKit() ? (
            <LiveKitRemoteView join={detail.livekit} onVideo={setVideo} />
          ) : detail.agora && hasAgora() ? (
            <AgoraRemoteView join={detail.agora} hostUid={hostId} onVideo={setVideo} />
          ) : null}
        </View>
      ) : null}
      {!video && !ended ? (
        <View style={s.center} pointerEvents="none">
          <Ionicons name="videocam" size={22} color="rgba(255,255,255,0.8)" />
        </View>
      ) : null}
      {ended ? (
        <View style={[s.center, { backgroundColor: 'rgba(0,0,0,0.6)' }]} pointerEvents="none">
          <Text style={s.endText}>Live berakhir</Text>
        </View>
      ) : null}
      <View style={s.nameBar} pointerEvents="none">
        <Text style={s.name} numberOfLines={1}>
          {detail?.host.displayName ?? name}
        </Text>
      </View>
      <Pressable onPress={closeMiniLive} hitSlop={8} style={s.close}>
        <Ionicons name="close" size={14} color="#fff" />
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  box: { position: 'absolute', left: 0, top: 0, width: W, height: H, borderRadius: 14, overflow: 'hidden', backgroundColor: '#120A22', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.35)', elevation: 12, zIndex: 999 },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  close: { position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  nameBar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: 'rgba(0,0,0,0.45)' },
  name: { color: '#fff', fontSize: 10, fontWeight: '500' },
  endText: { color: '#fff', fontSize: 11, fontWeight: '500' },
});
