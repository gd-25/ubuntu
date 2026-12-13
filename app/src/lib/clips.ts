import * as WebBrowser from 'expo-web-browser';

import { supabase } from '@/lib/supabase';

/** Opens an episode's video clip (1 h signed URL, in-app browser player). */
export async function openEpisodeClip(clipPath: string): Promise<void> {
  const { data, error } = await supabase.storage.from('clips').createSignedUrl(clipPath, 3600);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message ?? 'Clip indisponible.');
  }
  await WebBrowser.openBrowserAsync(data.signedUrl);
}
