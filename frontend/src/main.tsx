import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.js";
import { AppErrorBoundary } from "./components/AppErrorBoundary.js";
import { initSentry } from "./lib/sentry.js";
import "./index.css";

// A no-op without VITE_SENTRY_DSN. Before render, so a crash while mounting is reported too.
initSentry(import.meta.env.VITE_SENTRY_DSN, import.meta.env.MODE);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);
