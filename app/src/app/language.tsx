import { useMemo } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Text } from '@/components/I18nText';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { ScreenHeader } from '@/components/ui';
import { View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';

export default function LanguageScreen() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Bahasa app" />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <View style={s.card}>
          <LanguageSwitch />
          <Text style={s.hint}>Pilih bahasa aplikasi. Pesan chat bisa diterjemahkan ke bahasa ini.</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 22, padding: 16, gap: 12 },
  hint: { color: colors.textSub, fontSize: 14, lineHeight: 20 },
});
