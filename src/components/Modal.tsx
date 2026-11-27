import { useEffect } from "react";

interface ModalProps {
  open: boolean; onClose: () => void; title?: string; children: React.ReactNode; size?: "sm" | "md" | "lg";
}

export function Modal({ open, onClose, title, children, size = "md" }: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const maxW = size === "sm" ? "max-w-md" : size === "lg" ? "max-w-3xl" : "max-w-xl";

  return (
    <div className="modal-overlay fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-950/45 backdrop-blur-[5px] animate-fade" onClick={onClose}>
      <div className={`modal-panel mt-4 w-full ${maxW} overflow-y-auto rounded-[1.6rem] border border-white/70 bg-[#fffdf9] p-5 shadow-lux-lg animate-pop sm:mt-10 sm:p-6`} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        {title && (
          <div className="mb-5 flex items-center justify-between gap-4">
            <div>
              <p className="eyebrow mb-1">Lusaka POS</p>
              <h2 className="font-display text-xl font-bold tracking-[-0.03em] text-ink-900">{title}</h2>
            </div>
            <button onClick={onClose} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-ink-200/70 bg-white text-ink-400 shadow-card transition-all hover:border-ink-300 hover:bg-ink-50 hover:text-ink-700" aria-label="Close">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
