import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useState } from 'react';
import { withFont } from '@/lib/font';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GiftIcon } from '@/components/GiftIcon';
import { Text } from '@/components/I18nText';
import { api, errorMessage } from '@/lib/api';
import type { Gift, LiveChallenge } from '@/lib/types';

const F = { light: 'Poppins-Light', regular: 'Poppins-Regular', medium: 'Poppins-Medium' };
type View_ = 'list' | 'pick' | 'text';

/**
 * Host mengatur gift tantangan sebelum live: daftar gift + teks. Ketuk "Tambah gift", pilih gift, lalu isi teksnya.
 * Setiap baris punya ikon hapus. Daftar tersimpan dan dipakai di setiap siaran sampai diubah.
 */
export function ChallengeEditor({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<View_>('list');
  const [items, setItems] = useState<LiveChallenge[] | null>(null);
  const [max, setMax] = useState(10);
  const [gifts, setGifts] = useState<Gift[] | null>(null);
  const [gift, setGift] = useState<{ id: number; name: string; icon: string | null; imageUrl: string | null; price: number } | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get<{ items: LiveChallenge[]; max: number }>('/api/host/challenges')
      .then((r) => {
        setItems(r.items);
        setMax(r.max);
      })
      .catch((e) => Alert.alert('Gagal', errorMessage(e)));
  }, []);

  useEffect(() => {
    if (!visible) return;
    setView('list');
    setItems(null);
    load();
  }, [visible, load]);

  const openPick = () => {
    setView('pick');
    if (!gifts) api.get<Gift[]>('/api/gifts').then((g) => setGifts(g.filter((x) => !x.jackpot))).catch(() => setGifts([]));
  };
  const openText = (g: { id: number; name: string; icon: string | null; imageUrl: string | null; price: number }, current = '') => {
    setGift(g);
    setText(current);
    setView('text');
  };

  const save = async () => {
    if (!gift || busy) return;
    if (!text.trim()) return Alert.alert('Teks kosong', 'Tulis teks tantangannya dulu.');
    setBusy(true);
    try {
      const r = await api.put<{ items: LiveChallenge[]; max: number }>(`/api/host/challenges/${gift.id}`, { text: text.trim() });
      setItems(r.items);
      setView('list');
    } catch (e) {
      Alert.alert('Gagal', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (c: LiveChallenge) => {
    Alert.alert('Hapus tantangan?', `${c.name}: "${c.text}" akan dihapus dari daftar.`, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Hapus',
        style: 'destructive',
        onPress: async () => {
          try {
            const r = await api.del<{ items: LiveChallenge[]; max: number }>(`/api/host/challenges/${c.giftId}`);
            setItems(r.items);
          } catch (e) {
            Alert.alert('Gagal', errorMessage(e));
          }
        },
      },
    ]);
  };

  const title = view === 'list' ? 'Gift tantangan' : view === 'pick' ? 'Pilih gift' : 'Teks tantangan';
  const used = new Set((items ?? []).map((i) => i.giftId));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => (view === 'list' ? onClose() : setView('list'))}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' }} onPress={onClose} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={s.head}>
            {view !== 'list' ? (
              <Pressable onPress={() => setView('list')} hitSlop={10} style={s.headBtn}>
                <Ionicons name="chevron-back" size={22} color="#fff" />
              </Pressable>
            ) : (
              <View style={s.headBtn} />
            )}
            <Text style={s.title}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} style={s.headBtn}>
              <Ionicons name="close" size={22} color="rgba(255,255,255,0.8)" />
            </Pressable>
          </View>

          {view === 'list' ? (
            <>
              <Text style={s.hint}>Gift dan teks ini tampil di room live. Penonton mengetuknya untuk mengirim gift.</Text>
              {items === null ? (
                <ActivityIndicator color="#fff" style={{ marginVertical: 40 }} />
              ) : (
                <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
                  {items.length === 0 ? <Text style={s.empty}>Belum ada gift tantangan.</Text> : null}
                  {items.map((c) => (
                    <View key={c.id} style={s.item}>
                      <Pressable style={s.itemMain} onPress={() => openText(c, c.text)}>
                        <GiftIcon icon={c.icon} imageUrl={c.imageUrl} size={40} />
                        <View style={{ flex: 1 }}>
                          <Text style={s.itemName} numberOfLines={1}>
                            {c.name}
                          </Text>
                          <Text style={s.itemText} numberOfLines={2}>
                            {c.text}
                          </Text>
                        </View>
                      </Pressable>
                      <Pressable onPress={() => remove(c)} hitSlop={10} style={s.del}>
                        <Ionicons name="trash-outline" size={20} color="#F87171" />
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              )}
              <Pressable onPress={openPick} disabled={(items?.length ?? 0) >= max} style={[{ marginTop: 14 }, (items?.length ?? 0) >= max && { opacity: 0.4 }]}>
                <LinearGradient colors={['#8B5CF6', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.cta}>
                  <Ionicons name="add" size={20} color="#fff" />
                  <Text style={s.ctaText}>{(items?.length ?? 0) >= max ? `Maksimal ${max} gift` : 'Tambah gift'}</Text>
                </LinearGradient>
              </Pressable>
            </>
          ) : null}

          {view === 'pick' ? (
            gifts === null ? (
              <ActivityIndicator color="#fff" style={{ marginVertical: 40 }} />
            ) : (
              <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                {gifts.map((g) => (
                  <Pressable key={g.id} onPress={() => openText(g, items?.find((i) => i.giftId === g.id)?.text ?? '')} style={s.pickRow}>
                    <GiftIcon icon={g.icon} imageUrl={g.imageUrl} size={40} />
                    <View style={{ flex: 1 }}>
                      <Text style={s.itemName} numberOfLines={1}>
                        {g.name}
                      </Text>
                      <Text style={s.itemText}>{g.price} koin</Text>
                    </View>
                    {used.has(g.id) ? <Ionicons name="checkmark-circle" size={20} color="#A78BFA" /> : <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.5)" />}
                  </Pressable>
                ))}
              </ScrollView>
            )
          ) : null}

          {view === 'text' && gift ? (
            <View style={{ gap: 14 }}>
              <View style={s.pickRow}>
                <GiftIcon icon={gift.icon} imageUrl={gift.imageUrl} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={s.itemName}>{gift.name}</Text>
                  <Text style={s.itemText}>{gift.price} koin</Text>
                </View>
              </View>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Contoh: Bernyanyi, Tiup ciuman, Goyang 10 detik"
                placeholderTextColor="rgba(255,255,255,0.4)"
                style={withFont(s.input)}
                maxLength={60}
                multiline
                autoFocus
              />
              <Text style={s.counter}>{text.length}/60</Text>
              <Pressable onPress={save} disabled={busy}>
                <LinearGradient colors={['#8B5CF6', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.cta}>
                  {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.ctaText}>Simpan</Text>}
                </LinearGradient>
              </Pressable>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  sheet: { backgroundColor: '#150E2B', borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 20, paddingTop: 14 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  headBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontFamily: F.medium, fontSize: 18 },
  hint: { color: 'rgba(255,255,255,0.6)', fontFamily: F.light, fontSize: 13, lineHeight: 19, marginBottom: 12 },
  empty: { color: 'rgba(255,255,255,0.5)', fontFamily: F.light, fontSize: 14, textAlign: 'center', paddingVertical: 28 },
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 16, marginBottom: 8, paddingRight: 12 },
  itemMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  itemName: { color: '#fff', fontFamily: F.medium, fontSize: 14 },
  itemText: { color: 'rgba(255,255,255,0.7)', fontFamily: F.light, fontSize: 13, marginTop: 1 },
  del: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(248,113,113,0.12)' },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 16, padding: 12, marginBottom: 8 },
  input: { color: '#fff', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14, minHeight: 80, fontFamily: F.regular, fontSize: 15, textAlignVertical: 'top' },
  counter: { color: 'rgba(255,255,255,0.45)', fontFamily: F.light, fontSize: 12, textAlign: 'right', marginTop: -8 },
  cta: { height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
  ctaText: { color: '#fff', fontFamily: F.medium, fontSize: 15 },
});
