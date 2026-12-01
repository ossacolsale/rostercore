import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { access, readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { hostSearchWorkers } from "../search-resources.mjs";

const document = (name) => readFile(new URL(`../../AI_EXAMPLES/${name}.json`, import.meta.url), "utf8").then(JSON.parse);
const operatorProfile = () => readFile(new URL("../../examples/operator-profile.json", import.meta.url), "utf8").then(JSON.parse);
const version = ({ id, revision, session }) => ({ id, revision, session });
const payload = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function call(base, pathname, body) {
  const response = await fetch(base + pathname, body === undefined ? undefined : payload(body));
  return { status: response.status, data: await response.json() };
}
const command = (base, snapshot, action, extra = {}) =>
  call(base, "/api/workspace/run", { ...extra, action, expected: version(snapshot) });
const workspace = async (base) => (await call(base, "/api/workspace")).data;
async function start(t, env, { headless = false } = {}) {
  const child = spawn(process.execPath, ["server.mjs", headless ? "--headless" : "--production"], {
    env: { ...process.env, PORT: "0", ...env }, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, "exit");
    }
  });
  return new Promise((resolve, reject) => {
    let output = "";
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const url = output.match(/https?:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) resolve({ url, child });
    });
    child.once("error", reject);
    child.once("exit", () => reject(new Error(output)));
  });
}

async function initialize(base, candidate) {
  const empty = await workspace(base);
  assert.equal(empty.scenario, null);
  const args = { document: { candidate, mode: "NEW_SCENARIO", expectedRevision: 0, allowHardRuleChanges: false } };
  const preview = await command(base, empty, "import-scenario", args);
  assert.equal(preview.data.result.status, "PREVIEW", JSON.stringify(preview.data));
  assert.equal((await workspace(base)).revision, empty.revision);
  const imported = await command(base, empty, "import-scenario", { ...args, apply: true });
  assert.equal(imported.data.result.status, "IMPORTED", JSON.stringify(imported.data));
  return imported.data.workspace;
}

test("AI import, native verification and a reviewed calendar revision preserve confirmed history", async (t) => {
  const { url } = await start(t, { ROSTERCORE_WORKSPACE: ":memory:" });
  const scenario = await document("01-create-scenario");
  const first = await initialize(url, scenario);
  const solved = await command(url, first, "solve");
  assert.ok(["OPTIMAL", "FEASIBLE"].includes(solved.data.result.status), JSON.stringify(solved.data.result.diagnostics));
  let saved = solved.data.workspace;
  const archiveId = saved.activeArchiveId;
  const verified = await command(url, saved, "verify", { archiveId });
  assert.equal(verified.data.result.status, "VERIFIED");
  async function archives(operation, snapshot, extra = {}, expected = "PREVIEW", dryRun = true) {
    const response = await command(url, snapshot, "archives", { document: {
      operation, id: archiveId, expectedRevision: snapshot.scenario.revision, dryRun, ...extra,
    } });
    assert.equal(response.data.result.status, expected, JSON.stringify(response.data.result.diagnostics));
    return response.data.workspace ?? response.data.result;
  }
  saved = await archives("PUBLISH", saved, {}, "PUBLISHED", false);
  assert.deepEqual(saved.scenario.history.assignments, []);
  saved = await archives("COMPLETE", saved, { through: "2026-11-09" }, "CONSOLIDATED", false);
  const baseline = saved.scenario.history;
  assert.ok(baseline.assignments.length);
  const from = "2026-11-10";
  const reviewed = await archives("REVISE", saved, { from });
  const change = await document("04-marco-unexpected-absence");
  change.expectedRevision = reviewed.preview.afterRevision;
  change.referenceDate = from;
  change.operations[0].value.scope.start = from;
  const changed = await command(url, saved, "change-set", {
    document: change, proposal: { archiveId, from }, apply: true,
    regeneration: { from, previousArchiveId: archiveId, stabilityPriority: "AFTER_FAIRNESS" },
  });
  assert.ok(["OPTIMAL", "FEASIBLE"].includes(changed.data.result.status), JSON.stringify(changed.data.result));
  const revision = changed.data.workspace;
  assert.equal(revision.revision, saved.revision + 1);
  assert.deepEqual(revision.scenario.history, baseline);
  assert.equal(revision.archives[0].completedThrough, "2026-11-09");
  assert.equal(revision.archives[0].state, "COMPLETED");
  assert.equal(revision.archives.at(-1).supersedesId, archiveId);
  assert.equal(revision.archives.at(-1).state, "DRAFT");
  assert.equal(revision.scenario.appliedChangeSets[0].id, change.id);
});

