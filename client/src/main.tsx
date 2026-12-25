import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { queryClient } from "./lib/queryClient";
import { onAuthRejected } from "./lib/api";
import { authClient } from "./auth-client";
import { App } from "./App";
import "./index.css";

// A 401/403 from the API means the session this tab holds may be stale (signed
// out, or demoted, elsewhere). Refetch it — Better Auth's own trigger — so
// RequireAuth/RequireAdmin act on the real user. Focus already refetches it;
// this covers a tab that never loses focus.
onAuthRejected(() => authClient.$store.notify("$sessionSignal"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
      {/* Dev-only: the import.meta.env.DEV guard keeps it out of the bundle. */}
      {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  </StrictMode>,
);
