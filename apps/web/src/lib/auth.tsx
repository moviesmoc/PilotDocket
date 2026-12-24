import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';

export interface Workspace {
  membershipId: string;
  organisationId: string;
  organisationName: string;
  organisationType: string;
  role: string;
  permissions: string[];
  suspended: boolean;
}
export interface Me {
  user: { id: string; name: string; email: string; emailVerified: boolean; platformAdmin: boolean; notificationPrefs: { inApp: boolean; email: boolean } };
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  verificationRequests: { id: string; type: string; status: string; version: number; caseNumber?: string; submittedAt?: string; decidedAt?: string; publicReason?: string; requestedCorrections?: string[] }[];
  startupProfile: { id: string; name: string; status: string; identityReviewed: boolean; fieldReady: boolean; consentedDirectory: boolean; tags: string[] } | null;
  demo?: { businessNow: string; demoClockEnabled: boolean; label: string };
}

interface AuthContextValue {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<unknown>;
  login: (email: string, password: string) => Promise<Me>;
  logout: (redirectTo?: string) => Promise<void>;
  selectWorkspace: (membershipId: string | null) => Promise<Me>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const query = useQuery<Me | null>({
    queryKey: ['me'],
    retry: false,
    staleTime: 15_000,
    queryFn: async () => {
      try {
        return await api<Me>('/api/v1/auth/me');
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return null;
        throw e;
      }
    }
  });

  const clearNonMeQueries = async () => {
    const isNonMe = (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== 'me';
    await qc.cancelQueries({ predicate: isNonMe });
    qc.removeQueries({ predicate: isNonMe });
    qc.getMutationCache().clear();
  };

  useEffect(() => {
    const onUnauthorized = () => {
      const isNonMe = (q: { queryKey: readonly unknown[] }) => q.queryKey[0] !== 'me';
      void qc.cancelQueries({ predicate: isNonMe });
      qc.removeQueries({ predicate: isNonMe });
      qc.setQueryData(['me'], null);
    };
    window.addEventListener('pd:unauthorized', onUnauthorized);
    return () => window.removeEventListener('pd:unauthorized', onUnauthorized);
  }, [qc]);

  const login = async (email: string, password: string) => {
    const me = await api<Me>('/api/v1/auth/login', { body: { email, password } });
    await clearNonMeQueries();
    qc.setQueryData(['me'], me);
    return me;
  };
  const logout = async (redirectTo?: string) => {
    try { await api('/api/v1/auth/logout', { method: 'POST', body: {} }); } catch { /* session already gone */ }
    await clearNonMeQueries();
    // Navigate in the same tick before clearing ['me'] so protected layouts unmount
    // instead of redirecting to /sign-in?next=<current-route>.
    if (redirectTo) nav(redirectTo, { replace: true });
    // Keep the ['me'] query entry intact so AuthProvider's active observer stays subscribed
    // (qc.clear() destroys it and orphans the observer with stale logged-in user data).
    qc.setQueryData(['me'], null);
  };
  const selectWorkspace = async (membershipId: string | null) => {
    const me = await api<Me>('/api/v1/auth/me/workspace', { body: { membershipId } });
    qc.setQueryData(['me'], me);
    return me;
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] });

  return <AuthContext.Provider value={{ me: query.data ?? null, loading: query.isLoading, refresh, login, logout, selectWorkspace }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

const ROLE_HOME: Record<string, string> = {
  OFFICER: '/gov',
  STARTUP_MEMBER: '/startup',
  EXPERT: '/expert',
  VALIDATOR: '/validator',
  FINANCE: '/finance',
  PLATFORM_ADMIN: '/admin/verifications'
};

export function roleHome(role: string | null | undefined): string {
  return ROLE_HOME[role ?? ''] ?? '/account';
}

export function roleLabel(role: string | null | undefined): string {
  switch (role) {
    case 'OFFICER': return 'Department officer';
    case 'STARTUP_MEMBER': return 'Startup member';
    case 'EXPERT': return 'Expert evaluator';
    case 'VALIDATOR': return 'Independent validator';
    case 'FINANCE': return 'Finance reviewer';
    case 'PLATFORM_ADMIN': return 'Platform administrator';
    default: return 'Member';
  }
}
