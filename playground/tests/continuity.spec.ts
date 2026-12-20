import { test, expect, type APIRequestContext } from "@playwright/test";
import { example, openWorkspace, state } from "./workspace-fixture";

async function command(request: APIRequestContext, action: string, extra: object = {}) {
  const { id, revision, session } = await state(request);
  const response = await request.post("/api/workspace/run", { data: { action, expected: { id, revision, session }, ...extra } });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

test("one calculation action keeps unconfirmed previous days and supports a bounded recalculation", async ({ page, request }, info) => {
  await openWorkspace(request, info, await example());
  const generated = await command(request, "solve", { searchMode: "SINGLE" });
  const archived = generated.workspace.archives[0];
  const published = await command(request, "archives", { document: {
    operation: "PUBLISH", id: archived.id, dryRun: false, expectedRevision: generated.workspace.scenario.revision,
  } });
  expect(published.result.status).toBe("PUBLISHED");
  await page.goto("/");
  await expect(page.locator(".roster tbody tr")).toHaveCount(5);
  const calculate = page.getByRole("button", { name: "Calculate shifts", exact: true });
  await expect(calculate).toHaveCount(1);
  await calculate.click();
  const dialog = page.getByRole("dialog", { name: "Calculate shifts" });
  await expect(dialog.getByText("Were the previous shifts worked as planned?")).toBeVisible();
  await page.screenshot({ path: info.outputPath("confirm-previous-work.png"), fullPage: true });
  await dialog.getByRole("button", { name: "No, record what changed" }).click();
  const actual = page.getByRole("dialog", { name: "Record changes in actual work" });
  await expect(actual.getByLabel("Actually worked through")).toHaveValue("2026-11-22");
  await actual.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Confirm later" }).click();
  await expect(dialog.getByLabel("Start date")).toHaveValue("2026-11-23");
  await dialog.getByRole("button", { name: "Review planning period" }).click();
  await expect(dialog).toContainText("2026-11-23");
  await dialog.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(dialog).not.toBeVisible({ timeout: 35000 });
  const saved = await state(request);
  expect(saved.scenario.history.assignments).toHaveLength(0);
  expect(saved.scenario.publishedAssignments).toEqual(published.workspace.scenario.publishedAssignments);
  expect(saved.scenario.calendar.start).toBe("2026-11-09");
  expect(saved.scenario.calendar.end).toBe("2026-11-30");
  const prefix = saved.archives.at(-1).result.assignments.filter((row: { date: string }) => row.date <= archived.period.end);
  expect(prefix).toEqual(archived.result.assignments);
  const partial = await command(request, "plan-period", { searchMode: "SINGLE", apply: true, document: {
    mode: "REGENERATE", id: "period-" + crypto.randomUUID(), start: "2026-11-24", end: "2026-11-24",
  } });
  expect(["OPTIMAL", "FEASIBLE"]).toContain(partial.result.status);
  const outside = (schedule: typeof archived) => schedule.result.assignments.filter((row: { date: string }) => row.date !== "2026-11-24");
  expect(outside(partial.workspace.archives.at(-1))).toEqual(outside(saved.archives.at(-1)));
  await page.reload();
  await calculate.click();
  await dialog.getByRole("button", { name: "Yes, confirm the work performed" }).click();
  await expect.poll(async () => (await state(request)).scenario.history.through).toBe("2026-11-22");
  await expect(dialog.getByRole("button", { name: "Review planning period" })).toBeVisible();
});

test("a calendar cell opens a reviewed shift swap and protects a stale preview", async ({ page, request }, info) => {
  const scenario = await example();
  // Both the browser and the API distinguish planned shifts from past work.
  // Use a future Tuesday–Friday period, safely away from a timezone boundary.
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 7 + (2 - start.getUTCDay() + 7) % 7);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 3);
  scenario.calendar.start = start.toISOString().slice(0, 10);
  scenario.calendar.end = end.toISOString().slice(0, 10);
  await openWorkspace(request, info, scenario);
  const generated = await command(request, "solve", { searchMode: "SINGLE" });
  const saved = generated.workspace.archives[0];
  const date = scenario.calendar.start;
  const from = saved.result.assignments.find((row: { date: string; shiftId: string }) => row.date === date && row.shiftId === "closing");
  const to = saved.result.assignments.find((row: { date: string; shiftId: string }) => row.date === date && row.shiftId === "regular");
  await page.goto("/");
  const who = scenario.employees.find((employee: { id: string }) => employee.id === from.employeeId).label;
  await page.getByRole("button", { name: new RegExp(`^${who}, ${date}: Closing`) }).click();
  await page.getByRole("button", { name: "Swap shifts", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Swap shifts" });
  await dialog.getByLabel("Assignment to swap with", { exact: true }).selectOption(to.employeeId + "|" + date);
  await dialog.getByRole("button", { name: "Review assignment changes" }).click();
  await expect(dialog.locator("tbody tr")).toHaveCount(2);
  await expect(dialog.locator("tbody")).toContainText("16:00-21:00");
  await page.screenshot({ path: info.outputPath("shift-swap-review.png"), fullPage: true });
  const previewRevision = (await state(request)).revision;
  await dialog.getByRole("button", { name: "Save reviewed changes" }).click();
  await expect(dialog).not.toBeVisible();
  const changed = await state(request);
  expect(changed.archives[0]).toEqual(saved);
  expect(changed.archives.at(-1).result.status).toBe("FEASIBLE");
  const stale = await request.post("/api/workspace/run", { data: { action: "validate", reviewRevision: previewRevision,
    expected: { id: changed.id, revision: changed.revision, session: changed.session } } });
  expect(stale.status()).toBe(409);
  expect((await state(request)).revision).toBe(changed.revision);
});
