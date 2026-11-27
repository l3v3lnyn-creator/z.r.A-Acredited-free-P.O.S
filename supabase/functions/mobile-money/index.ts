import { createClient } from "npm:@supabase/supabase-js@2.45.4";

/*
 * Mobile money collections for the POS.
 *
 * Security model (important):
 * - `verify_jwt = false` in supabase/config.toml because provider callbacks do
 *   not carry a Supabase session. Every staff action therefore validates the
 *   caller's Supabase JWT and role in this file.
 * - Provider secrets live in `mobile_money_config`, which is admin-only under
 *   RLS (see 20261024120000_harden_mobile_money_access.sql).
 * - All reads/writes of payment rows use the service role, never the caller.
 * - Callbacks require either a valid MTN HMAC signature (MTN_CALLBACK_SECRET)
 *   or the shared callback token (MM_CALLBACK_TOKEN). Airtel/Zamtel have no
 *   signature, so the token is mandatory for them.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const STAFF_ROLES = ["admin", "manager", "cashier"];
const PROVIDERS = ["mtn", "airtel", "zamtel"] as const;
type Provider = (typeof PROVIDERS)[number];

const MAX_AMOUNT_ZMW = 100_000;

interface MmConfig {
  id: string;
  store_id: string;
  manual_mode: boolean;
  mtn_subscription_key: string;
  mtn_api_user: string;
  mtn_api_key: string;
  mtn_target_environment: string;
  mtn_base_url: string;
  mtn_business_msisdn: string;
  airtel_client_id: string;
  airtel_client_secret: string;
  airtel_base_url: string;
  airtel_country: string;
  airtel_currency: string;
  airtel_business_msisdn: string;
  zamtel_api_key: string;
  zamtel_base_url: string;
  zamtel_merchant_code: string;
  zamtel_business_msisdn: string;
  callback_url: string;
  environment: string;
}

interface PaymentRow {
  id: string;
  store_id: string;
  provider: Provider;
  msisdn: string;
  amount: number;
  reference: string;
  provider_reference: string | null;
  status: string;
  status_message: string | null;
  manual: boolean;
}

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  try {
    const url = new URL(req.url);
    const action = (url.searchParams.get("action") || "request").toLowerCase();

    if (action === "callback") return await handleCallback(req, url);

    const auth = await requireStaff(req);
    if (!auth.ok) return json(auth.status, { error: auth.error });

    const config = await loadConfig(auth.storeId);
    if (!config) return json(503, { error: "Mobile money not configured for this store" });

    if (action === "request") return await handleRequest(req, config, auth.storeId);
    if (action === "confirm") return await handleConfirm(req, auth.userId, auth.storeId);
    if (action === "cancel") return await handleCancel(req, auth.storeId);
    if (action === "status") return await handleStatus(url, config, auth.storeId);
    if (action === "config") return handleConfig(config);
    if (action === "test") return await handleTest(req, config, auth.role);

    return json(404, { error: `Unknown action: ${action}` });
  } catch (err) {
    console.error("mobile-money error", err);
    return json(500, { error: (err as Error).message });
  }
});

/* ── Auth ─────────────────────────────────────────────────────────────────── */

type StaffAuth =
  | { ok: true; userId: string; role: string; storeId: string }
  | { ok: false; status: number; error: string };

async function requireStaff(req: Request): Promise<StaffAuth> {
  const header = req.headers.get("Authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok: false, status: 401, error: "Sign in required" };

  const authClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: "Invalid or expired session" };

  const { data: profile } = await db
    .from("user_profiles")
    .select("active_store_id, is_active")
    .eq("id", data.user.id)
    .maybeSingle();

  const storeId = (profile as { active_store_id?: string | null } | null)?.active_store_id;
  const active = (profile as { is_active?: boolean } | null)?.is_active;
  if (!storeId || active === false) {
    return { ok: false, status: 403, error: "Select a store before using mobile money" };
  }

  const { data: membership } = await db
    .from("store_members")
    .select("role, is_active")
    .eq("store_id", storeId)
    .eq("user_id", data.user.id)
    .maybeSingle();

  const role = (membership as { role?: string } | null)?.role;
  const memberActive = (membership as { is_active?: boolean } | null)?.is_active;
  if (!role || !STAFF_ROLES.includes(role) || memberActive === false) {
    return { ok: false, status: 403, error: "Staff access required for this store" };
  }
  return { ok: true, userId: data.user.id, role, storeId };
}

