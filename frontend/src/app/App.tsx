import { lazy, Suspense, useEffect, useState } from "react";
import { initAuth, loadMe, logout } from "../shared/auth/session";
import type { Me } from "../shared/api/types";
import { Toaster } from "../shared/ui/sonner";

const WorkspacePage = lazy(() =>
  import("../pages/WorkspacePage").then((module) => ({
    default: module.WorkspacePage,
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
        <Suspense fallback={<div className="p-6">Загрузка…</div>}>
          <WorkspacePage me={me} onLogout={() => logout()} />
        </Suspense>
      )}
    </>
  );
}
