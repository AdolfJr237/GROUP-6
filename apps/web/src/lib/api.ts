import "server-only";

// Server code talks to the API over the internal Docker network
// (API_INTERNAL_URL, e.g. http://api:4000). Browser code must use
// NEXT_PUBLIC_API_URL instead, which is baked in at build time.
export const apiBaseUrl =
  process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export async function getApiHealth(): Promise<{ status: string; database?: string }> {
  try {
    const res = await fetch(`${apiBaseUrl}/api/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    return (await res.json()) as { status: string; database?: string };
  } catch {
    return { status: "unreachable" };
  }
}