async function loadConfig(storeId: string): Promise<MmConfig | null> {
  const { data, error } = await db
    .from("mobile_money_config")
    .select("*")
    .eq("store_id", storeId)
    .maybeSingle();
  if (error) throw error;
  return (data as MmConfig | null) ?? null;
}

/* ── Actions ──────────────────────────────────────────────────────────────── */

function handleConfig(config: MmConfig) {
  return json(200, {
    manual_mode: config.manual_mode,
    business_msisdns: {
      mtn: config.mtn_business_msisdn || null,
      airtel: config.airtel_business_msisdn || null,
      zamtel: config.zamtel_business_msisdn || null,
    },
    providers: {
      mtn: Boolean(config.mtn_subscription_key && config.mtn_api_user && config.mtn_api_key),
      airtel: Boolean(config.airtel_client_id && config.airtel_client_secret),
      zamtel: Boolean(config.zamtel_api_key && config.zamtel_merchant_code),
    },
  });
}

/**
 * Test the stored provider credentials without creating a payment.
 *
 * This exists because "authentication failed" at checkout is almost always a
 * bad key, and the provider's own error text is the only reliable way to tell
 * the cashier what to fix. It never returns the credentials themselves.
 */
async function handleTest(req: Request, config: MmConfig, role: string) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  if (role !== "admin") return json(403, { error: "Only an admin can test provider credentials" });

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const provider = String(body?.provider ?? "").toLowerCase();

  if (provider === "mtn") {
    if (!config.mtn_subscription_key || !config.mtn_api_user || !config.mtn_api_key) {
      return json(400, { error: "Fill in the MTN subscription key, API user and API key, then save before testing." });
    }
    const result = await getMtnToken(config, true);
    return result.ok
      ? json(200, { ok: true, provider, message: "MTN authentication succeeded" })
      : json(502, { ok: false, provider, error: result.message });
  }

  if (provider === "airtel") {
    if (!config.airtel_client_id || !config.airtel_client_secret) {
      return json(400, { error: "Fill in the Airtel client ID and client secret, then save before testing." });
    }
    const result = await getAirtelToken(config, true);
    return result.ok
      ? json(200, { ok: true, provider, message: "Airtel authentication succeeded" })
      : json(502, { ok: false, provider, error: result.message });
  }

  if (provider === "zamtel") {
    return json(400, { ok: false, provider, error: "Zamtel does not expose a token endpoint to test. Check the API key and merchant code with Zamtel." });
  }

  return json(400, { error: "provider must be mtn, airtel or zamtel" });
}

async function handleRequest(req: Request, config: MmConfig, storeId: string) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return json(400, { error: "Invalid JSON body" });

  const provider = String(body.provider ?? "").toLowerCase() as Provider;
  if (!PROVIDERS.includes(provider)) return json(400, { error: "provider must be mtn, airtel or zamtel" });

  const msisdn = normalizeMsisdn(String(body.msisdn ?? ""));
  if (!msisdn) return json(400, { error: "Enter a valid Zambian number, e.g. 0971234567" });

  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT_ZMW) {
    return json(400, { error: `Amount must be between 0 and ${MAX_AMOUNT_ZMW} ZMW` });
  }

  const reference = sanitizeReference(body.reference) ?? crypto.randomUUID();
  const saleId = typeof body.sale_id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.sale_id)
    ? body.sale_id
    : null;

  // Idempotency: the same reference must never produce two prompts.
  const { data: existing } = await db
    .from("mobile_money_payments")
    .select("*")
    .eq("store_id", storeId)
    .eq("reference", reference)
    .maybeSingle();
  if (existing) {
    const row = existing as PaymentRow;
    if (row.status === "failed" || row.status === "cancelled") {
      return json(409, { error: "This payment reference has already failed. Start a new checkout." });
    }
    return json(202, presentPayment(row, config));
  }

  const manual = config.manual_mode;
  const { data: inserted, error: insertError } = await db
    .from("mobile_money_payments")
    .insert({
      store_id: storeId,
      provider,
      msisdn,
      amount: Number(amount.toFixed(2)),
      currency: "ZMW",
      reference,
      status: "pending",
      sale_id: saleId,
      manual,
    })
    .select("*")
    .maybeSingle();

  if (insertError || !inserted) {
    if (insertError?.code === "23505") {
      return json(409, { error: "This payment reference already exists. Start a new checkout." });
    }
    return json(500, { error: insertError?.message ?? "Failed to create payment record" });
  }
  const payment = inserted as PaymentRow;

  if (manual) {
    return json(202, {
      ...presentPayment(payment, config),
      message: "Manual mode: ask the customer to send money to the business number, then confirm when received.",
    });
  }

  let result: ProviderResult;
  try {
    if (provider === "mtn") result = await requestMtn(config, msisdn, amount, reference);
    else if (provider === "airtel") result = await requestAirtel(config, msisdn, amount, reference);
    else result = await requestZamtel(config, msisdn, amount, reference);
  } catch (err) {
    result = fail(502, (err as Error).message);
  }

  const status = result.ok ? "pushed" : "failed";
  await db
    .from("mobile_money_payments")
    .update({
      provider_reference: result.providerReference || null,
      provider_response: result.raw ?? null,
      status,
      status_message: result.message,
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id).eq("store_id", storeId);

  if (!result.ok) {
    // Never surface a provider 2xx-with-failure (Airtel TF) as HTTP success,
    // and don't pass a provider-side 401 through as if the POS session expired.
    const httpStatus = result.status >= 400 && result.status < 500 && result.status !== 401
      ? result.status
      : 502;
    return json(httpStatus, { error: result.message, payment_id: payment.id, reference });
  }

  return json(202, {
    ok: true,
    manual: false,
    payment_id: payment.id,
    reference,
    provider_reference: result.providerReference,
    message: "USSD prompt sent. Ask the customer to confirm on their phone.",
  });
}

