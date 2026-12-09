import {
  db,
  newId,
  type AccountClass,
  type AccountType,
  type LocalAccount,
  type LocalEmployee,
  type LocalJournalEntry,
  type LocalJournalLine,
  type LocalPayrollRun,
  type PayrollLine,
} from "./db";

/**
 * Double-entry accounting for the POS.
 *
 * Everything lives in the local IndexedDB database, so the ledger keeps working
 * offline. Sales post automatically; manual journals, payroll and reports all
 * read from the same journal_lines table.
 */

const nowIso = () => new Date().toISOString();

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function monthStart(): string {
  return `${today().slice(0, 7)}-01`;
}

export function yearStart(): string {
  return `${today().slice(0, 4)}-01-01`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// ── Chart of accounts ────────────────────────────────────────────────────────

interface ChartRow {
  code: string;
  name: string;
  type: AccountType;
  class: AccountClass;
  description?: string;
}

export const CHART_OF_ACCOUNTS: ChartRow[] = [
  // Assets
  { code: "1000", name: "Cash on Hand", type: "asset", class: "current_asset", description: "Till / cash drawer" },
  { code: "1010", name: "Bank Account", type: "asset", class: "current_asset" },
  { code: "1020", name: "Mobile Money", type: "asset", class: "current_asset" },
  { code: "1100", name: "Accounts Receivable", type: "asset", class: "current_asset", description: "Money owed by customers" },
  { code: "1200", name: "Inventory", type: "asset", class: "current_asset", description: "Stock at cost" },
  { code: "1300", name: "Prepaid Expenses", type: "asset", class: "current_asset" },
  { code: "1500", name: "Furniture & Equipment", type: "asset", class: "fixed_asset" },
  { code: "1510", name: "Accumulated Depreciation", type: "asset", class: "fixed_asset", description: "Contra-asset" },
  { code: "1600", name: "Motor Vehicles", type: "asset", class: "fixed_asset" },
  { code: "1700", name: "Land & Buildings", type: "asset", class: "fixed_asset" },
  // Liabilities
  { code: "2000", name: "Accounts Payable", type: "liability", class: "current_liability", description: "Money owed to suppliers" },
  { code: "2100", name: "VAT Payable", type: "liability", class: "current_liability" },
  { code: "2110", name: "PAYE Payable", type: "liability", class: "current_liability" },
  { code: "2120", name: "NAPSA Payable", type: "liability", class: "current_liability" },
  { code: "2130", name: "NHIMA Payable", type: "liability", class: "current_liability" },
  { code: "2140", name: "Net Pay Payable", type: "liability", class: "current_liability" },
  { code: "2200", name: "Accrued Expenses", type: "liability", class: "current_liability" },
  { code: "2210", name: "Other Deductions Payable", type: "liability", class: "current_liability" },
  { code: "2300", name: "Customer Deposits", type: "liability", class: "current_liability" },
  { code: "2500", name: "Long-term Loan", type: "liability", class: "long_term_liability" },
  // Equity
  { code: "3000", name: "Owner's Capital", type: "equity", class: "equity" },
  { code: "3100", name: "Owner's Drawings", type: "equity", class: "equity", description: "Contra-equity" },
  { code: "3200", name: "Retained Earnings", type: "equity", class: "equity" },
  // Income
  { code: "4000", name: "Sales Revenue", type: "income", class: "revenue" },
  { code: "4010", name: "Service Revenue", type: "income", class: "revenue" },
  { code: "4020", name: "Discounts Allowed", type: "income", class: "revenue", description: "Contra-revenue" },
  { code: "4900", name: "Other Income", type: "income", class: "other_income" },
  // Expenses
  { code: "5000", name: "Cost of Goods Sold", type: "expense", class: "cost_of_sales" },
  { code: "5100", name: "Salaries & Wages", type: "expense", class: "operating_expense" },
  { code: "5110", name: "Employer NAPSA", type: "expense", class: "operating_expense" },
  { code: "5120", name: "Employer NHIMA", type: "expense", class: "operating_expense" },
  { code: "5200", name: "Rent", type: "expense", class: "operating_expense" },
  { code: "5210", name: "Utilities", type: "expense", class: "operating_expense" },
  { code: "5220", name: "Telephone & Internet", type: "expense", class: "operating_expense" },
  { code: "5230", name: "Transport & Fuel", type: "expense", class: "operating_expense" },
  { code: "5240", name: "Repairs & Maintenance", type: "expense", class: "operating_expense" },
  { code: "5250", name: "Marketing & Advertising", type: "expense", class: "operating_expense" },
  { code: "5260", name: "Bank Charges", type: "expense", class: "operating_expense" },
  { code: "5270", name: "Office Supplies", type: "expense", class: "operating_expense" },
  { code: "5280", name: "Licences & Fees", type: "expense", class: "operating_expense" },
  { code: "5290", name: "Insurance", type: "expense", class: "operating_expense" },
  { code: "5300", name: "Depreciation", type: "expense", class: "operating_expense" },
  { code: "5900", name: "Other Expenses", type: "expense", class: "other_expense" },
  { code: "6000", name: "Income Tax Expense", type: "expense", class: "other_expense" },
];

/** Create the default chart once per store. Safe to call on every load. */
const seeding = new Map<string, Promise<void>>();

export async function ensureChartOfAccounts(storeId: string): Promise<void> {
  const existing = await db.accounts.where({ store_id: storeId }).count();
  if (existing > 0) return;

  const inflight = seeding.get(storeId);
  if (inflight) return inflight;

  const task = (async () => {
    // Re-check inside the single-flight guard: another caller may have won.
    if ((await db.accounts.where({ store_id: storeId }).count()) > 0) return;

    const ts = nowIso();
    const rows: LocalAccount[] = CHART_OF_ACCOUNTS.map((c) => ({
      id: newId(),
      store_id: storeId,
      code: c.code,
      name: c.name,
      type: c.type,
      class: c.class,
      description: c.description ?? null,
      is_active: true,
      system: true,
      created_at: ts,
      updated_at: ts,
    }));

    await db.accounts.bulkPut(rows);

    // Book the stock the store already holds so the balance sheet starts from
    // reality instead of showing negative inventory after the first sale.
    const products = await db.products.where({ store_id: storeId }).toArray();
    const stockValue = round2(
      products.reduce(
        (sum, p) => sum + Math.max(0, Number(p.stock_quantity) || 0) * Math.max(0, Number(p.cost_price) || 0),
        0,
      ),
    );

    if (stockValue > 0) {
      const inventory = rows.find((r) => r.code === "1200");
      const capital = rows.find((r) => r.code === "3000");
      if (inventory && capital) {
        await postJournal(storeId, {
          date: today(),
          memo: "Opening inventory",
          reference: "OPENING",
          source: "opening",
          lines: [
            { accountId: inventory.id, debit: stockValue },
            { accountId: capital.id, credit: stockValue },
          ],
        });
      }
    }
  })();

  seeding.set(storeId, task);
  try {
    await task;
  } finally {
    seeding.delete(storeId);
  }
}

export async function listAccounts(storeId: string): Promise<LocalAccount[]> {
  const rows = await db.accounts.where({ store_id: storeId }).toArray();
  return rows.sort((a, b) => a.code.localeCompare(b.code));
}

export async function accountByCode(storeId: string, code: string): Promise<LocalAccount | null> {
  const rows = await db.accounts.where({ store_id: storeId }).toArray();
  return rows.find((a) => a.code === code) ?? null;
}

export interface AccountInput {
  id?: string;
  code: string;
  name: string;
  type: AccountType;
  class: AccountClass;
  description?: string | null;
  is_active?: boolean;
}

export async function saveAccount(storeId: string, input: AccountInput): Promise<LocalAccount> {
  const ts = nowIso();
  const existing = input.id ? await db.accounts.get(input.id) : null;

  if (existing && existing.store_id !== storeId) throw new Error("Account belongs to another store");

  const row: LocalAccount = existing
    ? {
        ...existing,
        code: input.code.trim(),
        name: input.name.trim(),
        type: input.type,
        class: input.class,
        description: input.description ?? null,
        is_active: input.is_active ?? existing.is_active,
        updated_at: ts,
      }
    : {
        id: input.id ?? newId(),
        store_id: storeId,
        code: input.code.trim(),
        name: input.name.trim(),
        type: input.type,
        class: input.class,
        description: input.description ?? null,
        is_active: input.is_active ?? true,
        system: false,
        created_at: ts,
        updated_at: ts,
      };

  const duplicate = (await db.accounts.where({ store_id: storeId }).toArray()).find(
    (a) => a.code === row.code && a.id !== row.id,
  );
  if (duplicate) throw new Error(`Account code ${row.code} is already in use`);

  await db.accounts.put(row);
  return row;
}

export async function deleteAccount(storeId: string, accountId: string): Promise<void> {
  const account = await db.accounts.get(accountId);
  if (!account || account.store_id !== storeId) return;
  if (account.system) throw new Error("System accounts cannot be deleted. Deactivate it instead.");

  const used = await db.journal_lines.where({ store_id: storeId, account_id: accountId }).count();
  if (used > 0) throw new Error("This account has journal entries and cannot be deleted. Deactivate it instead.");

  await db.accounts.delete(accountId);
}

// ── Journal ──────────────────────────────────────────────────────────────────

export interface JournalLineInput {
  accountId: string;
  debit?: number;
  credit?: number;
  memo?: string | null;
}

export interface PostJournalInput {
  date: string;
  memo: string;
  reference?: string | null;
  source?: LocalJournalEntry["source"];
  sourceId?: string | null;
  lines: JournalLineInput[];
}

export interface JournalEntryView extends LocalJournalEntry {
  lines: LocalJournalLine[];
  total: number;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export async function postJournal(storeId: string, input: PostJournalInput): Promise<LocalJournalEntry> {
  const cleaned = input.lines
    .map((l) => ({ ...l, debit: round2(l.debit ?? 0), credit: round2(l.credit ?? 0) }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  if (cleaned.length < 2) throw new Error("A journal entry needs at least two lines");

  const totalDebit = round2(cleaned.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(cleaned.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`Entry is not balanced: debits ${totalDebit.toFixed(2)} ≠ credits ${totalCredit.toFixed(2)}`);
  }

  const accounts = await db.accounts.where({ store_id: storeId }).toArray();
  const byId = new Map(accounts.map((a) => [a.id, a]));

  for (const line of cleaned) {
    if (!byId.has(line.accountId)) throw new Error("One of the selected accounts no longer exists");
  }

  const entry = await db.transaction("rw", db.journal_entries, db.journal_lines, async () => {
    const entries = await db.journal_entries.where({ store_id: storeId }).toArray();
    const entryNo = entries.reduce((m, e) => Math.max(m, e.entry_no), 0) + 1;
    const ts = nowIso();

    const row: LocalJournalEntry = {
      id: newId(),
      store_id: storeId,
      entry_no: entryNo,
      date: input.date || today(),
      memo: input.memo.trim() || "Journal entry",
      reference: input.reference ?? null,
      source: input.source ?? "manual",
      source_id: input.sourceId ?? null,
      status: "posted",
      created_at: ts,
      updated_at: ts,
    };

    const lines: LocalJournalLine[] = cleaned.map((l) => {
      const account = byId.get(l.accountId)!;
      return {
        id: newId(),
        store_id: storeId,
        entry_id: row.id,
        account_id: account.id,
        account_code: account.code,
        account_name: account.name,
        debit: l.debit,
        credit: l.credit,
        memo: l.memo ?? null,
      };
    });

    await db.journal_entries.put(row);
    await db.journal_lines.bulkPut(lines);
    return row;
  });

  return entry;
}

export async function voidJournal(storeId: string, entryId: string): Promise<void> {
  const entry = await db.journal_entries.get(entryId);
  if (!entry || entry.store_id !== storeId) return;
  await db.journal_entries.update(entryId, { status: "void", updated_at: nowIso() });
}

export async function listJournal(
  storeId: string,
  opts: { from?: string; to?: string; source?: LocalJournalEntry["source"] | "all"; limit?: number } = {},
): Promise<JournalEntryView[]> {
  const entries = await db.journal_entries.where({ store_id: storeId }).toArray();
  const filtered = entries
    .filter((e) => (opts.from ? e.date >= opts.from : true))
    .filter((e) => (opts.to ? e.date <= opts.to : true))
    .filter((e) => (!opts.source || opts.source === "all" ? true : e.source === opts.source))
    .sort((a, b) => (b.date + b.entry_no.toString().padStart(8, "0")).localeCompare(a.date + a.entry_no.toString().padStart(8, "0")));

  const limited = typeof opts.limit === "number" ? filtered.slice(0, opts.limit) : filtered;
  const ids = new Set(limited.map((e) => e.id));
  const lines = (await db.journal_lines.where({ store_id: storeId }).toArray()).filter((l) => ids.has(l.entry_id));
  const byEntry = new Map<string, LocalJournalLine[]>();
  for (const l of lines) {
    const arr = byEntry.get(l.entry_id) ?? [];
    arr.push(l);
    byEntry.set(l.entry_id, arr);
  }

  return limited.map((e) => ({
    ...e,
    lines: byEntry.get(e.id) ?? [],
    total: (byEntry.get(e.id) ?? []).reduce((s, l) => s + l.debit, 0),
  }));
}

interface PostedSet {
  entries: LocalJournalEntry[];
  lines: LocalJournalLine[];
}

async function postedSet(storeId: string, from?: string, to?: string): Promise<PostedSet> {
  const entries = (await db.journal_entries.where({ store_id: storeId }).toArray()).filter(
    (e) => e.status === "posted" && (!from || e.date >= from) && (!to || e.date <= to),
  );
  const ids = new Set(entries.map((e) => e.id));
  const lines = (await db.journal_lines.where({ store_id: storeId }).toArray()).filter((l) => ids.has(l.entry_id));
  return { entries, lines };
}

// ── Reports ──────────────────────────────────────────────────────────────────

export interface TrialBalanceRow {
  account: LocalAccount;
  debit: number;
  credit: number;
  balance: number; // debit-positive
}

export interface TrialBalance {
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
}

export async function trialBalance(storeId: string, asOf = today()): Promise<TrialBalance> {
  await ensureChartOfAccounts(storeId);
  const accounts = await listAccounts(storeId);
  const { lines } = await postedSet(storeId, undefined, asOf);

  const totals = new Map<string, { debit: number; credit: number }>();
  for (const l of lines) {
    const t = totals.get(l.account_id) ?? { debit: 0, credit: 0 };
    t.debit += l.debit;
    t.credit += l.credit;
    totals.set(l.account_id, t);
  }

  const rows: TrialBalanceRow[] = accounts.map((account) => {
    const t = totals.get(account.id) ?? { debit: 0, credit: 0 };
    const debit = round2(t.debit);
    const credit = round2(t.credit);
    return { account, debit, credit, balance: round2(debit - credit) };
  });

  // Only show accounts with movement in a trial balance, but keep totals exact.
  const active = rows.filter((r) => r.debit !== 0 || r.credit !== 0);
  const totalDebit = round2(active.reduce((s, r) => s + Math.max(r.balance, 0), 0));
  const totalCredit = round2(active.reduce((s, r) => s + Math.max(-r.balance, 0), 0));

  return { rows: active, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.005 };
}

export interface IncomeStatementRow {
  account: LocalAccount;
  amount: number;
}

export interface IncomeStatement {
  revenue: IncomeStatementRow[];
  costOfSales: IncomeStatementRow[];
  operatingExpenses: IncomeStatementRow[];
  otherIncome: IncomeStatementRow[];
  otherExpenses: IncomeStatementRow[];
  totalRevenue: number;
  totalCostOfSales: number;
  grossProfit: number;
  totalOperatingExpenses: number;
  operatingProfit: number;
  totalOtherIncome: number;
  totalOtherExpenses: number;
  netProfit: number;
}

function accountAmount(account: LocalAccount, debit: number, credit: number): number {
  if (account.type === "income" || account.type === "liability" || account.type === "equity") {
    return round2(credit - debit);
  }
  return round2(debit - credit);
}

export async function incomeStatement(storeId: string, from = yearStart(), to = today()): Promise<IncomeStatement> {
  await ensureChartOfAccounts(storeId);
  const accounts = await listAccounts(storeId);
  const { lines } = await postedSet(storeId, from, to);

  const totals = new Map<string, { debit: number; credit: number }>();
  for (const l of lines) {
    const t = totals.get(l.account_id) ?? { debit: 0, credit: 0 };
    t.debit += l.debit;
    t.credit += l.credit;
    totals.set(l.account_id, t);
  }

  const buckets: IncomeStatement = {
    revenue: [], costOfSales: [], operatingExpenses: [], otherIncome: [], otherExpenses: [],
    totalRevenue: 0, totalCostOfSales: 0, grossProfit: 0,
    totalOperatingExpenses: 0, operatingProfit: 0,
    totalOtherIncome: 0, totalOtherExpenses: 0, netProfit: 0,
  };

  for (const account of accounts) {
    const t = totals.get(account.id);
    if (!t) continue;
    const amount = accountAmount(account, t.debit, t.credit);
    if (amount === 0) continue;
    const row = { account, amount };
    if (account.class === "revenue") buckets.revenue.push(row);
    else if (account.class === "cost_of_sales") buckets.costOfSales.push(row);
    else if (account.class === "operating_expense") buckets.operatingExpenses.push(row);
    else if (account.class === "other_income") buckets.otherIncome.push(row);
    else if (account.class === "other_expense") buckets.otherExpenses.push(row);
  }

  buckets.totalRevenue = round2(buckets.revenue.reduce((s, r) => s + r.amount, 0));
  buckets.totalCostOfSales = round2(buckets.costOfSales.reduce((s, r) => s + r.amount, 0));
  buckets.grossProfit = round2(buckets.totalRevenue - buckets.totalCostOfSales);
  buckets.totalOperatingExpenses = round2(buckets.operatingExpenses.reduce((s, r) => s + r.amount, 0));
  buckets.operatingProfit = round2(buckets.grossProfit - buckets.totalOperatingExpenses);
  buckets.totalOtherIncome = round2(buckets.otherIncome.reduce((s, r) => s + r.amount, 0));
  buckets.totalOtherExpenses = round2(buckets.otherExpenses.reduce((s, r) => s + r.amount, 0));
  buckets.netProfit = round2(buckets.operatingProfit + buckets.totalOtherIncome - buckets.totalOtherExpenses);

  return buckets;
}

export interface BalanceSheetGroup {
  label: string;
  rows: { account: LocalAccount; amount: number }[];
  total: number;
}

export interface BalanceSheet {
  currentAssets: BalanceSheetGroup;
  fixedAssets: BalanceSheetGroup;
  otherAssets: BalanceSheetGroup;
  currentLiabilities: BalanceSheetGroup;
  longTermLiabilities: BalanceSheetGroup;
  equity: BalanceSheetGroup;
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  retainedEarnings: number;
  liabilitiesAndEquity: number;
  balanced: boolean;
}

function emptyGroup(label: string): BalanceSheetGroup {
  return { label, rows: [], total: 0 };
}

export async function balanceSheet(storeId: string, asOf = today()): Promise<BalanceSheet> {
  await ensureChartOfAccounts(storeId);
  const accounts = await listAccounts(storeId);
  const { lines } = await postedSet(storeId, undefined, asOf);

  const totals = new Map<string, { debit: number; credit: number }>();
  for (const l of lines) {
    const t = totals.get(l.account_id) ?? { debit: 0, credit: 0 };
    t.debit += l.debit;
    t.credit += l.credit;
    totals.set(l.account_id, t);
  }

  const sheet: BalanceSheet = {
    currentAssets: emptyGroup("Current Assets"),
    fixedAssets: emptyGroup("Fixed Assets"),
    otherAssets: emptyGroup("Other Assets"),
    currentLiabilities: emptyGroup("Current Liabilities"),
    longTermLiabilities: emptyGroup("Long-term Liabilities"),
    equity: emptyGroup("Equity"),
    totalAssets: 0,
    totalLiabilities: 0,
    totalEquity: 0,
    retainedEarnings: 0,
    liabilitiesAndEquity: 0,
    balanced: false,
  };

  let incomeTotal = 0;
  let expenseTotal = 0;

  for (const account of accounts) {
    const t = totals.get(account.id);
    if (!t) continue;
    const amount = accountAmount(account, t.debit, t.credit);

    if (account.type === "income") { incomeTotal += amount; continue; }
    if (account.type === "expense") { expenseTotal += amount; continue; }

    if (amount === 0) continue;
    const row = { account, amount };

    if (account.class === "current_asset") sheet.currentAssets.rows.push(row);
    else if (account.class === "fixed_asset") sheet.fixedAssets.rows.push(row);
    else if (account.class === "other_asset") sheet.otherAssets.rows.push(row);
    else if (account.class === "current_liability") sheet.currentLiabilities.rows.push(row);
    else if (account.class === "long_term_liability") sheet.longTermLiabilities.rows.push(row);
    else if (account.class === "equity") sheet.equity.rows.push(row);
  }

  // Current-period profit is not yet closed into Retained Earnings, so present it
  // as a separate equity line. This keeps the sheet balanced before year-end close.
  sheet.retainedEarnings = round2(incomeTotal - expenseTotal);
  if (sheet.retainedEarnings !== 0) {
    sheet.equity.rows.push({
      account: {
        id: "__retained__",
        store_id: storeId,
        code: "3200-P",
        name: "Current Period Profit",
        type: "equity",
        class: "equity",
        description: "Calculated from income and expenses to date",
        is_active: true,
        system: true,
        created_at: nowIso(),
        updated_at: nowIso(),
      },
      amount: sheet.retainedEarnings,
    });
  }

  const sum = (g: BalanceSheetGroup) => round2(g.rows.reduce((s, r) => s + r.amount, 0));
  for (const g of [sheet.currentAssets, sheet.fixedAssets, sheet.otherAssets, sheet.currentLiabilities, sheet.longTermLiabilities, sheet.equity]) {
    g.total = sum(g);
  }

  sheet.totalAssets = round2(sheet.currentAssets.total + sheet.fixedAssets.total + sheet.otherAssets.total);
  sheet.totalLiabilities = round2(sheet.currentLiabilities.total + sheet.longTermLiabilities.total);
  sheet.totalEquity = round2(sheet.equity.total);
  sheet.liabilitiesAndEquity = round2(sheet.totalLiabilities + sheet.totalEquity);
  sheet.balanced = Math.abs(sheet.totalAssets - sheet.liabilitiesAndEquity) < 0.005;

  return sheet;
}

export interface LedgerRow {
  date: string;
  entryNo: number;
  memo: string;
  reference: string | null;
  debit: number;
  credit: number;
  balance: number;
}

export interface GeneralLedger {
  account: LocalAccount | null;
  opening: number;
  rows: LedgerRow[];
  closing: number;
}

export async function generalLedger(
  storeId: string,
  accountId: string,
  from = monthStart(),
  to = today(),
): Promise<GeneralLedger> {
  const account = await db.accounts.get(accountId);
  if (!account || account.store_id !== storeId) return { account: null, opening: 0, rows: [], closing: 0 };

  const allEntries = await db.journal_entries.where({ store_id: storeId }).toArray();
  const posted = allEntries.filter((e) => e.status === "posted");
  const entryById = new Map(posted.map((e) => [e.id, e]));
  const lines = (await db.journal_lines.where({ store_id: storeId, account_id: accountId }).toArray()).filter((l) =>
    entryById.has(l.entry_id),
  );

  const debitPositive = account.type === "asset" || account.type === "expense";
  const signed = (l: LocalJournalLine) => (debitPositive ? l.debit - l.credit : l.credit - l.debit);

  const before = lines.filter((l) => {
    const e = entryById.get(l.entry_id)!;
    return e.date < from;
  });
  const opening = round2(before.reduce((s, l) => s + signed(l), 0));

  const inRange = lines
    .filter((l) => {
      const e = entryById.get(l.entry_id)!;
      return e.date >= from && e.date <= to;
    })
    .map((l) => ({ line: l, entry: entryById.get(l.entry_id)! }))
    .sort((a, b) =>
      (a.entry.date + a.entry.entry_no.toString().padStart(8, "0")).localeCompare(
        b.entry.date + b.entry.entry_no.toString().padStart(8, "0"),
      ),
    );

  let running = opening;
  const rows: LedgerRow[] = inRange.map(({ line, entry }) => {
    running = round2(running + signed(line));
    return {
      date: entry.date,
      entryNo: entry.entry_no,
      memo: entry.memo,
      reference: entry.reference,
      debit: line.debit,
      credit: line.credit,
      balance: running,
    };
  });

  return { account, opening, rows, closing: running };
}

export interface CashFlowRow {
  label: string;
  amount: number;
}

export interface CashFlowStatement {
  operating: CashFlowRow[];
  investing: CashFlowRow[];
  financing: CashFlowRow[];
  netOperating: number;
  netInvesting: number;
  netFinancing: number;
  netChange: number;
  openingCash: number;
  closingCash: number;
}

const CASH_CODES = new Set(["1000", "1010", "1020"]);

export async function cashFlow(storeId: string, from = monthStart(), to = today()): Promise<CashFlowStatement> {
  await ensureChartOfAccounts(storeId);
  const accounts = await listAccounts(storeId);
  const byId = new Map(accounts.map((a) => [a.id, a]));

  const { entries, lines } = await postedSet(storeId, undefined, to);
  const entryById = new Map(entries.map((e) => [e.id, e]));
  const linesByEntry = new Map<string, LocalJournalLine[]>();
  for (const l of lines) {
    const arr = linesByEntry.get(l.entry_id) ?? [];
    arr.push(l);
    linesByEntry.set(l.entry_id, arr);
  }

  const cashAccountIds = new Set(accounts.filter((a) => CASH_CODES.has(a.code)).map((a) => a.id));

  // Opening cash = all cash movements before the period.
  let openingCash = 0;
  const buckets = new Map<string, CashFlowRow>();
  const bucketFor = (account: LocalAccount | undefined) => {
    if (!account) return "operating";
    if (account.class === "fixed_asset" || account.class === "other_asset") return "investing";
    if (account.class === "long_term_liability" || account.class === "equity") return "financing";
    return "operating";
  };

  for (const line of lines) {
    const entry = entryById.get(line.entry_id);
    if (!entry) continue;

    const isCash = cashAccountIds.has(line.account_id);
    if (isCash) {
      const net = line.debit - line.credit; // increase in cash
      if (entry.date < from) {
        openingCash = round2(openingCash + net);
        continue;
      }
      // Find the counterpart account to classify and label the movement.
      const siblings = (linesByEntry.get(entry.id) ?? []).filter((l) => l.id !== line.id && !cashAccountIds.has(l.account_id));
      const counterpart = siblings.length === 1 ? byId.get(siblings[0].account_id) : undefined;
      const bucket = bucketFor(counterpart);
      const label = counterpart ? counterpart.name : entry.memo;
      const prev = buckets.get(`${bucket}:${label}`) ?? { label, amount: 0 };
      prev.amount = round2(prev.amount + net);
      buckets.set(`${bucket}:${label}`, prev);
    }
  }

  const pick = (kind: string) =>
    Array.from(buckets.entries())
      .filter(([k]) => k.startsWith(`${kind}:`))
      .map(([, v]) => v)
      .filter((v) => v.amount !== 0);

  const operating = pick("operating");
  const investing = pick("investing");
  const financing = pick("financing");

  const netOperating = round2(operating.reduce((s, r) => s + r.amount, 0));
  const netInvesting = round2(investing.reduce((s, r) => s + r.amount, 0));
  const netFinancing = round2(financing.reduce((s, r) => s + r.amount, 0));
  const netChange = round2(netOperating + netInvesting + netFinancing);

  return {
    operating, investing, financing,
    netOperating, netInvesting, netFinancing, netChange,
    openingCash,
    closingCash: round2(openingCash + netChange),
  };
}

export interface AccountingSummary {
  cash: number;
  receivables: number;
  payables: number;
  inventory: number;
  revenue: number;
  expenses: number;
  profit: number;
  vatPayable: number;
}

export async function accountingSummary(storeId: string): Promise<AccountingSummary> {
  const [tb, pl] = await Promise.all([trialBalance(storeId), incomeStatement(storeId, yearStart())]);
  const byCode = new Map(tb.rows.map((r) => [r.account.code, r.balance]));

  return {
    cash: round2((byCode.get("1000") ?? 0) + (byCode.get("1010") ?? 0) + (byCode.get("1020") ?? 0)),
    receivables: round2(byCode.get("1100") ?? 0),
    payables: round2(-(byCode.get("2000") ?? 0)),
    inventory: round2(byCode.get("1200") ?? 0),
    revenue: pl.totalRevenue,
    expenses: round2(pl.totalCostOfSales + pl.totalOperatingExpenses + pl.totalOtherExpenses),
    profit: pl.netProfit,
    vatPayable: round2(-(byCode.get("2100") ?? 0)),
  };
}

// ── Automatic sale posting ───────────────────────────────────────────────────

export interface SaleJournalInput {
  invoiceId: string;
  date: string;
  gross: number;
  taxable: number;
  tax: number;
  paymentMethod: "cash" | "card" | "mobile_money" | "credit";
  paidNow: number;
  balanceDue: number;
  costOfGoods: number;
  customerName?: string | null;
  receiptNo?: string | null;
}

const CASH_ACCOUNT_BY_METHOD: Record<SaleJournalInput["paymentMethod"], string> = {
  cash: "1000",
  card: "1010",
  mobile_money: "1020",
  credit: "1100",
};

/** Post a sale to the ledger. Idempotent per invoice. Never throws to the caller. */
export async function postSaleJournal(storeId: string, sale: SaleJournalInput): Promise<void> {
  try {
    await ensureChartOfAccounts(storeId);

    const existing = (await db.journal_entries.where({ store_id: storeId }).toArray()).find(
      (e) => e.source === "sale" && e.source_id === sale.invoiceId,
    );
    if (existing) return;

    const gross = round2(sale.gross);
    const taxable = round2(sale.taxable);
    const tax = round2(sale.tax);
    const paid = round2(sale.paidNow);
    const due = round2(sale.balanceDue);

    const accounts = await listAccounts(storeId);
    const byCode = new Map(accounts.map((a) => [a.code, a]));

    const salesAccount = byCode.get("4000");
    const vatAccount = byCode.get("2100");
    const cogsAccount = byCode.get("5000");
    const inventoryAccount = byCode.get("1200");
    const cashAccount = byCode.get(CASH_ACCOUNT_BY_METHOD[sale.paymentMethod]) ?? byCode.get("1000");
    const receivable = byCode.get("1100");

    if (!salesAccount || !cashAccount || !receivable) return;

    const lines: JournalLineInput[] = [];

    if (paid > 0) lines.push({ accountId: cashAccount.id, debit: paid, memo: sale.customerName ?? null });
    if (due > 0) lines.push({ accountId: receivable.id, debit: due, memo: sale.customerName ?? null });

    // Revenue is the VAT-exclusive amount; any rounding difference is absorbed by sales.
    const revenueAmount = round2(gross - tax);
    if (revenueAmount !== 0) lines.push({ accountId: salesAccount.id, credit: revenueAmount });
    if (tax > 0 && vatAccount) lines.push({ accountId: vatAccount.id, credit: tax });

    // Guard against rounding drift so the entry always balances.
    const debitTotal = round2(lines.reduce((s, l) => s + (l.debit ?? 0), 0));
    const creditTotal = round2(lines.reduce((s, l) => s + (l.credit ?? 0), 0));
    if (Math.abs(debitTotal - creditTotal) > 0.005) {
      const diff = round2(debitTotal - creditTotal);
      lines.push({ accountId: salesAccount.id, credit: diff });
    }

    if (sale.costOfGoods > 0 && cogsAccount && inventoryAccount) {
      lines.push({ accountId: cogsAccount.id, debit: round2(sale.costOfGoods) });
      lines.push({ accountId: inventoryAccount.id, credit: round2(sale.costOfGoods) });
    }

    // Drop lines that became zero after rounding.
    const finalLines = lines.filter((l) => (l.debit ?? 0) > 0 || (l.credit ?? 0) > 0);
    if (finalLines.length < 2) return;

    await postJournal(storeId, {
      date: sale.date,
      memo: `Sale ${sale.receiptNo ?? ""}`.trim(),
      reference: sale.receiptNo ?? null,
      source: "sale",
      sourceId: sale.invoiceId,
      lines: finalLines,
    });
  } catch (err) {
    // Accounting must never block a sale. Surface it for diagnostics only.
    console.warn("Could not post sale journal:", err);
  }
}

export interface RefundJournalInput {
  invoiceId: string;
  date: string;
  gross: number;
  taxable: number;
  tax: number;
  paymentMethod: "cash" | "card" | "mobile_money" | "credit";
  costOfGoods: number;
  customerName?: string | null;
  receiptNo?: string | null;
}

/** Reverse a sale in the ledger and put the returned goods back into stock. */
export async function postRefundJournal(storeId: string, refund: RefundJournalInput): Promise<void> {
  try {
    await ensureChartOfAccounts(storeId);

    const existing = (await db.journal_entries.where({ store_id: storeId }).toArray()).find(
      (e) => e.source === "refund" && e.source_id === refund.invoiceId,
    );
    if (existing) return;

    const gross = round2(refund.gross);
    const tax = round2(refund.tax);

    const accounts = await listAccounts(storeId);
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    const salesAccount = byCode.get("4000");
    const vatAccount = byCode.get("2100");
    const cogsAccount = byCode.get("5000");
    const inventoryAccount = byCode.get("1200");
    const cashAccount = byCode.get(CASH_ACCOUNT_BY_METHOD[refund.paymentMethod]) ?? byCode.get("1000");

    if (!salesAccount || !cashAccount) return;

    const revenue = round2(gross - tax);
    const lines: JournalLineInput[] = [];

    // Reverse the original sale: debit revenue and VAT, credit the tender.
    if (revenue !== 0) lines.push({ accountId: salesAccount.id, debit: revenue });
    if (tax > 0 && vatAccount) lines.push({ accountId: vatAccount.id, debit: tax });
    if (gross !== 0) lines.push({ accountId: cashAccount.id, credit: gross });

    // Returned goods come back into inventory at cost.
    if (refund.costOfGoods > 0 && cogsAccount && inventoryAccount) {
      lines.push({ accountId: inventoryAccount.id, debit: round2(refund.costOfGoods) });
      lines.push({ accountId: cogsAccount.id, credit: round2(refund.costOfGoods) });
    }

    const finalLines = lines.filter((l) => (l.debit ?? 0) > 0 || (l.credit ?? 0) > 0);
    if (finalLines.length < 2) return;

    await postJournal(storeId, {
      date: refund.date,
      memo: `Refund ${refund.receiptNo ?? ""}`.trim(),
      reference: refund.receiptNo ?? null,
      source: "refund",
      sourceId: refund.invoiceId,
      lines: finalLines,
    });
  } catch (err) {
    console.warn("Could not post refund journal:", err);
  }
}

// ── Purchases ────────────────────────────────────────────────────────────────

export interface PurchaseReceiptJournalInput {
  receiptId: string;
  date: string;
  amount: number;
  supplierName?: string | null;
  poNumber?: string | null;
}

/**
 * Post goods received from a supplier: Inventory goes up, Accounts Payable
 * goes up. Called once per receiving action, so partial deliveries build the
 * payable in steps. Never blocks receiving if accounting is unavailable.
 */
export async function postPurchaseReceiptJournal(
  storeId: string,
  input: PurchaseReceiptJournalInput,
): Promise<void> {
  try {
    const amount = round2(input.amount);
    if (amount <= 0 || !input.receiptId) return;

    await ensureChartOfAccounts(storeId);

    const existing = (await db.journal_entries.where({ store_id: storeId }).toArray()).find(
      (e) => e.source === "purchase" && e.source_id === input.receiptId,
    );
    if (existing) return;

    const accounts = await listAccounts(storeId);
    const byCode = new Map(accounts.map((a) => [a.code, a]));
    const inventory = byCode.get("1200");
    const payable = byCode.get("2000");
    if (!inventory || !payable) return;

    const who = input.supplierName ? ` from ${input.supplierName}` : "";
    await postJournal(storeId, {
      date: input.date,
      memo: `Goods received ${input.poNumber ?? ""}${who}`.trim(),
      reference: input.poNumber ?? null,
      source: "purchase",
      sourceId: input.receiptId,
      lines: [
        { accountId: inventory.id, debit: amount },
        { accountId: payable.id, credit: amount },
      ],
    });
  } catch (err) {
    console.warn("Could not post purchase receipt journal:", err);
  }
}

// ── Employees & payroll ──────────────────────────────────────────────────────

export interface EmployeeInput {
  id?: string;
  employee_no?: string;
  full_name: string;
  position: string;
  department?: string | null;
  nrc?: string | null;
  tpin?: string | null;
  napsa_no?: string | null;
  nhima_no?: string | null;
  bank_name?: string | null;
  bank_account?: string | null;
  gross_salary: number;
  allowances?: number;
  is_active?: boolean;
  start_date?: string | null;
}

export async function listEmployees(storeId: string): Promise<LocalEmployee[]> {
  const rows = await db.employees.where({ store_id: storeId }).toArray();
  return rows.sort((a, b) => a.full_name.localeCompare(b.full_name));
}

export async function saveEmployee(storeId: string, input: EmployeeInput): Promise<LocalEmployee> {
  const ts = nowIso();
  const existing = input.id ? await db.employees.get(input.id) : null;
  if (existing && existing.store_id !== storeId) throw new Error("Employee belongs to another store");

  const employeeNo =
    input.employee_no?.trim() ||
    existing?.employee_no ||
    `EMP-${String((await db.employees.where({ store_id: storeId }).count()) + 1).padStart(4, "0")}`;

  const row: LocalEmployee = {
    id: existing?.id ?? input.id ?? newId(),
    store_id: storeId,
    employee_no: employeeNo,
    full_name: input.full_name.trim(),
    position: input.position.trim() || "Staff",
    department: input.department ?? existing?.department ?? null,
    nrc: input.nrc ?? existing?.nrc ?? null,
    tpin: input.tpin ?? existing?.tpin ?? null,
    napsa_no: input.napsa_no ?? existing?.napsa_no ?? null,
    nhima_no: input.nhima_no ?? existing?.nhima_no ?? null,
    bank_name: input.bank_name ?? existing?.bank_name ?? null,
    bank_account: input.bank_account ?? existing?.bank_account ?? null,
    gross_salary: round2(input.gross_salary),
    allowances: round2(input.allowances ?? existing?.allowances ?? 0),
    is_active: input.is_active ?? existing?.is_active ?? true,
    start_date: input.start_date ?? existing?.start_date ?? null,
    created_at: existing?.created_at ?? ts,
    updated_at: ts,
  };

  await db.employees.put(row);
  return row;
}

export async function deleteEmployee(storeId: string, employeeId: string): Promise<void> {
  const row = await db.employees.get(employeeId);
  if (!row || row.store_id !== storeId) return;
  await db.employees.delete(employeeId);
}

export interface PayrollSettings {
  napsaEmployeeRate: number;
  napsaEmployerRate: number;
  nhimaEmployeeRate: number;
  nhimaEmployerRate: number;
  napsaMonthlyCap: number;
}

export const DEFAULT_PAYROLL_SETTINGS: PayrollSettings = {
  napsaEmployeeRate: 0.05,
  napsaEmployerRate: 0.05,
  nhimaEmployeeRate: 0.01,
  nhimaEmployerRate: 0.01,
  napsaMonthlyCap: 29_200,
};

/** Zambian monthly PAYE bands (2024/2025 structure). */
export const PAYE_BANDS: { upTo: number; rate: number }[] = [
  { upTo: 5_100, rate: 0 },
  { upTo: 7_100, rate: 0.2 },
  { upTo: 37_300, rate: 0.3 },
  { upTo: Infinity, rate: 0.37 },
];

export function computePaye(monthlyTaxable: number): number {
  let remaining = Math.max(0, monthlyTaxable);
  let previous = 0;
  let tax = 0;
  for (const band of PAYE_BANDS) {
    const width = band.upTo - previous;
    const slice = Math.min(remaining, width);
    if (slice <= 0) break;
    tax += slice * band.rate;
    remaining -= slice;
    previous = band.upTo;
    if (remaining <= 0) break;
  }
  return round2(tax);
}

export function computePayrollLine(
  employee: LocalEmployee,
  settings: PayrollSettings = DEFAULT_PAYROLL_SETTINGS,
  otherDeductions = 0,
): PayrollLine {
  const gross = round2(employee.gross_salary);
  const allowances = round2(employee.allowances);
  const taxable = round2(gross + allowances);

  const insurable = Math.min(taxable, settings.napsaMonthlyCap);
  const napsaEmployee = round2(insurable * settings.napsaEmployeeRate);
  const napsaEmployer = round2(insurable * settings.napsaEmployerRate);
  const nhimaEmployee = round2(taxable * settings.nhimaEmployeeRate);
  const nhimaEmployer = round2(taxable * settings.nhimaEmployerRate);

  const paye = computePaye(taxable);
  const other = round2(otherDeductions);
  const totalDeductions = round2(paye + napsaEmployee + nhimaEmployee + other);
  const net = round2(taxable - totalDeductions);

  return {
    employee_id: employee.id,
    employee_no: employee.employee_no,
    full_name: employee.full_name,
    gross,
    allowances,
    taxable,
    paye,
    napsa_employee: napsaEmployee,
    nhima_employee: nhimaEmployee,
    other_deductions: other,
    total_deductions: totalDeductions,
    net,
    napsa_employer: napsaEmployer,
    nhima_employer: nhimaEmployer,
  };
}

export async function listPayrollRuns(storeId: string): Promise<LocalPayrollRun[]> {
  const rows = await db.payroll_runs.where({ store_id: storeId }).toArray();
  return rows.sort((a, b) => b.period.localeCompare(a.period));
}

export interface CreatePayrollInput {
  period: string; // YYYY-MM
  payDate?: string;
  settings?: PayrollSettings;
  otherDeductions?: Record<string, number>;
}

export async function createPayrollRun(storeId: string, input: CreatePayrollInput): Promise<LocalPayrollRun> {
  const settings = input.settings ?? DEFAULT_PAYROLL_SETTINGS;
  const employees = (await listEmployees(storeId)).filter((e) => e.is_active);

  if (employees.length === 0) throw new Error("Add at least one active employee first");

  const existing = (await db.payroll_runs.where({ store_id: storeId }).toArray()).find((r) => r.period === input.period);
  if (existing) throw new Error(`A payroll run for ${input.period} already exists`);

  const lines = employees.map((e) => computePayrollLine(e, settings, input.otherDeductions?.[e.id] ?? 0));
  const ts = nowIso();

  const run: LocalPayrollRun = {
    id: newId(),
    store_id: storeId,
    period: input.period,
    pay_date: input.payDate ?? `${input.period}-25`,
    status: "draft",
    lines,
    gross_total: round2(lines.reduce((s, l) => s + l.taxable, 0)),
    deductions_total: round2(lines.reduce((s, l) => s + l.total_deductions, 0)),
    net_total: round2(lines.reduce((s, l) => s + l.net, 0)),
    employer_total: round2(lines.reduce((s, l) => s + l.napsa_employer + l.nhima_employer, 0)),
    journal_entry_id: null,
    created_at: ts,
    updated_at: ts,
  };

  await db.payroll_runs.put(run);
  return run;
}

export async function postPayrollRun(storeId: string, runId: string): Promise<void> {
  await ensureChartOfAccounts(storeId);
  const run = await db.payroll_runs.get(runId);
  if (!run || run.store_id !== storeId) throw new Error("Payroll run not found");
  if (run.status === "posted") return;

  const accounts = await listAccounts(storeId);
  const byCode = new Map(accounts.map((a) => [a.code, a]));

  const salaries = byCode.get("5100");
  const employerNapsa = byCode.get("5110");
  const employerNhima = byCode.get("5120");
  const payePayable = byCode.get("2110");
  const napsaPayable = byCode.get("2120");
  const nhimaPayable = byCode.get("2130");
  const netPayable = byCode.get("2140");
  const otherPayable = byCode.get("2210");

  if (!salaries || !payePayable || !napsaPayable || !nhimaPayable || !netPayable) {
    throw new Error("Payroll accounts are missing from the chart of accounts");
  }

  const paye = round2(run.lines.reduce((s, l) => s + l.paye, 0));
  const napsaEmployee = round2(run.lines.reduce((s, l) => s + l.napsa_employee, 0));
  const nhimaEmployee = round2(run.lines.reduce((s, l) => s + l.nhima_employee, 0));
  const other = round2(run.lines.reduce((s, l) => s + l.other_deductions, 0));
  const napsaEmployer = round2(run.lines.reduce((s, l) => s + l.napsa_employer, 0));
  const nhimaEmployer = round2(run.lines.reduce((s, l) => s + l.nhima_employer, 0));

  const lines: JournalLineInput[] = [
    { accountId: salaries.id, debit: run.gross_total, memo: `Payroll ${run.period}` },
    { accountId: payePayable.id, credit: paye },
    { accountId: napsaPayable.id, credit: round2(napsaEmployee + napsaEmployer) },
    { accountId: nhimaPayable.id, credit: round2(nhimaEmployee + nhimaEmployer) },
    { accountId: netPayable.id, credit: run.net_total },
  ];

  if (other > 0 && otherPayable) lines.push({ accountId: otherPayable.id, credit: other });
  if (napsaEmployer > 0 && employerNapsa) lines.push({ accountId: employerNapsa.id, debit: napsaEmployer });
  if (nhimaEmployer > 0 && employerNhima) lines.push({ accountId: employerNhima.id, debit: nhimaEmployer });

  const entry = await postJournal(storeId, {
    date: run.pay_date,
    memo: `Payroll for ${run.period}`,
    reference: run.period,
    source: "payroll",
    sourceId: run.id,
    lines,
  });

  await db.payroll_runs.update(run.id, { status: "posted", journal_entry_id: entry.id, updated_at: nowIso() });
}

export async function deletePayrollRun(storeId: string, runId: string): Promise<void> {
  const run = await db.payroll_runs.get(runId);
  if (!run || run.store_id !== storeId) return;
  if (run.status === "posted") throw new Error("Posted payroll runs cannot be deleted");
  await db.payroll_runs.delete(runId);
}

export async function payrollSummary(storeId: string): Promise<{
  employees: number;
  monthlyGross: number;
  employerCost: number;
  lastRun: LocalPayrollRun | null;
}> {
  const employees = (await listEmployees(storeId)).filter((e) => e.is_active);
  const runs = await listPayrollRuns(storeId);
  const monthlyGross = round2(employees.reduce((s, e) => s + e.gross_salary + e.allowances, 0));
  const employerCost = round2(
    employees.reduce((s, e) => {
      const line = computePayrollLine(e);
      return s + line.taxable + line.napsa_employer + line.nhima_employer;
    }, 0),
  );
  return { employees: employees.length, monthlyGross, employerCost, lastRun: runs[0] ?? null };
}

export const ACCOUNT_TYPES: { value: AccountType; label: string }[] = [
  { value: "asset", label: "Asset" },
  { value: "liability", label: "Liability" },
  { value: "equity", label: "Equity" },
  { value: "income", label: "Income" },
  { value: "expense", label: "Expense" },
];

export const ACCOUNT_CLASSES: { value: AccountClass; label: string; type: AccountType }[] = [
  { value: "current_asset", label: "Current Asset", type: "asset" },
  { value: "fixed_asset", label: "Fixed Asset", type: "asset" },
  { value: "other_asset", label: "Other Asset", type: "asset" },
  { value: "current_liability", label: "Current Liability", type: "liability" },
  { value: "long_term_liability", label: "Long-term Liability", type: "liability" },
  { value: "equity", label: "Equity", type: "equity" },
  { value: "revenue", label: "Revenue", type: "income" },
  { value: "other_income", label: "Other Income", type: "income" },
  { value: "cost_of_sales", label: "Cost of Sales", type: "expense" },
  { value: "operating_expense", label: "Operating Expense", type: "expense" },
  { value: "other_expense", label: "Other Expense", type: "expense" },
];
