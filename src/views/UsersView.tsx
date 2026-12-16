import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import type { Toasts } from "../hooks/useToasts";
import type { Role } from "../hooks/useAuth";
import {
  listStoreUsers,
  createStoreUser,
  addExistingUserToStore,
  updateStoreUser,
  removeStoreUser,
  type StoreUser,
} from "../lib/storeUsers";
import { readLocationsFull, refreshLocations } from "../lib/repo/catalog";
import {
  readStoreLocationAccess,
  refreshLocationAccess,
  saveUserLocationAccess,
  type UserLocationAccess,
} from "../lib/locationAccess";
import {
  PERMISSION_FUNCTIONS,
  ROLES,
  allMask,
  readRolePermissions,
  refreshRolePermissions,
  saveRolePermissions,
  type FunctionMasks,
  type RolePermissions,
} from "../lib/permissions";
import type { InventoryLocation } from "../lib/types";
import { logAudit } from "../lib/audit";
import { getActiveStoreId } from "../lib/activeStore";

type UserRow = StoreUser;

const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  manager: "Manager",
  cashier: "Cashier",
  viewer: "Viewer",
};

const ROLE_COLORS: Record<Role, string> = {
  admin: "bg-rose-100 text-rose-700",
  manager: "bg-blue-100 text-blue-700",
  cashier: "bg-emerald-100 text-emerald-700",
  viewer: "bg-ink-100 text-ink-600",
};

const fnUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/user-management`;
async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token ?? import.meta.env.VITE_SUPABASE_ANON_KEY;
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    ...extra,
  };
}

export function UsersView({
  toasts,
  storeId,
  canManageRoles,
}: {
  toasts: Toasts;
  storeId: string;
  canManageRoles: boolean;
}) {
  const { error: toastError } = toasts;
  const [users, setUsers] = useState<UserRow[]>([]);
  const [locations, setLocations] = useState<InventoryLocation[]>([]);
  const [accessByUser, setAccessByUser] = useState<Map<string, UserLocationAccess>>(new Map());
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [resetting, setResetting] = useState<UserRow | null>(null);
  const [showRoles, setShowRoles] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listStoreUsers(storeId);
      const [cachedLocations, cachedAccess] = await Promise.all([
        readLocationsFull(storeId),
        readStoreLocationAccess(storeId),
      ]);
      setUsers(rows);
      setLocations(cachedLocations);
      setAccessByUser(cachedAccess);

      // Refresh in the background; the cached rows already rendered.
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        const [freshLocations] = await Promise.all([
          refreshLocations(storeId),
          refreshLocationAccess(storeId),
        ]);
        setLocations(freshLocations);
        setAccessByUser(await readStoreLocationAccess(storeId));
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, [storeId, toastError]);

  const locationLabel = (user: UserRow, access: UserLocationAccess | undefined) => {
    if (user.role === "admin" || user.role === "manager") return "All locations";
    if (!access || access.allLocations) return "All locations";
    if (access.locationIds.length === 0) return "None";
    if (access.locationIds.length === 1) {
      return locations.find((location) => location.id === access.locationIds[0])?.name ?? "1 location";
    }
    return `${access.locationIds.length} locations`;
  };

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Spinner size={26} />
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-5 flex items-end justify-between gap-3">
          <div>
            <p className="eyebrow">Team · Access</p>
            <h2 className="mt-1 font-display text-2xl font-bold tracking-[-0.035em] text-ink-900">User management</h2>
            <p className="mt-1 text-sm text-ink-500">Add staff accounts with individual passwords and role-based access.</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canManageRoles && (
              <button className="btn-ghost" onClick={() => setShowRoles(true)}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" /><path d="m9 12 2 2 4-4" /></svg>
                Role permissions
              </button>
            )}
            <button className="btn-primary" onClick={() => setShowAdd(true)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>
              Add user
            </button>
          </div>
        </div>

        {users.length === 0 ? (
          <EmptyState title="No users yet" description="Add your first staff member to get started." action={<button className="btn-primary" onClick={() => setShowAdd(true)}>Add user</button>} />
        ) : (
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead className="border-b border-ink-200/70 bg-[#f8f6f1] text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Email</th>
                  <th className="px-4 py-2.5 font-medium">Role</th>
                  <th className="px-4 py-2.5 font-medium">Locations</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {users.map((u) => (
                  <tr key={u.id} data-user-id={u.id} className="hover:bg-ink-50/50">
                    <td className="px-4 py-3 font-medium text-ink-900">{u.full_name || "—"}</td>
                    <td className="px-4 py-3 text-ink-600">{u.email}</td>
                    <td className="px-4 py-3"><span className={`chip ${ROLE_COLORS[u.role]}`}>{ROLE_LABELS[u.role]}</span></td>
                    <td className="px-4 py-3">
                      <span className="text-[11px] font-medium text-ink-600">{locationLabel(u, accessByUser.get(u.id))}</span>
                    </td>
                    <td className="px-4 py-3">
                      {u.is_active ? (
                        <span className="chip bg-emerald-50 text-emerald-600">Active</span>
                      ) : (
                        <span className="chip bg-ink-100 text-ink-500">Inactive</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button onClick={() => setEditing(u)} className="rounded-md p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700" title="Edit">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                        </button>
                        <button onClick={() => setResetting(u)} className="rounded-md p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700" title="Reset password">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>
                        </button>
                        <button
                          onClick={async () => {
                            if (u.role === "admin" && users.filter((x) => x.role === "admin" && x.is_active).length <= 1) {
                              toasts.error("This store needs at least one active administrator");
                              return;
                            }
                            if (!window.confirm(`Remove ${u.full_name || u.email} from this store?`)) return;
                            try {
                              await removeStoreUser(storeId, u.id);
                              toasts.success("User removed from this store");
                              load();
                            } catch (err) {
                              toasts.error(err instanceof Error ? err.message : "Failed to remove user");
                            }
                          }}
                          className="rounded-md p-1.5 text-ink-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove from store"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {showAdd && <AddUserModal storeId={storeId} locations={locations} onClose={() => setShowAdd(false)} onDone={load} toasts={toasts} />}
        {editing && <EditUserModal storeId={storeId} user={editing} locations={locations} access={accessByUser.get(editing.id)} onClose={() => setEditing(null)} onDone={load} toasts={toasts} />}
        {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} toasts={toasts} />}
        {showRoles && <RolePermissionsModal storeId={storeId} onClose={() => setShowRoles(false)} toasts={toasts} />}
      </div>
    </div>
  );
}

function LocationAccessPicker({
  locations,
  role,
  allLocations,
  setAllLocations,
  selected,
  setSelected,
}: {
  locations: InventoryLocation[];
  role: Role;
  allLocations: boolean;
  setAllLocations: (value: boolean) => void;
  selected: string[];
  setSelected: (value: string[]) => void;
}) {
  const locked = role === "admin" || role === "manager";

  return (
    <div className="space-y-2 rounded-xl border border-ink-200/70 bg-ink-50/40 p-3">
      <div>
        <p className="text-xs font-semibold text-ink-800">Locations</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-ink-500">
          Choose which locations this account can switch to.
        </p>
      </div>
      {locked ? (
        <p className="rounded-lg bg-white/70 px-3 py-2 text-[11px] text-ink-500">
          Admins and managers always see all locations.
        </p>
      ) : (
        <>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={allLocations}
              onChange={(e) => setAllLocations(e.target.checked)}
              className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
            />
            All locations
          </label>
          {!allLocations && (
            locations.length === 0 ? (
              <p className="text-[11px] text-ink-500">No locations yet. Add one in Settings first.</p>
            ) : (
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-ink-200/60 bg-white/60 p-2">
                {locations.map((location) => (
                  <label
                    key={location.id}
                    className="flex items-center gap-2 rounded-md px-1.5 py-1 text-xs text-ink-700 hover:bg-ink-900/[0.04]"
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(location.id)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, location.id]
                            : selected.filter((id) => id !== location.id),
                        )
                      }
                      className="h-3.5 w-3.5 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
                    />
                    <span className="truncate">{location.name}</span>
                  </label>
                ))}
              </div>
            )
          )}
        </>
      )}
    </div>
  );
}

function AddUserModal({ storeId, locations, onClose, onDone, toasts }: { storeId: string; locations: InventoryLocation[]; onClose: () => void; onDone: () => void; toasts: Toasts }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("cashier");
  const [allLocations, setAllLocations] = useState(true);
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const access = {
        allLocations: role === "admin" || role === "manager" ? true : allLocations,
        locationIds: allLocations ? [] : selectedLocations,
      };
      const created = await createStoreUser({ storeId, email, password, fullName, role });
      await saveUserLocationAccess(storeId, created.id, access);
      await logAudit({
        storeId,
        action: "user.create",
        entity: "store_user",
        entityId: created.id,
        summary: `Added ${fullName || email} as ${role}`,
        details: { email, role },
      });
      toasts.success("User created");
      onDone();
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      // The email already has a login: attach that account to this store
      // instead of failing, so one person can work across several stores.
      if (/already (registered|exists)|user already/i.test(message)) {
        try {
          const userId = await addExistingUserToStore({ storeId, email, role });
          await saveUserLocationAccess(storeId, userId, {
            allLocations: role === "admin" || role === "manager" ? true : allLocations,
            locationIds: allLocations ? [] : selectedLocations,
          });
          await logAudit({
            storeId,
            action: "user.create",
            entity: "store_user",
            entityId: userId,
            summary: `Added existing account ${email} as ${role}`,
            details: { email, role },
          });
          toasts.success("Existing account added to this store");
          onDone();
          onClose();
          return;
        } catch (attachErr) {
          toasts.error(attachErr instanceof Error ? attachErr.message : "Failed to add user");
          return;
        }
      }
      toasts.error(message || "Failed to create user");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Add new user" size="sm">
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label">Full name</label><input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required autoFocus /></div>
        <div><label className="label">Email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
        <div><label className="label">Password</label><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} /></div>
        <div>
          <label className="label">Role</label>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="admin">Admin — full access including settings and user management</option>
            <option value="manager">Manager — products, inventory, sales, dashboard</option>
            <option value="cashier">Cashier — register and sales</option>
            <option value="viewer">Viewer — dashboard only (read-only)</option>
          </select>
        </div>
        <LocationAccessPicker
          locations={locations}
          role={role}
          allLocations={allLocations}
          setAllLocations={setAllLocations}
          selected={selectedLocations}
          setSelected={setSelectedLocations}
        />
        <p className="rounded-lg bg-ink-50 px-3 py-2 text-[11px] leading-relaxed text-ink-500">
          Already have a login? Enter that email and they are added to this store with the role you pick — the password above is only used for brand-new accounts.
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? <Spinner size={16} /> : null}Create user</button>
        </div>
      </form>
    </Modal>
  );
}

function EditUserModal({ storeId, user, locations, access, onClose, onDone, toasts }: { storeId: string; user: UserRow; locations: InventoryLocation[]; access?: UserLocationAccess; onClose: () => void; onDone: () => void; toasts: Toasts }) {
  const [fullName, setFullName] = useState(user.full_name);
  const [role, setRole] = useState<Role>(user.role);
  const [isActive, setIsActive] = useState(user.is_active);
  const [allLocations, setAllLocations] = useState(access?.allLocations ?? true);
  const [selectedLocations, setSelectedLocations] = useState<string[]>(access?.locationIds ?? []);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    let updateError: string | null = null;
    try {
      // A location assignment can be saved offline even if the profile update
      // needs the network; the assignment is queued and retried by sync.
      try {
        await updateStoreUser({ storeId, userId: user.id, fullName, role, isActive });
      } catch (err) {
        updateError = err instanceof Error ? err.message : "Profile update failed";
      }

      const finalAll = role === "admin" || role === "manager" ? true : allLocations;
      await saveUserLocationAccess(storeId, user.id, {
        allLocations: finalAll,
        locationIds: finalAll ? [] : selectedLocations,
      });

      await logAudit({
        storeId,
        action: "user.update",
        entity: "store_user",
        entityId: user.id,
        summary: `Edited ${fullName || user.email} · role ${role}${isActive ? "" : " · inactive"}`,
        details: { email: user.email, role, isActive },
      });

      if (updateError) {
        toasts.error(`Location access saved. ${updateError}`);
      } else {
        toasts.success("User updated");
      }
      onDone();
      onClose();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Failed to update user");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Edit ${user.full_name || user.email}`} size="sm">
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label">Full name</label><input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required /></div>
        <div>
          <label className="label">Role</label>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="admin">Admin</option>
            <option value="manager">Manager</option>
            <option value="cashier">Cashier</option>
            <option value="viewer">Viewer</option>
          </select>
        </div>
        <LocationAccessPicker
          locations={locations}
          role={role}
          allLocations={allLocations}
          setAllLocations={setAllLocations}
          selected={selectedLocations}
          setSelected={setSelectedLocations}
        />
        <div className="flex items-center gap-2">
          <input id="active" type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" />
          <label htmlFor="active" className="text-sm text-ink-700">Account active</label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? <Spinner size={16} /> : null}Save changes</button>
        </div>
      </form>
    </Modal>
  );
}