async function handleConfirm(req: Request, userId: string, storeId: string) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const reference = String(body?.reference ?? "");
  if (!reference) return json(400, { error: "reference is required" });

  const payment = await findPaymentByReference(reference, storeId);
  if (!payment) return json(404, { error: "Payment not found" });
  if (payment.status === "success") return json(409, { error: "Payment already confirmed" });

  // Manual confirmation is only valid for payments created in manual mode. In
  // API mode the provider (callback/poll) is the only source of truth.
  if (!payment.manual) {
    return json(409, { error: "Manual confirmation is disabled while API mode is on" });
  }

  const { error } = await db
    .from("mobile_money_payments")
    .update({
      status: "success",
      status_message: "Confirmed manually by cashier",
      manual_confirmed: true,
      confirmed_by: userId,
      confirmed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id).eq("store_id", storeId);

  if (error) return json(500, { error: error.message });
  return json(200, { ok: true, reference, status: "success", message: "Payment confirmed" });
}

async function handleCancel(req: Request, storeId: string) {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const reference = String(body?.reference ?? "");
  if (!reference) return json(400, { error: "reference is required" });

  const payment = await findPaymentByReference(reference, storeId);
  if (!payment) return json(404, { error: "Payment not found" });
  if (payment.status === "success") return json(409, { error: "Cannot cancel a confirmed payment" });

  const { error } = await db
    .from("mobile_money_payments")
    .update({
      status: "cancelled",
      status_message: "Cancelled by cashier",
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id).eq("store_id", storeId);

  if (error) return json(500, { error: error.message });
  return json(200, { ok: true, reference, status: "cancelled", message: "Payment cancelled" });
}

async function handleStatus(url: URL, config: MmConfig, storeId: string) {
  const reference = url.searchParams.get("reference") ?? "";
  if (!reference) return json(400, { error: "reference is required" });

  const payment = await findPaymentByReference(reference, storeId);
  if (!payment) return json(404, { error: "Payment not found" });

  let status = payment.status;
  let message = payment.status_message;

  if (!payment.manual && (status === "pending" || status === "pushed")) {
    const polled = await pollStatus(config, payment.provider, payment.provider_reference, payment.reference);
    if (polled.status !== status) {
      await applyStatus(payment.id, polled.status, polled.message, polled.raw);
      status = polled.status;
      message = polled.message;
    }
  }

  return json(200, {
    status,
    message,
    reference: payment.reference,
    amount: payment.amount,
    msisdn: payment.msisdn,
  });
}

/* ── Callbacks ────────────────────────────────────────────────────────────── */

async function handleCallback(req: Request, url: URL): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const provider = (url.searchParams.get("provider") ?? "").toLowerCase() as Provider;
  if (!PROVIDERS.includes(provider)) return json(400, { error: "Unknown provider" });

  const raw = await req.text();
  let body: Record<string, unknown>;
  try {
    body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    return json(400, { error: "Invalid JSON" });
  }

  const expectedToken = Deno.env.get("MM_CALLBACK_TOKEN") ?? "";
  const suppliedToken = url.searchParams.get("token") ?? "";
  const tokenOk = expectedToken.length > 0 && timingSafeEqual(suppliedToken, expectedToken);

  let signatureOk = false;
  if (provider === "mtn") {
    const secret = Deno.env.get("MTN_CALLBACK_SECRET") ?? "";
    const signature = (req.headers.get("x-callback-signature") ?? req.headers.get("x-mtn-signature") ?? "")
      .replace(/^sha256=/i, "")
      .trim();
    if (secret && signature) {
      const expected = await hmacSha256Hex(secret, raw);
      signatureOk = timingSafeEqual(signature.toLowerCase(), expected);
    }
  }

  if (!tokenOk && !signatureOk) {
    console.warn(`mobile-money callback rejected provider=${provider}`);
    return json(401, { error: "Invalid callback authorisation" });
  }

  const refs = callbackReferences(provider, body);
  const payment = await findPaymentForProvider(provider, refs);
  if (!payment) {
    // Acknowledge unknown ids so providers stop retrying; usually a stale or
    // test callback.
    return json(200, { ok: true, ignored: "unknown payment" });
  }

  // The callback carries no Supabase session. Resolve the store from the
  // payment row, then use that store's provider credentials for verification.
  const config = await loadConfig(payment.store_id);
  if (!config) return json(503, { error: "Mobile money not configured for this store" });

  const callbackAmount = callbackAmountValue(body);
  if (callbackAmount !== null && Math.abs(callbackAmount - Number(payment.amount)) > 0.01) {
    console.error(`mobile-money callback amount mismatch provider=${provider} reference=${payment.reference}`);
    return json(200, { ok: true, ignored: "amount mismatch" });
  }

  let status = callbackStatus(provider, body);
  // Airtel/Zamtel callbacks are unauthenticated by the provider, so confirm the
  // result against the provider API instead of trusting the payload status.
  // MTN is the exception: its callback is HMAC-signed above.
  if (provider === "airtel") {
    status = (await pollAirtel(config, payment.provider_reference ?? refs[0] ?? "")).status;
  } else if (provider === "zamtel") {
    status = (await pollZamtel(config, payment.provider_reference ?? refs[0] ?? "")).status;
  }

  await applyStatus(payment.id, status, callbackMessage(body, status), body);
  return json(200, { ok: true });
}

