import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

// The test server owns a temporary PostgreSQL schema. A hard process
// termination would bypass its cleanup, so release it with EOF and wait.
export default async function isolatedLibrary() {
  const api = spawn(
    "uv",
    ["run", "--frozen", "python", "tests/browser_app.py", "--managed"],
    {
      cwd: fileURLToPath(new URL("../../api/", import.meta.url)),
      env: { ...process.env, CITEVAULT_DB_NAME: "citevault_test" },
      windowsHide: true,
      stdio: ["pipe", "pipe", "inherit"],
    },
  );

  const exited = once(api, "close");
  const lines = createInterface({ input: api.stdout });
  const ready = new Promise<void>((resolve) => {
    lines.on("line", (line) => {
      if (line === "CiteVault test library ready") resolve();
    });
  });
  const shutdown = async () => {
    api.stdin.end();
    const [code] = await exited;
    if (code !== 0) throw new Error("Test API exited with code " + code);
  };

  const timeout = AbortSignal.timeout(60000);
  try {
    await Promise.race([
      ready,
      exited.then(() => {
        throw new Error("Test API exited before startup");
      }),
      once(timeout, "abort").then(() => {
        throw new Error("Test API startup timed out");
      }),
    ]);
  } catch (error) {
    await shutdown();
    throw error;
  }
  return shutdown;
}