test("SQLite reopens, backs up and restores, and legacy JSON remains importable", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "rostercore-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settings = path.join(dir, "location.json");
  const { url, child } = await start(t, { ROSTERCORE_SETTINGS: settings });
  const file = path.join(dir, "chosen.sqlite");
  const backup = path.join(dir, "backup.sqlite");
  const recovered = path.join(dir, "recovered.sqlite");
  assert.equal((await call(url, "/api/workspace/location", { operation: "CREATE", path: file })).status, 200);
  const initial = await initialize(url, await document("01-create-scenario"));
  assert.equal((await call(url, "/api/workspace/backup-file", { path: backup })).status, 200);
  const jsonBackup = await command(url, initial, "archives", { document: {
    operation: "BACKUP", dryRun: false, createdAt: new Date().toISOString(),
  } });
  child.kill();
  await once(child, "exit");
  const reopened = await start(t, { ROSTERCORE_SETTINGS: settings });
  const restored = await workspace(reopened.url);
  assert.equal(restored.id, initial.id);
  assert.deepEqual(restored.scenario, initial.scenario);
  assert.notEqual(restored.session, initial.session);
  const copy = await call(reopened.url, "/api/workspace/location", { operation: "RESTORE", source: backup, path: recovered });
  assert.equal(copy.status, 200, JSON.stringify(copy.data));
  assert.equal(copy.data.location, recovered);
  assert.deepEqual(copy.data.workspace.scenario, initial.scenario);
  assert.equal((await command(reopened.url, restored, "solve")).status, 409, "a confirmed review from the first file cannot select the backup");
  const revisions = await call(reopened.url, "/api/workspace/revisions");
  assert.equal(revisions.data.length, 1);
  assert.deepEqual((await call(reopened.url, "/api/workspace/revisions/1")).data, initial.scenario);
  const empty = (await call(reopened.url, "/api/workspace/location", { operation: "CREATE", path: path.join(dir, "legacy.sqlite") })).data.workspace;
  const request = { operation: "RESTORE", expectedRevision: initial.scenario.revision, backup: jsonBackup.data.result.document };
  assert.equal((await command(reopened.url, empty, "archives", { document: { ...request, dryRun: true } })).data.result.status, "PREVIEW");
  const legacy = await command(reopened.url, empty, "archives", { document: { ...request, dryRun: false } });
  assert.equal(legacy.data.result.status, "RESTORED");
  assert.deepEqual(legacy.data.workspace.scenario, initial.scenario);
});

