import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const VALID_ROLES = ["admin", "manager", "cashier", "viewer"];

interface CallerContext {
  storeId: string;
  role: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const anonKey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

    const caller = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
    const { data: callerData } = await caller.auth.getUser(jwt);
    const callerId = callerData.user?.id;

    const url = new URL(req.url);
    const action = url.searchParams.get("action") ?? "";

    // Public setup probe. The app no longer uses first-run bootstrap, but the
    // endpoint remains harmless for older clients.
    if (action === "status" && req.method === "GET") {
      const { count, error } = await admin
        .from("stores")
        .select("id", { count: "exact", head: true })
        .eq("is_active", true);
      if (error) return json({ error: error.message }, 500);
      return json({ has_admin: (count ?? 0) > 0 }, 200);
    }

    if (!callerId) {
      return json({ error: "Not authenticated" }, 401);
    }

    const context = await getCallerContext(admin, callerId);
    if (!context) {
      return json({ error: "Admin access required for this store" }, 403);
    }
    const { storeId } = context;

    // ---- List users in the active store ----
    if (action === "list" && req.method === "GET") {
      const { data: members, error } = await admin
        .from("store_members")
        .select("user_id, role, is_active, created_at")
        .eq("store_id", storeId)
        .order("created_at", { ascending: true });
      if (error) return json({ error: error.message }, 400);

      const ids = (members ?? []).map((m) => m.user_id);
      if (ids.length === 0) return json([], 200);

      const { data: profiles, error: profileError } = await admin
        .from("user_profiles")
        .select("id, email, full_name")
        .in("id", ids);
      if (profileError) return json({ error: profileError.message }, 400);

      const byId = new Map((profiles ?? []).map((p) => [p.id, p]));
      return json(
        (members ?? []).map((m) => {
          const profile = byId.get(m.user_id);
          return {
            id: m.user_id,
            email: profile?.email ?? "",
            full_name: profile?.full_name ?? "",
            role: m.role,
            is_active: m.is_active,
            created_at: m.created_at,
          };
        }),
        200
      );
    }

