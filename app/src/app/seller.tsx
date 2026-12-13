import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DarkStatus } from '@/components/DarkStatus';
import { Text, TextInput, RawText } from '@/components/I18nText';
import { Avatar, ScreenHeader } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api, errorMessage } from '@/lib/api';
import { usePalette, type Palette } from '@/lib/palette';

interface Target {
  id: number;
  displayName: string;
  username: string;
  avatarUrl: string | null;
}
interface Transfer {
  id: number;
  amount: number;
  createdAt: string;
  to: Target;
}

const fmt = (n: number) => n.toLocaleString('id-ID');
const timeText = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** TF Coin (khusus seller): kirim koin dari saldo sendiri ke user lain lewat User ID. */
export default function SellerTransfer() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [userId, setUserId] = useState('');
  const [amount, setAmount] = useState('');
  const [target, setTarget] = useState<Target | null>(null);
  const [checking, setChecking] = useState(false);
  const [targetErr, setTargetErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [history, setHistory] = useState<Transfer[] | null>(null);
  const [stock, setStock] = useState<number | null>(null);

  const loadHistory = useCallback(() => {
    api.get<Transfer[]>('/api/seller/history').then(setHistory).catch(() => setHistory((h) => h ?? []));
    api.get<{ stock: number }>('/api/seller/stock').then((r) => setStock(r.stock)).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => {
    loadHistory();
  }, [loadHistory]));

  const check = async (raw = userId) => {
    const id = raw.trim();
    setTarget(null);
    setTargetErr(null);
    if (!/^\d+$/.test(id)) return;
    setChecking(true);
    try {
      setTarget(await api.get<Target>(`/api/seller/lookup/${id}`));
    } catch (e) {
      setTargetErr(errorMessage(e));
    } finally {
      setChecking(false);
    }
  };

  const n = Math.trunc(Number(amount.replace(/\D/g, '')) || 0);
  const coins = stock ?? user?.sellerCoins ?? 0;
  const canSend = !!target && n > 0 && n <= coins && !sending;

  const send = () => {
    if (!target || !canSend) return;
    Alert.alert('Kirim coin?', `Kirim ${fmt(n)} koin ke ${target.displayName} (ID ${target.id})?`, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Kirim',
        onPress: async () => {
          setSending(true);
          try {
            await api.post('/api/seller/transfer', { userId: target.id, amount: n });
            Alert.alert('Berhasil', `${fmt(n)} koin sudah dikirim ke ${target.displayName}.`);
            setAmount('');
            setUserId('');
            setTarget(null);
            loadHistory();
          } catch (e) {
            Alert.alert('Gagal mengirim', errorMessage(e));
          } finally {
            setSending(false);
          }
        },
      },
    ]);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="TF Coin" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
        <View style={s.balance}>
          <Text style={s.dim}>Stok coin seller</Text>
          <RawText style={s.balanceNum}>{fmt(coins)}</RawText>
          <Text style={[s.dim, { marginTop: 4, textAlign: 'center' }]}>Terpisah dari saldo koin pribadi. Diisi oleh admin.</Text>
        </View>

        <View style={s.card}>
          <Text style={s.label}>User</Text>
          <TextInput
            value={userId}
            onChangeText={(t) => {
              setUserId(t.replace(/\D/g, ''));
              setTarget(null);
              setTargetErr(null);
            }}
            onEndEditing={() => check()}
            onSubmitEditing={() => check()}
            placeholder="User ID tujuan"
            placeholderTextColor={colors.textDim}
            keyboardType="number-pad"
            maxLength={12}
            style={s.input}
          />
          {checking ? <ActivityIndicator color={colors.primary} style={{ marginTop: 10 }} /> : null}
          {targetErr ? <RawText style={s.err}>{targetErr}</RawText> : null}
          {target ? (
            <View style={s.target}>
              <Avatar uri={target.avatarUrl} name={target.displayName} size={40} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <RawText style={s.name} numberOfLines={1}>{target.displayName}</RawText>
                <RawText style={s.dim}>ID {target.id}</RawText>
              </View>
              <Ionicons name="checkmark-circle" size={22} color="#22C55E" />
            </View>
          ) : userId && !checking && !targetErr ? (
            <Pressable onPress={() => check()} style={{ marginTop: 10 }}>
              <Text style={s.link}>Cek user</Text>
            </Pressable>
          ) : null}

          <Text style={[s.label, { marginTop: 16 }]}>Amount</Text>
          <TextInput
            value={n ? fmt(n) : ''}
            onChangeText={(t) => setAmount(t.replace(/\D/g, ''))}
            placeholder="Jumlah koin"
            placeholderTextColor={colors.textDim}
            keyboardType="number-pad"
            maxLength={13}
            style={s.input}
          />
          {n > coins ? <Text style={s.err}>Stok coin seller tidak cukup</Text> : null}

          <Pressable onPress={send} disabled={!canSend} style={[s.btn, !canSend && { opacity: 0.45 }]}>
            {sending ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Kirim coin</Text>}
          </Pressable>
        </View>

        <Text style={s.sec}>Riwayat transfer</Text>
        {history == null ? (
          <ActivityIndicator color={colors.primary} />
        ) : history.length ? (
          history.map((t) => (
            <View key={t.id} style={s.row}>
              <Avatar uri={t.to.avatarUrl} name={t.to.displayName} size={34} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <RawText style={s.name} numberOfLines={1}>{t.to.displayName}</RawText>
                <RawText style={s.dim}>ID {t.to.id} · {timeText(t.createdAt)}</RawText>
              </View>
              <RawText style={s.amount}>-{fmt(t.amount)}</RawText>
            </View>
          ))
        ) : (
          <Text style={[s.dim, { textAlign: 'center', marginTop: 10 }]}>Belum ada transfer</Text>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    balance: { alignItems: 'center', paddingVertical: 16, borderRadius: 16, backgroundColor: colors.surface, marginBottom: 12 },
    balanceNum: { color: colors.text, fontSize: 26, fontWeight: '800', marginTop: 4 },
    card: { padding: 16, borderRadius: 16, backgroundColor: colors.surface },
    label: { color: colors.text, fontSize: 13, fontWeight: '700', marginBottom: 6 },
    input: { height: 46, borderRadius: 12, paddingHorizontal: 14, backgroundColor: colors.bg, color: colors.text, fontSize: 15, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
    target: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, padding: 10, borderRadius: 12, backgroundColor: colors.bg },
    name: { color: colors.text, fontSize: 14, fontWeight: '700' },
    dim: { color: colors.textDim, fontSize: 12 },
    err: { color: '#EF4444', fontSize: 12, marginTop: 8 },
    link: { color: colors.primary, fontSize: 13, fontWeight: '700' },
    btn: { marginTop: 18, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    btnText: { color: '#fff', fontSize: 15, fontWeight: '800' },
    sec: { color: colors.text, fontSize: 14, fontWeight: '800', marginTop: 22, marginBottom: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    amount: { color: '#EF4444', fontSize: 14, fontWeight: '800' },
  });
