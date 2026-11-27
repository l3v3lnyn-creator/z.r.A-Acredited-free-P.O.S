import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { homedir } from "node:os";

const PROJECT_REF = "xphsiaksleeqvnaysmsv";
// Read the Supabase access token from the local token file (never hardcode it).
const tokenFile = resolve(homedir(), "Desktop", "NyN", "New Text Document.txt");
const PAT = readFileSync(tokenFile, "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .find((l) => l.startsWith("sbp_"));
if (!PAT) {
  console.error("No sbp_ token found in", tokenFile);
  process.exit(1);
}

const sqlFile = process.argv[2] || "supabase/migrations/20261123010000_offline_sync.sql";
const sql = readFileSync(resolve(process.cwd(), sqlFile), "utf8");

const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${PAT}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ query: sql }),
});

const text = await res.text();
console.log("HTTP", res.status);
console.log(text.slice(0, 2000));
if (!res.ok) process.exit(1);
console.log("MIGRATION_APPLIED_OK");
