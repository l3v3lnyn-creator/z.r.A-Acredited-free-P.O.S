import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { db } from "../lib/db";

const SNAPSHOT_KEY = "auth_snapshot";
const OFFLINE_GRACE_DAYS = 365;

const snapshotKeyFor = (email: string) => `auth_snapshot:${email.trim().toLowerCase()}`;

// ── Offline password verifier ────────────────────────────────────────────────
// The password itself is never stored. A PBKDF2-SHA256 hash plus a random salt
// is kept in the local snapshot so offline sign-in can still check the password.

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/.{2}/g)?.map((h) => parseInt(h, 16)) ?? []);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 120_000, hash: "SHA-256" },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

export type Role = "admin" | "manager" | "cashier" | "viewer";

export interface StoreSummary {
  id: string;
  name: string;
  slug: string;
  role: Role;
  currencyCode: string;
  currencySymbol: string;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  activeStoreId: string | null;
  stores: StoreSummary[];
}

export interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signUp: (
    email: string,
    password: string,
    fullName: string,
    storeName: string
  ) => Promise<{ ok: boolean; error?: string; needsEmailConfirmation?: boolean }>;
  signOut: () => Promise<void>;
  createStore: (name: string) => Promise<{ ok: boolean; error?: string }>;
  switchStore: (storeId: string) => Promise<{ ok: boolean; error?: string }>;
  refresh: () => Promise<void>;
}

function asRole(value: unknown): Role {
  return value === "admin" || value === "manager" || value === "cashier" || value === "viewer"
    ? value
    : "viewer";
}

interface SnapshotValue {
  user?: AuthUser;
  cachedAt?: string;
  passwordHash?: string;
  passwordSalt?: string;
}

function readSnapshot(value: SnapshotValue | undefined, match: (u: AuthUser) => boolean): AuthUser | null {
  if (!value?.user || !match(value.user)) return null;
  const cachedAt = value.cachedAt ? new Date(value.cachedAt).getTime() : 0;
  const ageDays = (Date.now() - cachedAt) / 86_400_000;
  if (!cachedAt || ageDays > OFFLINE_GRACE_DAYS) return null;
  return value.user;
}

/** Persist the profile so the till can sign in / resume offline. */
async function saveAuthSnapshot(user: AuthUser): Promise<void> {
  try {
    const emailKey = snapshotKeyFor(user.email);
    const prevEmail = (await db.meta.get(emailKey))?.value as SnapshotValue | undefined;
    const prevActive = (await db.meta.get(SNAPSHOT_KEY))?.value as SnapshotValue | undefined;
    const credential = prevEmail?.passwordHash
      ? { passwordHash: prevEmail.passwordHash, passwordSalt: prevEmail.passwordSalt }
      : prevActive?.passwordHash
        ? { passwordHash: prevActive.passwordHash, passwordSalt: prevActive.passwordSalt }
        : {};

    const value = { user, cachedAt: new Date().toISOString(), ...credential };
    await db.meta.put({ key: SNAPSHOT_KEY, value });
    await db.meta.put({ key: emailKey, value });
  } catch {
    /* non-fatal */
  }
}

/** Remember a password verifier (never the password) for offline sign-in. */
async function saveCredential(email: string, password: string): Promise<void> {
  try {
    const salt = randomSalt();
    const hash = await hashPassword(password, salt);
    const emailKey = snapshotKeyFor(email);

    for (const key of [SNAPSHOT_KEY, emailKey]) {
      const row = await db.meta.get(key);
      const value = row?.value as SnapshotValue | undefined;
      if (!value?.user) continue;
      if (key !== SNAPSHOT_KEY && value.user.email.trim().toLowerCase() !== email.trim().toLowerCase()) continue;
      await db.meta.put({ key, value: { ...value, passwordHash: hash, passwordSalt: salt } });
    }
  } catch {
    /* non-fatal: offline sign-in falls back to trust-on-first-use */
  }
}

/**
 * Verify an offline password. Returns:
 *  - "ok"        password matches the stored hash
 *  - "tofu"      no hash stored yet (legacy snapshot); caller may trust and store one
 *  - "bad"       password does not match
 */
