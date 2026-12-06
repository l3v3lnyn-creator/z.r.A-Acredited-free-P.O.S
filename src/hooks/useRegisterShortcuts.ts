import { useEffect } from "react";

/**
 * Register keyboard shortcuts.
 *
 * F2 opens payment even from the search box, because a cashier may be typing
 * there when the customer is ready. F8 and ? are ignored while a field has
 * focus so they never eat a typed character.
 */
export function useRegisterShortcuts({
  enabled,
  onPay,
  onRemoveFirst,
  onHelp,
}: {
  enabled: boolean;
  onPay: () => void;
  onRemoveFirst: () => void;
  onHelp: () => void;
}): void {
  useEffect(() => {
    if (!enabled) return;

    const isTyping = (target: EventTarget | null): boolean => {
      const element = target as HTMLElement | null;
      if (!element) return false;
      return (
        element.tagName === "INPUT" ||
        element.tagName === "TEXTAREA" ||
        element.tagName === "SELECT" ||
        element.isContentEditable
      );
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F2") {
        event.preventDefault();
        onPay();
        return;
      }

      if (isTyping(event.target)) return;

      if (event.key === "F8") {
        event.preventDefault();
        onRemoveFirst();
        return;
      }

      if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
        event.preventDefault();
        onHelp();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, onPay, onRemoveFirst, onHelp]);
}
