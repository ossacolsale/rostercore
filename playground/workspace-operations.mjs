import { randomUUID } from "node:crypto";
import { searchModes, searchSettings } from "./search-resources.mjs";

const generation = new Set(["solve", "regenerate", "improve"]);
const archiveReads = new Set(["OPEN", "VIEW", "CSV", "BACKUP"]);
const acceptedGeneration = new Set(["OPTIMAL", "FEASIBLE"]);
const actions = new Set([
  ...generation, "archives", "change-set", "import-scenario", "validate", "verify",
  "verify-quality", "context", "recover-browser", "plan-period", "operator-profile", "setup", "application-backup",
]);
export const startsGeneration = (body) => generation.has(body.action) ||
  (body.action === "change-set" && body.regeneration) ||
  (body.action === "plan-period" && body.apply === true) ||
  (body.action === "archives" && ["ADJUST", "RECONCILE", "RECTIFY"].includes(body.document?.operation));

const todayIn = (zone) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone,
    year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts();
  return ["year", "month", "day"].map((part) => parts.find((p) => p.type === part).value).join("-");
};

function nextDay(value) {
  const date = new Date(value + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function completedDay(through, scenario, rows, now) {
  const zone = scenario.calendar.timezone;
  const today = todayIn(zone);
  if (!through || through >= today) return false;
  if (nextDay(through) !== today) return true;
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
  return !rows.some((row) => row?.date === through &&
    row.intervals?.some((interval) => interval.endDayOffset === 1 && interval.end > clock));
}

function envelope(document, format, fields) {
  if (!document || document.format !== format || document.schemaVersion !== 1 ||
      Object.keys(document).some((key) => !["format", "schemaVersion", ...fields].includes(key)) ||
      fields.some((key) => !Object.hasOwn(document, key)))
    throw new Error("This RosterCore document has an incompatible format.");
}

export async function checkOperatorProfile(run, profile, scenario) {
  if (profile === null) return undefined;
  const checked = await run({ action: "validate-profile", document: profile });
  if (checked.status !== "VALID") return checked;
  const actions = profile.actions.map((action) => action.id);
  if (new Set(actions).size !== actions.length || !actions.includes(profile.initialAction))
    return { status: "VALIDATION_ERROR", diagnostics: [{ code: "OPERATOR_ACTION_REFERENCE", path: "/initialAction",
      message: "Choose an initial action from the profile's enabled actions and list each action once." }] };
  const defaults = profile.actions.find((action) => action.id === "PRINT")?.defaults;
  if (!scenario) return;
  for (const [setting, collection] of [["employeeIds", "employees"], ["shiftIds", "shifts"]]) {
    const ids = new Set(scenario?.[collection]?.map(({ id }) => id));
    if (defaults?.[setting]?.some((id) => !ids.has(id)))
      return { status: "VALIDATION_ERROR", diagnostics: [{ code: "OPERATOR_PRINT_REFERENCE", path: "/actions/PRINT/defaults/" + setting,
        message: "The print preset references a person or shift missing from the configuration." }] };
  }
}

export async function workspaceOperation(run, snapshot, body) {
  const { action, document, proposal, searchMode } = body;
  if (!actions.has(action)) throw new Error("Unsupported workspace action");
  const next = { ...snapshot };
  const finish = (result) => ({ result, next });
  const discard = (result) => ({ result, next: snapshot });
  const archive = (doc, scenario = next.scenario, archives = next.archives) =>
    run({ action: "archives", scenario, document: { ...doc, archives } });

  if (action === "operator-profile" || action === "setup" || action === "application-backup") {
    const applying = body.apply === true;
    if (action === "operator-profile" && !snapshot.scenario)
      throw new Error("Create or import a configuration first.");
    if (action === "setup") {
      envelope(document, "rostercore.setup", ["scenario", "operatorProfile"]);
      if (snapshot.scenario || snapshot.archives.length || snapshot.revision !== 0)
        throw new Error("Initialize the setup in a new empty workspace.");
      if (!document.scenario || !document.operatorProfile)
        throw new Error("The setup must contain a scenario and an operator profile.");
      if (document.scenario.history?.assignments?.length || document.scenario.history?.through ||
          document.scenario.publishedAssignments?.length)
        throw new Error("Use a workspace backup to transfer actual work and published calendars.");
    }
    if (action === "application-backup") {
      envelope(document, "rostercore.application-backup", ["backup", "operatorProfile", "searchMode"]);
      if (document.backup?.format !== "rostercore.workspace-backup" ||
          (document.searchMode !== null && !searchModes.includes(document.searchMode)))
        throw new Error("This backup is incompatible.");
    }
    const profile = action === "operator-profile" ? document : document.operatorProfile;
    const invalid = await checkOperatorProfile(run, profile, action === "application-backup"
      ? undefined : action === "setup" ? document.scenario : snapshot.scenario);
    if (invalid) return discard(invalid);
    if (action === "application-backup") {
      const restored = await workspaceOperation(run, snapshot, { action: "archives", document: {
        operation: "RESTORE", backup: document.backup, dryRun: !applying, at: new Date().toISOString(),
        expectedRevision: snapshot.scenario?.revision ?? document.backup?.scenario?.revision,
      } });
      const result = { ...restored.result, preview: { ...restored.result.preview, operatorProfile: profile } };
      return restored.next === snapshot ? discard(result) :
        { result, next: { ...restored.next, operatorProfile: profile, searchMode: document.searchMode } };
    }
    if (action === "setup") {
      const checked = await run({ action: "import-scenario", scenario: null, apply: applying, document: {
        candidate: document.scenario, mode: "NEW_SCENARIO", expectedRevision: 0, allowHardRuleChanges: false,
      } });
      if (!applying || !checked.scenario)
        return discard({ ...checked, preview: { ...checked.preview, operatorProfile: profile } });
      next.scenario = checked.scenario;
    }
    const result = { status: "IMPORTED", diagnostics: [], preview: { operatorProfile: profile } };
    if (!applying) return discard({ ...result, status: "PREVIEW" });
    next.operatorProfile = profile;
    return finish(result);
  }

  if (action === "recover-browser") {
    if (snapshot.scenario) throw new Error("Recover browser data into an empty workspace.");
    if (!document?.scenario || !Array.isArray(document.archives))
      throw new Error("No valid browser workspace was found.");
    const checked = await archive({ operation: "BACKUP", dryRun: true, createdAt: new Date().toISOString() },
      document.scenario, document.archives);
    if (checked.status !== "EXPORTED") return discard(checked);
    return workspaceOperation(run, snapshot, {
      action: "archives", document: { operation: "RESTORE", dryRun: document.dryRun,
        backup: checked.document, expectedRevision: document.scenario.revision },
    });
  }

  if (action === "archives") {
    const scenario = snapshot.scenario ?? (
      document?.operation === "RESTORE" ? document.backup?.scenario :
      document?.operation === "IMPORT" && document.mode === "RESTORE_CONTEXT" ? document.archive?.scenario : null
    );
    if (!scenario) throw new Error("Create or import a configuration first.");
    const completed = ["COMPLETE", "RECONCILE", "RECTIFY"].includes(document.operation) ||
      (document.operation === "IMPORT" && document.mode === "COMPLETE");
    const through = document.through ?? document.archive?.completedThrough;
    const source = document.archive ?? snapshot.archives.find((entry) => entry.id === document.id);
    const now = new Date();
    if (completed && !completedDay(through, scenario, source?.result?.assignments ?? [], now))
      throw new Error("Choose a finished day. Ongoing or future work cannot be confirmed.");
    if (completed && source?.period.start > scenario.calendar.start &&
        snapshot.archives.some((entry) => entry.scenarioId === scenario.id && entry.state !== "SUPERSEDED" &&
          entry.period.start < source.period.start && entry.period.end >= scenario.calendar.start))
      throw new Error("Confirm the earlier unrecorded days before confirming this calendar.");
    if (document.operation === "ADJUST" && document.changes?.some((row) => row.date < todayIn(scenario.calendar.timezone)))
      throw new Error("Record actual work to change an assignment on a past day.");
    const search = document.operation === "ADJUST" ? searchSettings(scenario.search, searchMode ?? snapshot.searchMode).search : undefined;
    const result = await archive(search || ["RECONCILE", "RECTIFY"].includes(document.operation)
      ? { ...document, at: now.toISOString() } : document,
      search ? { ...scenario, search } : scenario);
    if (completed && result.preview?.actual &&
        !completedDay(through, scenario, result.preview.actual.changes.map((change) => change.after), now))
      throw new Error("Choose a finished day. Ongoing or future work cannot be confirmed.");
    if (document.operation === "BACKUP" && result.status === "EXPORTED" &&
        (snapshot.operatorProfile || snapshot.searchMode))
      result.document = { format: "rostercore.application-backup", schemaVersion: 1,
        backup: result.document, operatorProfile: snapshot.operatorProfile ?? null,
        searchMode: snapshot.searchMode ?? null };
    if (archiveReads.has(document.operation) || document.dryRun || !result.archives)
      return discard(result);
    next.scenario = result.scenario ?? scenario;
    next.archives = result.archives;
    if (document.operation === "RESTORE") next.activeArchiveId = null;
    if (document.operation === "IMPORT") next.activeArchiveId = result.archive?.id ?? null;
    if (["CREATE", "ADJUST"].includes(document.operation) && result.archive) next.activeArchiveId = result.archive.id;
    if (document.operation === "ADJUST" && searchMode) next.searchMode = searchMode;
    if (document.operation === "PUBLISH" && result.archive) next.activeArchiveId = result.archive.id;
    return finish(result);
  }

  if (!next.scenario && action !== "import-scenario")
    throw new Error("Create or import a configuration first.");

  if (action === "import-scenario" && snapshot.scenario && document?.mode === "NEW_SCENARIO")
    throw new Error("Create a separate workspace for a different configuration.");

  if (action === "plan-period") {
    const { scenario } = snapshot;
    const { start, end, mode, id, archiveId } = document ?? {};
    if (!["EXTEND", "NEW", "CURRENT", "REGENERATE"].includes(mode) ||
        typeof id !== "string" || !/^period-[a-f\d-]{36}$/.test(id) ||
        ![start, end].every((date) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) ||
        start > end || !searchModes.includes(searchMode))
      throw new Error("Choose a valid planning period and search mode.");
    const current = scenario.calendar;
    const appendFrom = nextDay(current.end);
    const extending = mode === "EXTEND";
    const selected = snapshot.archives.find((a) =>
      a.id === (archiveId ?? snapshot.activeArchiveId) && a.scenarioId === scenario.id && a.state !== "SUPERSEDED");
    const restoreRange = mode === "CURRENT" || mode === "REGENERATE";
    if (extending && (start > appendFrom || start < current.start || end <= current.end))
      throw new Error("Choose adjoining dates to extend planning without leaving a gap.");
    if (restoreRange && (start < current.start || end > current.end || (!selected && mode === "REGENERATE")))
      throw new Error("Choose dates covered by the saved planning horizon.");
    if (mode === "CURRENT" && (start !== current.start || end !== current.end))
      throw new Error("Select the whole current planning period to recalculate it.");
    if (mode === "NEW" && snapshot.archives.some((a) =>
        a.scenarioId === scenario.id && a.state !== "SUPERSEDED" &&
        a.period.start <= current.end && a.period.end >= current.start &&
        (start > (a.period.start > current.start ? a.period.start : current.start) ||
         end < (a.period.end < current.end ? a.period.end : current.end))))
      throw new Error("Keep the earlier unconfirmed days in the planning horizon or confirm actual work first.");

    const first = extending || restoreRange ? current.start : start;
    const last = restoreRange ? current.end : end;
    if (scenario.publishedAssignments.some((a) =>
      a.date >= current.start && (a.date < first || a.date > last)))
      throw new Error("This period would leave official shifts outside the planning horizon.");

    let prepared = scenario;
    if (first !== current.start || last !== current.end) {
      const change = { format: "rostercore.scenario-change-set", schemaVersion: 1, id,
        scenarioId: scenario.id, expectedRevision: scenario.revision,
        allowHardRuleChanges: true, operations: [{ op: "SET_CALENDAR", value: { ...current, start: first, end: last } }] };
      const reviewed = await run({ action: "change-set", scenario, document: change, apply: body.apply === true });
      prepared = body.apply === true ? reviewed.scenario : reviewed.preview?.scenario;
      if (!prepared) return discard(reviewed);
    }
    const settings = searchSettings(scenario.search, searchMode);
    if (body.apply !== true) {
      const inspection = await run({ action: "inspect", scenario: prepared });
      if (inspection.status !== "INSPECTED") return discard(inspection);
      return discard({ status: "PREVIEW", diagnostics: [], preview: {
        period: { start: first, end: last }, calculation: { start, end },
        excludedDates: inspection.calendarDays.filter((d) => d.date >= start && d.date <= end && d.excluded).map((d) => d.date),
        officialAssignments: scenario.publishedAssignments.filter((a) => a.date >= first && a.date <= last).length,
        officialProposal: Boolean(selected && scenario.archiveState &&
          (scenario.archiveState.publishedIds.includes(selected.id) ||
            scenario.archiveState.publishedIds.includes(selected.supersedesId))),
        ...settings,
      } });
    }
    const staged = { ...snapshot, scenario: prepared };
    if (selected && selected.period.end >= prepared.calendar.start && (restoreRange || extending)) {
      const adjusted = await workspaceOperation(run, staged, { action: "archives", searchMode, document: {
        operation: "ADJUST", id: selected.id, archiveRevision: selected.revision, newId: "schedule-" + randomUUID(),
        expectedRevision: prepared.revision, from: start, through: end, changes: [], repair: true, dryRun: false,
      } });
      return adjusted.next === staged ? discard(adjusted.result) : {
        next: adjusted.next, result: adjusted.result.archive.result,
      };
    }
    const generated = await workspaceOperation(run, staged, { action: "solve", searchMode });
    return generated.next === staged ? discard(generated.result) : generated;
  }

  if (proposal) {
    if (!generation.has(action) && !(action === "change-set" && body.apply === true))
      throw new Error("A revision proposal requires a confirmed change or generation.");
    const revised = await archive({
      operation: "REVISE", id: proposal.archiveId, from: proposal.from,
      expectedRevision: snapshot.scenario.revision, dryRun: false,
    });
    if (!revised.scenario) return discard(revised);
    next.scenario = revised.scenario;
    next.archives = revised.archives;
  }

  const contextArchive = ["verify", "verify-quality"].includes(action)
    ? snapshot.archives.find((item) => item.id === body.archiveId)
    : undefined;
  if (["verify", "verify-quality"].includes(action) && !contextArchive)
    throw new Error("Choose a saved calendar to verify.");

  let nativeDocument = contextArchive?.result ?? document;
  if (action === "regenerate") {
    const previous = snapshot.archives.find((archive) => archive.id === document?.previousArchiveId);
    if (!previous || previous.scenarioId !== next.scenario.id)
      throw new Error("Choose a saved calendar for this configuration to regenerate.");
    nativeDocument = { from: document.from, stabilityPriority: document.stabilityPriority,
      previousScenario: previous.scenario, previousScenarioEncoding: previous.scenarioEncoding,
      previousResult: previous.result };
  }
  const effectiveMode = searchMode ?? snapshot.searchMode;
  const configuredScenario = next.scenario;
  const settings = generation.has(action) ? searchSettings(configuredScenario.search, effectiveMode) : undefined;
  const execution = settings ? { ...configuredScenario, search: settings.search } : configuredScenario;
  const result = await run({
    action,
    scenario: contextArchive?.scenario ?? execution,
    scenarioEncoding: contextArchive?.scenarioEncoding,
    document: nativeDocument,
    apply: body.apply,
  });
  if (generation.has(action)) {
    if (!result.assignments || !acceptedGeneration.has(result.status)) return discard(result);
    const solvedScenario = result.scenario ?? execution;
    next.scenario = result.scenario ? { ...solvedScenario, search: configuredScenario.search } : configuredScenario;
    next.searchMode = effectiveMode ?? null;
    const saved = await archive({
      operation: "CREATE", id: "schedule-" + randomUUID(),
      result, createdAt: new Date().toISOString(), source: "rostercore",
      expectedRevision: next.scenario.revision, dryRun: false,
    }, solvedScenario);
    if (saved.status !== "ARCHIVED") return discard(saved);
    next.archives = saved.archives;
    next.activeArchiveId = saved.archive.id;
    return finish(settings.fallback ? { ...result, diagnostics: [...result.diagnostics,
      { code: "SEARCH_RESOURCE_FALLBACK", path: "/search/workers", message: "CPU detection failed. The calculation used one worker." }] } : result);
  }
  if (!["change-set", "import-scenario"].includes(action) || !result.scenario)
    return discard(result);
  next.scenario = result.scenario;
  if (snapshot.scenario?.id !== next.scenario.id) next.activeArchiveId = null;
  if (action === "change-set" && body.regeneration) {
    const generated = await workspaceOperation(run, next, {
      action: "regenerate", document: body.regeneration,
    });
    return generated.next === next
      ? finish({ ...result, generationFailure: generated.result })
      : generated;
  }
  return finish(result);
}
