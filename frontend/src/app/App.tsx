import { useEffect, useState } from "react";
import { initAuth, loadMe, logout } from "../shared/auth/session";
import type { Me } from "../shared/api/types";
import { WorkspacePage } from "../pages/WorkspacePage";

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    initAuth()
      .then(() => loadMe())
      .then(setMe)
      .catch((err: Error) => setError(err.message));
  }, []);

  if (error) {
    return <div className="content"><div className="card error">{error}</div></div>;
  }
  if (!me) {
    return <div className="content"><div className="card">Вход через Keycloak…</div></div>;
  }
  return <WorkspacePage me={me} onLogout={() => logout()} />;
}
