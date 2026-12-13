import { Redirect } from 'expo-router';
import { useState } from 'react';

/**
 * Target of the `ubuntu:///solo` deep link (tap on the widget when no
 * session is running): redirects to Home with a nonce; the screen
 * then starts a SOLO session as if the button had been tapped.
 */
export default function SoloDeepLink() {
  const [nonce] = useState(() => String(Date.now()));
  return <Redirect href={{ pathname: '/', params: { autosolo: nonce } }} />;
}
