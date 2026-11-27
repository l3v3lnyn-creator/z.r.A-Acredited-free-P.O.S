import { useCallback, useMemo, useRef, useState } from "react";
import type { Toast as ToastT } from "../components/Toast";

export function useToasts() {
  const [toasts, setToasts] = useState<ToastT[]>([]);
  const idRef = useRef(0);

  const push = useCallback((kind: ToastT["kind"], message: string) => {
    const id = ++idRef.current;
    setToasts((t) => [...t, { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  // Stable function identities: consumers often use these in effect dependency
  // arrays, and a fresh function on every render would trigger reload loops.
  const success = useCallback((m: string) => push("success", m), [push]);
  const error = useCallback((m: string) => push("error", m), [push]);
  const info = useCallback((m: string) => push("info", m), [push]);

  return useMemo(() => ({ toasts, success, error, info }), [toasts, success, error, info]);
}

export type Toasts = ReturnType<typeof useToasts>;
