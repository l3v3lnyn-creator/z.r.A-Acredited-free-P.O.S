#!/usr/bin/env node
/*
 * Creates the first POS administrator using the Supabase service-role key.
 *
 * This is the fallback for environments where the `user-management` edge
 * function is not deployed yet. The service-role key is never shipped to the
 * browser; run this locally or on a trusted machine only.
 *
 * Usage:
 *   SUPABASE_SERVICE_ROLE_KEY=... node scripts/bootstrap-admin.mjs \
 *     admin@example.com "a-strong-password" "Shop Owner"
 *
 * The URL and service-role key may also be placed in .env.local (git-ignored).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvFile(file) {
  try {
    const text = readFileSync(resolve(process.cwd(), file), "utf8");
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq < 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // Missing env files are fine; the caller may set variables directly.
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.argv[2] || process.env.ADMIN_EMAIL;
const password = process.argv[3] || process.env.ADMIN_PASSWORD;
const fullName = process.argv[4] || process.env.ADMIN_NAME || "Administrator";

if (!url || !serviceKey || !email || !password) {
  console.error(
    "Usage: SUPABASE_SERVICE_ROLE_KEY=... node scripts/bootstrap-admin.mjs <email> <password> [full name]",
  );
  process.exit(1);
}

if (password.length < 8) {
  console.error("Choose a password of at least 8 characters.");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let existingUser = null;
for (let page = 1; ; page += 1) {
  const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw error;
  existingUser = data.users.find(
    (user) => user.email?.toLowerCase() === email.toLowerCase(),
  );
  if (existingUser || data.users.length < 1000) break;
}

let userId = existingUser?.id;
if (!userId) {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw error;
  userId = data.user.id;
  console.log(`Created auth user ${email}`);
} else {
  const { error } = await supabase.auth.admin.updateUserById(userId, {
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw error;
  console.log(`Updated existing auth user ${email}`);
}

const { error: profileError } = await supabase.from("user_profiles").upsert(
  {
    id: userId,
    email,
    full_name: fullName,
    role: "admin",
    is_active: true,
  },
  { onConflict: "id" },
);

if (profileError) throw profileError;
console.log(`Admin profile ready: ${email}`);
