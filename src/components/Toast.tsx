export interface Toast { id: number; kind: "success" | "error" | "info"; message: string; }

export function ToastStack({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toast-stack pointer-events-none fixed z-[60] flex flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} className={`animate-pop pointer-events-auto flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-[13px] font-semibold shadow-pop backdrop-blur-md ${
          t.kind === "success" ? "border-brand-500/40 bg-brand-800/95 text-white" : t.kind === "error" ? "border-rose-400/40 bg-rose-700/95 text-white" : "border-white/10 bg-ink-900/95 text-white"
        }`}>
          {t.kind === "success" && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
          {t.kind === "error" && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></svg>}
          {t.kind === "info" && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg>}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
