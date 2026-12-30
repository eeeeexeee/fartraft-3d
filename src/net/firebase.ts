import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getDatabase, type Database } from 'firebase/database';

const env = import.meta.env;

const firebaseConfig = {
  apiKey: (env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() ?? '',
  authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() ?? '',
  databaseURL: (env.VITE_FIREBASE_DATABASE_URL as string | undefined)?.trim() ?? '',
  projectId: (env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() ?? '',
  storageBucket: (env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() ?? '',
  messagingSenderId: (env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() ?? '',
  appId: (env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() ?? '',
};

/** True only when minimum required Firebase RTDB config keys are populated in `.env`. */
export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.databaseURL &&
    firebaseConfig.projectId,
);

let cachedApp: FirebaseApp | null = null;
let cachedDb: Database | null = null;

export function getFirebaseDb(): Database | null {
  if (!isFirebaseConfigured) return null;
  if (cachedDb) return cachedDb;
  try {
    cachedApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
    cachedDb = getDatabase(cachedApp);
    return cachedDb;
  } catch (err) {
    console.warn('[FartRaft] Firebase initialization failed; falling back to Local Test Mode.', err);
    return null;
  }
}
