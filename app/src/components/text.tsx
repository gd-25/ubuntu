import {
  Text as RNText,
  TextInput as RNTextInput,
  StyleSheet,
  type TextInputProps,
  type TextProps,
} from 'react-native';

/** The app's single pixel font (Pokemon Classic, one weight). */
export const APP_FONT = 'PokemonClassic';

/**
 * Text/TextInput with the pixel font enforced. The base is applied
 * LAST: an inherited fontWeight would make iOS fall back to the system font.
 */
export function Text({ style, ...props }: TextProps) {
  return <RNText {...props} style={[style, styles.base]} />;
}

export function TextInput({ style, ...props }: TextInputProps) {
  return <RNTextInput {...props} style={[style, styles.base]} />;
}

const styles = StyleSheet.create({
  base: { fontFamily: APP_FONT, fontWeight: 'normal' },
});
