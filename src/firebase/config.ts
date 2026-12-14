import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import defaultFirebaseConfig from '../../firebase-applet-config.json';

const firebaseConfig = import.meta.env.VITE_STUDYFLOW_FIREBASE_CONFIG
  ? JSON.parse(import.meta.env.VITE_STUDYFLOW_FIREBASE_CONFIG) as typeof defaultFirebaseConfig
  : defaultFirebaseConfig;

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  const databaseId = firebaseConfig.firestoreDatabaseId;
  if (typeof window === 'undefined') {
    return getFirestore(app, databaseId);
  }

  // Force HTTP long-polling in browser/iframe environments to prevent WebChannel
  // streaming timeouts ("Could not reach Cloud Firestore backend" after 10s)
  // caused by proxies, VPNs, antivirus HTTPS scanners, or restricted iframes.
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      databaseId,
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          localCache: memoryLocalCache(),
        },
        databaseId,
      );
    } catch {
      return getFirestore(app, databaseId);
    }
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function isFirestoreOfflineError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'firestore/unavailable' ||
    message.includes('client is offline') ||
    message.includes('could not reach cloud firestore backend') ||
    message.includes('backend didn\'t respond')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  _path: string | null,
): never {
  const message = isFirestoreOfflineError(error)
    ? 'Firestore is offline. Reconnect and retry.'
    : 'Firestore request failed. Check account access and retry.';
  throw new Error(JSON.stringify({ error: message, operationType }));
}
