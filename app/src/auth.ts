import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import { loadSettings, saveSettings, User } from './api';

/**
 * Google sign-in. The Web client ID comes from the server (/auth/config), so you never
 * have to rebuild the app when it changes. The ID token Google gives us is sent to the
 * server, which checks it and returns our own session token.
 */
let configuredFor = '';

async function configure(serverUrl: string): Promise<void> {
  const res = await fetch(serverUrl + '/auth/config');
  if (!res.ok) throw new Error(`Server nahi mila (${res.status}). URL check karo.`);
  const { google_client_id } = (await res.json()) as { google_client_id: string };
  if (!google_client_id) throw new Error('Server .env mein GOOGLE_CLIENT_ID set nahi hai');
  if (configuredFor !== google_client_id) {
    GoogleSignin.configure({ webClientId: google_client_id, scopes: ['email', 'profile'] });
    configuredFor = google_client_id;
  }
}

/** Returns the user, or null if they closed the Google popup. */
export async function signInWithGoogle(): Promise<User | null> {
  const s = await loadSettings();
  if (!s.serverUrl) throw new Error('Pehle server URL daalo');
  await configure(s.serverUrl);
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

  let idToken: string | null = null;
  try {
    const r = await GoogleSignin.signIn();
    if (!isSuccessResponse(r)) return null; // cancelled
    idToken = r.data.idToken;
  } catch (e) {
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.IN_PROGRESS) return null;
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new Error('Google Play Services nahi hai');
      // DEVELOPER_ERROR almost always = Android client / SHA-1 missing in Google Cloud
      if (String(e.code) === '10' || /DEVELOPER_ERROR/i.test(String(e.message)))
        throw new Error('Google setup adhoora hai: Android OAuth client (package + SHA-1) Google Cloud mein add karo.');
    }
    throw e;
  }
  if (!idToken) throw new Error('Google ne ID token nahi diya (webClientId check karo)');

  const res = await fetch(s.serverUrl + '/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id_token: idToken }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    await GoogleSignin.signOut().catch(() => {});
    throw new Error(body.detail || `Login fail (${res.status})`);
  }
  await saveSettings({ token: body.token, user: body.user });
  return body.user as User;
}

export async function signOut(): Promise<void> {
  await GoogleSignin.signOut().catch(() => {});
  await saveSettings({ token: '', user: null });
}
