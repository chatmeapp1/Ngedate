import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { Empty, Loading, ScreenHeader } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api, errorMessage } from '@/lib/api';
import { number } from '@/lib/format';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';
import { radius } from '@/lib/theme';

interface Info {
  code: string;
  invited: number;
  toppedUp: number;
  earnedCoins: number;
  referredBy: { name: string } | null;
  canRedeem: boolean;
  rewardReferee: number;
  rewardReferrer: number;
  minTopup: number;
  maxRewards: number;
  enabled: boolean;
}

/** Undang teman: kode undangan milikku (salin / bagikan), statistik, dan kolom memakai kode teman. */
export default function Invite() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { refreshMe } = useAuth();
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get<Info>('/api/referral')
      .then((r) => {
        setInfo(r);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useFocusEffect(load);

  if (!info) return <View style={{ flex: 1, backgroundColor: colors.bg }}><ScreenHeader dark={colors.dark} title="Undang teman" />{failed ? <Empty dark={colors.dark} icon="cloud-offline-outline" title="Tidak bisa dimuat" subtitle="Periksa koneksi lalu coba lagi" /> : <Loading />}</View>;

  const copy = () => {
    Clipboard.setStringAsync(info.code).then(() => Alert.alert('Kode disalin', `Kode ${info.code} sudah disalin.`)).catch(() => {});
  };
  const share = () => {
    Share.share({ message: `Yuk gabung di Amora! Pakai kode undanganku ${info.code} saat mendaftar${info.rewardReferee > 0 ? ` dan dapat ${number(info.rewardReferee)} koin gratis` : ''}.` }).catch(() => {});
  };
  const redeem = async () => {
    if (!code.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api.post<{ welcome: number; referrerName: string }>('/api/referral/redeem', { code });
      Alert.alert('Kode dipakai', r.welcome > 0 ? `Kamu mendapat ${number(r.welcome)} koin dari undangan ${r.referrerName}.` : `Kamu diundang oleh ${r.referrerName}.`);
      setCode('');
      load();
      refreshMe().catch(() => {});
    } catch (e) {
      Alert.alert('Kode tidak bisa dipakai', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Undang teman" />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <LinearGradient colors={['#4C1D95', '#7C3AED', '#C084FC']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
          <Text style={s.heroLabel}>Kode undanganmu</Text>
          <Text style={s.code}>{info.code}</Text>
          <View style={s.heroBtns}>
            <Pressable onPress={copy} style={s.btnGhost}>
              <Ionicons name="copy-outline" size={15} color="#fff" />
              <Text style={s.btnGhostText}>Salin</Text>
            </Pressable>
            <Pressable onPress={share} style={s.btnWhite}>
              <Ionicons name="share-social-outline" size={15} color="#6D28D9" />
              <Text style={s.btnWhiteText}>Bagikan</Text>
            </Pressable>
          </View>
        </LinearGradient>

        {info.enabled ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>Hadiahnya</Text>
            {info.rewardReferee > 0 ? <Text style={s.line}>• Temanmu dapat <Text style={s.em}>{number(info.rewardReferee)} koin</Text> saat memakai kodemu.</Text> : null}
            {info.rewardReferrer > 0 ? (
              <Text style={s.line}>
                • Kamu dapat <Text style={s.em}>{number(info.rewardReferrer)} koin</Text> setelah temanmu top up pertama (minimal {number(info.minTopup)} koin), maksimal {number(info.maxRewards)} teman.
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={s.stats}>
          <View style={s.stat}>
            <Text style={s.statValue}>{number(info.invited)}</Text>
            <Text style={s.statLabel}>teman diundang</Text>
          </View>
          <View style={s.stat}>
            <Text style={s.statValue}>{number(info.toppedUp)}</Text>
            <Text style={s.statLabel}>sudah top up</Text>
          </View>
          <View style={s.stat}>
            <Text style={s.statValue}>{number(info.earnedCoins)}</Text>
            <Text style={s.statLabel}>koin didapat</Text>
          </View>
        </View>

        {info.referredBy ? (
          <View style={s.card}>
            <Text style={s.line}>Kamu diundang oleh <Text style={s.em}>{info.referredBy.name}</Text>.</Text>
          </View>
        ) : info.canRedeem ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>Punya kode dari teman?</Text>
            <Text style={s.hint}>Masukkan sekarang, sebelum top up pertamamu.</Text>
            <View style={s.redeemRow}>
              <TextInput value={code} onChangeText={(t) => setCode(t.toUpperCase())} placeholder="Kode undangan" autoCapitalize="characters" maxLength={12} style={s.input} placeholderTextColor={colors.textDim} />
              <Pressable onPress={redeem} disabled={!code.trim() || busy} style={[s.redeemBtn, (!code.trim() || busy) && { opacity: 0.5 }]}>
                {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.redeemText}>Pakai</Text>}
              </Pressable>
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  hero: { borderRadius: 20, padding: 18, alignItems: 'center', gap: 6 },
  heroLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 12 },
  code: { color: '#fff', fontSize: 28, fontWeight: '500', letterSpacing: 5 },
  heroBtns: { flexDirection: 'row', gap: 10, marginTop: 8 },
  btnGhost: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 16, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)' },
  btnGhostText: { color: '#fff', fontSize: 13, fontWeight: '500' },
  btnWhite: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: '#fff' },
  btnWhiteText: { color: '#6D28D9', fontSize: 13, fontWeight: '500' },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 14, gap: 6 },
  cardTitle: { fontSize: 14, fontWeight: '500', color: colors.text },
  line: { fontSize: 13, color: colors.textSub, lineHeight: 19 },
  em: { color: colors.primary, fontWeight: '500' },
  hint: { fontSize: 12, color: colors.textDim },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.md, paddingVertical: 12, alignItems: 'center' },
  statValue: { fontSize: 18, fontWeight: '500', color: colors.text },
  statLabel: { fontSize: 11, color: colors.textDim, marginTop: 2 },
  redeemRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  input: { flex: 1, height: 40, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, fontSize: 14, color: colors.text, letterSpacing: 2 },
  redeemBtn: { height: 40, paddingHorizontal: 20, borderRadius: radius.pill, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  redeemText: { color: '#fff', fontWeight: '500', fontSize: 13 },
});
