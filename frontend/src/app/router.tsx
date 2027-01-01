import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import type { Me } from "@/shared/api/types";

const WorkspacePage = lazy(() =>
  import("@/pages/workspace/WorkspacePage").then((module) => ({
    default: module.WorkspacePage,
  })),
);

function RecordsRedirect() {
  const location = useLocation();
  return (
    <Navigate to={{ pathname: "records", search: location.search }} replace />
  );
}

function UnknownTabRedirect() {
  const location = useLocation();
  const { schema, name } = useParams();
  return (
    <Navigate
      to={{
        pathname: `/dictionaries/${schema}/${name}/records`,
        search: location.search,
      }}
      replace
    />
  );
}

function RecordsTab() {
  return null;
}

function SchemaTab() {
  return null;
}

function ImportTab() {
  return null;
}

function HistoryTab() {
  return null;
}

export function DictionaryLayout({
  me,
  onLogout,
}: {
  me: Me;
  onLogout: () => void | Promise<void>;
}) {
  return (
    <Suspense fallback={<div className="p-6">Загрузка…</div>}>
      <WorkspacePage me={me} onLogout={onLogout} />
    </Suspense>
  );
}

export function AppRouter({
  me,
  onLogout,
}: {
  me: Me;
  onLogout: () => void | Promise<void>;
}) {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <Suspense fallback={<div className="p-6">Загрузка…</div>}>
            <WorkspacePage me={me} onLogout={onLogout} />
          </Suspense>
        }
      />
      <Route
        path="/dictionaries/:schema/:name"
        element={<DictionaryLayout me={me} onLogout={onLogout} />}
      >
        <Route index element={<RecordsRedirect />} />
        <Route path="records" element={<RecordsTab />} />
        <Route path="schema" element={<SchemaTab />} />
        <Route path="import" element={<ImportTab />} />
        <Route path="history" element={<HistoryTab />} />
        <Route path="*" element={<UnknownTabRedirect />} />
      </Route>
    </Routes>
  );
}
