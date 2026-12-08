// Liveness probe for the container healthcheck. Kept separate from the page
// so a slow render never marks the container unhealthy.
export function GET() {
  return Response.json({ status: "ok" });
}
