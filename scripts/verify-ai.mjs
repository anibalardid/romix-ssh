import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const native = process.argv.includes("--native");
if (process.argv.slice(2).some(arg => arg !== "--native")) throw new Error("Usage: pnpm test:ai [--native]");

// Run the same dependency fixture as Postman, using only Node and synthetic data.
const fixture = spawn(process.execPath, ["--input-type=commonjs"], {
  cwd: root, env: { ...process.env, PORT: "0", ROMIX_AI_VERIFY: "1" },
  stdio: ["pipe", "ignore", "pipe", "ipc"],
});
let running;
let fixtureErrors = "";
fixture.stderr.on("data", chunk => { fixtureErrors = (fixtureErrors + chunk).slice(-4096); });
const stop = () => { running?.kill("SIGTERM"); fixture.kill("SIGTERM"); };
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { stop(); process.exitCode = 1; });

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    running = spawn(command, args, { cwd: root, env, stdio: "inherit" });
    running.once("error", reject);
    running.once("exit", (code, signal) => {
      running = undefined;
      if (code === 0) resolve(); else reject(new Error(`${command} failed (${signal ?? code})`));
    });
  });
}

try {
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`AI fixture did not start. ${fixtureErrors}`)), 10_000);
    fixture.once("message", message => {
      clearTimeout(timer);
      if (!Number.isInteger(message.port) || message.port <= 0) reject(new Error("Invalid AI fixture port"));
      else resolve(message.port);
    });
    fixture.once("error", error => { clearTimeout(timer); reject(error); });
    fixture.once("exit", code => { clearTimeout(timer); reject(new Error(`AI fixture exited (${code}). ${fixtureErrors}`)); });
  });
  fixture.stdin.end(await readFile(new URL("../postman/mocks/ai-openai/default.js", import.meta.url)));
  const port = await ready;
  const env = { ...process.env, ROMIX_AI_MOCK_URL: `http://127.0.0.1:${port}` };
  await run(process.execPath, ["node_modules/vitest/vitest.mjs", "run",
    "src/services/aiAutocomplete.test.ts", "src/services/aiAutocomplete.oauth.test.ts",
    "src/stores/aiAutocompleteStore.test.ts", "src/stores/aiAutocompleteHistoryStore.test.ts",
    "src/components/settings/sections/AIAutocompleteSection.test.tsx",
    "src/components/terminal/AIAutocompletePanel.test.tsx",
    "src/components/terminal/AIAutocompletePanel.auth.integration.test.tsx",
    "src/services/terminalPaste.integration.test.ts", "tests/aiAutocomplete.http.integration.test.ts",
  ], env);
  await run(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit"], env);
  if (native) await run("cargo", ["test", "-p", "romix", "--lib", "commands::http::tests::ai_simulation_uses_native_http_transport", "--", "--ignored"], env);
  console.log(`PASS: AI configuration, credential boundaries, UI interactions, response formats, HTTP, and TypeScript${native ? ", native HTTP" : ""}.`);
  console.log("NOT RUN: live provider/account and native macOS visual/clipboard smoke checks. See docs/ai-autocomplete.md.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  stop();
}