function RolePermissionsModal({ storeId, onClose, toasts }: { storeId: string; onClose: () => void; toasts: Toasts }) {
  const [role, setRole] = useState<Role>("cashier");
  const [all, setAll] = useState<RolePermissions | null>(null);
  const [draft, setDraft] = useState<FunctionMasks>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const local = await readRolePermissions(storeId);
      if (!alive) return;
      let next = local;
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        // Resolve the refresh before showing the editor. Otherwise the user can
        // start toggling while the request is in flight and have their draft
        // reset by the response.
        try {
          next = await refreshRolePermissions(storeId);
        } catch {
          next = local;
        }
      }
      if (!alive) return;
      setAll(next);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [storeId]);

  useEffect(() => {
    if (all) setDraft({ ...all[role] });
  }, [all, role]);

  const readOnly = role === "admin";

  const toggle = (fnId: number, bit: number) => {
    if (readOnly) return;
    setDraft((prev) => ({ ...prev, [fnId]: (prev[fnId] ?? 0) ^ bit }));
  };

  const toggleAll = (fnId: number, full: number) => {
    if (readOnly) return;
    setDraft((prev) => ({ ...prev, [fnId]: (prev[fnId] ?? 0) === full ? 0 : full }));
  };

  const save = async () => {
    setBusy(true);
    try {
      await saveRolePermissions(storeId, role, draft);
      await logAudit({
        storeId,
        action: "user.permissions",
        entity: "role_permissions",
        entityId: `${storeId}:${role}`,
        summary: `Updated ${ROLE_LABELS[role]} permissions`,
        details: { role, functions: Object.keys(draft).length },
      });
      toasts.success(`${ROLE_LABELS[role]} permissions saved`);
      onClose();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Failed to save permissions");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Role permissions" size="lg">
      <div className="space-y-4">
        <div>
          <label className="label">Role</label>
          <div className="flex flex-wrap gap-2">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  role === r
                    ? "border-brand-500 bg-brand-50 text-brand-800"
                    : "border-ink-200 bg-white text-ink-600 hover:border-ink-300"
                }`}
              >
                {ROLE_LABELS[r]}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-500">
            {readOnly
              ? "Admin always keeps full access so the store can never be locked out."
              : "Changes are saved on this till first and sync when it reconnects."}
          </p>
        </div>

        {loading ? (
          <div className="flex justify-center py-8 text-ink-400"><Spinner size={22} /></div>
        ) : (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {PERMISSION_FUNCTIONS.map((fn) => {
              const mask = draft[fn.id] ?? 0;
              const full = allMask(fn);
              return (
                <div key={fn.id} className="rounded-xl border border-ink-200/70 bg-white/60 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-ink-800">{fn.label}</p>
                      <p className="mt-0.5 text-[11px] text-ink-500">{fn.description}</p>
                    </div>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => toggleAll(fn.id, full)}
                        className="rounded-lg border border-ink-200 px-2 py-1 text-[10px] font-semibold text-ink-500 hover:border-ink-300 hover:text-ink-700"
                      >
                        {mask === full ? "Clear all" : "Select all"}
                      </button>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {fn.privileges.map((p) => (
                      <label
                        key={p.key}
                        className={`flex items-center gap-2 rounded-lg px-1.5 py-1 text-[11px] text-ink-700 ${readOnly ? "" : "hover:bg-ink-900/[0.04]"}`}
                      >
                        <input
                          type="checkbox"
                          checked={(mask & p.bit) !== 0}
                          disabled={readOnly}
                          onChange={() => toggle(fn.id, p.bit)}
                          className="h-3.5 w-3.5 rounded border-ink-300 text-brand-600 focus:ring-brand-500 disabled:opacity-60"
                        />
                        <span>{p.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-ink-100 pt-3">
          <p className="text-[11px] text-ink-500">Cashier and viewer are the most restricted by default.</p>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={save} disabled={busy || loading || readOnly}>
              {busy ? <Spinner size={16} /> : null}Save permissions
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose, toasts }: { user: UserRow; onClose: () => void; toasts: Toasts }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`${fnUrl}?action=reset-password`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ id: user.id, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Failed to reset password");
      const storeId = getActiveStoreId();
      if (storeId) {
        await logAudit({
          storeId,
          action: "user.password_reset",
          entity: "store_user",
          entityId: user.id,
          summary: `Reset password for ${user.full_name || user.email}`,
          details: { email: user.email },
        });
      }
      toasts.success("Password reset");
      onClose();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Failed to reset password");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Reset password — ${user.full_name || user.email}`} size="sm">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-ink-500">Set a new password for <span className="font-medium text-ink-700">{user.email}</span>. They will need to sign in with this new password.</p>
        <div><label className="label">New password</label><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} autoFocus /></div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? <Spinner size={16} /> : null}Reset password</button>
        </div>
      </form>
    </Modal>
  );
}