/* ── Payment lookup helpers ───────────────────────────────────────────────── */

async function findPaymentByReference(reference: string, storeId: string): Promise<PaymentRow | null> {
  const { data } = await db
    .from("mobile_money_payments")
    .select("*")
    .eq("store_id", storeId)
    .eq("reference", reference)
    .maybeSingle();
  return (data as PaymentRow | null) ?? null;
}

async function findPaymentForProvider(provider: Provider, refs: string[]): Promise<PaymentRow | null> {
  const clean = refs.map((r) => r.trim()).filter((r) => /^[A-Za-z0-9_.:-]{1,80}$/.test(r));
  for (const ref of clean) {
    const { data: byRef } = await db
      .from("mobile_money_payments")
      .select("*")
      .eq("provider", provider)
      .eq("reference", ref)
      .maybeSingle();
    if (byRef) return byRef as PaymentRow;

    const { data: byProviderRef } = await db
      .from("mobile_money_payments")
      .select("*")
      .eq("provider", provider)
      .eq("provider_reference", ref)
      .maybeSingle();
    if (byProviderRef) return byProviderRef as PaymentRow;
  }
  return null;
}

async function applyStatus(paymentId: string, status: string, message: string, raw: unknown) {
  const { data: current } = await db
    .from("mobile_money_payments")
    .select("status")
    .eq("id", paymentId)
    .maybeSingle();

  // Never downgrade a completed payment, and don't flap between the two
  // equivalent "still waiting" states.
  if ((current as { status?: string } | null)?.status === "success" && status !== "success") return;
  if ((current as { status?: string } | null)?.status === "pushed" && status === "pending") return;

  const patch: Record<string, unknown> = {
    status,
    status_message: message,
    provider_response: raw ?? null,
    updated_at: new Date().toISOString(),
  };
  if (status === "success") patch.confirmed_at = new Date().toISOString();

  await db.from("mobile_money_payments").update(patch).eq("id", paymentId);
}