test("two LAN clients use TLS and a stale reviewed modification cannot overwrite a newer save", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "rostercore-lan-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cert = path.join(dir, "cert.pem");
  const key = path.join(dir, "key.pem");
  const token = "test-shared-secret-26";
  const generated = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert]);
  assert.equal(generated.status, 0, generated.error?.message ?? generated.stderr?.toString());
  const host = await start(t, {
    ROSTERCORE_LISTEN: "127.0.0.1", ROSTERCORE_TLS_PORT: "0", ROSTERCORE_TOKEN: token,
    ROSTERCORE_TLS_KEY: key, ROSTERCORE_TLS_CERT: cert, ROSTERCORE_WORKSPACE: path.join(dir, "authoritative.sqlite"),
  }, { headless: true });
  const one = await start(t, { ROSTERCORE_WORKSPACE: ":memory:" });
  const two = await start(t, { ROSTERCORE_WORKSPACE: ":memory:" });
  const connection = { operation: "CONNECT", url: host.url, certificate: await readFile(cert, "utf8"), token };
  assert.equal((await call(one.url, "/api/workspace/location", { ...connection, certificate: "" })).status, 503);
  assert.equal((await call(one.url, "/api/workspace/location", { ...connection, token: "wrong-access-token" })).status, 401);
  for (const client of [one, two]) {
    const response = await call(client.url, "/api/workspace/location", connection);
    assert.equal(response.data.mode, "CLIENT", JSON.stringify(response.data));
  }
  const a = await initialize(one.url, await document("01-create-scenario"));
  const b = await workspace(two.url);
  assert.equal(a.id, b.id);
  assert.equal(a.revision, b.revision);
  const first = await document("02-anna-part-time");
  const second = await document("03-giuseppe-vacation");
  for (const [client, snapshot, document] of [[one, a, first], [two, b, second]]) {
    const check = await command(client.url, snapshot, "change-set", { document, apply: false });
    assert.equal(check.data.result.status, "PREVIEW", JSON.stringify(check.data));
  }
  const outcomes = await Promise.all([
    command(one.url, a, "change-set", { document: first, apply: true }),
    command(two.url, b, "change-set", { document: second, apply: true }),
  ]);
  assert.deepEqual(outcomes.map((response) => response.status).sort(), [200, 409]);
  const winner = outcomes.findIndex(({ status }) => status === 200);
  const latest = await workspace(two.url);
  assert.equal(latest.revision, b.revision + 1);
  assert.deepEqual(latest.scenario.appliedChangeSets.map(({ id }) => id), [[first, second][winner].id]);
  assert.deepEqual(latest.scenario.history, a.scenario.history);
  const preconfigured = await start(t, { ROSTERCORE_PORTABLE_DIR: dir, ROSTERCORE_CLIENT_URL: host.url,
    ROSTERCORE_CLIENT_TOKEN: token, ROSTERCORE_CLIENT_CA: cert });
  assert.equal((await call(preconfigured.url, "/api/workspace/location")).data.mode, "CLIENT");
  const profile = await operatorProfile();
  const applied = await command(two.url, latest, "operator-profile", { document: profile, apply: true });
  assert.equal(applied.data.result.status, "IMPORTED");
  assert.deepEqual((await workspace(preconfigured.url)).operatorProfile, profile);
  const initial = await workspace(one.url);
  const same = await workspace(preconfigured.url);
  const calculations = await Promise.all([
    command(one.url, initial, "solve", { searchMode: "AUTO" }),
    command(preconfigured.url, same, "solve", { searchMode: "AUTO" }),
  ]);
  assert.deepEqual(calculations.map((item) => item.status).sort(), [200, 429]);
  const calculated = calculations.find((item) => item.status === 200).data;
  assert.ok(["OPTIMAL", "FEASIBLE"].includes(calculated.result.status), JSON.stringify(calculated.result));
  assert.equal(calculated.result.metadata.search.workers, hostSearchWorkers().workers);
  assert.deepEqual(calculated.workspace.scenario.search, initial.scenario.search);
  const saved = await workspace(one.url);
  const source = saved.archives.at(-1);
  const row = source.result.assignments.find((assignment) =>
    assignment.date === source.period.start && assignment.shiftId === "closing");
  assert.ok(row);
  const correction = { operation: "RECONCILE", id: source.id, archiveRevision: source.revision,
    expectedRevision: saved.scenario.revision, through: row.date, entryId: "tls-actual",
    changes: [{ employeeId: row.employeeId, date: row.date, shiftId: "regular" }] };
  const preview = await command(one.url, saved, "archives", { document: { ...correction, dryRun: true } });
  assert.equal(preview.data.result.status, "PREVIEW", JSON.stringify(preview.data));
  assert.ok(preview.data.result.preview.actual.diagnostics.length);
  const unchanged = await workspace(preconfigured.url);
  assert.equal(unchanged.revision, saved.revision);
  const appliedActual = await command(one.url, saved, "archives", {
    reviewRevision: saved.revision, document: { ...correction, dryRun: false },
  });
  assert.equal(appliedActual.data.result.status, "CONSOLIDATED", JSON.stringify(appliedActual.data));
  const after = await workspace(preconfigured.url);
  assert.equal(after.scenario.history.actualRevisions[0].id, "tls-actual");
  assert.deepEqual(after.archives.at(-1).result, source.result);
  const conflict = await command(preconfigured.url, after, "archives", {
    reviewRevision: saved.revision, document: { ...correction, dryRun: false },
  });
  assert.equal(conflict.status, 409);
  const reopened = await start(t, { ROSTERCORE_WORKSPACE: path.join(dir, "authoritative.sqlite") });
  assert.deepEqual((await workspace(reopened.url)).scenario.history, after.scenario.history);
  const serialized = await command(preconfigured.url, after, "archives", {
    document: { operation: "BACKUP", dryRun: false, createdAt: new Date().toISOString() },
  });
  const restored = await command(reopened.url, await workspace(reopened.url), "application-backup", {
    document: serialized.data.result.document, apply: true,
  });
  assert.equal(restored.data.result.status, "RESTORED");
  assert.deepEqual(restored.data.workspace.scenario.history, after.scenario.history);
});

