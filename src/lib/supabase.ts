import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anon) throw new Error("Missing Supabase env vars. Check .env");

/**
 * `navigator.onLine` only reports whether a network adapter is up. On a shop PC
 * that keeps a LAN/Wi-Fi connection but has no internet, it stays `true`, so a
 * Supabase request would otherwise hang until the OS TCP timeout (often over a
 * minute). Abort after a short window so the app can fall back to offline mode
 * instead of leaving the cashier staring at a frozen "Confirm" button.
 */
const REQUEST_TIMEOUT_MS = 12_000;

const fetchWithTimeout: typeof fetch = (input, init) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const external = init?.signal;
  const forwardAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", forwardAbort, { once: true });
  }

  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    external?.removeEventListener("abort", forwardAbort);
  });
};

export const supabase = createClient(url, anon, {
  auth: { persistSession: true },
  global: { fetch: fetchWithTimeout },
});

/**
 * While the machine is offline, the auth client's background token refresh
 * would keep firing requests that always fail and show up as
 * "Failed to fetch" in DevTools. Pause it on `offline` and resume on `online`.
 */
if (typeof window !== "undefined") {
  const syncAutoRefresh = () => {
    try {
      if (navigator.onLine === false) supabase.auth.stopAutoRefresh();
      else supabase.auth.startAutoRefresh();
    } catch {
      /* auth client not ready yet */
    }
  };
  window.addEventListener("offline", syncAutoRefresh);
  window.addEventListener("online", syncAutoRefresh);
  syncAutoRefresh();
}
export const SUPABASE_URL = url;
export const FUNCTIONS_URL = `${url}/functions/v1`;
export const ANON_KEY = anon;
