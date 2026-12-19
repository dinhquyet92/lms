'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';

export interface Me { id: string; email: string; fullName: string; role: string; orgId: string | null }
const Ctx = createContext<{ me: Me | null; loaded: boolean; refresh: () => Promise<void> }>({ me: null, loaded: false, refresh: async () => {} });

export function MeProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loaded, setLoaded] = useState(false);
  const refresh = useCallback(async () => {
    try { setMe((await api<{ user: Me | null }>('/auth/me')).user); } catch { setMe(null); }
    setLoaded(true);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <Ctx.Provider value={{ me, loaded, refresh }}>{children}</Ctx.Provider>;
}
export const useMe = () => useContext(Ctx);
export const isStaff = (r?: string) => !!r && ['ADMIN', 'ACCOUNTANT', 'INSTRUCTOR', 'ORG_MANAGER'].includes(r);
