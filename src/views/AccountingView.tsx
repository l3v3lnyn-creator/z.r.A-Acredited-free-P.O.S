import { useCallback, useEffect, useMemo, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { formatMoney, formatShortDate } from "../lib/money";
import { toCSV, downloadCSV } from "../lib/csv";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import type { Toasts } from "../hooks/useToasts";
import {
  ACCOUNT_CLASSES,
  ACCOUNT_TYPES,
  accountingSummary,
  balanceSheet,
  cashFlow,
  deleteAccount,
  ensureChartOfAccounts,
  generalLedger,
  incomeStatement,
  listAccounts,
  listJournal,
  monthStart,
  postJournal,
  saveAccount,
  today,
  trialBalance,
  voidJournal,
  type AccountingSummary,
  type BalanceSheet,
  type CashFlowStatement,
  type GeneralLedger,
  type IncomeStatement,
  type JournalEntryView,
  type TrialBalance,
} from "../lib/accounting";
import type { AccountClass, AccountType, LocalAccount } from "../lib/db";

type Sub = "dashboard" | "accounts" | "journal" | "ledger" | "trial" | "balance" | "income" | "cashflow";

const TABS: { id: Sub; label: string }[] = [
  { id: "dashboard", label: "Overview" },
  { id: "accounts", label: "Chart of Accounts" },
  { id: "journal", label: "Journal" },
  { id: "ledger", label: "General Ledger" },
  { id: "trial", label: "Trial Balance" },
  { id: "balance", label: "Balance Sheet" },
  { id: "income", label: "Income Statement" },
  { id: "cashflow", label: "Cash Flow" },
];

const SOURCE_LABELS: Record<string, string> = {
  manual: "Manual",
  opening: "Opening",
  sale: "Sale",
  payment: "Payment",
  purchase: "Purchase",
  expense: "Expense",
  payroll: "Payroll",
  adjustment: "Adjustment",
};

export function AccountingView({ toasts }: { toasts: Toasts }) {
  const storeId = getActiveStoreId();
  const [sub, setSub] = useState<Sub>("dashboard");
  const [loading, setLoading] = useState(true);

  const [accounts, setAccounts] = useState<LocalAccount[]>([]);
  const [summary, setSummary] = useState<AccountingSummary | null>(null);
  const [journal, setJournal] = useState<JournalEntryView[]>([]);

  const [asOf, setAsOf] = useState(today());
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());

  const [tb, setTb] = useState<TrialBalance | null>(null);
  const [bs, setBs] = useState<BalanceSheet | null>(null);
  const [pl, setPl] = useState<IncomeStatement | null>(null);
  const [cf, setCf] = useState<CashFlowStatement | null>(null);

  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [ledger, setLedger] = useState<GeneralLedger | null>(null);

  const [accountModal, setAccountModal] = useState<LocalAccount | "new" | null>(null);
  const [entryModal, setEntryModal] = useState(false);
  const [expandedEntry, setExpandedEntry] = useState<string | null>(null);

  const loadBase = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    try {
      await ensureChartOfAccounts(storeId);
      const [accs, sum, entries] = await Promise.all([
        listAccounts(storeId),
        accountingSummary(storeId),
        listJournal(storeId, { limit: 200 }),
      ]);
      setAccounts(accs);
      setSummary(sum);
      setJournal(entries);
      setLedgerAccountId((current) => current || accs.find((a) => a.code === "1000")?.id || accs[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    (async () => {
      try {
        if (sub === "trial") {
          const r = await trialBalance(storeId, asOf);
          if (!cancelled) setTb(r);
        } else if (sub === "balance") {
          const r = await balanceSheet(storeId, asOf);
          if (!cancelled) setBs(r);
        } else if (sub === "income") {
          const r = await incomeStatement(storeId, from, to);
          if (!cancelled) setPl(r);
        } else if (sub === "cashflow") {
          const r = await cashFlow(storeId, from, to);
          if (!cancelled) setCf(r);
        } else if (sub === "ledger" && ledgerAccountId) {
          const r = await generalLedger(storeId, ledgerAccountId, from, to);
          if (!cancelled) setLedger(r);
        }
      } catch (err) {
        if (!cancelled) toasts.error(err instanceof Error ? err.message : "Could not build report");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId, sub, asOf, from, to, ledgerAccountId, toasts]);

  if (!storeId) {
    return <EmptyState title="No active store" description="Sign in and select a store to use accounting." />;
  }

  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 flex-wrap gap-1 overflow-x-auto rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setSub(t.id)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${sub === t.id ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button className="btn-outline" onClick={() => void loadBase()}>Refresh</button>
      </div>

      {sub === "dashboard" && summary && <Dashboard summary={summary} onJump={setSub} />}
      {sub === "accounts" && (
        <AccountsPanel
          accounts={accounts}
          onNew={() => setAccountModal("new")}
          onEdit={(a) => setAccountModal(a)}
          onDelete={async (a) => {
            try {
              await deleteAccount(storeId, a.id);
              toasts.success("Account deleted");
              await loadBase();
            } catch (err) {
              toasts.error(err instanceof Error ? err.message : "Could not delete account");
            }
          }}
        />
      )}
      {sub === "journal" && (
        <JournalPanel
          entries={journal}
          expanded={expandedEntry}
          onExpand={(id) => setExpandedEntry((cur) => (cur === id ? null : id))}
          onNew={() => setEntryModal(true)}
          onVoid={async (id) => {
            await voidJournal(storeId, id);
            toasts.success("Entry voided");
            await loadBase();
          }}
          onExport={() => {
            const rows = journal.map((e) => ({
              entry_no: e.entry_no,
              date: e.date,
              memo: e.memo,
              reference: e.reference ?? "",
              source: e.source,
              status: e.status,
              amount: e.total.toFixed(2),
            }));
            downloadCSV(`journal-${today()}.csv`, toCSV(rows));
          }}
        />
      )}
      {sub === "ledger" && (
        <LedgerPanel
          accounts={accounts}
          accountId={ledgerAccountId}
          onAccountChange={setLedgerAccountId}
          from={from}
          to={to}
          onFrom={setFrom}
          onTo={setTo}
          ledger={ledger}
        />
      )}
      {sub === "trial" && (
        <TrialPanel tb={tb} asOf={asOf} onAsOf={setAsOf} />
      )}
      {sub === "balance" && <BalancePanel bs={bs} asOf={asOf} onAsOf={setAsOf} />}
      {sub === "income" && <IncomePanel pl={pl} from={from} to={to} onFrom={setFrom} onTo={setTo} />}
      {sub === "cashflow" && <CashFlowPanel cf={cf} from={from} to={to} onFrom={setFrom} onTo={setTo} />}

      <Modal open={accountModal !== null} onClose={() => setAccountModal(null)} title={accountModal === "new" ? "New account" : "Edit account"}>
        {accountModal !== null && (
          <AccountForm
            account={accountModal === "new" ? null : accountModal}
            onCancel={() => setAccountModal(null)}
            onSubmit={async (input) => {
              try {
                await saveAccount(storeId, input);
                toasts.success(accountModal === "new" ? "Account created" : "Account updated");
                setAccountModal(null);
                await loadBase();
              } catch (err) {
                toasts.error(err instanceof Error ? err.message : "Could not save account");
              }
            }}
          />
        )}
      </Modal>

      <Modal open={entryModal} onClose={() => setEntryModal(false)} title="New journal entry" size="lg">
        <JournalForm
          accounts={accounts}
          onCancel={() => setEntryModal(false)}
          onSubmit={async (input) => {
            try {
              await postJournal(storeId, input);
              toasts.success("Journal entry posted");
              setEntryModal(false);
              await loadBase();
            } catch (err) {
              toasts.error(err instanceof Error ? err.message : "Could not post entry");
            }
          }}
        />
      </Modal>
    </div>
  );
}

// ── Dashboard ────────────────────────────────────────────────────────────────

function Dashboard({ summary, onJump }: { summary: AccountingSummary; onJump: (s: Sub) => void }) {
  const cards: { label: string; value: number; tone: string; sub?: string }[] = [
    { label: "Cash & Bank", value: summary.cash, tone: "text-brand-700", sub: "Till, bank and mobile money" },
    { label: "Receivables", value: summary.receivables, tone: "text-amber-700", sub: "Owed by customers" },
    { label: "Payables", value: summary.payables, tone: "text-error-700", sub: "Owed to suppliers" },
    { label: "Inventory at cost", value: summary.inventory, tone: "text-ink-700", sub: "From stock movements" },
    { label: "Revenue (YTD)", value: summary.revenue, tone: "text-success-700", sub: "Excluding VAT" },
    { label: "Expenses (YTD)", value: summary.expenses, tone: "text-error-700", sub: "Cost of sales + operating" },
    { label: "Net profit (YTD)", value: summary.profit, tone: summary.profit >= 0 ? "text-success-700" : "text-error-700" },
    { label: "VAT payable", value: summary.vatPayable, tone: "text-accent-700", sub: "Output tax collected" },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-400">{c.label}</p>
            <p className={`mt-1 font-display text-lg font-bold tracking-[-0.02em] ${c.tone}`}>{formatMoney(c.value)}</p>
            {c.sub && <p className="mt-0.5 text-[11px] text-ink-400">{c.sub}</p>}
          </div>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <QuickCard title="Record a transaction" description="Post a manual double-entry journal for expenses, owners' drawings, asset purchases and corrections." action="Open journal" onClick={() => onJump("journal")} />
        <QuickCard title="Review the books" description="Trial balance, balance sheet and income statement update instantly from the local ledger." action="Trial balance" onClick={() => onJump("trial")} />
        <QuickCard title="Close the period" description="Check profit, VAT and receivables before closing the month or year." action="Balance sheet" onClick={() => onJump("balance")} />
      </div>

      <div className="card p-4">
        <p className="text-xs font-semibold text-ink-800">How the ledger is built</p>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">
          Every completed sale posts automatically: cash/bank/mobile money is debited, sales revenue and VAT payable are credited,
          and cost of goods sold is matched against inventory. Credit sales debit accounts receivable instead of cash, and settling
          a credit sale moves the balance from receivables to cash. Payroll posts salaries, PAYE, NAPSA, NHIMA and net pay when a run
          is posted. Everything is stored locally, so the books keep working offline and sync with the rest of the app.
        </p>
      </div>
    </div>
  );
}

function QuickCard({ title, description, action, onClick }: { title: string; description: string; action: string; onClick: () => void }) {
  return (
    <div className="card flex flex-col p-4">
      <p className="text-sm font-semibold text-ink-900">{title}</p>
      <p className="mt-1 flex-1 text-xs leading-relaxed text-ink-500">{description}</p>
      <button className="btn-outline mt-3 self-start" onClick={onClick}>{action}</button>
    </div>
  );
}

// ── Chart of accounts ────────────────────────────────────────────────────────

function AccountsPanel({
  accounts, onNew, onEdit, onDelete,
}: {
  accounts: LocalAccount[];
  onNew: () => void;
  onEdit: (a: LocalAccount) => void;
  onDelete: (a: LocalAccount) => void;
}) {
  const groups = useMemo(() => {
    const order: AccountClass[] = [
      "current_asset", "fixed_asset", "other_asset",
      "current_liability", "long_term_liability",
      "equity", "revenue", "other_income",
      "cost_of_sales", "operating_expense", "other_expense",
    ];
    return order.map((cls) => ({
      cls,
      label: ACCOUNT_CLASSES.find((c) => c.value === cls)?.label ?? cls,
      rows: accounts.filter((a) => a.class === cls),
    })).filter((g) => g.rows.length > 0);
  }, [accounts]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink-900">Chart of accounts</p>
          <p className="text-xs text-ink-500">The default retail chart is created automatically. Add your own accounts as needed.</p>
        </div>
        <button className="btn-primary" onClick={onNew}>New account</button>
      </div>

      {groups.map((g) => (
        <div key={g.cls} className="card overflow-hidden">
          <div className="border-b border-ink-100 bg-ink-50/70 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.12em] text-ink-500">{g.label}</div>
          <div className="divide-y divide-ink-100">
            {g.rows.map((a) => (
              <div key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="w-14 flex-shrink-0 font-mono text-xs text-ink-500">{a.code}</span>
                <span className="min-w-0 flex-1 truncate text-sm text-ink-900">{a.name}</span>
                {!a.is_active && <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[10px] font-semibold text-ink-500">Inactive</span>}
                {a.system && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700">System</span>}
                <button className="text-[11px] font-semibold text-brand-700 hover:underline" onClick={() => onEdit(a)}>Edit</button>
                {!a.system && (
                  <button className="text-[11px] font-semibold text-error-600 hover:underline" onClick={() => onDelete(a)}>Delete</button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function AccountForm({
  account, onSubmit, onCancel,
}: {
  account: LocalAccount | null;
  onSubmit: (input: { id?: string; code: string; name: string; type: AccountType; class: AccountClass; description?: string | null; is_active?: boolean }) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState(account?.code ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [type, setType] = useState<AccountType>(account?.type ?? "expense");
  const [cls, setCls] = useState<AccountClass>(account?.class ?? "operating_expense");
  const [description, setDescription] = useState(account?.description ?? "");
  const [active, setActive] = useState(account?.is_active ?? true);

  const classes = ACCOUNT_CLASSES.filter((c) => c.type === type);

  const pickType = (t: AccountType) => {
    setType(t);
    const first = ACCOUNT_CLASSES.find((c) => c.type === t);
    if (first) setCls(first.value);
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ id: account?.id, code, name, type, class: cls, description: description || null, is_active: active });
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-ink-500">
          Code
          <input className="input mt-1" value={code} onChange={(e) => setCode(e.target.value)} required placeholder="e.g. 5251" />
        </label>
        <label className="text-xs font-medium text-ink-500">
          Name
          <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Cleaning" />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-ink-500">
          Type
          <select className="input mt-1" value={type} onChange={(e) => pickType(e.target.value as AccountType)}>
            {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-ink-500">
          Classification
          <select className="input mt-1" value={cls} onChange={(e) => setCls(e.target.value as AccountClass)}>
            {classes.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
      </div>
      <label className="text-xs font-medium text-ink-500">
        Description
        <input className="input mt-1" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" />
      </label>
      <label className="flex items-center gap-2 text-xs font-medium text-ink-600">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        Active
      </label>
      <div className="mt-1 flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary">{account ? "Save changes" : "Create account"}</button>
      </div>
    </form>
  );
}

// ── Journal ──────────────────────────────────────────────────────────────────

function JournalPanel({
  entries, expanded, onExpand, onNew, onVoid, onExport,
}: {
  entries: JournalEntryView[];
  expanded: string | null;
  onExpand: (id: string) => void;
  onNew: () => void;
  onVoid: (id: string) => void;
  onExport: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink-900">General journal</p>
          <p className="text-xs text-ink-500">Every sale, payment and payroll run posts here automatically. Add manual entries for the rest.</p>
        </div>
        <div className="flex gap-2">
          <button className="btn-outline" onClick={onExport}>Export CSV</button>
          <button className="btn-primary" onClick={onNew}>New entry</button>
        </div>
      </div>

      {entries.length === 0 ? (
        <EmptyState title="No journal entries yet" description="Complete a sale or post a manual entry to start the ledger." />
      ) : (
        <div className="card overflow-hidden">
          <div className="divide-y divide-ink-100">
            {entries.map((e) => (
              <div key={e.id}>
                <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50/60" onClick={() => onExpand(e.id)}>
                  <span className="w-16 flex-shrink-0 font-mono text-[11px] text-ink-400">#{e.entry_no}</span>
                  <span className="w-24 flex-shrink-0 text-xs text-ink-500">{formatShortDate(e.date)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-ink-900">{e.memo}</span>
                  <span className="hidden rounded-full bg-ink-100 px-2 py-0.5 text-[10px] font-semibold text-ink-600 sm:inline">{SOURCE_LABELS[e.source] ?? e.source}</span>
                  {e.status === "void" && <span className="rounded-full bg-error-50 px-2 py-0.5 text-[10px] font-semibold text-error-600">Void</span>}
                  <span className="w-24 flex-shrink-0 text-right font-mono text-xs text-ink-700">{formatMoney(e.total)}</span>
                </button>
                {expanded === e.id && (
                  <div className="bg-ink-50/60 px-4 pb-3">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-[10px] uppercase tracking-wide text-ink-400">
                          <th className="py-1.5">Account</th>
                          <th className="py-1.5 text-right">Debit</th>
                          <th className="py-1.5 text-right">Credit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {e.lines.map((l) => (
                          <tr key={l.id} className="border-t border-ink-200/60">
                            <td className="py-1.5 text-ink-700">{l.account_code} · {l.account_name}</td>
                            <td className="py-1.5 text-right font-mono text-ink-800">{l.debit ? formatMoney(l.debit) : "—"}</td>
                            <td className="py-1.5 text-right font-mono text-ink-800">{l.credit ? formatMoney(l.credit) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {e.status === "posted" && e.source === "manual" && (
                      <div className="mt-2 flex justify-end">
                        <button className="text-[11px] font-semibold text-error-600 hover:underline" onClick={() => onVoid(e.id)}>Void entry</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface DraftLine { accountId: string; debit: string; credit: string }

function JournalForm({
  accounts, onSubmit, onCancel,
}: {
  accounts: LocalAccount[];
  onSubmit: (input: { date: string; memo: string; reference: string | null; lines: { accountId: string; debit: number; credit: number }[] }) => void;
  onCancel: () => void;
}) {
  const [date, setDate] = useState(today());
  const [memo, setMemo] = useState("");
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([
    { accountId: "", debit: "", credit: "" },
    { accountId: "", debit: "", credit: "" },
  ]);

  const active = accounts.filter((a) => a.is_active);
  const debitTotal = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const creditTotal = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const balanced = Math.abs(debitTotal - creditTotal) < 0.005 && debitTotal > 0;

  const setLine = (i: number, patch: Partial<DraftLine>) => {
    setLines((cur) => cur.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          date,
          memo,
          reference: reference || null,
          lines: lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })),
        });
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-ink-500">
          Date
          <input type="date" className="input mt-1" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label className="text-xs font-medium text-ink-500">
          Reference
          <input className="input mt-1" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" />
        </label>
      </div>
      <label className="text-xs font-medium text-ink-500">
        Memo
        <input className="input mt-1" value={memo} onChange={(e) => setMemo(e.target.value)} required placeholder="e.g. Monthly rent" />
      </label>

      <div className="rounded-xl border border-ink-200">
        <div className="grid grid-cols-[1fr_110px_110px_32px] gap-2 border-b border-ink-100 bg-ink-50 px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-ink-400">
          <span>Account</span><span className="text-right">Debit</span><span className="text-right">Credit</span><span />
        </div>
        <div className="flex flex-col gap-2 p-3">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_110px_32px] items-center gap-2">
              <select className="input py-1.5 text-xs" value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })} required>
                <option value="">Select account…</option>
                {active.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
              <input type="number" step="0.01" min="0" className="input py-1.5 text-right text-xs" value={l.debit} onChange={(e) => setLine(i, { debit: e.target.value, credit: "" })} placeholder="0.00" />
              <input type="number" step="0.01" min="0" className="input py-1.5 text-right text-xs" value={l.credit} onChange={(e) => setLine(i, { credit: e.target.value, debit: "" })} placeholder="0.00" />
              <button type="button" className="text-ink-400 hover:text-error-600" onClick={() => setLines((cur) => cur.length > 2 ? cur.filter((_, j) => j !== i) : cur)} aria-label="Remove line">×</button>
            </div>
          ))}
          <button type="button" className="btn-ghost self-start px-2 py-1 text-xs" onClick={() => setLines((cur) => [...cur, { accountId: "", debit: "", credit: "" }])}>+ Add line</button>
        </div>
        <div className="grid grid-cols-[1fr_110px_110px_32px] gap-2 border-t border-ink-100 px-3 py-2 text-xs font-semibold text-ink-700">
          <span>Totals</span>
          <span className="text-right font-mono">{formatMoney(debitTotal)}</span>
          <span className="text-right font-mono">{formatMoney(creditTotal)}</span>
          <span />
        </div>
      </div>

      <div className={`rounded-lg px-3 py-2 text-xs ${balanced ? "bg-success-50 text-success-700" : "bg-amber-50 text-amber-700"}`}>
        {balanced ? "Balanced — ready to post." : `Out of balance by ${formatMoney(Math.abs(debitTotal - creditTotal))}. Debits must equal credits.`}
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={!balanced}>Post entry</button>
      </div>
    </form>
  );
}

// ── Ledger ───────────────────────────────────────────────────────────────────

function DateRange({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-[11px] font-medium text-ink-500">From
        <input type="date" className="input mt-1 w-auto py-1.5 text-xs" value={from} max={to} onChange={(e) => onFrom(e.target.value)} />
      </label>
      <label className="text-[11px] font-medium text-ink-500">To
        <input type="date" className="input mt-1 w-auto py-1.5 text-xs" value={to} min={from} onChange={(e) => onTo(e.target.value)} />
      </label>
    </div>
  );
}

function LedgerPanel({
  accounts, accountId, onAccountChange, from, to, onFrom, onTo, ledger,
}: {
  accounts: LocalAccount[];
  accountId: string;
  onAccountChange: (id: string) => void;
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
  ledger: GeneralLedger | null;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="text-[11px] font-medium text-ink-500">Account
          <select className="input mt-1 min-w-[220px] py-1.5 text-xs" value={accountId} onChange={(e) => onAccountChange(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </label>
        <DateRange from={from} to={to} onFrom={onFrom} onTo={onTo} />
      </div>

      {!ledger || !ledger.account ? (
        <EmptyState title="Choose an account" description="Select an account to see its movements." />
      ) : (
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-ink-900">{ledger.account.code} · {ledger.account.name}</p>
              <p className="text-[11px] text-ink-500">{ACCOUNT_CLASSES.find((c) => c.value === ledger.account!.class)?.label}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] uppercase tracking-wide text-ink-400">Closing balance</p>
              <p className="font-display text-base font-bold text-ink-900">{formatMoney(ledger.closing)}</p>
            </div>
          </div>
          <div className="flex items-center justify-between bg-ink-50/60 px-4 py-2 text-xs text-ink-600">
            <span>Opening balance</span>
            <span className="font-mono">{formatMoney(ledger.opening)}</span>
          </div>
          {ledger.rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-ink-400">No movements in this period.</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-ink-100 text-left text-[10px] uppercase tracking-wide text-ink-400">
                  <th className="px-4 py-2">Date</th>
                  <th className="px-4 py-2">Ref</th>
                  <th className="px-4 py-2">Memo</th>
                  <th className="px-4 py-2 text-right">Debit</th>
                  <th className="px-4 py-2 text-right">Credit</th>
                  <th className="px-4 py-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {ledger.rows.map((r, i) => (
                  <tr key={i} className="border-b border-ink-100/70">
                    <td className="px-4 py-2 text-ink-500">{formatShortDate(r.date)}</td>
                    <td className="px-4 py-2 font-mono text-ink-500">#{r.entryNo}</td>
                    <td className="px-4 py-2 text-ink-800">{r.memo}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.debit ? formatMoney(r.debit) : "—"}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.credit ? formatMoney(r.credit) : "—"}</td>
                    <td className="px-4 py-2 text-right font-mono font-semibold text-ink-900">{formatMoney(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

// ── Trial balance ────────────────────────────────────────────────────────────

function AsOf({ asOf, onAsOf }: { asOf: string; onAsOf: (v: string) => void }) {
  return (
    <label className="text-[11px] font-medium text-ink-500">As at
      <input type="date" className="input mt-1 w-auto py-1.5 text-xs" value={asOf} onChange={(e) => onAsOf(e.target.value)} />
    </label>
  );
}

function TrialPanel({ tb, asOf, onAsOf }: { tb: TrialBalance | null; asOf: string; onAsOf: (v: string) => void }) {
  const exportCsv = () => {
    if (!tb) return;
    const rows = tb.rows.map((r) => ({
      code: r.account.code, account: r.account.name,
      debit: r.balance > 0 ? r.balance.toFixed(2) : "",
      credit: r.balance < 0 ? Math.abs(r.balance).toFixed(2) : "",
    }));
    rows.push({ code: "", account: "TOTAL", debit: tb.totalDebit.toFixed(2), credit: tb.totalCredit.toFixed(2) });
    downloadCSV(`trial-balance-${asOf}.csv`, toCSV(rows));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <AsOf asOf={asOf} onAsOf={onAsOf} />
        <button className="btn-outline" onClick={exportCsv}>Export CSV</button>
      </div>
      {!tb ? <Spinner size={22} /> : (
        <div className="card overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-ink-100 bg-ink-50 text-left text-[10px] uppercase tracking-wide text-ink-400">
                <th className="px-4 py-2">Code</th>
                <th className="px-4 py-2">Account</th>
                <th className="px-4 py-2 text-right">Debit</th>
                <th className="px-4 py-2 text-right">Credit</th>
              </tr>
            </thead>
            <tbody>
              {tb.rows.map((r) => (
                <tr key={r.account.id} className="border-b border-ink-100/70">
                  <td className="px-4 py-2 font-mono text-ink-500">{r.account.code}</td>
                  <td className="px-4 py-2 text-ink-800">{r.account.name}</td>
                  <td className="px-4 py-2 text-right font-mono">{r.balance > 0 ? formatMoney(r.balance) : "—"}</td>
                  <td className="px-4 py-2 text-right font-mono">{r.balance < 0 ? formatMoney(-r.balance) : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-ink-200 bg-ink-50 font-semibold text-ink-900">
                <td className="px-4 py-2" colSpan={2}>Totals</td>
                <td className="px-4 py-2 text-right font-mono">{formatMoney(tb.totalDebit)}</td>
                <td className="px-4 py-2 text-right font-mono">{formatMoney(tb.totalCredit)}</td>
              </tr>
            </tfoot>
          </table>
          <div className="border-t border-ink-100 px-4 py-2">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${tb.balanced ? "bg-success-50 text-success-700" : "bg-error-50 text-error-600"}`}>
              {tb.balanced ? "Balanced" : "Out of balance"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Balance sheet ────────────────────────────────────────────────────────────

function GroupTable({ group, totalLabel }: { group: { label: string; rows: { account: LocalAccount; amount: number }[]; total: number }; totalLabel: string }) {
  return (
    <div>
      <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-400">{group.label}</p>
      <div className="divide-y divide-ink-100/70">
        {group.rows.map((r) => (
          <div key={r.account.id} className="flex items-center justify-between py-1.5 text-xs">
            <span className="text-ink-700">{r.account.code} · {r.account.name}</span>
            <span className="font-mono text-ink-900">{formatMoney(r.amount)}</span>
          </div>
        ))}
        {group.rows.length === 0 && <p className="py-1.5 text-xs text-ink-400">No balances</p>}
      </div>
      <div className="mt-1 flex items-center justify-between border-t border-ink-200 pt-1.5 text-xs font-semibold text-ink-900">
        <span>{totalLabel}</span>
        <span className="font-mono">{formatMoney(group.total)}</span>
      </div>
    </div>
  );
}

function BalancePanel({ bs, asOf, onAsOf }: { bs: BalanceSheet | null; asOf: string; onAsOf: (v: string) => void }) {
  const exportCsv = () => {
    if (!bs) return;
    const rows: Record<string, string>[] = [];
    const push = (label: string, amount: number) => rows.push({ section: label, amount: amount.toFixed(2) });
    for (const g of [bs.currentAssets, bs.fixedAssets, bs.otherAssets]) { g.rows.forEach((r) => push(`${g.label}: ${r.account.name}`, r.amount)); push(`Total ${g.label}`, g.total); }
    for (const g of [bs.currentLiabilities, bs.longTermLiabilities, bs.equity]) { g.rows.forEach((r) => push(`${g.label}: ${r.account.name}`, r.amount)); push(`Total ${g.label}`, g.total); }
    push("Total Assets", bs.totalAssets);
    push("Total Liabilities + Equity", bs.liabilitiesAndEquity);
    downloadCSV(`balance-sheet-${asOf}.csv`, toCSV(rows));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <AsOf asOf={asOf} onAsOf={onAsOf} />
        <button className="btn-outline" onClick={exportCsv}>Export CSV</button>
      </div>
      {!bs ? <Spinner size={22} /> : (
        <div className="card flex flex-col gap-4 p-4">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <p className="font-display text-sm font-bold text-ink-900">Assets</p>
              <GroupTable group={bs.currentAssets} totalLabel="Total current assets" />
              <GroupTable group={bs.fixedAssets} totalLabel="Total fixed assets" />
              {bs.otherAssets.rows.length > 0 && <GroupTable group={bs.otherAssets} totalLabel="Total other assets" />}
              <div className="flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2 text-sm font-bold text-brand-800">
                <span>Total assets</span>
                <span className="font-mono">{formatMoney(bs.totalAssets)}</span>
              </div>
            </div>
            <div className="flex flex-col gap-4">
              <p className="font-display text-sm font-bold text-ink-900">Liabilities & equity</p>
              <GroupTable group={bs.currentLiabilities} totalLabel="Total current liabilities" />
              <GroupTable group={bs.longTermLiabilities} totalLabel="Total long-term liabilities" />
              <GroupTable group={bs.equity} totalLabel="Total equity" />
              <div className="flex items-center justify-between rounded-lg bg-brand-50 px-3 py-2 text-sm font-bold text-brand-800">
                <span>Total liabilities & equity</span>
                <span className="font-mono">{formatMoney(bs.liabilitiesAndEquity)}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-ink-100 pt-3">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${bs.balanced ? "bg-success-50 text-success-700" : "bg-error-50 text-error-600"}`}>
              {bs.balanced ? "Assets = Liabilities + Equity" : `Difference ${formatMoney(bs.totalAssets - bs.liabilitiesAndEquity)}`}
            </span>
            <span className="text-[11px] text-ink-400">Retained earnings to date: {formatMoney(bs.retainedEarnings)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Income statement ─────────────────────────────────────────────────────────

function PLSection({ title, rows, total, totalLabel }: { title: string; rows: { account: LocalAccount; amount: number }[]; total: number; totalLabel: string }) {
  return (
    <div>
      <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-400">{title}</p>
      <div className="divide-y divide-ink-100/70">
        {rows.map((r) => (
          <div key={r.account.id} className="flex items-center justify-between py-1.5 text-xs">
            <span className="text-ink-700">{r.account.code} · {r.account.name}</span>
            <span className="font-mono text-ink-900">{formatMoney(r.amount)}</span>
          </div>
        ))}
        {rows.length === 0 && <p className="py-1.5 text-xs text-ink-400">None</p>}
      </div>
      <div className="mt-1 flex items-center justify-between border-t border-ink-200 pt-1.5 text-xs font-semibold text-ink-900">
        <span>{totalLabel}</span>
        <span className="font-mono">{formatMoney(total)}</span>
      </div>
    </div>
  );
}

function IncomePanel({ pl, from, to, onFrom, onTo }: { pl: IncomeStatement | null; from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  const exportCsv = () => {
    if (!pl) return;
    const rows: Record<string, string>[] = [];
    const push = (section: string, account: string, amount: number) => rows.push({ section, account, amount: amount.toFixed(2) });
    pl.revenue.forEach((r) => push("Revenue", r.account.name, r.amount));
    push("Revenue", "Total revenue", pl.totalRevenue);
    pl.costOfSales.forEach((r) => push("Cost of sales", r.account.name, r.amount));
    push("Cost of sales", "Total cost of sales", pl.totalCostOfSales);
    push("", "Gross profit", pl.grossProfit);
    pl.operatingExpenses.forEach((r) => push("Operating expenses", r.account.name, r.amount));
    push("Operating expenses", "Total operating expenses", pl.totalOperatingExpenses);
    push("", "Operating profit", pl.operatingProfit);
    pl.otherIncome.forEach((r) => push("Other income", r.account.name, r.amount));
    pl.otherExpenses.forEach((r) => push("Other expenses", r.account.name, r.amount));
    push("", "Net profit", pl.netProfit);
    downloadCSV(`income-statement-${from}_${to}.csv`, toCSV(rows));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <DateRange from={from} to={to} onFrom={onFrom} onTo={onTo} />
        <button className="btn-outline" onClick={exportCsv}>Export CSV</button>
      </div>
      {!pl ? <Spinner size={22} /> : (
        <div className="card flex flex-col gap-4 p-4">
          <PLSection title="Revenue" rows={pl.revenue} total={pl.totalRevenue} totalLabel="Total revenue" />
          <PLSection title="Cost of sales" rows={pl.costOfSales} total={pl.totalCostOfSales} totalLabel="Total cost of sales" />
          <div className="flex items-center justify-between rounded-lg bg-ink-50 px-3 py-2 text-sm font-bold text-ink-900">
            <span>Gross profit</span><span className="font-mono">{formatMoney(pl.grossProfit)}</span>
          </div>
          <PLSection title="Operating expenses" rows={pl.operatingExpenses} total={pl.totalOperatingExpenses} totalLabel="Total operating expenses" />
          <div className="flex items-center justify-between rounded-lg bg-ink-50 px-3 py-2 text-sm font-bold text-ink-900">
            <span>Operating profit</span><span className="font-mono">{formatMoney(pl.operatingProfit)}</span>
          </div>
          {pl.otherIncome.length > 0 && <PLSection title="Other income" rows={pl.otherIncome} total={pl.totalOtherIncome} totalLabel="Total other income" />}
          {pl.otherExpenses.length > 0 && <PLSection title="Other expenses" rows={pl.otherExpenses} total={pl.totalOtherExpenses} totalLabel="Total other expenses" />}
          <div className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-bold ${pl.netProfit >= 0 ? "bg-success-50 text-success-800" : "bg-error-50 text-error-700"}`}>
            <span>Net profit</span><span className="font-mono">{formatMoney(pl.netProfit)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Cash flow ────────────────────────────────────────────────────────────────

function CashFlowSection({ title, rows, total, totalLabel }: { title: string; rows: { label: string; amount: number }[]; total: number; totalLabel: string }) {
  return (
    <div>
      <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-400">{title}</p>
      <div className="divide-y divide-ink-100/70">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center justify-between py-1.5 text-xs">
            <span className="text-ink-700">{r.label}</span>
            <span className={`font-mono ${r.amount < 0 ? "text-error-600" : "text-ink-900"}`}>{formatMoney(r.amount)}</span>
          </div>
        ))}
        {rows.length === 0 && <p className="py-1.5 text-xs text-ink-400">None</p>}
      </div>
      <div className="mt-1 flex items-center justify-between border-t border-ink-200 pt-1.5 text-xs font-semibold text-ink-900">
        <span>{totalLabel}</span><span className="font-mono">{formatMoney(total)}</span>
      </div>
    </div>
  );
}

function CashFlowPanel({ cf, from, to, onFrom, onTo }: { cf: CashFlowStatement | null; from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <DateRange from={from} to={to} onFrom={onFrom} onTo={onTo} />
      {!cf ? <Spinner size={22} /> : (
        <div className="card flex flex-col gap-4 p-4">
          <CashFlowSection title="Operating activities" rows={cf.operating} total={cf.netOperating} totalLabel="Net cash from operating activities" />
          <CashFlowSection title="Investing activities" rows={cf.investing} total={cf.netInvesting} totalLabel="Net cash from investing activities" />
          <CashFlowSection title="Financing activities" rows={cf.financing} total={cf.netFinancing} totalLabel="Net cash from financing activities" />
          <div className="flex items-center justify-between rounded-lg bg-ink-50 px-3 py-2 text-sm font-bold text-ink-900">
            <span>Net change in cash</span><span className="font-mono">{formatMoney(cf.netChange)}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-ink-200 px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-ink-400">Opening cash</p>
              <p className="font-mono text-sm font-semibold text-ink-900">{formatMoney(cf.openingCash)}</p>
            </div>
            <div className="rounded-lg border border-ink-200 px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-ink-400">Closing cash</p>
              <p className="font-mono text-sm font-semibold text-ink-900">{formatMoney(cf.closingCash)}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
