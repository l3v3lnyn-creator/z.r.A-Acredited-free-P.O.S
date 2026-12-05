import { createClient } from "@supabase/supabase-js";
import { db, type LocalStoreUser } from "./db";
import { supabase, SUPABASE_URL, ANON_KEY } from "./supabase";
import type { Role } from "../hooks/useAuth";

export interface StoreUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  created_at: string;
}

const VALID_ROLES: Role[] = ["admin", "manager", "cashier", "viewer"];

function asRole(value: unknown): Role {
  return VALID_ROLES.includes(value as Role) ? (value as Role) : "cashier";
}

const cacheKey = (storeId: string, userId: string) => `${storeId}:${userId}`;

function toStoreUser(row: LocalStoreUser): StoreUser {
  return {
    id: row.user_id,
    email: row.email,
    full_name: row.full_name,
    role: asRole(row.role),
    is_active: row.is_active,
    created_at: row.created_at,
  };
}

async function cacheStoreUsers(storeId: string, rows: StoreUser[]): Promise<void> {
  if (rows.length === 0) return;
  const now = new Date().toISOString();
  await db.store_users.bulkPut(
    rows.map((row) => ({
      id: cacheKey(storeId, row.id),
      store_id: storeId,
      user_id: row.id,
      email: row.email,
      full_name: row.full_name,
      role: row.role,
      is_active: row.is_active,
      created_at: row.created_at || now,
      updated_at: now,
    })),
  );
}

async function readCachedStoreUsers(storeId: string): Promise<StoreUser[]> {
  const rows = await db.store_users.where({ store_id: storeId }).toArray();
  return rows
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map(toStoreUser);
}

/**
 * List the members of one store. This talks to Postgres directly and relies on
 * the store-aware RLS policies, so it never crosses into another store even if
 * the user belongs to several.
 */
export async function listStoreUsers(storeId: string): Promise<StoreUser[]> {
  const { data: members, error } = await supabase
    .from("store_members")
    .select("user_id, role, is_active, created_at")
    .eq("store_id", storeId)
    .order("created_at", { ascending: true });

  if (error) {
    const cached = await readCachedStoreUsers(storeId);
    if (cached.length > 0) return cached;
    throw new Error(error.message);
  }
  if (!members || members.length === 0) {
    await db.store_users.where({ store_id: storeId }).delete();
    return [];
  }

  const ids = members.map((m) => m.user_id as string);
  const { data: profiles, error: profileError } = await supabase
    .from("user_profiles")
    .select("id, email, full_name")
    .in("id", ids);

  // Offline / permission failure: keep the emails from the last successful
  // load instead of rendering an empty Users screen.
  const cached = profileError ? await readCachedStoreUsers(storeId) : [];
  const cachedById = new Map(cached.map((row) => [row.id, row]));
  const byId = new Map((profiles ?? []).map((p) => [p.id as string, p]));

  const rows = members.map((m) => {
    const profile = byId.get(m.user_id as string);
    const fallback = cachedById.get(m.user_id as string);
    return {
      id: m.user_id as string,
      email: (profile?.email as string) ?? fallback?.email ?? "",
      full_name: (profile?.full_name as string) ?? fallback?.full_name ?? "",
      role: asRole(m.role),
      is_active: Boolean(m.is_active),
      created_at: m.created_at as string,
    };
  });

  await cacheStoreUsers(storeId, rows);
  return rows;
}

interface CreateUserInput {
  storeId: string;
  email: string;
  password: string;
  fullName: string;
  role: Role;
}

/**
 * Create a brand-new account and add it to the store. A throwaway Supabase
 * client is used for sign-up so the administrator's own session is untouched.
 */