async function verifyOfflinePassword(email: string, password: string): Promise<"ok" | "tofu" | "bad"> {
  try {
    const row = await db.meta.get(snapshotKeyFor(email));
    const value = row?.value as SnapshotValue | undefined;
    if (!value?.passwordHash || !value.passwordSalt) return "tofu";
    const hash = await hashPassword(password, value.passwordSalt);
    return hash === value.passwordHash ? "ok" : "bad";
  } catch {
    // If Web Crypto is unavailable, don't lock the user out of their own till.
    return "tofu";
  }
}

/** Last active session (used to resume on app start). */
async function loadAuthSnapshot(userId: string): Promise<AuthUser | null> {
  try {
    const row = await db.meta.get(SNAPSHOT_KEY);
    return readSnapshot(row?.value as SnapshotValue | undefined, (u) => u.id === userId);
  } catch {
    return null;
  }
}

/** Any valid last-active session, regardless of user id (offline resume). */
async function loadAnySnapshot(): Promise<AuthUser | null> {
  try {
    const row = await db.meta.get(SNAPSHOT_KEY);
    return readSnapshot(row?.value as SnapshotValue | undefined, () => true);
  } catch {
    return null;
  }
}

/** Per-email snapshot used for offline sign-in after sign-out. */
async function loadSnapshotByEmail(email: string): Promise<AuthUser | null> {
  try {
    const row = await db.meta.get(snapshotKeyFor(email));
    return readSnapshot(row?.value as SnapshotValue | undefined, () => true);
  } catch {
    return null;
  }
}

/** Clear only the last-active session; keep per-email snapshots for offline re-login. */
async function clearActiveSession(): Promise<void> {
  try {
    await db.meta.delete(SNAPSHOT_KEY);
  } catch {
    /* non-fatal */
  }
}

function isNetworkError(message: string | undefined): boolean {
  if (!message) return false;
  return /fetch|network|failed to send|timeout|load failed|offline/i.test(message);
}

