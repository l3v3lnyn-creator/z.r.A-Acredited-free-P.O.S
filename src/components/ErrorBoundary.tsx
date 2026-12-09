import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  componentStack: string;
  copied: boolean;
}

/**
 * Last line of defence for the whole app. A render error used to leave the till
 * on a blank page with no way back except killing the process; this shows the
 * error, offers a reload, and lets the user copy the details for support.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, componentStack: "", copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error:", error, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? "" });
  }

  private reload = () => {
    window.location.reload();
  };

  private copy = async () => {
    const { error, componentStack } = this.state;
    const details = [
      `Lusaka POS error at ${new Date().toISOString()}`,
      `${error?.name ?? "Error"}: ${error?.message ?? "Unknown"}`,
      error?.stack ?? "",
      componentStack,
      `URL: ${window.location.href}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2000);
    } catch {
      // Clipboard can be blocked; the details are still on screen.
    }
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#f6f2ea] p-4 text-ink-800">
        <div className="w-full max-w-lg rounded-2xl border border-ink-200 bg-white p-6 shadow-xl">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
            </svg>
          </div>
          <h1 className="mt-3 font-display text-xl font-bold text-ink-900">Something went wrong</h1>
          <p className="mt-1 text-sm text-ink-500">
            The screen hit an unexpected error. Your sales are saved locally, so reloading is safe.
          </p>

          <pre className="mt-4 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-50 p-3 text-xs text-ink-600">
            {this.state.error.name}: {this.state.error.message}
          </pre>

          <div className="mt-5 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={this.reload}>Reload app</button>
            <button className="btn-outline" onClick={this.copy}>
              {this.state.copied ? "Copied" : "Copy details"}
            </button>
          </div>
          <p className="mt-4 text-xs text-ink-400">
            If this keeps happening, send the copied details to support.
          </p>
        </div>
      </div>
    );
  }
}
