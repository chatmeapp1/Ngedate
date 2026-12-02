import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { api } from '@/lib/api';
import type { Banner } from '@/lib/types';

const INTERVAL_MS = 4500;

/**
 * Banner beranda: gambar dari panel admin, berganti otomatis (geser manual juga bisa).
 * Ketuk banner: buka WhatsApp, halaman di app, atau tautan web sesuai pengaturan admin.
 */
export function HomeBanner({ horizontalPadding = 16, heightRatio = 0.3 }: { horizontalPadding?: number; heightRatio?: number }) {
  const { width: screenW } = useWindowDimensions();
  const [banners, setBanners] = useState<Banner[]>([]);
  const [idx, setIdx] = useState(0);
  const listRef = useRef<FlatList<Banner>>(null);
  const idxRef = useRef(0);
  const w = screenW - horizontalPadding * 2;
  const h = Math.round(w * heightRatio);

  useEffect(() => {
    api
      .get<Banner[]>('/api/banners')
      .then(setBanners)
      .catch(() => {});
  }, []);

  const goTo = useCallback((i: number, animated = true) => {
    idxRef.current = i;
    setIdx(i);
    listRef.current?.scrollToIndex({ index: i, animated });
  }, []);

  // Berganti otomatis; timer diulang tiap kali pengguna menggeser
  useEffect(() => {
    if (banners.length < 2) return;
    const t = setInterval(() => goTo((idxRef.current + 1) % banners.length), INTERVAL_MS);
    return () => clearInterval(t);
  }, [banners.length, idx, goTo]);

  const open = (b: Banner) => {
    if (b.linkType === 'whatsapp') Linking.openURL(`https://wa.me/${b.linkValue}`).catch(() => {});
    else if (b.linkType === 'route') router.push(b.linkValue as never);
    else if (b.linkType === 'url') Linking.openURL(b.linkValue).catch(() => {});
  };

  if (!banners.length) return null;
  return (
    <View style={{ height: h, borderRadius: 16, overflow: 'hidden', marginTop: 12 }}>
      <FlatList
        ref={listRef}
        data={banners}
        keyExtractor={(b) => String(b.id)}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_d, i) => ({ length: w, offset: w * i, index: i })}
        onMomentumScrollEnd={(e) => {
          const i = Math.round(e.nativeEvent.contentOffset.x / w);
          idxRef.current = i;
          setIdx(i);
        }}
        renderItem={({ item }) => (
          <Pressable onPress={() => open(item)} disabled={item.linkType === 'none'} style={{ width: w, height: h }}>
            <Image source={{ uri: item.imageUrl }} style={{ width: w, height: h }} contentFit="cover" transition={150} />
          </Pressable>
        )}
      />
      {banners.length > 1 ? (
        <View style={s.dots} pointerEvents="none">
          {banners.map((b, i) => (
            <View key={b.id} style={[s.dot, i === idx && s.dotOn]} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  dots: { position: 'absolute', bottom: 7, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 5 },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.55)' },
  dotOn: { width: 14, backgroundColor: '#fff' },
});
