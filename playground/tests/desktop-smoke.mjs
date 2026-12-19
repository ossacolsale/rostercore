import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const executablePath = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const sourceApp = fileURLToPath(new URL("..", import.meta.url));
const folder = await mkdtemp(path.join(tmpdir(), "rostercore-desktop-"));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  key !== "ELECTRON_RUN_AS_NODE" && !key.startsWith("ROSTERCORE_")));
let instance;
try {
  instance = await electron.launch({
    executablePath,
    cwd: folder,
    args: [
      ...(process.env.ROSTERCORE_TEST_NO_SANDBOX ? ["--no-sandbox"] : []),
      ...(executablePath ? [] : [sourceApp]),
    ],
    env: { ...env, ROSTERCORE_DATA_DIR: folder, PORT: "0" },
    timeout: 25000,
  });
  const window = await instance.firstWindow();
  const runtime = await instance.evaluate(({ BrowserWindow }) => ({
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    preferences: BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),
  }));
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url)));
  assert.equal(runtime.electron, manifest.devDependencies.electron);
  assert.equal(runtime.chrome, "152.0.7977.169");
  assert.equal(runtime.node, "24.23.0");
  assert.equal(runtime.preferences.contextIsolation, true);
  assert.equal(runtime.preferences.nodeIntegration, false);
  assert.equal(runtime.preferences.sandbox, true);
  console.log(`Electron ${runtime.electron}, Chromium ${runtime.chrome}, Node ${runtime.node}`);
  await window.getByRole("heading", { name: "Where do you want to work?" }).waitFor();
  assert.equal(await window.evaluate(() => typeof globalThis.rosterCore?.chooseFile), "function");
  assert.equal(await window.evaluate(() => typeof globalThis.require), "undefined");
  const candidate = JSON.parse(await readFile(new URL("../../AI_EXAMPLES/01-create-scenario.json", import.meta.url)));
  await window.getByRole("button", { name: "New workspace", exact: true }).click();
  await window.getByRole("button", { name: "Use suggested destination" }).click();
  await window.getByRole("button", { name: "Import a file", exact: true }).click();
  await window.locator('input[type="file"]').setInputFiles({
    name: "configuration.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(candidate)),
  });
  await window.getByRole("button", { name: "Review import" }).click();
  const review = window.getByRole("dialog", { name: "Review configuration changes" });
  await review.getByRole("button", { name: "Import and save" }).click();
  await window.getByRole("button", { name: "Calculate shifts" }).click();
  await window.getByRole("dialog", { name: "Calculate shifts" }).getByRole("button", { name: "Review planning period", exact: true }).click();
  await window.getByRole("dialog", { name: "Calculate shifts" }).getByRole("button", { name: "Calculate", exact: true }).click();
  await window.locator(".roster tbody tr").first().waitFor({ timeout: 35000 });
  const persisted = await window.request.get(new URL("/api/workspace", window.url()).href).then((r) => r.json());
  assert.equal(persisted.scenario.id, candidate.id);
  assert.ok(persisted.activeArchiveId);
  assert.match(await readFile(path.join(folder, "workspace.sqlite"), { encoding: "latin1" }), /^SQLite format 3/);
  console.log(`Desktop smoke passed: ${executablePath ?? sourceApp}`);
} finally {
  await instance?.close();
  await rm(folder, { recursive: true, force: true });
}
