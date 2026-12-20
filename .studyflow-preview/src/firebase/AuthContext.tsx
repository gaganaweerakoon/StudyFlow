import type React from 'react';
import type { CloudUserProfileInput, SanitizedUserProfileData } from './profileValidation';

export interface CloudUserProfile extends SanitizedUserProfileData {}

export interface OfflineAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface FirebaseAuthContextValue {
  user: OfflineAuthUser | null;
  cloudProfile: CloudUserProfile | null;
  authReady: boolean;
  signingIn: boolean;
  syncing: boolean;
  syncingProfile: boolean;
  authError: string;
  clearAuthError: () => void;
  signInWithGoogle: (seed?: Partial<CloudUserProfileInput>) => Promise<OfflineAuthUser | null>;
  signOutGoogle: () => Promise<void>;
  signOutFromGoogle: () => Promise<void>;
  saveCloudProfilePatch: (patch: Partial<CloudUserProfileInput>) => Promise<void>;
  syncProfileToCloud: (
    profile: Pick<
      CloudUserProfileInput,
      'displayName' | 'major' | 'theme' | 'accentColor' | 'density' | 'dailyGoalHours' | 'weeklyGoalHours'
    >,
  ) => Promise<void>;
}

export const AuthProvider = ({ children }: React.PropsWithChildren) => children;

const unavailable = async (): Promise<never> => {
  throw new Error('Accounts are unavailable in StudyFlow Offline');
};

const localAuth: FirebaseAuthContextValue = {
  user: null,
  authReady: true,
  syncing: false,
  signingIn: false,
  cloudProfile: null,
  syncingProfile: false,
  authError: '',
  clearAuthError: () => {},
  signInWithGoogle: unavailable,
  signOutGoogle: unavailable,
  signOutFromGoogle: unavailable,
  saveCloudProfilePatch: unavailable,
  syncProfileToCloud: unavailable,
};

export function useAuth(): FirebaseAuthContextValue {
  return localAuth;
}

export const useFirebaseAuth = useAuth;
