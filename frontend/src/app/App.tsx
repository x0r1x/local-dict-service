import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter } from "react-router";
import { initAuth, loadMe, logout } from "@/shared/auth/session";
import type { Me } from "@/shared/api/types";
import { Toaster } from "@/shared/ui/sonner";

const AppRouter = lazy(() =>
  import("@/app/router").then((module) => ({
    default: module.AppRouter,
  })),
);

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");
  const [dark, setDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setDark(document.documentElement.classList.contains("dark"));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    initAuth()
      .then(() => loadMe())
      .then(setMe)
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <>
      <Toaster theme={dark ? "dark" : "light"} />
      {error ? (
        <div className="p-6">
          <div
            className="rounded-xl bg-card p-4 text-destructive ring-1 ring-foreground/10"
            data-testid="auth-error"
          >
            {error}
          </div>
        </div>
      ) : !me ? (
        <div className="p-6">
          <div
            className="rounded-xl bg-card p-4 ring-1 ring-foreground/10"
            data-testid="auth-loading"
          >
            Вход через Keycloak…
          </div>
        </div>
      ) : (
        <BrowserRouter>
          <Suspense fallback={<div className="p-6">Загрузка…</div>}>
            <AppRouter me={me} onLogout={() => logout()} />
          </Suspense>
        </BrowserRouter>
      )}
    </>
  );
}
