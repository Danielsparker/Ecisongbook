import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, browserPopupRedirectResolver } from 'firebase/auth';
import { getFirestore, collection, addDoc, serverTimestamp, query, orderBy, onSnapshot, doc, getDoc, setDoc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function getFirebaseAuthErrorMessage(error: unknown): string {
  const code = (error as any)?.code ? String((error as any).code) : '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';

  switch (code) {
    case 'auth/unauthorized-domain':
      return hostname
        ? `Sign-in is blocked because "${hostname}" is not in Firebase Authorized Domains. Add "${hostname}" in Firebase Console → Authentication → Settings → Authorized domains.`
        : 'Sign-in is blocked because this domain is not in Firebase Authorized Domains.';
    case 'auth/popup-blocked':
      return 'The Google sign-in popup was blocked by your browser. Please allow popups for this site and click Sign In again.';
    case 'auth/popup-closed-by-user':
      return 'The sign-in popup closed before completing Google sign-in. Please allow popups and try again.';
    case 'auth/cancelled-popup-request':
      return 'A previous sign-in request was cancelled. Click Sign In to try again.';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled for this Firebase project yet.';
    case 'auth/network-request-failed':
      return 'Network error while reaching Google Sign-In. Please check your connection and try again.';
    default: {
      const msg = error instanceof Error ? error.message : String(error || '');
      return msg || 'Unable to sign in with Google right now. Please try again.';
    }
  }
}

// Test Firestore connection on boot as per Firebase guidelines
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'presentation', 'active'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn("Firestore client is offline, operating from cache until reconnected.");
    }
    return false;
  }
}

// Safely probe connection without blocking application initialization
if (typeof window !== 'undefined') {
  setTimeout(() => {
    testFirestoreConnection().catch(() => {});
  }, 1000);
}

let loginInProgress = false;

export const loginWithGoogle = async () => {
  if (loginInProgress) {
    console.warn("Login already in progress");
    return null;
  }
  
  loginInProgress = true;
  try {
    const result = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    const user = result.user;
    
    // Create user profile document non-blockingly so Firestore validation issues never abort Auth
    try {
      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      
      if (!userSnap.exists() && user.email) {
        const safeDisplayName = (
          (user.displayName && user.displayName.trim()) ||
          user.email.split('@')[0] ||
          'Worshipper'
        ).slice(0, 99);
        await setDoc(userRef, {
          displayName: safeDisplayName,
          email: user.email,
          photoURL: user.photoURL || '',
          role: 'user',
          createdAt: serverTimestamp()
        });
      }
    } catch (profileErr) {
      console.warn("User profile sync skipped after sign-in:", profileErr);
    }
    return user;
  } catch (error: any) {
    const code = error?.code ? String(error.code) : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/unauthorized-domain') {
      console.warn("Sign-in notice:", code, error?.message || '');
    } else {
      console.error("Login failed:", error);
    }
    throw error;
  } finally {
    loginInProgress = false;
  }
};

export const logout = () => signOut(auth);

// Error handling helper as per system instructions
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: any[];
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
