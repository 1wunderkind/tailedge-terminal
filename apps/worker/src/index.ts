import { discoverFromEnv } from "./discover.js";
import { startHealthServer } from "./health.js";

const command = process.argv[2] ?? "health";

if (command === "discover") {
  discoverFromEnv()
    .then((result) => {
      console.log(JSON.stringify({ ok: true, command: "discover", ...result }));
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "discover_failed";
      console.error(JSON.stringify({ ok: false, command: "discover", error: message }));
      process.exit(1);
    });
} else if (command === "health") {
  const port = Number(process.env.WORKER_PORT ?? process.env.PORT ?? 8080);
  const server = startHealthServer(port);
  server.on("listening", () => {
    console.log(JSON.stringify({ service: "tailedge-worker", port, mode: "research-only" }));
  });
} else {
  console.error(JSON.stringify({ ok: false, reason: "unknown_command", command }));
  process.exit(1);
}
