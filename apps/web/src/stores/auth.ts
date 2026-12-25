import { create } from 'zustand';
import type { PublicUser } from '@krikbuzz/shared';
import { registerTokenGetter } from '../lib/api';

const STORAGE_KEY = 'kb_auth_v1';

interface PersistedAuth {
  token: string;
  user: PublicUser;
}

function readStored(): PersistedAuth | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedAuth;
    if (typeof parsed.token === 'string' && parsed.user?.id) return parsed;
    return null;
  } catch {
    return null;
  }
}

interface AuthState {
  token: string | null;
  user: PublicUser | null;
  setSession: (token: string, user: PublicUser) => void;
  clearSession: () => void;
}

const initial = typeof window !== 'undefined' ? readStored() : null;

export const useAuthStore = create<AuthState>((set) => ({
  token: initial?.token ?? null,
  user: initial?.user ?? null,
  setSession: (token, user) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, user }));
    } catch {
      // Ignore storage error.
    }
    set({ token, user });
  },
  clearSession: () => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage error.
    }
    set({ token: null, user: null });
  },
}));

registerTokenGetter(() => useAuthStore.getState().token);
