import type { BottomTabBarButtonProps } from '@react-navigation/bottom-tabs';
import { useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';

/**
 * Tombol tab bawah dengan animasi gelembung: saat diketuk, lingkaran lembut membesar dari ikon lalu memudar,
 * dan ikon memantul kecil. Hanya tampilan; navigasi tetap lewat onPress bawaan.
 */
export function BubbleTab({ children, onPress, onLongPress, style, accessibilityLabel, accessibilityState, testID }: BottomTabBarButtonProps) {
  const bubble = useRef(new Animated.Value(0)).current;
  const bounce = useRef(new Animated.Value(1)).current;

  const play = () => {
    bubble.stopAnimation();
    bubble.setValue(0);
    Animated.timing(bubble, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    bounce.stopAnimation();
    bounce.setValue(0.82);
    Animated.spring(bounce, { toValue: 1, friction: 3.5, tension: 220, useNativeDriver: true }).start();
  };

  return (
    <Pressable
      onPress={(e) => {
        play();
        onPress?.(e);
      }}
      onLongPress={onLongPress ?? undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
      testID={testID}
      style={style}
    >
      <View pointerEvents="none" style={s.fill}>
        <Animated.View
          style={[
            s.bubble,
            {
              opacity: bubble.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.55, 0] }),
              transform: [{ scale: bubble.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1.45] }) }],
            },
          ]}
        />
        <Animated.View style={[s.fill, { transform: [{ scale: bounce }] }]}>{children}</Animated.View>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bubble: { position: 'absolute', top: 2, width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(167,139,250,0.45)' },
});
