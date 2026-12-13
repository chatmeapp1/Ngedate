import { Text as RNText, TextInput as RNTextInput } from 'react-native';

/** <Text> TANPA terjemahan: dipakai untuk isi buatan pengguna (pesan, bio, komentar). */
export function RawText(props: ComponentProps<typeof RNText>) {
  return <RNText {...props} style={withFont(props.style)} />;
}
import type { ComponentProps, Ref } from 'react';
import { withFont } from '@/lib/font';
import { tr, trChildren } from '@/lib/i18n';

/** <Text> yang menerjemahkan isinya sesuai bahasa aplikasi (lihat lib/i18n.ts). */
export function Text({ children, ...rest }: ComponentProps<typeof RNText>) {
  return <RNText {...rest} style={withFont(rest.style)}>{trChildren(children) as typeof children}</RNText>;
}

/** <TextInput> yang menerjemahkan placeholder-nya. */
export function TextInput({ placeholder, ...rest }: ComponentProps<typeof RNTextInput> & { ref?: Ref<RNTextInput> }) {
  return <RNTextInput {...rest} style={withFont(rest.style)} placeholder={placeholder ? tr(placeholder) : placeholder} />;
}
