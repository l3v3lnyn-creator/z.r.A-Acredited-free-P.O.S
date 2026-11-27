import { useCallback, useEffect, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { formatMoney, formatShortDate } from "../lib/money";
import { toCSV, downloadCSV } from "../lib/csv";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import type { Toasts } from "../hooks/useToasts";
import {
  createPayrollRun,
  deleteEmployee,
  deletePayrollRun,
  listEmployees,
  listPayrollRuns,
  payrollSummary,
  postPayrollRun,
  saveEmployee,
  DEFAULT_PAYROLL_SETTINGS,
  PAYE_BANDS,
  type EmployeeInput,
  type PayrollSettings,
} from "../lib/accounting";
import type { LocalEmployee, LocalPayrollRun, PayrollLine } from "../lib/db";

type Sub = "overview" | "employees" | "runs";

const TABS: { id: Sub; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "employees", label: "Employees" },
  { id: "runs", label: "Pay Runs" },
];

function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function periodLabel(period: string): string {
  const d = new Date(`${period}-01T00:00:00`);
  if (isNaN(d.getTime())) return period;
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

export function PayrollView({ toasts }: { toasts: Toasts }) {
  const storeId = getActiveStoreId();
  const [sub, setSub] = useState<Sub>("overview");
  const [loading, setLoading] = useState(true);

  const [employees, setEmployees] = useState<LocalEmployee[]>([]);
  const [runs, setRuns] = useState<LocalPayrollRun[]>([]);
  const [summary, setSummary] = useState<{ employees: number; monthlyGross: number; employerCost: number; lastRun: LocalPayrollRun | null } | null>(null);

  const [employeeModal, setEmployeeModal] = useState<LocalEmployee | "new" | null>(null);
  const [runModal, setRunModal] = useState(false);
  const [viewRun, setViewRun] = useState<LocalPayrollRun | null>(null);
  const [payslip, setPayslip] = useState<{ run: LocalPayrollRun; line: PayrollLine } | null>(null);

  const load = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    try {
      const [emps, payrollRuns, sum] = await Promise.all([
        listEmployees(storeId),
        listPayrollRuns(storeId),
        payrollSummary(storeId),
      ]);
      setEmployees(emps);
      setRuns(payrollRuns);
      setSummary(sum);
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!storeId) return <EmptyState title="No active store" description="Sign in and select a store to manage payroll." />;
  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 flex-wrap gap-1 rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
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
        <button className="btn-outline" onClick={() => void load()}>Refresh</button>
      </div>

      {sub === "overview" && summary && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Active employees" value={String(summary.employees)} />
            <Stat label="Monthly gross" value={formatMoney(summary.monthlyGross)} />
            <Stat label="Employer cost" value={formatMoney(summary.employerCost)} sub="Gross + employer NAPSA & NHIMA" />
            <Stat label="Last run" value={summary.lastRun ? periodLabel(summary.lastRun.period) : "None yet"} sub={summary.lastRun ? `${summary.lastRun.status} · ${formatMoney(summary.lastRun.net_total)} net` : undefined} />
          </div>

          <div className="card p-4">
            <p className="text-sm font-semibold text-ink-900">Zambian statutory deductions</p>
            <p className="mt-1 text-xs text-ink-500">
              NAPSA is calculated at {Math.round(DEFAULT_PAYROLL_SETTINGS.napsaEmployeeRate * 100)}% employee and{" "}
              {Math.round(DEFAULT_PAYROLL_SETTINGS.napsaEmployerRate * 100)}% employer on insurable earnings up to{" "}
              {formatMoney(DEFAULT_PAYROLL_SETTINGS.napsaMonthlyCap)} per month. NHIMA is{" "}
              {Math.round(DEFAULT_PAYROLL_SETTINGS.nhimaEmployeeRate * 100)}% employee and{" "}
              {Math.round(DEFAULT_PAYROLL_SETTINGS.nhimaEmployerRate * 100)}% employer. PAYE uses the monthly bands below.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              {PAYE_BANDS.map((b, i) => {
                const prev = i === 0 ? 0 : PAYE_BANDS[i - 1].upTo;
                return (
                  <div key={i} className="rounded-lg border border-ink-200 px-3 py-2 text-xs">
                    <p className="text-[10px] uppercase tracking-wide text-ink-400">Band {i + 1}</p>
                    <p className="font-semibold text-ink-800">
                      {formatMoney(prev)} – {b.upTo === Infinity ? "above" : formatMoney(b.upTo)}
                    </p>
                    <p className="text-ink-500">{Math.round(b.rate * 100)}%</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => setRunModal(true)}>Run payroll</button>
            <button className="btn-outline" onClick={() => { setSub("employees"); setEmployeeModal("new"); }}>Add employee</button>
          </div>
        </div>
      )}

      {sub === "employees" && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-ink-900">Employees</p>
              <p className="text-xs text-ink-500">Salaries, statutory numbers and bank details for payroll.</p>
            </div>
            <button className="btn-primary" onClick={() => setEmployeeModal("new")}>Add employee</button>
          </div>

          {employees.length === 0 ? (
            <EmptyState title="No employees yet" description="Add your staff to run payroll." action={<button className="btn-primary" onClick={() => setEmployeeModal("new")}>Add employee</button>} />
          ) : (
            <div className="card overflow-hidden">
              <div className="divide-y divide-ink-100">
                {employees.map((e) => (
                  <div key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink-900">{e.full_name} <span className="font-normal text-ink-400">· {e.employee_no}</span></p>
                      <p className="text-[11px] text-ink-500">{e.position}{e.department ? ` · ${e.department}` : ""}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-sm text-ink-900">{formatMoney(e.gross_salary)}</p>
                      {e.allowances > 0 && <p className="text-[10px] text-ink-400">+ {formatMoney(e.allowances)} allowances</p>}
                    </div>
                    {!e.is_active && <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[10px] font-semibold text-ink-500">Inactive</span>}
                    <button className="text-[11px] font-semibold text-brand-700 hover:underline" onClick={() => setEmployeeModal(e)}>Edit</button>
                    <button
                      className="text-[11px] font-semibold text-error-600 hover:underline"
                      onClick={async () => {
                        if (!window.confirm(`Remove ${e.full_name}?`)) return;
                        await deleteEmployee(storeId, e.id);
                        toasts.success("Employee removed");
                        await load();
                      }}
                    >Remove</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {sub === "runs" && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-ink-900">Pay runs</p>
              <p className="text-xs text-ink-500">Draft a run, review the payslips, then post it to the ledger.</p>
            </div>
            <button className="btn-primary" onClick={() => setRunModal(true)}>New pay run</button>
          </div>

          {runs.length === 0 ? (
            <EmptyState title="No payroll runs yet" description="Create a run for this month to calculate PAYE, NAPSA, NHIMA and net pay." action={<button className="btn-primary" onClick={() => setRunModal(true)}>New pay run</button>} />
          ) : (
            <div className="card overflow-hidden">
              <div className="divide-y divide-ink-100">
                {runs.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink-900">{periodLabel(r.period)}</p>
                      <p className="text-[11px] text-ink-500">Pay date {formatShortDate(r.pay_date)} · {r.lines.length} employee(s)</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-sm text-ink-900">{formatMoney(r.net_total)}</p>
                      <p className="text-[10px] text-ink-400">net · gross {formatMoney(r.gross_total)}</p>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${r.status === "posted" ? "bg-success-50 text-success-700" : "bg-amber-50 text-amber-700"}`}>{r.status}</span>
                    <button className="text-[11px] font-semibold text-brand-700 hover:underline" onClick={() => setViewRun(r)}>View</button>
                    {r.status === "draft" && (
                      <>
                        <button
                          className="text-[11px] font-semibold text-success-700 hover:underline"
                          onClick={async () => {
                            try {
                              await postPayrollRun(storeId, r.id);
                              toasts.success("Payroll posted to the ledger");
                              await load();
                            } catch (err) {
                              toasts.error(err instanceof Error ? err.message : "Could not post payroll");
                            }
                          }}
                        >Post</button>
                        <button
                          className="text-[11px] font-semibold text-error-600 hover:underline"
                          onClick={async () => {
                            if (!window.confirm("Delete this draft payroll run?")) return;
                            try {
                              await deletePayrollRun(storeId, r.id);
                              toasts.success("Draft deleted");
                              await load();
                            } catch (err) {
                              toasts.error(err instanceof Error ? err.message : "Could not delete run");
                            }
                          }}
                        >Delete</button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <Modal open={employeeModal !== null} onClose={() => setEmployeeModal(null)} title={employeeModal === "new" ? "Add employee" : "Edit employee"} size="lg">
        {employeeModal !== null && (
          <EmployeeForm
            employee={employeeModal === "new" ? null : employeeModal}
            onCancel={() => setEmployeeModal(null)}
            onSubmit={async (input) => {
              try {
                await saveEmployee(storeId, input);
                toasts.success(employeeModal === "new" ? "Employee added" : "Employee updated");
                setEmployeeModal(null);
                await load();
              } catch (err) {
                toasts.error(err instanceof Error ? err.message : "Could not save employee");
              }
            }}
          />
        )}
      </Modal>

      <Modal open={runModal} onClose={() => setRunModal(false)} title="New pay run" size="lg">
        <RunForm
          onCancel={() => setRunModal(false)}
          onSubmit={async (period, payDate, settings) => {
            try {
              await createPayrollRun(storeId, { period, payDate, settings });
              toasts.success(`Draft payroll for ${periodLabel(period)} created`);
              setRunModal(false);
              setSub("runs");
              await load();
            } catch (err) {
              toasts.error(err instanceof Error ? err.message : "Could not create payroll run");
            }
          }}
        />
      </Modal>

      <Modal open={viewRun !== null} onClose={() => setViewRun(null)} title={viewRun ? `Payroll — ${periodLabel(viewRun.period)}` : "Payroll"} size="lg">
        {viewRun && (
          <RunDetail
            run={viewRun}
            onPayslip={(line) => setPayslip({ run: viewRun, line })}
            onExport={() => {
              const rows = viewRun.lines.map((l) => ({
                employee_no: l.employee_no,
                name: l.full_name,
                gross: l.gross.toFixed(2),
                allowances: l.allowances.toFixed(2),
                taxable: l.taxable.toFixed(2),
                paye: l.paye.toFixed(2),
                napsa_employee: l.napsa_employee.toFixed(2),
                nhima_employee: l.nhima_employee.toFixed(2),
                other: l.other_deductions.toFixed(2),
                deductions: l.total_deductions.toFixed(2),
                net: l.net.toFixed(2),
                napsa_employer: l.napsa_employer.toFixed(2),
                nhima_employer: l.nhima_employer.toFixed(2),
              }));
              downloadCSV(`payroll-${viewRun.period}.csv`, toCSV(rows));
            }}
          />
        )}
      </Modal>

      <Modal open={payslip !== null} onClose={() => setPayslip(null)} title="Payslip">
        {payslip && <Payslip run={payslip.run} line={payslip.line} />}
      </Modal>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card p-4">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-400">{label}</p>
      <p className="mt-1 font-display text-lg font-bold tracking-[-0.02em] text-ink-900">{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-ink-400">{sub}</p>}
    </div>
  );
}

function EmployeeForm({
  employee, onSubmit, onCancel,
}: {
  employee: LocalEmployee | null;
  onSubmit: (input: EmployeeInput) => void;
  onCancel: () => void;
}) {
  const [fullName, setFullName] = useState(employee?.full_name ?? "");
  const [position, setPosition] = useState(employee?.position ?? "");
  const [department, setDepartment] = useState(employee?.department ?? "");
  const [employeeNo, setEmployeeNo] = useState(employee?.employee_no ?? "");
  const [nrc, setNrc] = useState(employee?.nrc ?? "");
  const [tpin, setTpin] = useState(employee?.tpin ?? "");
  const [napsaNo, setNapsaNo] = useState(employee?.napsa_no ?? "");
  const [nhimaNo, setNhimaNo] = useState(employee?.nhima_no ?? "");
  const [bankName, setBankName] = useState(employee?.bank_name ?? "");
  const [bankAccount, setBankAccount] = useState(employee?.bank_account ?? "");
  const [gross, setGross] = useState(String(employee?.gross_salary ?? ""));
  const [allowances, setAllowances] = useState(String(employee?.allowances ?? "0"));
  const [startDate, setStartDate] = useState(employee?.start_date ?? "");
  const [active, setActive] = useState(employee?.is_active ?? true);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          id: employee?.id,
          employee_no: employeeNo || undefined,
          full_name: fullName,
          position,
          department: department || null,
          nrc: nrc || null,
          tpin: tpin || null,
          napsa_no: napsaNo || null,
          nhima_no: nhimaNo || null,
          bank_name: bankName || null,
          bank_account: bankAccount || null,
          gross_salary: Number(gross) || 0,
          allowances: Number(allowances) || 0,
          start_date: startDate || null,
          is_active: active,
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name"><input className="input mt-1" value={fullName} onChange={(e) => setFullName(e.target.value)} required /></Field>
        <Field label="Employee number"><input className="input mt-1" value={employeeNo} onChange={(e) => setEmployeeNo(e.target.value)} placeholder="Auto if blank" /></Field>
        <Field label="Position"><input className="input mt-1" value={position} onChange={(e) => setPosition(e.target.value)} placeholder="e.g. Cashier" required /></Field>
        <Field label="Department"><input className="input mt-1" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Optional" /></Field>
        <Field label="Gross monthly salary"><input type="number" step="0.01" min="0" className="input mt-1" value={gross} onChange={(e) => setGross(e.target.value)} required /></Field>
        <Field label="Allowances"><input type="number" step="0.01" min="0" className="input mt-1" value={allowances} onChange={(e) => setAllowances(e.target.value)} /></Field>
        <Field label="NRC"><input className="input mt-1" value={nrc} onChange={(e) => setNrc(e.target.value)} placeholder="123456/11/1" /></Field>
        <Field label="TPIN"><input className="input mt-1" value={tpin} onChange={(e) => setTpin(e.target.value)} placeholder="1000000000" /></Field>
        <Field label="NAPSA number"><input className="input mt-1" value={napsaNo} onChange={(e) => setNapsaNo(e.target.value)} /></Field>
        <Field label="NHIMA number"><input className="input mt-1" value={nhimaNo} onChange={(e) => setNhimaNo(e.target.value)} /></Field>
        <Field label="Bank"><input className="input mt-1" value={bankName} onChange={(e) => setBankName(e.target.value)} /></Field>
        <Field label="Bank account"><input className="input mt-1" value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} /></Field>
        <Field label="Start date"><input type="date" className="input mt-1" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
      </div>
      <label className="flex items-center gap-2 text-xs font-medium text-ink-600">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (included in payroll)
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary">{employee ? "Save changes" : "Add employee"}</button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="text-xs font-medium text-ink-500">{label}{children}</label>;
}

function RunForm({
  onSubmit, onCancel,
}: {
  onSubmit: (period: string, payDate: string, settings: PayrollSettings) => void;
  onCancel: () => void;
}) {
  const [period, setPeriod] = useState(currentPeriod());
  const [payDate, setPayDate] = useState(todayIso());
  const [settings, setSettings] = useState<PayrollSettings>(DEFAULT_PAYROLL_SETTINGS);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(period, payDate, settings);
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Pay period"><input type="month" className="input mt-1" value={period} onChange={(e) => setPeriod(e.target.value)} required /></Field>
        <Field label="Pay date"><input type="date" className="input mt-1" value={payDate} onChange={(e) => setPayDate(e.target.value)} required /></Field>
      </div>

      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-xs font-semibold text-ink-800">Statutory rates</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Field label="NAPSA employee rate (%)">
            <input type="number" step="0.1" min="0" className="input mt-1" value={settings.napsaEmployeeRate * 100} onChange={(e) => setSettings({ ...settings, napsaEmployeeRate: (Number(e.target.value) || 0) / 100 })} />
          </Field>
          <Field label="NAPSA employer rate (%)">
            <input type="number" step="0.1" min="0" className="input mt-1" value={settings.napsaEmployerRate * 100} onChange={(e) => setSettings({ ...settings, napsaEmployerRate: (Number(e.target.value) || 0) / 100 })} />
          </Field>
          <Field label="NHIMA employee rate (%)">
            <input type="number" step="0.1" min="0" className="input mt-1" value={settings.nhimaEmployeeRate * 100} onChange={(e) => setSettings({ ...settings, nhimaEmployeeRate: (Number(e.target.value) || 0) / 100 })} />
          </Field>
          <Field label="NHIMA employer rate (%)">
            <input type="number" step="0.1" min="0" className="input mt-1" value={settings.nhimaEmployerRate * 100} onChange={(e) => setSettings({ ...settings, nhimaEmployerRate: (Number(e.target.value) || 0) / 100 })} />
          </Field>
          <Field label="NAPSA monthly cap">
            <input type="number" step="100" min="0" className="input mt-1" value={settings.napsaMonthlyCap} onChange={(e) => setSettings({ ...settings, napsaMonthlyCap: Number(e.target.value) || 0 })} />
          </Field>
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary">Calculate payroll</button>
      </div>
    </form>
  );
}

function RunDetail({ run, onPayslip, onExport }: { run: LocalPayrollRun; onPayslip: (line: PayrollLine) => void; onExport: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <MiniStat label="Gross" value={formatMoney(run.gross_total)} />
        <MiniStat label="Deductions" value={formatMoney(run.deductions_total)} />
        <MiniStat label="Net pay" value={formatMoney(run.net_total)} />
        <MiniStat label="Employer cost" value={formatMoney(run.employer_total)} />
      </div>

      <div className="flex justify-end">
        <button className="btn-outline" onClick={onExport}>Export CSV</button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-ink-200">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-ink-100 bg-ink-50 text-left text-[10px] uppercase tracking-wide text-ink-400">
              <th className="px-3 py-2">Employee</th>
              <th className="px-3 py-2 text-right">Gross</th>
              <th className="px-3 py-2 text-right">PAYE</th>
              <th className="px-3 py-2 text-right">NAPSA</th>
              <th className="px-3 py-2 text-right">NHIMA</th>
              <th className="px-3 py-2 text-right">Net</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {run.lines.map((l) => (
              <tr key={l.employee_id} className="border-b border-ink-100/70">
                <td className="px-3 py-2">
                  <p className="font-medium text-ink-900">{l.full_name}</p>
                  <p className="text-[10px] text-ink-400">{l.employee_no}</p>
                </td>
                <td className="px-3 py-2 text-right font-mono">{formatMoney(l.taxable)}</td>
                <td className="px-3 py-2 text-right font-mono">{formatMoney(l.paye)}</td>
                <td className="px-3 py-2 text-right font-mono">{formatMoney(l.napsa_employee)}</td>
                <td className="px-3 py-2 text-right font-mono">{formatMoney(l.nhima_employee)}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold text-ink-900">{formatMoney(l.net)}</td>
                <td className="px-3 py-2 text-right">
                  <button className="text-[11px] font-semibold text-brand-700 hover:underline" onClick={() => onPayslip(l)}>Payslip</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ink-200 px-3 py-2">
      <p className="text-[10px] uppercase tracking-wide text-ink-400">{label}</p>
      <p className="font-mono text-sm font-semibold text-ink-900">{value}</p>
    </div>
  );
}

function Payslip({ run, line }: { run: LocalPayrollRun; line: PayrollLine }) {
  return (
    <div className="flex flex-col gap-4 text-xs">
      <div className="text-center">
        <p className="font-display text-base font-bold text-ink-900">Lusaka POS</p>
        <p className="text-[11px] text-ink-500">Payslip — {periodLabel(run.period)}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 rounded-xl bg-ink-50 p-3">
        <div><p className="text-[10px] uppercase text-ink-400">Employee</p><p className="font-semibold text-ink-900">{line.full_name}</p></div>
        <div><p className="text-[10px] uppercase text-ink-400">Employee no.</p><p className="font-semibold text-ink-900">{line.employee_no}</p></div>
        <div><p className="text-[10px] uppercase text-ink-400">Pay date</p><p className="font-semibold text-ink-900">{formatShortDate(run.pay_date)}</p></div>
        <div><p className="text-[10px] uppercase text-ink-400">Status</p><p className="font-semibold text-ink-900">{run.status}</p></div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-ink-400">Earnings</p>
          <Line label="Basic salary" value={line.gross} />
          {line.allowances > 0 && <Line label="Allowances" value={line.allowances} />}
          <Line label="Taxable earnings" value={line.taxable} bold />
        </div>
        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-ink-400">Deductions</p>
          <Line label="PAYE" value={line.paye} />
          <Line label="NAPSA (employee)" value={line.napsa_employee} />
          <Line label="NHIMA (employee)" value={line.nhima_employee} />
          {line.other_deductions > 0 && <Line label="Other" value={line.other_deductions} />}
          <Line label="Total deductions" value={line.total_deductions} bold />
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl bg-brand-50 px-3 py-2.5 text-sm font-bold text-brand-800">
        <span>Net pay</span><span className="font-mono">{formatMoney(line.net)}</span>
      </div>

      <p className="text-[10px] text-ink-400">
        Employer contributions: NAPSA {formatMoney(line.napsa_employer)} · NHIMA {formatMoney(line.nhima_employer)}.
        This payslip is generated locally and does not replace a statutory certificate.
      </p>
    </div>
  );
}

function Line({ label, value, bold }: { label: string; value: number; bold?: boolean }) {
  return (
    <div className={`flex items-center justify-between py-1 ${bold ? "border-t border-ink-200 font-semibold text-ink-900" : "text-ink-600"}`}>
      <span>{label}</span><span className="font-mono">{formatMoney(value)}</span>
    </div>
  );
}
