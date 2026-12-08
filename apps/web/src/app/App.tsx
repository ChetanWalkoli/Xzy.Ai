import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { API_ROUTES, type HealthCheckResponse } from "@xzy/api-contracts";
import styles from "./App.module.scss";

const queryClient = new QueryClient();

const API_ORIGIN =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/api\/v1\/?$/, "") ?? "http://localhost:4000";

async function fetchHealth(): Promise<HealthCheckResponse> {
  const response = await fetch(`${API_ORIGIN}${API_ROUTES.health}`);
  return (await response.json()) as HealthCheckResponse;
}

function BootstrapStatus() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["health"],
    queryFn: fetchHealth,
    retry: false
  });

  return (
    <main className={styles.shell}>
      <section className={styles.card}>
        <h1 className={styles.wordmark}>xzy.ai</h1>
        <p className={styles.subtitle}>Phase 1 — Monorepo &amp; Infrastructure Bootstrap</p>

        <div className={styles.statusRow}>
          <span>API Status</span>
          <span className={`${styles.mono} ${data?.data.status === "ok" ? styles.ok : styles.down}`}>
            {isLoading ? "checking..." : isError ? "unreachable" : (data?.data.status ?? "unknown")}
          </span>
        </div>

        <div className={styles.statusRow}>
          <span>MongoDB (rs0)</span>
          <span className={styles.mono}>{data?.data.dependencies.db ?? "—"}</span>
        </div>

        <div className={styles.statusRow}>
          <span>Redis</span>
          <span className={styles.mono}>{data?.data.dependencies.redis ?? "—"}</span>
        </div>
      </section>
    </main>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BootstrapStatus />
    </QueryClientProvider>
  );
}
