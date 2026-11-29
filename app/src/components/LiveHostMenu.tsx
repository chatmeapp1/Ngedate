import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { NO_BEAUTY, RESOLUTIONS, type Beauty, type ResolutionKey } from '@/lib/agoraLive';

type View_ = 'main' | 'beauty' | 'res' | 'edit';
const LEVELS = [0, 0.25, 0.5, 0.75, 1];
const BEAUTY_ROWS: { key: keyof Beauty; label: string }[] = [
  { key: 'smooth', label: 'Mulus' },
  { key: 'bright', label: 'Cerah' },
  { key: 'red', label: 'Merona' },
  { key: 'sharp', label: 'Tajam' },
];

interface Props {
  visible: boolean;
  onClose: () => void;
  bottomInset: number;
  muted: boolean;
  onToggleMute: () => void;
  onFlip: () => void;
  /** Efek & resolusi hanya ada untuk siaran Agora */
  agoraTools: boolean;
  beauty: Beauty;
  beautyOk: boolean;
  onBeauty: (b: Beauty) => void;
  res: ResolutionKey;
  onRes: (r: ResolutionKey) => void;
  title: string;
  onSaveTitle: (t: string) => Promise<void>;
}

/** Menu host saat live: balik kamera, mikropon, kecantikan, resolusi, dan edit judul ruang. */
export function LiveHostMenu(p: Props) {
  const [view, setView] = useState<View_>('main');
  const [draft, setDraft] = useState(p.title);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (p.visible) {
      setView('main');
      setDraft(p.title);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.visible]);

  const Item = ({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) => (
    <Pressable style={s.item} onPress={onPress}>
      <View style={s.icon}>
        <Ionicons name={icon} size={26} color="#fff" />
      </View>
      <Text style={s.label} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );

  const save = async () => {
    setSaving(true);
    try {
      await p.onSaveTitle(draft.trim());
      p.onClose();
    } catch (e) {
      Alert.alert('Gagal', e instanceof Error ? e.message : 'Judul tidak bisa disimpan');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={p.visible} transparent animationType="slide" onRequestClose={p.onClose}>
      <Pressable style={{ flex: 1 }} onPress={p.onClose} />
      <View style={[s.sheet, { paddingBottom: p.bottomInset + 18 }]}>
        {view === 'main' ? (
          <View style={s.grid}>
            <Item
              icon="camera-reverse-outline"
              label="Balik kamera"
              onPress={() => {
                p.onFlip();
                p.onClose();
              }}
            />
            <Item
              icon={p.muted ? 'mic-off' : 'mic'}
              label={p.muted ? 'Nyalakan mikropon' : 'Mikropon'}
              onPress={() => {
                p.onToggleMute();
                p.onClose();
              }}
            />
            {p.agoraTools ? <Item icon="sparkles-outline" label="Kecantikan" onPress={() => setView('beauty')} /> : null}
            {p.agoraTools ? <Item icon="contrast-outline" label="Resolusi" onPress={() => setView('res')} /> : null}
            <Item icon="create-outline" label="Edit ruang" onPress={() => setView('edit')} />
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            <Pressable onPress={() => setView('main')} style={s.back} hitSlop={8}>
              <Ionicons name="chevron-back" size={18} color="#fff" />
              <Text style={s.title}>{view === 'beauty' ? 'Kecantikan' : view === 'res' ? 'Resolusi' : 'Edit ruang'}</Text>
            </Pressable>

            {view === 'beauty' ? (
              <>
                {!p.beautyOk ? <Text style={s.warn}>Efek kecantikan belum didukung di HP atau versi app ini.</Text> : null}
                {BEAUTY_ROWS.map((r) => (
                  <View key={r.key} style={s.row}>
                    <Text style={s.rowLabel}>{r.label}</Text>
                    <View style={s.dots}>
                      {LEVELS.map((lv) => (
                        <Pressable key={lv} onPress={() => p.onBeauty({ ...p.beauty, [r.key]: lv })} style={[s.dot, p.beauty[r.key] === lv && s.dotOn]} hitSlop={4}>
                          <Text style={[s.dotText, p.beauty[r.key] === lv && { color: '#fff' }]}>{lv * 100}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ))}
                <Pressable onPress={() => p.onBeauty(NO_BEAUTY)} style={s.reset}>
                  <Text style={s.resetText}>Matikan semua efek</Text>
                </Pressable>
              </>
            ) : null}

            {view === 'res' ? (
              <>
                {(Object.keys(RESOLUTIONS) as ResolutionKey[]).map((k) => (
                  <Pressable key={k} onPress={() => p.onRes(k)} style={[s.opt, p.res === k && s.optOn]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.optLabel}>{RESOLUTIONS[k].label}</Text>
                      <Text style={s.optNote}>{RESOLUTIONS[k].note}</Text>
                    </View>
                    {p.res === k ? <Ionicons name="checkmark-circle" size={22} color="#A78BFA" /> : null}
                  </Pressable>
                ))}
              </>
            ) : null}

            {view === 'edit' ? (
              <>
                <TextInput value={draft} onChangeText={setDraft} placeholder="Judul room live" placeholderTextColor="rgba(255,255,255,0.5)" maxLength={60} style={s.input} />
                <Pressable onPress={save} disabled={saving} style={[s.save, saving && { opacity: 0.6 }]}>
                  <Text style={s.saveText}>Simpan</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  sheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 16 },
  item: { width: '25%', alignItems: 'center', gap: 8 },
  icon: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  label: { color: '#fff', fontSize: 11, fontWeight: '400', textAlign: 'center' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { color: '#fff', fontSize: 14, fontWeight: '500' },
  warn: { color: '#FCD34D', fontSize: 12, fontWeight: '400' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowLabel: { color: '#fff', width: 56, fontSize: 13, fontWeight: '400' },
  dots: { flex: 1, flexDirection: 'row', justifyContent: 'space-between' },
  dot: { minWidth: 44, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  dotOn: { backgroundColor: '#8B5CF6' },
  dotText: { color: 'rgba(255,255,255,0.75)', fontSize: 11, fontWeight: '400' },
  reset: { alignSelf: 'flex-start' },
  resetText: { color: '#C4B5FD', fontSize: 12, fontWeight: '400' },
  opt: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 14, padding: 14 },
  optOn: { borderWidth: 1, borderColor: '#A78BFA' },
  optLabel: { color: '#fff', fontSize: 14, fontWeight: '500' },
  optNote: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '400', marginTop: 2 },
  input: { color: '#fff', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 12, paddingHorizontal: 14, height: 46, fontSize: 14, fontWeight: '400' },
  save: { backgroundColor: '#8B5CF6', borderRadius: 24, height: 44, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontWeight: '500', fontSize: 14 },
});
