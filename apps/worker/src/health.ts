import { createServer, type Server } from "node:http";

export interface WorkerHealth {
  service: "tailedge-worker";
  ok: true;
  mode: "research-only";
  liveTrading: false;
  signing: false;
  reportedAt: string;
}

export function assertResearchOnly(executionMode: string | undefined): void {
  if (executionMode === "live") {
    throw new Error("live execution is disabled");
  }
}

/** `reportedAt` is the worker clock for this health response, not a market source timestamp. */
export function healthBody(reportedAt: string): WorkerHealth {
  return {
    service: "tailedge-worker",
    ok: true,
    mode: "research-only",
    liveTrading: false,
    signing: false,
    reportedAt,
  };
}

export function startHealthServer(port: number, executionMode: string | undefined = process.env.EXECUTION_MODE): Server {
  assertResearchOnly(executionMode);
  return createServer((request, response) => {
    if (request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(healthBody(new Date().toISOString())));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: false, reason: "not_found" }));
  }).listen(port);
}
