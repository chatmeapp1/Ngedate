import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { LiveBars } from '@/components/LiveBars';
import { Avatar } from '@/components/ui';
import { Verified } from '@/components/Verified';
import { countryName, flag } from '@/lib/countries';
import { compact } from '@/lib/format';
import { colors, gradients, radius } from '@/lib/theme';
import type { Host } from '@/lib/types';

const FRAME = require('../../assets/home/frame1.webp');
const FRAME_TOP = require('../../assets/home/frame2.webp');
const CROWN_L = require('../../assets/home/crown_l.webp');
const CROWN_R = require('../../assets/home/crown_r.webp');

/** Label kartu selain TOP HOST: HOT (banyak dilihat) didahulukan, lalu NEW (baru bergabung). */
function LabelPill({ kind, style }: { kind: 'hot' | 'new'; style?: object }) {
  const hot = kind === 'hot';
  return (
    <LinearGradient colors={hot ? ['#FF7A59', '#FF2D7E'] : ['#34D399', '#10B981']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.labelPill, style]}>
      <Text style={s.labelIcon}>{hot ? '🔥' : '✨'}</Text>
      <Text style={s.labelText}>{hot ? 'HOT' : 'NEW'}</Text>
    </LinearGradient>
  );
}

/** liveMode: kartu di tab Live: tanpa tombol pesan, TOP HOST di bawah label negara, dan judul live menggantikan harga pesan */
function HostCardBase({ host, online, onPress, onMessage, liveMode, small }: { host: Host; online?: boolean; onPress: () => void; onMessage: () => void; liveMode?: boolean; small?: boolean }) {
  const label: 'hot' | 'new' | null = host.topRank ? null : host.hot ? 'hot' : host.isNew ? 'new' : null;
  return (
    <Pressable onPress={host.liveId ? () => router.push({ pathname: '/live/[id]', params: { id: String(host.liveId), avatar: host.avatarUrl ?? '' } }) : onPress} style={({ pressed }) => [s.card, pressed && { transform: [{ scale: 0.98 }] }]}>
      {host.avatarUrl ? (
        <Image source={{ uri: host.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
      ) : (
        <LinearGradient colors={gradients.soft} style={[StyleSheet.absoluteFill, s.placeholder]}>
          <Avatar name={host.displayName} size={72} />
        </LinearGradient>
      )}
      <LinearGradient colors={gradients.photoFade} style={s.fade} />
      {/* Bingkai ornamen emas-ungu: bingkai khusus untuk TOP HOST (dengan mahkota) */}
      <Image source={host.topRank ? FRAME_TOP : FRAME} style={StyleSheet.absoluteFill} contentFit="fill" pointerEvents="none" />
      {host.topRank ? (
        <>
          <Image source={CROWN_L} style={s.crownL} contentFit="contain" pointerEvents="none" />
          <Image source={CROWN_R} style={s.crownR} contentFit="contain" pointerEvents="none" />
        </>
      ) : null}

      <View style={s.top}>
        {/* Sedang live: tanda sinyal hijau bergerak (ketuk kartu langsung masuk ke siaran). Selain itu bulat hijau = online, abu-abu = offline */}
        {host.liveId ? (
          <View style={s.liveTag}>
            <LiveBars size={13} />
            <Text style={s.liveTagText}>LIVE</Text>
            {host.liveTicket ? (
              <View style={s.lockTag}>
                <Ionicons name="lock-closed" size={9} color="#FDE68A" />
                <Text style={s.lockText}>{compact(host.liveTicket)}</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={[s.statusDot, { backgroundColor: (online ?? host.online) ? colors.online : '#9CA3AF' }]} />
        )}
        {host.countryCode ? (
          <View style={s.country}>
            <Text style={{ fontSize: 13 }}>{flag(host.countryCode)}</Text>
            <Text style={s.countryText} numberOfLines={1}>
              {countryName(host.countryCode)}
            </Text>
          </View>
        ) : null}
      </View>

      {liveMode && host.topRank ? (
        <LinearGradient colors={['#FFE27A', '#FFB300']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.topPillRight}>
          <Ionicons name="trophy" size={10} color="#7A4A00" />
          <Text style={s.topText}>TOP HOST</Text>
        </LinearGradient>
      ) : null}

      {liveMode && label ? <LabelPill kind={label} style={{ position: 'absolute', top: 46, right: 16 }} /> : null}

      <View style={s.bottom}>
        <View style={{ flex: 1 }}>
          {!liveMode && label ? <LabelPill kind={label} style={{ alignSelf: 'flex-start', marginBottom: 5 }} /> : null}
          {!liveMode && host.topRank ? (
            <LinearGradient colors={['#FFE27A', '#FFB300']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.topPill}>
              <Ionicons name="trophy" size={10} color="#7A4A00" />
              <Text style={s.topText}>TOP HOST</Text>
            </LinearGradient>
          ) : null}
          {!liveMode && host.liveId && host.liveTitle ? (
            <View style={s.titlePill}>
              <Text style={s.titleText} numberOfLines={1}>
                {host.liveTitle}
              </Text>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={[s.name, { flexShrink: 1 }, small && { fontSize: 15 }]} numberOfLines={1}>
              {host.displayName}
              {host.age ? <Text style={s.age}>  {host.age}</Text> : null}
            </Text>
            {host.verified ? <Verified size={15} /> : null}
          </View>
          {liveMode ? (
            <Text style={s.liveTitleText} numberOfLines={1}>
              {host.liveTitle || 'Live'}
            </Text>
          ) : null}
        </View>
        {liveMode ? null : (
          <Pressable onPress={onMessage} hitSlop={8}>
            <LinearGradient colors={['#C04BFF', '#7B2FF7']} style={[s.msgBtn, small && { width: 38, height: 38, borderRadius: 19 }]}>
              <Ionicons name="chatbubble-ellipses" size={small ? 19 : 22} color="#fff" />
            </LinearGradient>
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

export const HostCard = memo(HostCardBase);

const s = StyleSheet.create({
  card: {
    flex: 1,
    aspectRatio: 0.62,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  crownL: { position: 'absolute', top: -2, left: -2, width: 30, height: 27 },
  crownR: { position: 'absolute', top: -2, right: -2, width: 30, height: 27 },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '45%' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 16, gap: 6 },
  liveTag: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: 8, height: 24, borderRadius: radius.pill },
  lockTag: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: 2 },
  lockText: { color: '#FDE68A', fontSize: 10, fontWeight: '600' },
  liveTagText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  statusDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: '#fff' },
  online: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 8,
    height: 24,
    borderRadius: radius.pill,
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.online },
  onlineText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  country: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 8,
    height: 24,
    borderRadius: radius.pill,
    maxWidth: '62%',
  },
  countryText: { color: '#fff', fontSize: 11, fontWeight: '700', flexShrink: 1 },
  bottom: { position: 'absolute', left: 18, right: 16, bottom: 20, flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  topPill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3, marginBottom: 5 },
  topPillRight: { position: 'absolute', top: 46, right: 16, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 },
  liveTitleText: { color: 'rgba(255,255,255,0.92)', fontSize: 12.5, fontWeight: '500', marginTop: 4 },
  labelPill: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 },
  labelIcon: { fontSize: 10 },
  labelText: { color: '#fff', fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
  topText: { color: '#7A4A00', fontSize: 10, fontWeight: '600', letterSpacing: 0.4 },
  titlePill: { alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: 'rgba(37,99,235,0.6)', borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 3, marginBottom: 5 },
  titleText: { color: '#fff', fontSize: 11.5, fontWeight: '500' },
  name: { color: '#fff', fontSize: 17, fontWeight: '800' },
  age: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.85)' },
  msgBtn: { borderWidth: 1.5, borderColor: '#F5C453', width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
});