    // ---- Create a user and add them to this store ----
    if (action === "create" && req.method === "POST") {
      const { email, password, full_name, role } = await req.json();
      if (!email || !password || !full_name) {
        return json({ error: "email, password, and full_name are required" }, 400);
      }
      const finalRole = VALID_ROLES.includes(role) ? role : "cashier";

      const { data: authUser, error: authErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name },
      });
      if (authErr) return json({ error: authErr.message }, 400);

      const userId = authUser.user.id;

      const { error: profErr } = await admin.from("user_profiles").upsert(
        {
          id: userId,
          email,
          full_name,
          role: finalRole,
          is_active: true,
        },
        { onConflict: "id" }
      );
      if (profErr) {
        await admin.auth.admin.deleteUser(userId);
        return json({ error: profErr.message }, 400);
      }

      const { error: memberErr } = await admin.from("store_members").insert({
        store_id: storeId,
        user_id: userId,
        role: finalRole,
        is_active: true,
      });
      if (memberErr) {
        await admin.auth.admin.deleteUser(userId);
        return json({ error: memberErr.message }, 400);
      }

      return json({ ok: true, message: "User created" }, 200);
    }

    // ---- Update a user in this store ----
    if (action === "update" && req.method === "PUT") {
      const { id, full_name, role, is_active } = await req.json();
      if (!id) return json({ error: "id is required" }, 400);

      const { data: target, error: targetErr } = await admin
        .from("store_members")
        .select("role, is_active")
        .eq("store_id", storeId)
        .eq("user_id", id)
        .maybeSingle();
      if (targetErr) return json({ error: targetErr.message }, 400);
      if (!target) return json({ error: "User is not a member of this store" }, 404);

      const nextRole = role === undefined ? target.role : role;
      const nextActive = is_active === undefined ? target.is_active : Boolean(is_active);
      if (!VALID_ROLES.includes(nextRole)) return json({ error: "Invalid role" }, 400);

      const losesAdmin =
        target.role === "admin" &&
        target.is_active &&
        (nextRole !== "admin" || !nextActive);
      if (losesAdmin && (await activeAdminCount(admin, storeId)) <= 1) {
        return json({ error: "This store needs at least one active administrator" }, 400);
      }

      if (full_name !== undefined) {
        const { error } = await admin
          .from("user_profiles")
          .update({ full_name, updated_at: new Date().toISOString() })
          .eq("id", id);
        if (error) return json({ error: error.message }, 400);
      }

      const membershipUpdate: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (role !== undefined) membershipUpdate.role = nextRole;
      if (is_active !== undefined) membershipUpdate.is_active = nextActive;

      const { error: memberErr } = await admin
        .from("store_members")
        .update(membershipUpdate)
        .eq("store_id", storeId)
        .eq("user_id", id);
      if (memberErr) return json({ error: memberErr.message }, 400);

      return json({ ok: true, message: "User updated" }, 200);
    }

    // ---- Reset password for a user in this store ----
    if (action === "reset-password" && req.method === "POST") {
      const { id, password } = await req.json();
      if (!id || !password) return json({ error: "id and password are required" }, 400);

      const { data: target } = await admin
        .from("store_members")
        .select("user_id")
        .eq("store_id", storeId)
        .eq("user_id", id)
        .maybeSingle();
      if (!target) return json({ error: "User is not a member of this store" }, 404);

      const { error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) return json({ error: error.message }, 400);

      return json({ ok: true, message: "Password reset" }, 200);
    }

    // ---- Remove a user from this store (and delete the account only if it
    // has no other stores) ----
    if (action === "delete" && req.method === "DELETE") {
      const { id } = await req.json();
      if (!id) return json({ error: "id is required" }, 400);
      if (id === callerId) return json({ error: "You cannot remove your own account" }, 400);

      const { data: target, error: targetErr } = await admin
        .from("store_members")
        .select("role, is_active")
        .eq("store_id", storeId)
        .eq("user_id", id)
        .maybeSingle();
      if (targetErr) return json({ error: targetErr.message }, 400);
      if (!target) return json({ error: "User is not a member of this store" }, 404);

      if (target.role === "admin" && target.is_active && (await activeAdminCount(admin, storeId)) <= 1) {
        return json({ error: "This store needs at least one active administrator" }, 400);
      }

      const { data: otherMemberships } = await admin
        .from("store_members")
        .select("store_id")
        .eq("user_id", id)
        .neq("store_id", storeId)
        .limit(1);

      if ((otherMemberships ?? []).length > 0) {
        const { error } = await admin
          .from("store_members")
          .delete()
          .eq("store_id", storeId)
          .eq("user_id", id);
        if (error) return json({ error: error.message }, 400);
        return json({ ok: true, message: "User removed from this store" }, 200);
      }

      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) return json({ error: error.message }, 400);

      return json({ ok: true, message: "User deleted" }, 200);
    }

    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
});

async function getCallerContext(
  admin: ReturnType<typeof createClient>,
  callerId: string
): Promise<CallerContext | null> {
  // 1. Try the profile's active_store_id first.
  const { data: profile } = await admin
    .from("user_profiles")
    .select("active_store_id, is_active")
    .eq("id", callerId)
    .maybeSingle();

  if (profile?.is_active && profile.active_store_id) {
    const { data: membership } = await admin
      .from("store_members")
      .select("role, is_active")
      .eq("store_id", profile.active_store_id)
      .eq("user_id", callerId)
      .maybeSingle();

    if (membership?.is_active && membership.role === "admin") {
      return { storeId: profile.active_store_id, role: membership.role };
    }
  }

  // 2. Fallback: find the first store where the caller is an active admin.
  const { data: fallback } = await admin
    .from("store_members")
    .select("store_id, role, is_active")
    .eq("user_id", callerId)
    .eq("role", "admin")
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (fallback?.store_id) {
    return { storeId: fallback.store_id, role: "admin" };
  }

  // 3. No store found — return null (caller will see "Admin access required").
  return null;
}

async function activeAdminCount(
  admin: ReturnType<typeof createClient>,
  storeId: string
): Promise<number> {
  const { count } = await admin
    .from("store_members")
    .select("user_id", { count: "exact", head: true })
    .eq("store_id", storeId)
    .eq("role", "admin")
    .eq("is_active", true);
  return count ?? 0;
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
