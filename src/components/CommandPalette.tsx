import { useEffect, useMemo, useRef, useState } from "react";

export interface CommandItem {
  id: string;
  label: string;
  group: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: CommandItem[];
}

/**
 * Quick jump between screens.
 *
 * Ctrl+K (Cmd+K) opens it, typing filters, the arrow keys move the highlight,
 * Enter runs the highlighted command and Escape closes it. The command list is
 * supplied by the app, so only screens the current role can open are listed.
 */
export function CommandPalette({ open, onClose, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((command) => {
      const haystack = `${command.label} ${command.group} ${command.keywords ?? ""}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [commands, query]);

  // Every fresh open starts from an empty search.
  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Keep the highlight inside the filtered list.
  useEffect(() => {
    setActive((current) => (current >= filtered.length ? Math.max(0, filtered.length - 1) : current));
  }, [filtered.length]);

  useEffect(() => {
    if (!open || filtered.length === 0) return;
    document.getElementById(`command-palette-${filtered[active]?.id}`)?.scrollIntoView({ block: "nearest" });
  }, [active, filtered, open]);

  if (!open) return null;

  const run = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) setActive((current) => (current + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) setActive((current) => (current - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(filtered[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-ink-950/45 p-4 pt-[12vh] backdrop-blur-[5px] animate-fade"
      onClick={onClose}
    >
      <div
        className="card w-full max-w-xl overflow-hidden p-0 shadow-lux-lg animate-pop"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="border-b border-ink-100 p-3">
          <input
            ref={inputRef}
            className="input"
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Type a screen or action…"
            aria-label="Search commands"
            aria-controls="command-palette-list"
            aria-activedescendant={filtered[active] ? `command-palette-${filtered[active].id}` : undefined}
            autoComplete="off"
          />
        </div>
        <div id="command-palette-list" role="listbox" aria-label="Commands" className="max-h-[55vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-ink-500">No matching commands</p>
          ) : (
            filtered.map((command, index) => (
              <button
                key={command.id}
                id={`command-palette-${command.id}`}
                type="button"
                role="option"
                aria-selected={index === active}
                onMouseEnter={() => setActive(index)}
                onClick={() => run(command)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition ${
                  index === active ? "bg-brand-50 font-semibold text-brand-800" : "text-ink-700 hover:bg-ink-900/[0.045]"
                }`}
              >
                <span className="min-w-0 truncate">{command.label}</span>
                <span className="flex-shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-400">
                  {command.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
