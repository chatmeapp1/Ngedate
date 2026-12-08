import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Alert, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenHeader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';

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
  { key: 'payment', label: 'Masalah pembayaran' },
  { key: 'video', label: 'Masalah video / live' },
  { key: 'account', label: 'Masalah akun' },
  { key: 'report', label: 'Lapor pengguna' },
  { key: 'bug', label: 'Error aplikasi' },
  { key: 'suggestion', label: 'Saran' },
  { key: 'other', label: 'Lainnya' },
];
const catLabel = (k: string) => CATS.find((c) => c.key === k)?.label ?? 'Lainnya';

const timeText = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Umpan balik ala layanan pelanggan: sapaan + pilihan topik, lalu percakapan dengan admin. */
export default function Feedback() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<Item[] | null>(null);
  const [cat, setCat] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const scroller = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.get<Item[]>('/api/feedback');
      setList([...r].reverse()); // lama di atas, baru di bawah
      if (r.some((x) => x.unread)) api.post('/api/feedback/seen', {}).catch(() => {});
    } catch {
      setList((cur) => cur ?? []);
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  // KeyboardAvoidingView hanya aktif saat keyboard tampil (pola yang sama dengan layar chat)
  const [kbShown, setKbShown] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKbShown(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKbShown(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const send = async () => {
    const message = text.trim();
    if (busy) return;
    if (message.length < 5) return Alert.alert('Umpan balik', 'Tulis minimal 5 karakter.');
    setBusy(true);
    try {
      await api.post('/api/feedback', { category: cat ?? 'other', message });
      setText('');
      setCat(null);
      await load();
    } catch (e) {
      Alert.alert('Gagal', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding" enabled={kbShown}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Layanan pelanggan" />
      <ScrollView
        ref={scroller}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}
        contentContainerStyle={{ padding: 14, gap: 10 }}
      >
        {/* Sapaan + pilihan topik */}
        <View style={s.rowLeft}>
          <View style={s.avatar}><Ionicons name="headset" size={16} color="#fff" /></View>
          <View style={[s.bubble, s.bubbleLeft]}>
            <Text style={s.text}>Halo, ada yang bisa kami bantu?</Text>
            {CATS.map((c) => (
              <Pressable key={c.key} onPress={() => setCat(c.key)} hitSlop={4}>
                <Text style={[s.option, cat === c.key && s.optionOn]}>• {c.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {cat ? (
          <>
            <View style={s.rowRight}>
              <View style={[s.bubble, s.bubbleRight]}><Text style={s.textRight}>{catLabel(cat)}</Text></View>
            </View>
            <View style={s.rowLeft}>
              <View style={s.avatar}><Ionicons name="headset" size={16} color="#fff" /></View>
              <View style={[s.bubble, s.bubbleLeft]}><Text style={s.text}>Silakan tulis masalah atau saran Anda di kolom bawah, lalu kirim.</Text></View>
            </View>
          </>
        ) : null}

        {(list ?? []).map((f) => (
          <View key={f.id} style={{ gap: 8 }}>
            <View style={s.rowRight}>
              <View style={[s.bubble, s.bubbleRight]}>
                <Text style={s.tag}>{catLabel(f.category)}</Text>
                <Text style={s.textRight}>{f.message}</Text>
                <Text style={s.timeRight}>{timeText(f.createdAt)}</Text>
              </View>
            </View>
            <View style={s.rowLeft}>
              <View style={s.avatar}><Ionicons name="headset" size={16} color="#fff" /></View>
              <View style={[s.bubble, s.bubbleLeft]}>
                {f.reply ? (
                  <>
                    <Text style={s.text}>{f.reply}</Text>
                    {f.repliedAt ? <Text style={s.time}>{timeText(f.repliedAt)}</Text> : null}
                  </>
                ) : (
                  <Text style={s.dim}>Menunggu balasan admin…</Text>
                )}
              </View>
            </View>
          </View>
        ))}
      </ScrollView>

      <View style={[s.inputBar, { paddingBottom: insets.bottom + 8 }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={cat ? `${catLabel(cat)}: tulis pesan…` : 'Tulis pesan…'}
          placeholderTextColor={colors.textDim}
          multiline
          maxLength={1000}
          style={s.input}
        />
        <Pressable onPress={send} disabled={busy} hitSlop={8} style={{ opacity: busy ? 0.5 : 1 }}>
          <Ionicons name="send" size={24} color={colors.primary} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  rowLeft: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingRight: 48 },
  rowRight: { flexDirection: 'row', justifyContent: 'flex-end', paddingLeft: 56 },
  avatar: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.primaryDark, alignItems: 'center', justifyContent: 'center' },
  bubble: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, gap: 4, flexShrink: 1 },
  bubbleLeft: { backgroundColor: colors.surfaceAlt },
  bubbleRight: { backgroundColor: colors.primaryDark },
  text: { color: colors.text, fontSize: 13, lineHeight: 19 },
  textRight: { color: '#fff', fontSize: 13, lineHeight: 19 },
  option: { color: colors.primary, fontSize: 13, lineHeight: 22 },
  optionOn: { fontWeight: '800', textDecorationLine: 'underline' },
  tag: { color: 'rgba(255,255,255,0.75)', fontSize: 10, fontWeight: '700' },
  time: { color: colors.textDim, fontSize: 10 },
  timeRight: { color: 'rgba(255,255,255,0.7)', fontSize: 10, alignSelf: 'flex-end' },
  dim: { color: colors.textDim, fontSize: 12 },
  inputBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.surface },
  input: { flex: 1, maxHeight: 100, minHeight: 40, color: colors.text, backgroundColor: colors.bg, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, fontSize: 13 },
});
