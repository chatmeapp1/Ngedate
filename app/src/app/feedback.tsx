import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chip, GradientButton, Loading, ScreenHeader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';
import { radius } from '@/lib/theme';

interface Item {
  id: number;
  category: string;
  message: string;
  status: 'open' | 'replied';
  reply: string | null;
  repliedAt: string | null;
  unread: boolean;
  createdAt: string;
}

const CATS = [
  { key: 'bug', label: 'Masalah' },
  { key: 'suggestion', label: 'Saran' },
  { key: 'payment', label: 'Pembayaran' },
  { key: 'other', label: 'Lainnya' },
];

const dateText = (iso: string) => new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

/** Umpan balik ke admin + balasan admin (untuk pengguna maupun host). */
export default function Feedback() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<Item[] | null>(null);
  const [cat, setCat] = useState('suggestion');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get<Item[]>('/api/feedback');
      setList(r);
      if (r.some((x) => x.unread)) api.post('/api/feedback/seen', {}).catch(() => {});
    } catch {
      setList((cur) => cur ?? []);
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const send = async () => {
    if (text.trim().length < 5) return Alert.alert('Umpan balik', 'Tulis minimal 5 karakter.');
    setBusy(true);
    try {
      await api.post('/api/feedback', { category: cat, message: text.trim() });
      setText('');
      await load();
      Alert.alert('Terkirim', 'Terima kasih. Balasan admin akan muncul di halaman ini.');
    } catch (e) {
      Alert.alert('Gagal', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Umpan balik" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: insets.bottom + 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} colors={[colors.primary]} />}
      >
        <View style={s.card}>
          <Text style={s.h}>Kirim ke admin</Text>
          <View style={s.chips}>
            {CATS.map((c) => (
              <Chip key={c.key} label={c.label} active={cat === c.key} onPress={() => setCat(c.key)} dark={colors.dark} />
            ))}
          </View>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Ceritakan masalah atau saran Anda…"
            placeholderTextColor={colors.textDim}
            multiline
            maxLength={1000}
            style={s.input}
          />
          <GradientButton title="Kirim" onPress={send} loading={busy} />
        </View>

        <Text style={s.h}>Riwayat</Text>
        {list === null ? <Loading /> : list.length === 0 ? <Text style={s.dim}>Belum ada umpan balik.</Text> : list.map((f) => (
          <View key={f.id} style={s.card}>
            <View style={s.top}>
              <Text style={s.cat}>{CATS.find((c) => c.key === f.category)?.label ?? 'Lainnya'}</Text>
              <Text style={s.dim}>{dateText(f.createdAt)}</Text>
            </View>
            <Text style={s.msg}>{f.message}</Text>
            {f.reply ? (
              <View style={s.reply}>
                <Text style={s.replyH}>Balasan admin{f.unread ? ' • baru' : ''}</Text>
                <Text style={s.msg}>{f.reply}</Text>
              </View>
            ) : (
              <Text style={s.dim}>Menunggu balasan admin</Text>
            )}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 14, gap: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  h: { color: colors.text, fontSize: 16, fontWeight: '800' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { minHeight: 100, textAlignVertical: 'top', color: colors.text, backgroundColor: colors.bg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 12, fontSize: 14 },
  top: { flexDirection: 'row', justifyContent: 'space-between' },
  cat: { color: colors.primary, fontWeight: '800', fontSize: 12 },
  dim: { color: colors.textDim, fontSize: 12 },
  msg: { color: colors.text, fontSize: 14, lineHeight: 20 },
  reply: { backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: 10, gap: 4 },
  replyH: { color: colors.primary, fontWeight: '800', fontSize: 12 },
});
