import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ComponentProps } from 'react';
import { useAuth } from '@/context/auth';
import { tr } from '@/lib/i18n';
import { useRealtime } from '@/context/realtime';
import { BubbleTab } from '@/components/BubbleTab';
import { GoLiveButton } from '@/components/GoLiveButton';
import { colors, darkHome } from '@/lib/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

const IMG = {
  home: [require('../../../assets/home/tab_home.webp'), require('../../../assets/home/tab_home.webp')],
  heart: [require('../../../assets/home/tab_heart.webp'), require('../../../assets/home/tab_heart_on.webp')],
  gallery: [require('../../../assets/home/tab_gallery.webp'), require('../../../assets/home/tab_gallery_on.webp')],
  chat: [require('../../../assets/home/tab_chat.webp'), require('../../../assets/home/tab_chat_on.webp')],
  profile: [require('../../../assets/home/tab_profile.webp'), require('../../../assets/home/tab_profile_on.webp')],
} as const;

// Ikon 3D ungu-emas: tab aktif berwarna emas
function img(k: keyof typeof IMG) {
  return ({ focused }: { focused: boolean; color: string }) => (
    <Image source={IMG[k][focused ? 1 : 0]} style={{ width: 30, height: 28, opacity: focused ? 1 : 0.8 }} contentFit="contain" />
  );
}

function icon(active: IconName, inactive: IconName) {
  return ({ focused, color }: { focused: boolean; color: string }) => (
    <Ionicons name={focused ? active : inactive} size={26} color={color} />
  );
}

export default function TabsLayout() {
  const { unread: chatUnread, notifUnread } = useRealtime();
  const unread = chatUnread + notifUnread; // pesan + notifikasi sistem
  const { user } = useAuth();
  const insets = useSafeAreaInsets(); // jangan mepet ke tombol navigasi Android
  const isHost = user?.role === 'host';
  const isUser = user?.role === 'user'; // pengguna: saldo ada di profil, ada menu Match
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Bar bawah ungu gelap untuk pengguna dan host, dengan animasi gelembung saat tab diketuk
        tabBarActiveTintColor: '#F5C453',
        tabBarInactiveTintColor: darkHome.tabInactive,
        tabBarButton: (props) => <BubbleTab {...props} />,
        tabBarBackground: () => (
          <View style={StyleSheet.absoluteFill}>
            <View style={{ flex: 1, backgroundColor: '#1A0B3B', borderTopLeftRadius: 26, borderTopRightRadius: 26, borderTopWidth: 1.5, borderColor: 'rgba(245,196,83,0.55)' }} />
            <Image source={require('../../../assets/home/footer.webp')} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 40, opacity: 0.5 }} contentFit="cover" pointerEvents="none" />
          </View>
        ),
        tabBarStyle: { backgroundColor: 'transparent', borderTopWidth: 0, elevation: 0, height: 66 + insets.bottom, paddingTop: 8, paddingBottom: insets.bottom + 4 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: tr('Beranda'), tabBarIcon: img('home') }} />
      <Tabs.Screen name="match" options={{ title: tr('Match'), href: isUser ? undefined : null, tabBarIcon: img('heart') }} />
      <Tabs.Screen name="moments" options={{ title: tr('Momen'), tabBarIcon: img('gallery') }} />
      {/* Akun host: tombol Live besar tepat di tengah bar bawah. href dan tabBarButton tidak boleh dipakai bersamaan: pengguna menyembunyikan tab, host memakai tombol khusus */}
      <Tabs.Screen name="golive" options={isHost ? { title: tr('Live'), tabBarButton: () => <GoLiveButton label={tr('Live')} /> } : { href: null }} />
      <Tabs.Screen
        name="messages"
        options={{
          title: tr('Pesan'),
          tabBarIcon: img('chat'),
          tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.pink, fontSize: 10, fontWeight: '800' },
        }}
      />
      {/* Dompet tidak di bar bawah (dibuka dari Saya), supaya tombol Live host tepat di tengah */}
      <Tabs.Screen name="wallet" options={{ title: tr('Dompet'), href: null, tabBarIcon: icon('wallet', 'wallet-outline') }} />
      <Tabs.Screen name="me" options={{ title: tr('Saya'), tabBarIcon: img('profile') }} />
    </Tabs>
  );
}
