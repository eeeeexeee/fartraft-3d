import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getDatabase, type Database } from 'firebase/database';

const env = import.meta.env;

const clean = (val: unknown): string =>
  typeof val === 'string'
    ? val.trim().replace(/^["']+|["',]+$/g, '')
    : '';

const firebaseConfig = {
  apiKey: clean(env.VITE_FIREBASE_API_KEY),
  authDomain: clean(env.VITE_FIREBASE_AUTH_DOMAIN),
  databaseURL: clean(env.VITE_FIREBASE_DATABASE_URL).replace(/\/+$/, ''),
  projectId: clean(env.VITE_FIREBASE_PROJECT_ID),
  storageBucket: clean(env.VITE_FIREBASE_STORAGE_BUCKET),
  messagingSenderId: clean(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
  appId: clean(env.VITE_FIREBASE_APP_ID),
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