test("portable setup initializes once, profile updates leave native history and archives unchanged, and backups restore it", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "rostercore-portable-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, "rostercore.setup.json");
  const database = path.join(directory, "RosterCore.sqlite");
  const profile = await operatorProfile();
  const setup = { format: "rostercore.setup", schemaVersion: 1, scenario: await document("01-create-scenario"), operatorProfile: profile };
  await writeFile(source, JSON.stringify(setup));
  const portable = await start(t, { ROSTERCORE_PORTABLE_DIR: directory });
  assert.deepEqual((await call(portable.url, "/api/workspace/setup")).data, setup);
  const empty = await workspace(portable.url);
  const preview = await command(portable.url, empty, "setup", { document: setup, apply: false });
  assert.equal(preview.data.result.status, "PREVIEW", JSON.stringify(preview.data));
  await assert.rejects(access(database), { code: "ENOENT" });
  const applied = await command(portable.url, empty, "setup", { document: setup, apply: true });
  assert.equal(applied.data.result.status, "IMPORTED");
  assert.match(await readFile(database, { encoding: "latin1" }), /^SQLite format 3/);
  const ready = applied.data.workspace;
  const invalid = structuredClone(profile);
  invalid.actions[0].guide = { launch: "AUTO", steps: [{ target: "absence.person", instruction: "Pick", completion: "CONTINUE" }] };
  const rejected = await command(portable.url, ready, "operator-profile", { document: invalid, apply: true });
  assert.equal(rejected.data.result.status, "VALIDATION_ERROR");
  const restarted = await start(t, { ROSTERCORE_PORTABLE_DIR: directory });
  const reopened = await workspace(restarted.url);
  assert.deepEqual(reopened.operatorProfile, profile);
  assert.equal((await call(restarted.url, "/api/workspace/setup")).data, null);
  assert.equal((await command(restarted.url, reopened, "setup", { document: setup, apply: true })).status, 400);
  const updated = await command(restarted.url, reopened, "operator-profile", { document: { ...profile, name: "Updated" }, apply: true });
  const snapshot = updated.data.workspace;
  assert.deepEqual(snapshot.scenario, reopened.scenario);
  assert.deepEqual(snapshot.archives, reopened.archives);
  const backup = await command(restarted.url, snapshot, "archives", { document: {
    operation: "BACKUP", createdAt: "2026-11-30T00:00:00Z", dryRun: false,
  } });
  const recovered = await start(t, { ROSTERCORE_WORKSPACE: ":memory:" });
  const restore = await command(recovered.url, await workspace(recovered.url), "application-backup",
    { document: backup.data.result.document, apply: true });
  assert.equal(restore.data.result.status, "RESTORED", JSON.stringify(restore.data));
  assert.equal(restore.data.workspace.operatorProfile.name, "Updated");
  assert.deepEqual(restore.data.workspace.scenario, reopened.scenario);
});

