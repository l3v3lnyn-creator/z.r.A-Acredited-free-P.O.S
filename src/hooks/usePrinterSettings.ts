import { useCallback, useEffect, useState } from "react";
import { loadPrinterSettings } from "../lib/printer";
import type { PrinterSettings } from "../lib/types";

export function usePrinterSettings() {
  const [printer, setPrinter] = useState<PrinterSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const settings = await loadPrinterSettings();
      setPrinter(settings);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { printer, loading, error, reload };
}
