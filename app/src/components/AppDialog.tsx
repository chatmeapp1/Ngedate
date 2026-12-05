import { useFonts } from 'expo-font';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { closeDialog, subscribeDialog, type DialogButton, type DialogSpec } from '@/lib/dialog';
import { colors, gradients } from '@/lib/theme';

const F = { light: 'Poppins-Light', regular: 'Poppins-Regular', medium: 'Poppins-Medium' };

/** Dialog pengganti Alert bawaan Android: kartu putih, teks tipis, huruf Poppins. */
export function AppDialog() {
  useFonts({
    [F.light]: require('../../assets/fonts/Poppins-Light.ttf'),
    [F.regular]: require('../../assets/fonts/Poppins-Regular.ttf'),
    [F.medium]: require('../../assets/fonts/Poppins-Medium.ttf'),
  });
  const [spec, setSpec] = useState<DialogSpec | null>(null);
  const [visible, setVisible] = useState(false);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    return subscribeDialog((cur) => {
      if (cur) {
        setSpec(cur);
        setVisible(true);
        anim.setValue(0);
        Animated.timing(anim, { toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      } else {
        setVisible(false);
      }
    });
  }, [anim]);

  if (!spec) return null;

  const press = (b?: DialogButton) => {
    closeDialog();
    try {
      b?.onPress?.();
    } catch {
      /* abaikan */
    }
  };
  const cancelBtn = spec.buttons.find((b) => b.style === 'cancel');
  const backdrop = () => {
    if (cancelBtn) press(cancelBtn);
    else if (spec.cancelable) {
      closeDialog();
      spec.onDismiss?.();
    }
  };

  const buttons = spec.buttons.length ? spec.buttons : [{ text: 'OK' }];
  const stacked = buttons.length > 2;

  return (
    <Modal visible={visible} transparent animationType="none" statusBarTranslucent onRequestClose={backdrop}>
      <Animated.View style={[s.backdrop, { opacity: anim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={backdrop} />
        <Animated.View style={[s.card, { opacity: anim, transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }]}>
          <Text style={s.title}>{spec.title}</Text>
          {spec.message ? <Text style={s.msg}>{spec.message}</Text> : null}
          <View style={[s.row, stacked && { flexDirection: 'column' }]}>
            {buttons.map((b, i) => {
              const isCancel = b.style === 'cancel';
              const isDanger = b.style === 'destructive';
              const primary = !isCancel && !isDanger && (i === buttons.length - 1 || buttons.length === 1);
              return (
                <Pressable key={i} onPress={() => press(b)} style={[s.btnWrap, !stacked && { flex: 1 }]}>
                  {primary ? (
                    <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.btn}>
                      <Text style={[s.btnText, { color: '#fff' }]}>{b.text ?? 'OK'}</Text>
                    </LinearGradient>
                  ) : (
                    <View style={[s.btn, isDanger ? { backgroundColor: '#FDECEC' } : { backgroundColor: colors.surfaceAlt }]}>
                      <Text style={[s.btnText, { color: isDanger ? colors.danger : colors.textSub }]}>{b.text ?? 'OK'}</Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(17,10,30,0.5)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  card: { width: '100%', maxWidth: 340, backgroundColor: '#fff', borderRadius: 24, paddingHorizontal: 24, paddingTop: 26, paddingBottom: 20, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 12 },
  title: { fontFamily: F.medium, fontSize: 18, color: colors.text, textAlign: 'center' },
  msg: { fontFamily: F.light, fontSize: 14, lineHeight: 21, color: colors.textSub, textAlign: 'center', marginTop: 10 },
  row: { flexDirection: 'row', gap: 10, marginTop: 22 },
  btnWrap: { marginBottom: 0 },
  btn: { height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  btnText: { fontFamily: F.regular, fontSize: 14 },
});
