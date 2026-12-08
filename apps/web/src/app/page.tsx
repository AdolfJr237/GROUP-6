import { Suspense } from "react";
import { connection } from "next/server";
import { getApiHealth } from "@/lib/api";

async function ApiStatus() {
  await connection();
  const health = await getApiHealth();
  const ok = health.status === "ok";

  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
      <dt className="text-zinc-500">API</dt>
      <dd className={ok ? "text-emerald-600" : "text-red-600"}>{health.status}</dd>
      <dt className="text-zinc-500">Database</dt>
      <dd className={health.database === "up" ? "text-emerald-600" : "text-red-600"}>
        {health.database ?? "unknown"}
      </dd>
    </dl>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-8 px-6 py-24">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Inventory Restocking System</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Explainable, AI assisted inventory management for small businesses.
        </p>
      </header>
      <section className="rounded-lg border border-zinc-200 p-6 dark:border-zinc-800">
        <h2 className="mb-4 font-medium">System status</h2>
        <Suspense fallback={<p className="text-sm text-zinc-500">Checking…</p>}>
          <ApiStatus />
        </Suspense>
      </section>
    </main>
  );
}