/* ── MTN MoMo ─────────────────────────────────────────────────────────────── */

const mtnTokenCaches = new Map<string, { token: string; expiresAt: number }>();

async function requestMtn(config: MmConfig, msisdn: string, amount: number, reference: string): Promise<ProviderResult> {
  if (!config.mtn_subscription_key || !config.mtn_api_user || !config.mtn_api_key) {
    return fail(503, "MTN MoMo credentials are not set. Add them in Settings or use manual mode.");
  }

  const r = await mtnFetch(config, "/collection/v1_0/requesttopay", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Reference-Id": reference },
    body: JSON.stringify({
      amount: amount.toFixed(2),
      currency: "ZMW",
      externalId: reference,
      payer: { partyIdType: "MSISDN", partyId: msisdn },
      payerMessage: "POS payment",
      payeeNote: "Thank you",
    }),
  });
  if (!r.ok) return fail(r.status, r.message);

  const raw = await safeJson(r.res);
  if (r.res.ok) {
    return { ok: true, status: 202, providerReference: reference, message: "USSD prompt sent", raw };
  }
  return fail(r.res.status, extractErr(raw, "MTN request failed"), raw);
}

async function pollMtn(config: MmConfig, reference: string): Promise<PollResult> {
  if (!reference) return { status: "pending", message: "Missing MTN reference" };
  const r = await mtnFetch(config, `/collection/v1_0/requesttopay/${encodeURIComponent(reference)}`, { method: "GET" });
  if (!r.ok) return { status: "pending", message: r.message };
  const raw = await safeJson(r.res);
  if (!r.res.ok) {
    return { status: "pending", message: extractErr(raw, "MTN status check failed"), raw };
  }
  const providerStatus = (raw as { status?: string })?.status;
  return { status: mapMtnStatus(providerStatus), message: providerStatus ?? "pending", raw };
}

async function mtnFetch(
  config: MmConfig,
  path: string,
  init: RequestInit,
  retry = true,
): Promise<{ ok: true; res: Response } | { ok: false; status: number; message: string }> {
  const base = resolveMtnBase(config);
  const token = await getMtnToken(config);
  if (!token.ok) return { ok: false, status: token.status, message: token.message };

  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      Authorization: `Bearer ${token.token}`,
      "Ocp-Apim-Subscription-Key": config.mtn_subscription_key,
      "X-Target-Environment": resolveMtnTarget(config),
    },
  });

  if (res.status === 401 && retry) {
    mtnTokenCaches.delete(config.id);
    return mtnFetch(config, path, init, false);
  }
  return { ok: true, res };
}

async function getMtnToken(
  config: MmConfig,
  force = false,
): Promise<{ ok: true; token: string } | { ok: false; status: number; message: string }> {
  const cached = mtnTokenCaches.get(config.id);
  if (!force && cached && Date.now() < cached.expiresAt) {
    return { ok: true, token: cached.token };
  }

  const base = resolveMtnBase(config);
  const res = await fetch(`${base}/collection/token/`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${config.mtn_api_user}:${config.mtn_api_key}`)}`,
      "Ocp-Apim-Subscription-Key": config.mtn_subscription_key,
    },
  });
  const raw = await safeJson(res);
  if (!res.ok) return { ok: false, status: res.status, message: extractErr(raw, "MTN authentication failed") };

  const token = (raw as { access_token?: string })?.access_token;
  if (!token) return { ok: false, status: 502, message: "MTN returned no access token" };

  const ttlSeconds = Math.max(60, Number((raw as { expires_in?: number })?.expires_in ?? 3600) - 60);
  mtnTokenCaches.set(config.id, { token, expiresAt: Date.now() + ttlSeconds * 1000 });
  return { ok: true, token };
}

function resolveMtnBase(config: MmConfig): string {
  const base = (config.mtn_base_url || "").trim().replace(/\/+$/, "");
  const target = resolveMtnTarget(config);

  // `momodeveloper.mtn.com` is the developer portal, not an API host. Correct
  // the common misconfiguration instead of sending credentials there.
  if (base === "https://momodeveloper.mtn.com" || base === "http://momodeveloper.mtn.com") {
    return target === "sandbox"
      ? "https://sandbox.momodeveloper.mtn.com"
      : "https://proxy.momoapi.mtn.com";
  }
  if (!base) {
    return target === "sandbox"
      ? "https://sandbox.momodeveloper.mtn.com"
      : "https://proxy.momoapi.mtn.com";
  }
  return base;
}

