interface EmptyStateProps { title: string; description?: string; icon?: React.ReactNode; action?: React.ReactNode; }

export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center animate-fade">
      {icon ? (
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ink-100 text-ink-400 [&>svg]:h-7 [&>svg]:w-7">{icon}</div>
      ) : (
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-accent-200/60 bg-accent-50/70 text-accent-600 shadow-card">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></svg>
        </div>
      )}
      <div>
        <p className="font-display text-sm font-bold text-ink-800">{title}</p>
        {description && <p className="mt-1 max-w-sm text-sm leading-relaxed text-ink-500">{description}</p>}
      </div>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
