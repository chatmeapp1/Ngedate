import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { GiftIcon } from '@/components/GiftIcon';
import { Text, TextInput } from '@/components/I18nText';
import { api, errorMessage } from '@/lib/api';
import { LIVE_WELCOME } from '@/lib/liveNotice';
import type { LiveChatMessage } from '@/lib/types';

/** Obrolan live: pemberitahuan pembuka, daftar komentar, dan kolom ketik. Dipakai penonton dan host. */
export function LiveChatPanel({ liveId, chat, canSend = true, bottomInset, onMore, onGift }: { liveId: number; chat: LiveChatMessage[]; canSend?: boolean; bottomInset: number; onMore?: () => void; onGift?: () => void }) {
  const listRef = useRef<FlatList<LiveChatMessage>>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (chat.length) setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
  }, [chat.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.post(`/api/live/${liveId}/chat`, { body });
      setText('');
    } catch (e) {
      Alert.alert('Pesan tidak terkirim', errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={[s.bottom, { paddingBottom: bottomInset }]} pointerEvents="box-none">
      <FlatList
        ref={listRef}
        data={chat}
        keyExtractor={(m) => m.id}
        style={s.chatList}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={s.notice}>
            <Text style={s.msgText}>
              <Text style={s.noticeTag}>Pemberitahuan  </Text>
              {LIVE_WELCOME}
            </Text>
          </View>
        }
        renderItem={({ item }) =>
          item.join ? (
            <View style={s.joinMsg}>
              <Text style={s.joinText} numberOfLines={1}>
                <Text style={s.joinName}>{item.user.displayName}</Text> bergabung
              </Text>
            </View>
          ) : item.gift ? (
            // Baris gift: bubble biru setengah transparan, nama gift diikuti gambar kecil dan jumlahnya
            <View style={s.giftMsg}>
              <Text style={s.giftName} numberOfLines={1}>
                {item.user.displayName}:
              </Text>
              <Text style={s.giftText}>{item.giftInfo ? `mengirim ${item.giftInfo.name}` : item.body.replace('🎁 ', '')}</Text>
              {item.giftInfo ? <GiftIcon icon={item.giftInfo.icon} imageUrl={item.giftInfo.imageUrl} size={22} /> : null}
              {item.giftInfo ? <Text style={s.giftText}>x{item.giftInfo.count}</Text> : null}
            </View>
          ) : (
            <View style={s.msg}>
              <Text style={s.msgText}>
                <Text style={[s.msgName, item.user.isHost && { color: '#FDE047' }]}>
                  {item.user.isHost ? '★ ' : ''}
                  {item.user.displayName}
                  {'  '}
                </Text>
                {item.body}
              </Text>
            </View>
          )
        }
      />
      {canSend ? (
        <View style={s.composer}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Ketik komentar…"
            placeholderTextColor="rgba(255,255,255,0.6)"
            style={s.input}
            maxLength={200}
            returnKeyType="send"
            onSubmitEditing={send}
            blurOnSubmit={false}
          />
          <Pressable onPress={send} disabled={!text.trim() || sending} style={[s.sendBtn, !text.trim() && { opacity: 0.45 }]}>
            <Ionicons name="send" size={18} color="#fff" />
          </Pressable>
          {onGift ? (
            <Pressable onPress={onGift} style={s.giftBtn} hitSlop={6}>
              <Ionicons name="gift" size={22} color="#FB923C" />
            </Pressable>
          ) : null}
          {onMore ? (
            <Pressable onPress={onMore} style={s.moreBtn} hitSlop={6}>
              <Ionicons name="ellipsis-horizontal" size={22} color="#fff" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 12 },
  chatList: { maxHeight: 200, marginBottom: 8 },
  notice: { alignSelf: 'flex-start', backgroundColor: 'rgba(16,64,32,0.8)', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 4, maxWidth: '88%' },
  noticeTag: { color: '#86EFAC', fontWeight: '500' },
  joinMsg: { alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.32)', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 3, marginBottom: 4, maxWidth: '85%' },
  joinText: { color: 'rgba(255,255,255,0.8)', fontSize: 12, fontWeight: '400' },
  joinName: { color: '#7DD3FC', fontWeight: '500' },
  giftMsg: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(37,99,235,0.5)', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4, marginBottom: 4, maxWidth: '90%' },
  giftName: { color: '#BAE6FD', fontSize: 13, fontWeight: '500', flexShrink: 1 },
  giftText: { color: '#FDE047', fontSize: 13, fontWeight: '500' },
  msg: { alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.38)', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, marginBottom: 4, maxWidth: '85%' },
  msgText: { color: '#fff', fontSize: 12, lineHeight: 17, fontWeight: '400' },
  msgName: { color: '#C4B5FD', fontWeight: '500' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.45)', color: '#fff', paddingHorizontal: 16, fontSize: 13, fontWeight: '400' },
  giftBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  moreBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#8B5CF6', alignItems: 'center', justifyContent: 'center' },
});