function resolveMtnTarget(config: MmConfig): string {
  return (config.mtn_target_environment || "").trim().toLowerCase() || "mtnzambia";
}

function mapMtnStatus(status?: string): string {
  switch ((status ?? "").toUpperCase()) {
    case "SUCCESSFUL":
    case "SUCCESS":
      return "success";
    case "FAILED":
    case "REJECTED":
      return "failed";
    case "CANCELLED":
    case "CANCELED":
      return "cancelled";
    case "TIMEOUT":
    case "EXPIRED":
      return "timedout";
    case "PENDING":
    case "IN_PROGRESS":
    case "PROCESSING":
    case "ACCEPTED":
    case "SUBMITTED":
      return "pushed";
    default:
      return "pending";
  }
}

/* ── Airtel Money ─────────────────────────────────────────────────────────── */

let airtelTokenCache: { token: string; expiresAt: number } | null = null;

async function requestAirtel(config: MmConfig, msisdn: string, amount: number, reference: string): Promise<ProviderResult> {
  if (!config.airtel_client_id || !config.airtel_client_secret) {
    return fail(503, "Airtel Money credentials are not set. Add them in Settings or use manual mode.");
  }

  const token = await getAirtelToken(config);
  if (!token.ok) return fail(token.status, token.message);

  const base = normalizeBase(config.airtel_base_url || "https://openapi.airtel.africa");
  const country = (config.airtel_country || "ZM").trim().toUpperCase() || "ZM";
  const currency = (config.airtel_currency || "ZMW").trim().toUpperCase() || "ZMW";
  const res = await fetch(`${base}/merchant/v1/payments/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token.token}`,
      "Content-Type": "application/json",
      "X-Country": country,
      "X-Currency": currency,
    },
    body: JSON.stringify({
      reference: reference.slice(0, 20),
      subscriber: {
        country,
        currency,
        msisdn: toAirtelMsisdn(msisdn),
      },
      transaction: {
        amount: Number(amount.toFixed(2)),
        country,
        currency,
        id: reference,
      },
    }),
  });

  const raw = await safeJson(res);
  if (res.status === 401) airtelTokenCache = null;

  const tx = (raw as { data?: { transaction?: { id?: string; status?: string } } })?.data?.transaction;
  const providerStatus = mapAirtelStatus(tx?.status);

  if (!res.ok || providerStatus === "failed") {
    return fail(res.status, extractErr(raw, "Airtel request failed"), raw);
  }

  return {
    ok: true,
    status: 202,
    providerReference: tx?.id ?? reference,
    message: "USSD prompt sent",
    raw,
  };
}

async function pollAirtel(config: MmConfig, reference: string): Promise<PollResult> {
  if (!reference) return { status: "pending", message: "Missing Airtel reference" };
  const token = await getAirtelToken(config);
  if (!token.ok) return { status: "pending", message: token.message };

  const base = normalizeBase(config.airtel_base_url || "https://openapi.airtel.africa");
  const country = (config.airtel_country || "ZM").trim().toUpperCase() || "ZM";
  const currency = (config.airtel_currency || "ZMW").trim().toUpperCase() || "ZMW";
  const res = await fetch(`${base}/standard/v1/payments/${encodeURIComponent(reference)}`, {
    headers: {
      Authorization: `Bearer ${token.token}`,
      "X-Country": country,
      "X-Currency": currency,
    },
  });
  const raw = await safeJson(res);
  if (res.status === 401) airtelTokenCache = null;

  if (!res.ok) {
    // 404 while the prompt is still on the customer's phone means "keep waiting".
    return {
      status: res.status === 404 ? "pushed" : "pending",
      message: extractErr(raw, "Airtel status check failed"),
      raw,
    };
  }

  const tx = (raw as { data?: { transaction?: { status?: string } } })?.data?.transaction;
  return { status: mapAirtelStatus(tx?.status), message: tx?.status ?? "pending", raw };
}

