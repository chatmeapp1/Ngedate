import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRef } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { Text } from '@/components/I18nText';
import { api, getAccessToken, getServerUrl } from '@/lib/api';

/** Game Taman (HTML5): setengah layar di ruang live. Halaman dimuat dari server; data lewat /api/park dengan token pengguna. */
export function ParkGame({ liveId, onClose, game = 'park' }: { liveId?: number; onClose: () => void; game?: 'park' | 'gem' | 'patti' | 'luck' | 'slots' | 'candy' }) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const web = useRef<WebView>(null);
  const token = getAccessToken() ?? '';

  const onMessage = async (e: WebViewMessageEvent) => {
    let m: { type?: string } = {};
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.type === 'need-token') {
      // token habis: panggilan API biasa memperbarui sesi, lalu token baru dikirim ke halaman
      await api.get('/api/me').catch(() => {});
      web.current?.injectJavaScript(`window.setToken && window.setToken(${JSON.stringify(getAccessToken() ?? '')}); true;`);
    } else if (m.type === 'topup') {
      onClose();
      router.push('/topup');
    }
  };

  return (
    <View style={[s.wrap, game === 'gem' && { backgroundColor: '#1a0a05' }, game === 'patti' && { backgroundColor: '#8a4a22' }, game === 'luck' && { backgroundColor: '#2a0a66' }, game === 'slots' && { backgroundColor: '#0b1040' }, game === 'candy' && { backgroundColor: '#3f9d2e' }, { height: Math.round(height * 0.5) + insets.bottom, paddingBottom: insets.bottom + 6 }]}>
      <Pressable onPress={onClose} hitSlop={10} style={s.close}>
        <Ionicons name="close" size={18} color="#fff" />
      </Pressable>
      <WebView
        ref={web}
        source={{ uri: `${getServerUrl()}/games/${game === 'gem' ? 'gem' : game === 'patti' ? 'patti' : game === 'luck' ? 'luck77' : game === 'slots' ? 'slots' : game === 'candy' ? 'candy' : 'taman'}/index.html` }}
        injectedJavaScriptBeforeContentLoaded={`window.AMORA_TOKEN = ${JSON.stringify(token)}; window.AMORA_LIVE = ${Number(liveId) || 0}; true;`}
        onMessage={onMessage}
        style={s.web}
        bounces={false}
        overScrollMode="never"
        scrollEnabled={false}
        javaScriptEnabled
        mediaPlaybackRequiresUserAction={false}
        originWhitelist={['*']}
        setSupportMultipleWindows={false}
      />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: '#56ab2f', borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden', zIndex: 40 },
  web: { flex: 1, backgroundColor: 'transparent' },
  close: { position: 'absolute', top: 6, left: 8, zIndex: 5, width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
});
