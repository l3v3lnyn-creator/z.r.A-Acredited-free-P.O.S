import { supabase, FUNCTIONS_URL, ANON_KEY } from "./supabase";

/**
 * The mobile-money function is deployed with `verify_jwt = false` (providers
 * call it for status callbacks), so it authenticates every staff action by
 * inspecting the caller's Supabase access token. Never send the anon key here:
 * it is public and would be rejected by the function's role check.
 */
async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return {
    Authorization: `Bearer ${token ?? ANON_KEY}`,
    apikey: ANON_KEY,
    "Content-Type": "application/json",
    "X-Client-Info": "retail-pos",
  };
}

export type MmProvider = "mtn" | "airtel" | "zamtel";
export type MmStatus = "pending" | "pushed" | "success" | "failed" | "cancelled" | "timedout";

export interface MmRequestResult {
  ok: boolean;
  status: number;
  manual?: boolean;
  payment_id?: string;
  reference?: string;
  provider_reference?: string;
  business_msisdn?: string | null;
  message?: string;
  error?: string;
}

export interface MmStatusResult {
  status: string;
  message: string | null;
  reference: string;
  amount: number;
  msisdn: string;
}

export interface MmConfigResult {
  manual_mode: boolean;
  business_msisdns: {
    mtn: string | null;
    airtel: string | null;
    zamtel: string | null;
  };
  providers?: {
    mtn: boolean;
    airtel: boolean;
    zamtel: boolean;
  };
}

export async function getMmConfig(): Promise<MmConfigResult | null> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/mobile-money?action=config`, { headers: await authHeaders() });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export interface MmTestResult {
  ok: boolean;
  provider: MmProvider;
  message?: string;
  error?: string;
}

/**
 * Ask the edge function to exchange the saved credentials for a provider
 * token. This does not create a payment, so an admin can confirm a key pair
 * before the first customer tries to pay.
 */
export async function testMmProvider(provider: MmProvider): Promise<MmTestResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/mobile-money?action=test`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ provider }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, provider, error: data.error ?? data.message ?? "Credential test failed" };
    }
    return { ok: true, provider, message: data.message ?? "Authentication succeeded" };
  } catch (e) {
    return { ok: false, provider, error: (e as Error).message };
  }
}

export async function requestPayment(params: {
  provider: MmProvider;
  msisdn: string;
  amount: number;
  reference?: string;
  saleId?: string | null;
}): Promise<MmRequestResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/mobile-money?action=request`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({
        provider: params.provider,
        msisdn: params.msisdn,
        amount: params.amount,
        reference: params.reference,
        sale_id: params.saleId ?? null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.error ?? data.message ?? "Request failed" };
    }
    return {
      ok: true,
      status: res.status,
      manual: data.manual ?? false,
      payment_id: data.payment_id,
      reference: data.reference,
      provider_reference: data.provider_reference,
      business_msisdn: data.business_msisdn ?? null,
      message: data.message,
    };
  } catch (e) {
    return { ok: false, status: 0, error: (e as Error).message };
  }
}

export async function confirmPayment(reference: string, confirmedBy?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/mobile-money?action=confirm`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ reference, confirmed_by: confirmedBy ?? "cashier" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error ?? "Confirm failed" };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function cancelPayment(reference: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/mobile-money?action=cancel`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ reference }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error ?? "Cancel failed" };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function pollPaymentStatus(reference: string): Promise<MmStatusResult | null> {
  try {
    const res = await fetch(
      `${FUNCTIONS_URL}/mobile-money?action=status&reference=${encodeURIComponent(reference)}`,
      { headers: await authHeaders() },
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data) return null;
    return {
      status: data.status,
      message: data.message,
      reference: data.reference,
      amount: data.amount,
      msisdn: data.msisdn,
    };
  } catch {
    return null;
  }
}
