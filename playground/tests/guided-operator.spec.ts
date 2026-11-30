import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { example, openWorkspace, state } from "./workspace-fixture";

test("operator reopens the guided workspace and reviews an AI rule update with a provider-independent reply", async ({ page, request }, info) => {
  const scenario = await example();
  scenario.calendar.start = "2026-12-01";
  scenario.calendar.end = "2026-12-04";
  await openWorkspace(request, info);
  const profile = JSON.parse(await readFile(new URL("../../examples/operator-profile.json", import.meta.url), "utf8"));
  let snapshot = await state(request);
  const initialize = await request.post("/api/workspace/run", { data: {
    action: "setup", apply: true, expected: { id: snapshot.id, revision: snapshot.revision, session: snapshot.session },
    document: { format: "rostercore.setup", schemaVersion: 1, scenario, operatorProfile: profile },
  } });
  expect((await initialize.json()).result.status).toBe("IMPORTED");
  snapshot = await state(request);
  const generation = await request.post("/api/workspace/run", { data: { action: "solve", expected: { id: snapshot.id, revision: snapshot.revision, session: snapshot.session }, searchMode: "SINGLE" } });
  expect(["OPTIMAL", "FEASIBLE"]).toContain((await generation.json()).result.status);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (value: string) => { (window as unknown as { copied: string }).copied = value; },
    } });
  });
  await page.goto("/");
  const tasks = page.getByRole("navigation", { name: "Daily tasks" });
  await expect(tasks).toBeVisible();
  await expect(page.getByRole("heading", { name: "Assignment calendar" })).toBeVisible();
  await expect(page.locator(".roster tbody tr")).toHaveCount(5);
  await expect(tasks.getByRole("button", { name: "Expert management" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("guided-calendar.png"), fullPage: true });
  await tasks.getByRole("button", { name: "Ferie e assenze" }).click();
  const absence = page.getByRole("dialog", { name: "Record leave or absence" });
  await expect(absence.locator('[data-guide-active][data-guide="absence.person"]')).toBeVisible();
  await absence.getByLabel("Person", { exact: true }).selectOption("sara");
  await expect(absence.locator('[data-guide-active][data-guide="absence.start"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath("guided-absence.png"), fullPage: true });
  await absence.getByLabel("Effective from").fill("2026-12-03");
  await absence.getByLabel("Through, inclusive").fill("2026-12-03");
  await absence.getByRole("button", { name: "Preview planning change" }).click();
  await expect(absence).toContainText("Unavailability for Sara");
  await absence.getByRole("button", { name: "Apply planning change" }).click();
  await expect(absence).not.toBeVisible();
  await tasks.getByRole("button", { name: "Stampa il mese" }).click();
  const print = page.getByRole("dialog", { name: "Export calendar" });
  await expect(print).toBeVisible();
  await expect(print.getByRole("button", { name: "Download PDF" })).toBeEnabled({ timeout: 20000 });
  const legendHours = print.getByRole("checkbox", { name: "Show working hours in the legend" });
  await expect(legendHours).not.toBeChecked();
  await legendHours.check();
  await expect(print.locator(".export-preview")).toContainText("Regular (09:00-17:00)", { timeout: 20000 });
  await print.getByRole("button", { name: "Cancel" }).click();

  await tasks.getByRole("button", { name: "Change rules with AI" }).click();
  await page.getByLabel("What would you like to change?").fill("Leave for Giuseppe tomorrow. Increase the minimum spacing for preferred closings to three days.");
  await page.getByRole("button", { name: "Review data to share" }).click();
  const shared = page.getByRole("dialog", { name: "Review data to share" });
  await expect(shared).toBeVisible();
  const expectedPackage = (await shared.locator("pre").textContent())!;
  await shared.getByRole("button", { name: "Done" }).click();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download AI package" }).click();
  const text = await readFile((await (await downloaded).path())!, "utf8");
  expect(text).toBe(expectedPackage);
  await page.getByRole("button", { name: "Copy AI package" }).click();
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(text);
  const packet = JSON.parse(text);
  expect(packet.request + JSON.stringify(packet.context)).not.toMatch(/Giuseppe|giuseppe/);
  expect(packet.schemaVersion).toBe(2);
  expect(packet.engineVersion).toBe("0.8.0");
  expect(packet.planningPeriod).toEqual({ start: scenario.calendar.start, end: scenario.calendar.end });
  expect(packet.context.spacingRules[0].minimumGap).toBe(2);
  const alias = packet.request.match(/rc-person-[a-f0-9]+/)[0];
  const date = new Date(packet.referenceDate + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  const tomorrow = date.toISOString().slice(0, 10);
  const rule = packet.context.spacingRules[0];
  const response = {
    format: "rostercore.scenario-change-set", schemaVersion: 1, id: "acceptance-reply",
    scenarioId: packet.context.scenarioId, expectedRevision: packet.context.scenarioRevision,
    expectedConfigurationHash: packet.context.configurationHash, allowHardRuleChanges: true,
    operations: [
      { op: "CREATE_AVAILABILITY", value: { id: "tomorrow-leave", selector: { employeeIds: [alias] },
          scope: { start: tomorrow, end: tomorrow }, state: "ABSENT" } },
      { op: "REPLACE_SPACING_RULE", value: { ...rule, minimumGap: 3 }, expectedEntityHash: packet.context.entityHashes.spacingRules[rule.id] },
    ],
  };
  await page.getByText("Paste a JSON answer", { exact: true }).click();
  await page.getByLabel("Complete scenario or scenario change-set JSON").fill(JSON.stringify(response));
  await page.getByRole("button", { name: "Validate and preview configuration" }).click();
  await expect(page.getByText("The file could not be imported. Check the details before trying again.")).toBeVisible();
  await page.getByRole("alert").getByRole("button", { name: "Review data to share" }).click();
  const correction = JSON.parse((await shared.locator("pre").textContent())!);
  expect(correction.correction.rejectedAnswer).toContain("REPLACE_SPACING_RULE");
  expect(correction.correction.diagnostics[0].code).toBe("HARD_RULE_AUTHORIZATION");
  expect(correction.referenceDate).toBe(packet.referenceDate);
  await shared.getByRole("button", { name: "Done" }).click();
  await page.getByLabel("Explicitly authorize changes to calendar, definitions and hard rules").check();
  await page.getByRole("button", { name: "Validate and preview configuration" }).click();
  const review = page.getByRole("dialog", { name: "Review configuration changes" });
  await expect(review).toContainText("Unavailability for Giuseppe");
  await expect(review).toContainText("at least 3 calendar days");
  await review.getByRole("button", { name: "Import and save" }).click();
  await expect(review).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Regenerate future shifts", exact: true }).last()).toBeVisible();
  const saved = await state(request);
  expect(saved.scenario.spacingRules[0].minimumGap).toBe(3);
  expect(saved.scenario.availability.find((entry: { id: string }) => entry.id === "tomorrow-leave").selector.employeeIds).toEqual(["giuseppe"]);
  expect(saved.scenario.history).toEqual(snapshot.scenario.history);
  expect(await page.getByRole("navigation", { name: "Workspace sections" }).count()).toBe(0);

  await tasks.getByRole("button", { name: "Expert management" }).click();
  await page.getByLabel("Configure with AI").selectOption("PROFILE");
  await page.getByLabel("What would you like to change?").fill("Rename the operator profile.");
  const profileDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download AI package" }).click();
  const profilePackage = JSON.parse(await readFile((await (await profileDownload).path())!, "utf8"));
  expect(Object.keys(profilePackage.schemas)).toEqual(["operator-profile"]);
  expect(profilePackage.context).toBeUndefined();
  expect(profilePackage.operatorCapabilities.actions.AI_RULES.targets).toContain("ai.request");
  const updatedProfile = { ...profilePackage.operatorProfile, name: "Attività del negozio" };
  await page.getByText("Paste a JSON answer", { exact: true }).click();
  await page.getByLabel("Complete scenario or scenario change-set JSON").fill(JSON.stringify(updatedProfile));
  await page.getByRole("button", { name: "Validate and preview configuration" }).click();
  await expect(review).toContainText(updatedProfile.name);
  await review.getByRole("button", { name: "Import and save" }).click();
  await expect(review).not.toBeVisible();
  const updated = await state(request);
  expect(updated.operatorProfile.name).toBe(updatedProfile.name);
  expect(updated.scenario).toEqual(saved.scenario);
  expect(updated.archives).toEqual(saved.archives);
});
