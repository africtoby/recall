import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const port = Number(process.env.RECALL_LOCAL_PORT ?? "3000");
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error("RECALL_LOCAL_PORT must be between 1024 and 65535.");
  process.exit(1);
}
const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
  stdio: "inherit",
  env: { ...process.env, RECALL_LOCAL_TESTNET: "1", RECALL_ORIGIN: "http://127.0.0.1:" + port },
});
child.on("error", () => { process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
