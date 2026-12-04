"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  KnockClient,
  type KnockClientOptions,
  type KnockSession,
  type KnockUser,
} from "./client";

interface KnockContextValue {
  client: KnockClient;
  isLoaded: boolean;
  isSignedIn: boolean;
  user: KnockUser | null;
  session: KnockSession | null;
  error: Error | null;
  signIn: () => Promise<void>;
  signUp: () => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<string | null>;
  getAccessToken: (options?: { refresh?: boolean }) => Promise<string | null>;
}

const KnockContext = createContext<KnockContextValue | null>(null);

export interface KnockProviderProps extends KnockClientOptions {
  children: ReactNode;
  autoRefresh?: boolean;
}

export function KnockProvider({
  children,
  autoRefresh = true,
  ...options
}: KnockProviderProps) {
  const client = useMemo(
    () => new KnockClient(options),
    [
      options.baseUrl,
      options.environmentId,
      options.redirectUri,
      options.tokenStorage,
      options.fetchTimeoutMs,
      options.scopes?.join(" "),
    ],
  );

  const [snapshot, setSnapshot] = useState(client.getSnapshot());

  useEffect(() => {
    const unsubscribe = client.subscribe(() => {
      setSnapshot(client.getSnapshot());
    });

    void client.initialize();

    return unsubscribe;
  }, [client]);

  useEffect(() => {
    if (!autoRefresh || !snapshot.isSignedIn || !snapshot.session) return;

    const delay = Math.max(
      1_000,
      snapshot.session.expiresAt - Date.now() - 60_000,
    );

    const timer = window.setTimeout(() => {
      void client.refresh().catch(() => undefined);
    }, delay);

    return () => window.clearTimeout(timer);
  }, [autoRefresh, client, snapshot.isSignedIn, snapshot.session?.expiresAt]);

  const value = useMemo<KnockContextValue>(() => ({
    client,
    isLoaded: snapshot.isLoaded,
    isSignedIn: snapshot.isSignedIn,
    user: snapshot.user,
    session: snapshot.session,
    error: snapshot.error,
    signIn: () => client.signIn(),
    signUp: () => client.signUp(),
    signOut: () => client.signOut(),
    refresh: () => client.refresh(),
    getAccessToken: (tokenOptions) => client.getAccessToken(tokenOptions),
  }), [client, snapshot]);

  return (
    <KnockContext.Provider value={value}>
      {children}
    </KnockContext.Provider>
  );
}

export function useAuth(): KnockContextValue {
  const context = useContext(KnockContext);

  if (!context) {
    throw new Error("useAuth must be used inside KnockProvider.");
  }

  return context;
}

export function useUser() {
  const { isLoaded, isSignedIn, user } = useAuth();

  return { isLoaded, isSignedIn, user };
}

export function useSession() {
  const {
    isLoaded,
    isSignedIn,
    session,
    refresh,
    getAccessToken,
  } = useAuth();

  return {
    isLoaded,
    isSignedIn,
    session,
    refresh,
    getToken: getAccessToken,
  };
}