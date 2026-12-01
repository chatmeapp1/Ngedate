import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ComponentProps } from 'react';
import { useAuth } from '@/context/auth';
import { tr } from '@/lib/i18n';
import { useRealtime } from '@/context/realtime';
import { GoLiveButton } from '@/components/GoLiveButton';
import { colors, darkHome } from '@/lib/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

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
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textDim,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, height: 62 + insets.bottom, paddingTop: 6, paddingBottom: insets.bottom + 4 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: tr('Beranda'),
          tabBarIcon: icon('home', 'home-outline'),
          // Beranda pengguna berlatar ungu gelap: bar bawah ikut gelap (akun host tetap terang)
          ...(isUser
            ? {
                tabBarActiveTintColor: darkHome.tabActive,
                tabBarInactiveTintColor: darkHome.tabInactive,
                tabBarStyle: { backgroundColor: darkHome.surface, borderTopWidth: 0, borderTopLeftRadius: 22, borderTopRightRadius: 22, height: 62 + insets.bottom, paddingTop: 6, paddingBottom: insets.bottom + 4 },
              }
            : {}),
        }}
      />
      <Tabs.Screen name="match" options={{ title: tr('Match'), href: isUser ? undefined : null, tabBarIcon: icon('heart', 'heart-outline') }} />
      <Tabs.Screen name="moments" options={{ title: tr('Momen'), tabBarIcon: icon('images', 'images-outline') }} />
      <Tabs.Screen
        name="messages"
        options={{
          title: tr('Pesan'),
          tabBarIcon: icon('chatbubbles', 'chatbubbles-outline'),
          tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.pink, fontSize: 10, fontWeight: '800' },
        }}
      />
      {/* Akun host: tombol Live besar di tengah bar bawah (pengguna tidak punya tombol ini) */}
      <Tabs.Screen name="golive" options={{ title: tr('Live'), href: isHost ? undefined : null, tabBarButton: () => <GoLiveButton label={tr('Live')} /> }} />
      <Tabs.Screen name="wallet" options={{ title: tr('Dompet'), href: isUser ? null : undefined, tabBarIcon: icon('wallet', 'wallet-outline') }} />
      <Tabs.Screen name="me" options={{ title: tr('Saya'), tabBarIcon: icon('person', 'person-outline') }} />
    </Tabs>
  );
}
