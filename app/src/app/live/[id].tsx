import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GiftSheet } from '@/components/GiftSheet';
import { LiveJoinBanner } from '@/components/LiveJoinBanner';
import { LiveGiftToasts } from '@/components/LiveGiftToasts';
import { LiveLoading } from '@/components/LiveLoading';
import { LiveViewers } from '@/components/LiveViewers';
import { LiveChatPanel } from '@/components/LiveChatPanel';
import { SafetyMenu } from '@/components/SafetyMenu';
import { Avatar } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { AgoraRemoteView, hasAgora } from '@/lib/agoraLive';
import { getServerUrl } from '@/lib/api';
import { useLiveRoom } from '@/lib/useLiveRoom';

/** Pemutar siaran: video LL-HLS di belakang, obrolan live di depan. */
export default function LiveRoom() {
  const { id, avatar } = useLocalSearchParams<{ id: string; avatar?: string }>();
  const liveId = Number(id);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { detail: d, failed, ended, viewers, viewerList, viewerUnit, chat, giftNotes, joinQueue, doneJoin } = useLiveRoom(Number.isFinite(liveId) ? liveId : null);
  const [kbShown, setKbShown] = useState(false);
  const [agoraVideo, setAgoraVideo] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [hlsReady, setHlsReady] = useState(false);

  const url = d?.playbackUrl ? `${getServerUrl() ?? ''}${d.playbackUrl}` : null;
  const player = useVideoPlayer(url ? { uri: url } : null, (p) => {
    p.loop = false;
    p.play();
  });

  useEffect(() => {
    if (!url) return;
    const sub = player.addListener('statusChange', (e: { status: string }) => setHlsReady(e.status === 'readyToPlay'));
    return () => sub.remove();
  }, [player, url]);

  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKbShown(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKbShown(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  if (failed) {
    return (
      <View style={[s.center, { backgroundColor: '#000' }]}>
        <Text style={s.endText}>Siaran tidak ditemukan</Text>
        <Pressable onPress={() => router.back()} style={s.endBtn}>
          <Text style={s.endBtnText}>Kembali</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#000' }} behavior="padding" enabled={false}>
      {d?.agora && hasAgora() && !ended ? <AgoraRemoteView join={d.agora} hostUid={d.host.id} onVideo={setAgoraVideo} /> : null}
      {url && !ended ? <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} /> : null}
      {!ended && !(d?.agora && hasAgora() ? agoraVideo : url ? hlsReady : false) ? <LiveLoading avatar={d?.host.avatarUrl || avatar} /> : null}

      {/* Atas: host, jumlah penonton, tutup */}
      <View style={[s.top, { paddingTop: insets.top + 8 }]}>
        <View style={s.hostPill}>
          <Avatar uri={d?.host.avatarUrl} name={d?.host.displayName} size={34} />
          <View style={{ maxWidth: 130 }}>
            <Text style={s.hostName} numberOfLines={1}>
              {d?.host.displayName ?? ''}
            </Text>
            <Text style={s.hostSub} numberOfLines={1}>
              {d?.title || 'Live'}
            </Text>
          </View>
        </View>
        <LiveViewers count={viewers} list={viewerList} unit={viewerUnit} />
        <View style={{ flex: 1 }} />
        {d && user && d.host.id !== user.id ? <SafetyMenu userId={d.host.id} name={d.host.displayName} light onBlocked={() => router.back()} /> : null}
        <Pressable onPress={() => router.back()} hitSlop={10} style={s.close}>
          <Ionicons name="close" size={22} color="#fff" />
        </Pressable>
      </View>

      {ended ? (
        <View style={[StyleSheet.absoluteFill, s.center, { backgroundColor: 'rgba(0,0,0,0.78)' }]}>
          <Ionicons name="videocam-off" size={44} color="#fff" />
          <Text style={s.endText}>{ended}</Text>
          <Pressable onPress={() => router.back()} style={s.endBtn}>
            <Text style={s.endBtnText}>Kembali</Text>
          </Pressable>
        </View>
      ) : null}

      <LiveGiftToasts notes={giftNotes} top={insets.top + 64} />
      <LiveJoinBanner events={joinQueue} onDone={doneJoin} bottom={insets.bottom + 300} />
      <LiveChatPanel liveId={liveId} chat={chat} canSend={!ended} bottomInset={kbShown ? 8 : insets.bottom + 8} onGift={d && user && d.host.id !== user.id ? () => setGiftOpen(true) : undefined} />
      <GiftSheet visible={giftOpen} onClose={() => setGiftOpen(false)} liveId={liveId} hostName={d?.host.displayName} />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  hostPill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 24, paddingRight: 14, padding: 4 },
  hostName: { color: '#fff', fontWeight: '500', fontSize: 12 },
  hostSub: { color: 'rgba(255,255,255,0.8)', fontSize: 10, fontWeight: '400' },
  views: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 10, height: 28, borderRadius: 14 },
  viewsText: { color: '#fff', fontWeight: '400', fontSize: 11 },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  endText: { color: '#fff', fontSize: 14, fontWeight: '400' },
  endBtn: { backgroundColor: '#8B5CF6', borderRadius: 22, paddingHorizontal: 26, height: 42, alignItems: 'center', justifyContent: 'center' },
  endBtnText: { color: '#fff', fontWeight: '500', fontSize: 13 },
});
