import { startHealthServer } from "./health.js";

const port = Number(process.env.WORKER_PORT ?? process.env.PORT ?? 8080);
const server = startHealthServer(port);
server.on("listening", () => {
  console.log(JSON.stringify({ service: "tailedge-worker", port, mode: "research-only" }));
});