async function getAirtelToken(
  config: MmConfig,
  force = false,
): Promise<{ ok: true; token: string } | { ok: false; status: number; message: string }> {
  if (!force && airtelTokenCache && Date.now() < airtelTokenCache.expiresAt) {
    return { ok: true, token: airtelTokenCache.token };
  }

  const base = normalizeBase(config.airtel_base_url || "https://openapi.airtel.africa");

  // Airtel's public docs show a JSON body, while the production integration in
  // sublime247/mobile-money sends HTTP Basic. Accept both so a valid key pair
  // is not rejected just because the endpoint accepts only one style.
  const attempts: Array<{ name: string; init: RequestInit }> = [
    {
      name: "json",
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: config.airtel_client_id,
          client_secret: config.airtel_client_secret,
          grant_type: "client_credentials",
        }),
      },
    },
    {
      name: "basic",
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${btoa(`${config.airtel_client_id}:${config.airtel_client_secret}`)}`,
        },
        body: "{}",
      },
    },
  ];

  let firstError = "";
  let lastStatus = 502;

  for (const attempt of attempts) {
    const res = await fetch(`${base}/auth/oauth2/token`, attempt.init);
    const raw = await safeJson(res);
    const token = (raw as { access_token?: string })?.access_token;

    if (res.ok && token) {
      const ttlSeconds = Math.max(60, Number((raw as { expires_in?: number })?.expires_in ?? 3600) - 60);
      airtelTokenCache = { token, expiresAt: Date.now() + ttlSeconds * 1000 };
      return { ok: true, token };
    }

    if (!firstError) {
      firstError = extractErr(raw, "");
      lastStatus = res.status;
    }
  }

  return {
    ok: false,
    status: lastStatus,
    message: `${firstError || "Airtel authentication failed"}. Check the client ID and client secret in the Airtel developer portal.`,
  };
}

function toAirtelMsisdn(msisdn: string): string {
  // Airtel Zambia expects the national form (0971234567) per its collection
  // API examples; the previous code stripped "260" and produced 9 digits.
  return msisdn.startsWith("260") ? `0${msisdn.slice(3)}` : msisdn;
}

function mapAirtelStatus(status?: string): string {
  switch ((status ?? "").toUpperCase()) {
    case "TS":
    case "SUCCESS":
      return "success";
    case "TF":
    case "FAILED":
      return "failed";
    case "TA":
    case "TC":
    case "CANCELLED":
      return "cancelled";
    case "TIP":
    case "PENDING":
    case "IN_PROGRESS":
      return "pushed";
    default:
      return "pending";
  }
}

/* ── Zamtel Kwacha ────────────────────────────────────────────────────────── */

async function requestZamtel(config: MmConfig, msisdn: string, amount: number, reference: string): Promise<ProviderResult> {
  if (!config.zamtel_api_key || !config.zamtel_merchant_code) {
    return fail(503, "Zamtel credentials are not set. Add them in Settings or use manual mode.");
  }

  const base = normalizeBase(config.zamtel_base_url || "https://api.zamtel.co.zm");
  const res = await fetch(`${base}/api/v1/payment/charge`, {
    method: "POST",
    headers: { "X-Authorization": config.zamtel_api_key, "Content-Type": "application/json" },
    body: JSON.stringify({
      msisdn,
      amount: amount.toFixed(2),
      currency: "ZMW",
      merchant_code: config.zamtel_merchant_code,
      reference,
      callback_url: config.callback_url || undefined,
    }),
  });
  const raw = await safeJson(res);
  if (!res.ok) return fail(res.status, extractErr(raw, "Zamtel request failed"), raw);

  const tx = (raw as { transaction_id?: string; reference?: string })?.transaction_id
    ?? (raw as { reference?: string })?.reference
    ?? reference;
  return { ok: true, status: 202, providerReference: tx, message: "USSD prompt sent", raw };
}

async function pollZamtel(config: MmConfig, reference: string): Promise<PollResult> {
  if (!reference) return { status: "pending", message: "Missing Zamtel reference" };
  const base = normalizeBase(config.zamtel_base_url || "https://api.zamtel.co.zm");
  const res = await fetch(`${base}/api/v1/payment/status/${encodeURIComponent(reference)}`, {
    headers: { "X-Authorization": config.zamtel_api_key },
  });
  const raw = await safeJson(res);
  if (!res.ok) {
    return { status: "pending", message: extractErr(raw, "Zamtel status check failed"), raw };
  }
  const providerStatus = (raw as { status?: string })?.status;
  return { status: mapZamtelStatus(providerStatus), message: providerStatus ?? "pending", raw };
}

function mapZamtelStatus(status?: string): string {
  switch ((status ?? "").toUpperCase()) {
    case "SUCCESS":
    case "COMPLETED":
      return "success";
    case "FAILED":
      return "failed";
    case "CANCELLED":
      return "cancelled";
    case "PENDING":
    case "PROCESSING":
      return "pushed";
    default:
      return "pending";
  }
}

/* ── Shared helpers ───────────────────────────────────────────────────────── */

async function pollStatus(
  config: MmConfig,
  provider: Provider,
  providerReference: string | null,
  reference: string,
): Promise<PollResult> {
  try {
    if (provider === "mtn") return await pollMtn(config, providerReference ?? reference);
    if (provider === "airtel") return await pollAirtel(config, providerReference ?? reference);
    return await pollZamtel(config, providerReference ?? reference);
  } catch (err) {
    return { status: "pending", message: (err as Error).message };
  }
}

function presentPayment(payment: PaymentRow, config: MmConfig) {
  return {
    ok: true,
    manual: payment.manual,
    payment_id: payment.id,
    reference: payment.reference,
    provider_reference: payment.provider_reference ?? undefined,
    business_msisdn: payment.manual ? getBusinessMsisdn(config, payment.provider) : null,
    message: payment.manual
      ? "Manual mode: ask the customer to send money to the business number, then confirm when received."
      : `Payment is ${payment.status}`,
  };
}

function getBusinessMsisdn(config: MmConfig, provider: Provider): string | null {
  if (provider === "mtn") return config.mtn_business_msisdn || null;
  if (provider === "airtel") return config.airtel_business_msisdn || null;
  return config.zamtel_business_msisdn || null;
}

function callbackReferences(provider: Provider, body: Record<string, unknown>): string[] {
  const tx = body.transaction as Record<string, unknown> | undefined;
  if (provider === "mtn") {
    return [String(body.referenceId ?? ""), String(body.externalId ?? "")];
  }
  if (provider === "airtel") {
    return [String(tx?.id ?? ""), String(body.transaction_id ?? ""), String(body.reference ?? "")];
  }
  return [String(body.reference ?? ""), String(body.transaction_id ?? ""), String(tx?.id ?? "")];
}

function callbackStatus(provider: Provider, body: Record<string, unknown>): string {
  const tx = body.transaction as Record<string, unknown> | undefined;
  if (provider === "mtn") return mapMtnStatus(String(body.status ?? ""));
  if (provider === "airtel") return mapAirtelStatus(String(tx?.status ?? body.status ?? ""));
  return mapZamtelStatus(String(body.status ?? ""));
}

function callbackAmountValue(body: Record<string, unknown>): number | null {
  const tx = body.transaction as Record<string, unknown> | undefined;
  const raw = body.amount ?? tx?.amount;
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function callbackMessage(body: Record<string, unknown>, status: string): string {
  const tx = body.transaction as Record<string, unknown> | undefined;
  const message = body.message ?? tx?.message ?? body.status_message;
  if (typeof message === "string" && message.trim()) return message.trim().slice(0, 200);
  return status;
}

function normalizeMsisdn(input: string): string | null {
  let digits = input.replace(/[^\d]/g, "");
  if (digits.startsWith("00260")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `260${digits.slice(1)}`;
  if (digits.length === 9) digits = `260${digits}`;
  return /^260\d{9}$/.test(digits) ? digits : null;
}

function sanitizeReference(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(trimmed) ? trimmed : null;
}

function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface ProviderResult {
  ok: boolean;
  status: number;
  providerReference: string;
  message: string;
  raw?: unknown;
}

interface PollResult {
  status: string;
  message: string;
  raw?: unknown;
}

function fail(status: number, message: string, raw?: unknown): ProviderResult {
  return { ok: false, status, providerReference: "", message, raw };
}

function extractErr(raw: unknown, fallback: string): string {
  if (!raw) return fallback;
  const r = raw as Record<string, unknown>;
  if (typeof r.message === "string" && r.message.trim()) return r.message;

  // Airtel returns OAuth errors as `error_description`, e.g.
  // {"error":"invalid_client","error_description":"Invalid client authentication"}.
  if (typeof r.error_description === "string" && r.error_description.trim()) return r.error_description;
  if (typeof r.error === "string" && r.error.trim()) return r.error;

  if (r.error && typeof r.error === "object") {
    const e = r.error as Record<string, unknown>;
    if (typeof e.message === "string") return e.message;
  }
  const status = r.status as Record<string, unknown> | undefined;
  if (status && typeof status.message === "string") return status.message;
  return fallback;
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return { status: res.status, statusText: res.statusText };
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