export function useAuth(): AuthState {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchProfile = useCallback(async (uid: string): Promise<AuthUser | null> => {
    try {
      let { data, error } = await supabase
        .from("user_profiles")
        .select("id, email, full_name, is_active, active_store_id")
        .eq("id", uid)
        .maybeSingle();

      if (!error && !data) {
        await supabase.rpc("ensure_user_profile");
        const retry = await supabase
          .from("user_profiles")
          .select("id, email, full_name, is_active, active_store_id")
          .eq("id", uid)
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error || !data) return null;

      const { data: memberships } = await supabase
        .from("store_members")
        .select("store_id, role, is_active, stores(id, name, slug, currency_code, currency_symbol, is_active)")
        .eq("user_id", uid);

      const stores: StoreSummary[] = (memberships ?? [])
        .filter((m) => m.is_active && m.stores && (m.stores as { is_active?: boolean }).is_active !== false)
        .map((m) => {
          const store = m.stores as unknown as {
            id: string;
            name: string;
            slug: string;
            currency_code: string;
            currency_symbol: string;
          };
          return {
            id: store.id,
            name: store.name,
            slug: store.slug,
            role: asRole(m.role),
            currencyCode: store.currency_code,
            currencySymbol: store.currency_symbol,
          };
        });

      const activeStoreId =
        stores.find((s) => s.id === data.active_store_id)?.id ?? stores[0]?.id ?? null;
      const activeRole = stores.find((s) => s.id === activeStoreId)?.role ?? "viewer";

      const profile: AuthUser = {
        id: data.id,
        email: data.email,
        fullName: data.full_name,
        role: activeRole,
        isActive: data.is_active,
        activeStoreId,
        stores,
      };

      await saveAuthSnapshot(profile);
      return profile;
    } catch {
      // Network / fetch failure: signal "no profile" so callers fall back to cache.
      return null;
    }
  }, []);

  const refresh = useCallback(async () => {
    const { data: sess } = await supabase.auth.getSession();
    if (!sess.session?.user) {
      const cached = await loadAnySnapshot();
      setUser(cached);
      return;
    }
    const profile = await fetchProfile(sess.session.user.id);
    if (!profile) {
      const fallback = await loadAuthSnapshot(sess.session.user.id);
      setUser(fallback);
      return;
    }
    if (!profile.isActive) {
      await supabase.auth.signOut();
      setUser(null);
      return;
    }
    setUser(profile);
  }, [fetchProfile]);

  useEffect(() => {
    let mounted = true;

    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      if (sess.session?.user) {
        const profile = await fetchProfile(sess.session.user.id);
        if (!profile) {
          const fallback = await loadAuthSnapshot(sess.session.user.id);
          if (mounted) setUser(fallback);
        } else if (!profile.isActive) {
          await supabase.auth.signOut();
        } else if (mounted) {
          setUser(profile);
        }
      } else {
        // No Supabase session (e.g. signed in offline previously): resume cache.
        const cached = await loadAnySnapshot();
        if (mounted) setUser(cached);
      }
      if (mounted) setLoading(false);
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      (async () => {
        if (event === "SIGNED_OUT" || !session?.user) {
          setUser(null);
          return;
        }
        if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
          const profile = await fetchProfile(session.user.id);
          if (!profile) {
            const fallback = await loadAuthSnapshot(session.user.id);
            if (fallback) setUser(fallback);
          } else if (!profile.isActive) {
            await supabase.auth.signOut();
            setUser(null);
          } else {
            setUser(profile);
          }
        }
      })();
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const signIn = useCallback(async (email: string, password: string) => {
    // Online path first.
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      try {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (!error) {
          // Remember a verifier so this device can sign in offline later.
          const { data: sess } = await supabase.auth.getSession();
          const uid = sess.session?.user?.id;
          if (uid) {
            const profile = await fetchProfile(uid);
            await saveCredential(profile?.email ?? email, password);
          } else {
            await saveCredential(email, password);
          }
          return { ok: true };
        }
        if (!isNetworkError(error.message)) {
          return { ok: false, error: error.message };
        }
        // Network error: fall through to offline cache below.
      } catch {
        // fall through to offline cache
      }
    }

    // Offline path: restore a previously cached profile for this email.
    const cached = await loadSnapshotByEmail(email);
    if (!cached) {
      return {
        ok: false,
        error: "No offline session for this account. Connect to the internet and sign in once first.",
      };
    }

    const check = await verifyOfflinePassword(email, password);
    if (check === "bad") {
      return { ok: false, error: "Incorrect password. Check it and try again, or reconnect to sign in online." };
    }
    if (check === "tofu") {
      // Legacy snapshot without a verifier: trust this first offline attempt and
      // store a hash so the next offline sign-in is checked.
      await saveCredential(email, password);
    }

    await saveAuthSnapshot(cached);
    setUser(cached);
    return { ok: true };
  }, [fetchProfile]);

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      /* offline sign-out is fine */
    }
    // Clear the active session so the next person must sign in, but keep the
    // per-email snapshots so the same user can sign back in offline.
    await clearActiveSession();
    setUser(null);
  }, []);

  const createStore = useCallback(async (name: string) => {
    const { data, error } = await supabase.rpc("create_store", { p_name: name });
    if (error) return { ok: false, error: error.message };

    const created = Array.isArray(data) ? data[0] : data;
    if (created?.id) {
      await supabase.rpc("set_active_store", { p_store_id: created.id });
    }

    await refresh();
    return { ok: true };
  }, [refresh]);

  const signUp = useCallback(
    async (email: string, password: string, fullName: string, storeName: string) => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });
      if (error) return { ok: false, error: error.message };

      if (!data.session) return { ok: true, needsEmailConfirmation: true };

      const { data: storeData, error: storeError } = await supabase.rpc("create_store", { p_name: storeName });
      if (storeError) return { ok: false, error: storeError.message };

      const created = Array.isArray(storeData) ? storeData[0] : storeData;
      if (created?.id) {
        await supabase.rpc("set_active_store", { p_store_id: created.id });
      }

      await refresh();
      return { ok: true };
    },
    [refresh]
  );

  const switchStore = useCallback(async (storeId: string) => {
    const { error } = await supabase.rpc("set_active_store", { p_store_id: storeId });
    if (error) return { ok: false, error: error.message };
    await refresh();
    return { ok: true };
  }, [refresh]);

  return { user, loading, signIn, signUp, signOut, createStore, switchStore, refresh };
}