test("a 0.7 SQLite workspace migrates without rewriting its scenario or revision", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "rostercore-migrate-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "legacy.sqlite");
  const candidate = await document("01-create-scenario");
  const sqlite = new DatabaseSync(file);
  sqlite.exec(`PRAGMA application_id = 1380930388; PRAGMA user_version = 1;
    CREATE TABLE workspace (singleton INTEGER PRIMARY KEY, id TEXT, revision INTEGER, scenario TEXT, archives TEXT, active_archive_id TEXT);
    CREATE TABLE scenario_revisions (workspace_revision INTEGER PRIMARY KEY, scenario_id TEXT, scenario_revision INTEGER, saved_at TEXT, scenario TEXT);`);
  sqlite.prepare("INSERT INTO workspace VALUES (1, 'legacy', 5, ?, '[]', NULL)").run(JSON.stringify(candidate));
  sqlite.close();
  const { url } = await start(t, { ROSTERCORE_WORKSPACE: file });
  const migrated = await workspace(url);
  assert.equal(migrated.revision, 5);
  assert.equal(migrated.operatorProfile, null);
  assert.deepEqual(migrated.scenario, candidate);
});

test("period extension retains confirmed and official work and honors recurring exclusions", async (t) => {
  const { url } = await start(t, { ROSTERCORE_WORKSPACE: ":memory:" });
  const candidate = await document("01-create-scenario");
  candidate.calendar.end = "2026-11-15";
  candidate.calendar.excludedWeekProfileIds = ["special"];
  candidate.weekConfiguration.recurrences = [{ id: "four-weeks", label: "Four weeks",
    anchor: "2026-11-09", validFrom: "2026-11-09", sequence: ["ordinary", "special", "ordinary", "ordinary"] }];
  const initialized = await initialize(url, candidate);
  const draft = (await command(url, initialized, "solve", { searchMode: "SINGLE" })).data.workspace;
  const archiveAction = (snapshot, operation, extra = {}) => command(url, snapshot, "archives", { document: {
    id: draft.activeArchiveId, operation, expectedRevision: snapshot.scenario.revision,
    at: "2026-11-30T13:24:00Z", dryRun: false, ...extra,
  } });
  const publish = await archiveAction(draft, "PUBLISH");
  assert.equal(publish.data.result.status, "PUBLISHED");
  const complete = await archiveAction(publish.data.workspace, "COMPLETE", { through: "2026-11-10" });
  assert.equal(complete.data.result.status, "CONSOLIDATED", JSON.stringify(complete.data));
  const before = complete.data.workspace;
  const period = { mode: "EXTEND", start: "2026-11-16", end: "2026-11-24", id: "period-" + randomUUID() };
  const preview = await command(url, before, "plan-period", { document: period, searchMode: "SINGLE" });
  assert.equal(preview.data.result.status, "PREVIEW", JSON.stringify(preview.data));
  assert.deepEqual(preview.data.result.preview.excludedDates, ["2026-11-16", "2026-11-17", "2026-11-18",
    "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
  const extended = await command(url, before, "plan-period", { document: period, searchMode: "SINGLE", apply: true });
  assert.ok(["OPTIMAL", "FEASIBLE"].includes(extended.data.result.status), JSON.stringify(extended.data.result.diagnostics));
  const after = extended.data.workspace;
  assert.deepEqual(after.scenario.history, before.scenario.history);
  assert.deepEqual(after.scenario.publishedAssignments, before.scenario.publishedAssignments);
  assert.deepEqual(after.archives[0], before.archives[0]);
  assert.equal(after.scenario.calendar.end, period.end);
  assert.equal(after.archives.at(-1).result.metadata.search.workers, 1);
});