export async function createStoreUser({
  storeId,
  email,
  password,
  fullName,
  role,
}: CreateUserInput): Promise<StoreUser> {
  const finalRole = asRole(role);
  const provisioner = createClient(SUPABASE_URL, ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data, error } = await provisioner.auth.signUp({
    email: email.trim(),
    password,
    options: { data: { full_name: fullName.trim() } },
  });

  if (error) {
    const message = /already registered|already exists|User already/i.test(error.message)
      ? "An account with this email already exists. Sign in as that user to join a store, or use a different email."
      : error.message;
    throw new Error(message);
  }

  const userId = data.user?.id;
  const identities = data.user?.identities;

  if (!userId || (Array.isArray(identities) && identities.length === 0)) {
    throw new Error(
      "An account with this email already exists. Use a different email, or have that user sign in and join this store.",
    );
  }

  // Add the membership first so the RLS "can_manage_profile" check succeeds.
  const { error: memberError } = await supabase.from("store_members").insert({
    store_id: storeId,
    user_id: userId,
    role: finalRole,
    is_active: true,
  });

  if (memberError) {
    throw new Error(
      memberError.message.includes("duplicate key")
        ? "That user is already a member of this store."
        : memberError.message,
    );
  }

  // Best effort: keep the profile display name/role in sync. The membership
  // row above is what actually grants access.
  await supabase
    .from("user_profiles")
    .update({
      full_name: fullName.trim(),
      role: finalRole,
      is_active: true,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId);

  await provisioner.auth.signOut().catch(() => undefined);

  const created: StoreUser = {
    id: userId,
    email: email.trim(),
    full_name: fullName.trim(),
    role: finalRole,
    is_active: true,
    created_at: new Date().toISOString(),
  };
  await cacheStoreUsers(storeId, [created]);
  return created;
}

interface AddExistingUserInput {
  storeId: string;
  email: string;
  role: Role;
}

/**
 * Attach an account that already exists to this store. The lookup happens in
 * the database (auth.users is not client-readable) and the RPC refuses callers
 * who are not administrators of the target store.
 */
export async function addExistingUserToStore({
  storeId,
  email,
  role,
}: AddExistingUserInput): Promise<string> {
  const { data, error } = await supabase.rpc("add_store_member_by_email", {
    p_store_id: storeId,
    p_email: email.trim(),
    p_role: asRole(role),
  });

  if (error) throw new Error(error.message);
  const userId = data as string;
  const now = new Date().toISOString();
  await db.store_users.put({
    id: cacheKey(storeId, userId),
    store_id: storeId,
    user_id: userId,
    email: email.trim(),
    full_name: "",
    role: asRole(role),
    is_active: true,
    created_at: now,
    updated_at: now,
  });
  return userId;
}

interface UpdateUserInput {
  storeId: string;
  userId: string;
  fullName?: string;
  role?: Role;
  isActive?: boolean;
}

export async function updateStoreUser({
  storeId,
  userId,
  fullName,
  role,
  isActive,
}: UpdateUserInput): Promise<void> {
  if (fullName !== undefined) {
    const { error } = await supabase
      .from("user_profiles")
      .update({ full_name: fullName, updated_at: new Date().toISOString() })
      .eq("id", userId);
    if (error) throw new Error(error.message);
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (role !== undefined) patch.role = asRole(role);
  if (isActive !== undefined) patch.is_active = isActive;

  const { error } = await supabase
    .from("store_members")
    .update(patch)
    .eq("store_id", storeId)
    .eq("user_id", userId);

  if (error) throw new Error(error.message);

  const cached = await db.store_users.get(cacheKey(storeId, userId));
  if (cached) {
    await db.store_users.put({
      ...cached,
      full_name: fullName ?? cached.full_name,
      role: role !== undefined ? asRole(role) : cached.role,
      is_active: isActive ?? cached.is_active,
      updated_at: new Date().toISOString(),
    });
  }
}

export async function removeStoreUser(storeId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from("store_members")
    .delete()
    .eq("store_id", storeId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  await db.store_users.delete(cacheKey(storeId, userId));
}
