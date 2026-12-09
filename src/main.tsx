import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);

// The desktop shell serves the app from a privileged app:// origin. Service
// workers there would cache a stale bundle across upgrades, so skip them.
const isDesktopShell = window.location.protocol === "app:";

if (import.meta.env.PROD && !isDesktopShell && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // A failed registration should never prevent the POS from loading.
    });
  });
}
