import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

export interface Department {
  id: string;
  store_id: string;
  name: string;
  created_at?: string;
  updated_at?: string;
}

export function useDepartments() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from("departments")
      .select("*")
      .order("name", { ascending: true });

    if (err) {
      setError(err.message);
      setLoading(false);
      return;
    }
    setDepartments((data as Department[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const addDepartment = useCallback(async (name: string): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: "Department name is required" };

    const { data, error } = await supabase
      .from("departments")
      .insert({ name: trimmed })
      .select("*")
      .maybeSingle();

    if (error) return { ok: false, error: error.message };
    if (data) setDepartments((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
    return { ok: true };
  }, []);

  const updateDepartment = useCallback(async (id: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: "Department name is required" };

    const { data, error } = await supabase
      .from("departments")
      .update({ name: trimmed, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) return { ok: false, error: error.message };
    if (data) setDepartments((prev) => prev.map((d) => (d.id === id ? data : d)).sort((a, b) => a.name.localeCompare(b.name)));
    return { ok: true };
  }, []);

  const deleteDepartment = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
    const { error } = await supabase.from("departments").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    setDepartments((prev) => prev.filter((d) => d.id !== id));
    return { ok: true };
  }, []);

  return { departments, loading, error, reload: load, addDepartment, updateDepartment, deleteDepartment };
}