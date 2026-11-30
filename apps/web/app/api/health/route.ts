export function GET() {
  return Response.json({
    service: "tailedge-web",
    ok: true,
    mode: "research-only",
    liveTrading: false,
    signing: false,
  });
}
