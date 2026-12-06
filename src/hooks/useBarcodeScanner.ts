import { useEffect, useRef } from "react";

/**
 * Listen for a keyboard-wedge barcode scanner.
 *
 * USB and Bluetooth scanners type the code very fast and finish with Enter.
 * The listener ignores keys aimed at a text field, so normal typing and the
 * register search box keep working; a scan is only accepted when the keys land
 * anywhere else on the page.
 */
export function useBarcodeScanner(
  onScan: (code: string) => void,
  minLength = 4,
  maxGapMs = 200,
): void {
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    let buffer = "";
    let last = 0;

    const isTextField = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return (
        el.tagName === "INPUT" ||
        el.tagName === "TEXTAREA" ||
        el.tagName === "SELECT" ||
        el.isContentEditable
      );
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      const now = Date.now();

      if (event.key === "Enter") {
        // Enter can arrive a little after the last digit when the till is busy
        // (a sync flush, a big render). Allow a wider window for the terminator
        // than for the gaps inside the burst, so a slow moment never eats a scan.
        const enterWindowMs = Math.max(maxGapMs * 4, 300);
        if (!isTextField(event.target) && buffer.length >= minLength && now - last <= enterWindowMs) {
          event.preventDefault();
          const code = buffer;
          buffer = "";
          last = 0;
          handler.current(code);
          return;
        }
        buffer = "";
        last = 0;
        return;
      }

      if (event.key.length !== 1) return;

      // A long pause means this is typing, not a scanner burst.
      if (now - last > maxGapMs) buffer = "";
      buffer += event.key;
      last = now;
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [minLength, maxGapMs]);
}
