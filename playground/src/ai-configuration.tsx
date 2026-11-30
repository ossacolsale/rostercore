import { useMemo, useRef, useState } from "react";
import { type Scenario, type Result, download } from "./model";
import type { Run } from "./api";
import { Icon } from "./icons";
import { Select } from "./editors";
import type { ScheduleArchive } from "./archives";
import { ReviewDialog } from "./review-dialog";
import { useI18n } from "./i18n";
import { notifyError, notifyMessage } from "./notifications";
import { coreAction } from "./api";
import { summarizeChanges } from "./change-summary";
import { workspaceRequest } from "./workspace";
import { aiInstructions, operationalContext, personReferences, redactPackage, resolvePersonReferences, type PackagePurpose } from "./ai-package";
import { actionLabel, GuidePanel, type OperatorAction, type OperatorProfile } from "./operator-profile";
import { calendarToday } from "./work-completion";
import {
  type ChangeSet, type ChangeReview, reviewChange, applyReviewedChange, proposedCalendar,
} from "./change-review";

export type AIScope = {
  start: string;
  end: string;
  employeeIds: string[];
  shiftIds: string[];
  diagnostics: string[];
};

export function AIConfiguration({ s, run, busy, scope, archives = [], importOnly = false, showHeading = true, revision,
  profile, operator, workspaceId = "", onRegenerate }: {
  s?: Scenario;
  run: Run;
  busy: boolean;
  scope?: AIScope;
  archives?: ScheduleArchive[];
  importOnly?: boolean;
  showHeading?: boolean;
  revision?: number;
  profile?: OperatorProfile | null;
  operator?: OperatorAction;
  workspaceId?: string;
  onRegenerate?: () => void;
}) {
  const { t, diagnostic, language } = useI18n();
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [archiveMode, setArchiveMode] = useState("REFERENCE");
  const [completed, setCompleted] = useState(false);
  const [request, setRequest] = useState("");
  const [include, setInclude] = useState(false);
  const [full, setFull] = useState(false);
  const [purpose, setPurpose] = useState<PackagePurpose>("SCENARIO");
  const [packetPreview, setPacketPreview] = useState<string>();
  const [changed, setChanged] = useState(false);
  const packetCache = useRef<{ key: string; payload: string; scenarioRevision?: number; hash?: string }>(undefined);
  const [authorize, setAuthorize] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<Result>();
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState<{
    action: string;
    document: Record<string, unknown>;
    result: Result;
    revision?: number;
    review?: ChangeReview;
  }>();
  const selected = scope ?? (s && { start: s.calendar.start, end: s.calendar.end, employeeIds: [], shiftIds: [], diagnostics: [] });
  const official = s && selected && proposedCalendar(s, archives, selected.start);
  const candidate = useMemo<Record<string, unknown> | undefined>(() => {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {}
  }, [text]);
  const format = candidate?.format;
  const rawRecovery = !format && candidate && "rawArchiveStorage" in candidate &&
    ("rawScenarioStorage" in candidate || "scenario" in candidate);
  const calendarFile = format === "rostercore.schedule-archive";
  const replacement = format === "rostercore.workspace-backup" || format === "rostercore.application-backup" ||
    (calendarFile && archiveMode === "RESTORE_CONTEXT");
  const formatLabel = rawRecovery ? "Browser recovery file" :
    typeof format === "string" ? ({
      "rostercore.scenario": "Configuration file",
      "rostercore.scenario-change-set": "Configuration changes",
      "rostercore.workspace-backup": "Workspace backup",
      "rostercore.application-backup": "Workspace backup",
      "rostercore.operator-profile": "Operator profile",
      "rostercore.setup": "Portable setup",
      "rostercore.schedule-archive": "Saved calendar",
      "rostercore.result": "Earlier calendar result",
    } as Record<string, string>)[format] : undefined;
  const resetImport = () => {
    setAuthorize(false); setArchiveMode("REFERENCE"); setCompleted(false);
    setPending(undefined); setError(undefined); setFailure("");
  };
  const preview = async (proposal = false) => {
    setPending(undefined);
    setWorking(true);
    setError(undefined);
    setFailure("");
    try {
      if (new Blob([text]).size > 8 * 1024 * 1024) throw new Error("Input exceeds 8 MiB");
      if (!candidate || typeof candidate !== "object")
        throw new Error("This file could not be read. Choose a RosterCore export or check the pasted text.");
      if (format === "rostercore.scenario-change-set") {
        if (!s || s.id !== candidate.scenarioId)
          throw new Error("Open the workspace that this change was prepared for, then import the file there.");
        const document = {
          ...resolvePersonReferences(candidate, await personReferences(s, workspaceId || s.id)),
          allowHardRuleChanges: authorize && candidate.allowHardRuleChanges === true,
        } as ChangeSet;
        const review = await reviewChange(s, document, archives,
          proposal && official && selected ? { archiveId: official.id, from: selected.start } : undefined);
        if (review.result.status === "PREVIEW")
          setPending({ action: "change-set", document: review.document, result: review.result, revision, review });
        else setError(review.result);
        return;
      }
      let action: string;
      let document: Record<string, unknown>;
      const at = new Date().toISOString();
      if (format === "rostercore.scenario") {
        if (s && candidate.id !== s.id)
          throw new Error("Create a separate workspace for a different configuration.");
        action = "import-scenario";
        document = {
          candidate, expectedRevision: s?.revision ?? 0,
          mode: s ? "REPLACE_CURRENT" : "NEW_SCENARIO", allowHardRuleChanges: authorize,
        };
      } else if (rawRecovery) {
        if (s) throw new Error("Create an empty workspace to recover data from an older browser.");
        action = "recover-browser";
        try {
          document = {
            scenario: candidate.scenario ?? JSON.parse(String(candidate.rawScenarioStorage)),
            archives: JSON.parse(String(candidate.rawArchiveStorage ?? "[]")),
          };
        } catch {
          throw new Error("The browser data could not be read. Export a recovery copy to keep the original contents.");
        }
      } else if (format === "rostercore.setup" || format === "rostercore.operator-profile" || format === "rostercore.application-backup") {
        action = format === "rostercore.setup" ? "setup" : format === "rostercore.operator-profile" ? "operator-profile" : "application-backup";
        document = action === "operator-profile" && s ?
          resolvePersonReferences(candidate, await personReferences(s, workspaceId || s.id)) : candidate;
      } else if (format === "rostercore.workspace-backup") {
        action = "archives";
        document = { operation: "RESTORE", backup: candidate,
          expectedRevision: s?.revision ?? (candidate.scenario as Scenario | undefined)?.revision, at };
      } else if (calendarFile) {
        action = "archives";
        document = { operation: "IMPORT", archive: candidate, mode: s ? archiveMode : "RESTORE_CONTEXT",
          expectedRevision: s?.revision ?? (candidate.scenario as Scenario | undefined)?.revision, at };
      } else if (format === "rostercore.result") {
        if (!s) throw new Error("Open the original configuration before importing this older calendar.");
        action = "archives";
        document = { operation: "CREATE", id: "schedule-" + crypto.randomUUID(), result: candidate,
          createdAt: at, source: "legacy-result-import", expectedRevision: s.revision, at };
      } else throw new Error("This format is unsupported. Choose a configuration, backup, change file or saved calendar.");
      const result = await run(action, { document: ["archives", "recover-browser"].includes(action) ? { ...document, dryRun: true } : document,
        apply: false, quiet: true });
      if (result?.status === "PREVIEW") {
        setCompleted(false);
        setPending({ action, document, result, revision });
      } else setError(result);
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  const resources = async (type: "COPY" | "DOWNLOAD" | "PREVIEW", correction = false) => {
    setWorking(true);
    try {
      const previous = packetCache.current;
      const key = JSON.stringify([s?.id, s?.revision, profile, selected, language, request, purpose, full, include,
        correction ? [text, failure, error?.diagnostics] : null]);
      let payload = previous?.key === key ? previous.payload : undefined;
      if (!payload) {
        const mode = full ? "full" : purpose === "PROFILE" ? "profile" : purpose === "BOTH"
          ? s ? "both" : "create-both" : s ? "update" : "create";
        const resources = await workspaceRequest<Record<string, unknown>>("/api/ai-resources?mode=" + mode);
        const useContext = s && (purpose !== "PROFILE" || include);
        const contextResult = useContext && await coreAction("context", s, {}, { silent: true });
        if (contextResult && contextResult.status !== "CONTEXT") {
          setError(contextResult);
          return;
        }
        const native = contextResult ? contextResult.context as Record<string, unknown> : undefined;
        const timezone = s?.calendar.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
        const data = {
          request,
          scope: useContext ? selected : undefined,
          context: useContext && native ? operationalContext(s, native) : undefined,
          operatorProfile: purpose !== "SCENARIO" ? profile : undefined,
          correction: correction ? { rejectedAnswer: text, diagnostics: error?.diagnostics ?? [], importError: failure || undefined,
            previouslyExportedRevision: previous?.scenarioRevision, previouslyExportedHash: previous?.hash,
            currentRevision: s?.revision, currentHash: native?.configurationHash } : undefined,
        };
        const shared = s && !include ? redactPackage(data, await personReferences(s, workspaceId || s.id), request) : data;
        const packet = {
          ...resources, format: "rostercore.ai-package", schemaVersion: 2,
          language, purpose, exportedAt: new Date().toISOString(), referenceDate: calendarToday(timezone), timezone,
          planningPeriod: useContext ? { start: s.calendar.start, end: s.calendar.end } : undefined,
          privacy: include ? "FULL_SCENARIO_WITH_CONSENT" : "MINIMIZED",
          instructions: aiInstructions(s, purpose, t, correction),
          ...(shared as typeof data), ...(include && s ? { scenario: s } : {}),
        };
        payload = JSON.stringify(packet, null, 2);
        packetCache.current = { key, payload, scenarioRevision: s?.revision, hash: native?.configurationHash as string | undefined };
      }
      if (type === "COPY") {
        await navigator.clipboard.writeText(payload);
        notifyMessage("AI package copied");
      } else if (type === "DOWNLOAD") download(`${s?.id ?? "new-configuration"}.ai-package.json`, payload);
      else setPacketPreview(payload);
    } catch (e) {
      notifyError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };

  const details = pending?.result.preview as { scenario?: Scenario; archiveCount?: number; historyAssignmentsAfter?: number } | undefined;
  const profileChange = (pending?.result.preview as { operatorProfile?: OperatorProfile | null } | undefined)?.operatorProfile;
  const after = details?.scenario;
  const changes = pending?.review && s ? summarizeChanges(pending.document, s, t) : [];
  const groups = pending?.action === "import-scenario" && after ? ([
    ["employees", "People"], ["shifts", "Shift types"], ["workPatterns", "Work patterns"],
    ["dutyRequirements", "Required coverage"], ["availability", "Absences and leave"],
    ["policies", "Planning policies"], ["constraints", "Staffing rules"], ["spacingRules", "Spacing rules"],
    ["temporalRules", "Rest rules"], ["weekProfiles", "Week profiles"],
    ["allowedShifts", "Permitted shifts"], ["workPatternAssignmentRules", "Automatic work-pattern rules"],
  ] as const).flatMap(([key, label]) => {
    const before = s?.[key] ?? [];
    const items = after[key] ?? [];
    if (JSON.stringify(before) === JSON.stringify(items)) return [];
    const updated = items.filter((item) => JSON.stringify(item) !== JSON.stringify(before.find((entry) => entry.id === item.id)));
    const removed = before.filter((item) => !items.some((entry) => entry.id === item.id));
    return [{
      label: t(label), count: items.length, before: before.length,
      details: [
        ...updated.map((item) => t("Added or updated {name}", { name: "label" in item ? item.label ?? item.id : item.id })),
        ...removed.map((item) => t("Removed {name}", { name: "label" in item ? item.label ?? item.id : item.id })),
      ],
    }];
  }) : [];

  return (
    <section className={importOnly ? "form-surface document-import" : "panel ai-configuration"}>
      {showHeading && <h2>{t(importOnly ? "Import a file" : "Create or update configuration with AI")}</h2>}
      <GuidePanel guide={operator?.guide} />
      {!importOnly && <>
        <p>{t("Prepare a package for your AI assistant, then review the reply here.")}</p>
        {!operator && <Select label={t("Configure with AI")} value={purpose} options={[
          { id: "SCENARIO", label: t("Planning rules") }, { id: "PROFILE", label: t("Operator profile") },
          { id: "BOTH", label: t("Planning rules and operator profile") },
        ]} onChange={(value) => { setPurpose(value as PackagePurpose); setPacketPreview(undefined); }} />}
        <label className="field" data-guide="ai.request">
          <span>{t(s ? "What would you like to change?" : "What do you need to plan?")}</span>
          <textarea rows={3} required value={request} onChange={(e) => { setRequest(e.target.value); setPacketPreview(undefined); }} />
        </label>
        <p className="hint">{t(include ? "The package includes the full scenario and personal data." :
          "The package includes your request and the relevant settings. Known people are shown under stable aliases.")}</p>
        <div className="row" data-guide="ai.export">
          <button className="primary" disabled={busy || working || !request.trim()} onClick={() => resources("COPY")}>{t("Copy AI package")}</button>
          <button disabled={busy || working || !request.trim()} onClick={() => resources("DOWNLOAD")}>{t("Download AI package")}</button>
          <button className="quiet" disabled={busy || working || !request.trim()} onClick={() => resources("PREVIEW")}>{t("Review data to share")}</button>
        </div>
        {packetPreview && <ReviewDialog title={t("Review data to share")} onCancel={() => setPacketPreview(undefined)}
          onConfirm={() => { setPacketPreview(undefined); }} confirmLabel={t("Done")}>
          <pre>{packetPreview}</pre>
        </ReviewDialog>}
        {(!operator || operator.showOptions) && <details>
          <summary>{t("AI package options")}</summary>
          <label><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />{t("Include all guides, schemas and examples")}</label>
          {s && <label><input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} />{t("Include the full current scenario and personal data")}</label>}
          {!operator && <button onClick={async () => {
            try {
              const { references } = await workspaceRequest<{ references: Record<string, string> }>("/api/ai-resources?mode=references");
              await navigator.clipboard.writeText(JSON.stringify(references, null, 2));
              notifyMessage("Repository references copied");
            } catch (error) {
              notifyError((error as Error).message);
            }
          }}>{t("Copy repository links and version")}</button>}
        </details>}
      </>}
      <div className={importOnly ? "import-fields" : "form-group import-fields"} data-guide="ai.reply">
        {!importOnly && <h3>{t("Review the AI reply")}</h3>}
        <label className="field file-field">
          <span>{t(importOnly ? "Choose a RosterCore file" : "Choose a configuration file")}</span>
          <input type="file" accept="application/json,.json" onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            resetImport();
            setFilename(file.name);
            if (file.size > 8 * 1024 * 1024) {
              setText("");
              setFailure("Input exceeds 8 MiB");
              return;
            }
            try { setText(await file.text()); }
            catch { setText(""); setFailure("This file could not be read. Choose a RosterCore export or check the pasted text."); }
          }} />
        </label>
        {filename && <p className="selected-file"><Icon name="check" />{filename}{formatLabel && <> · {t(formatLabel)}</>}</p>}
        <details>
          <summary>{t(importOnly ? "Paste file contents" : "Paste a JSON answer")}</summary>
          <label className="field">
            <span>{t(importOnly ? "File contents" : s ? "Complete scenario or scenario change-set JSON" : "Complete scenario JSON")}</span>
            <textarea rows={6} value={text} onChange={(e) => { setFilename(""); setText(e.target.value); resetImport(); }} />
          </label>
        </details>
        {s && (format === "rostercore.scenario" || (format === "rostercore.scenario-change-set" && candidate?.allowHardRuleChanges === true)) &&
          <label><input type="checkbox" checked={authorize} onChange={(e) => { setAuthorize(e.target.checked); setPending(undefined); }} />
            {t("Explicitly authorize changes to calendar, definitions and hard rules")}
          </label>}
        {s && calendarFile && <Select label={t("What do you want to recover?")} value={archiveMode}
          options={[
            { id: "REFERENCE", label: t("Keep as a reference calendar") },
            { id: "PUBLISH", label: t("Continue a published plan") },
            { id: "COMPLETE", label: t("Resume from work already completed") },
            { id: "RESTORE_CONTEXT", label: t("Recover the original configuration") },
          ]} onChange={(value) => { setArchiveMode(value); setPending(undefined); setError(undefined); }} />}
        <button className="primary" disabled={busy || working || !text.trim()} onClick={() => preview()}>
          {t(importOnly ? "Review import" : "Validate and preview configuration")}
        </button>
      </div>
      {changed && onRegenerate && <button onClick={onRegenerate}>{t("Regenerate future shifts")}</button>}
      {(error || failure) && <div role="alert" className="notice">
        <p>{failure ? t(failure) : t("The file could not be imported. Check the details before trying again.")}</p>
        <details>
          <summary>{t("Technical details")}</summary>
          {failure && <p>{failure}</p>}
          {error?.diagnostics.map((entry, i) => <p key={i}>
            <code>{entry.code} {entry.path}</code><br />
            {diagnostic(entry)}{diagnostic(entry) !== entry.message && <><br />{entry.message}</>}
          </p>)}
        </details>
        {!importOnly && <div className="row">
          <button disabled={working} onClick={() => resources("PREVIEW", true)}>{t("Review data to share")}</button>
          <button disabled={working} onClick={() => resources("COPY", true)}>{t("Copy diagnostics and AI context")}</button>
        </div>}
        {official && error?.diagnostics.some((entry) => ["PROTECTED_ASSIGNMENT", "CLOSURE_PROTECTED_CONFLICT"].includes(entry.code)) &&
          <button disabled={working} onClick={() => preview(true)}>{t("Preview as a revision proposal")}</button>}
      </div>}
      {pending && <ReviewDialog title={t(pending.action === "archives" || pending.action === "recover-browser" ?
        "Review import" : "Review configuration changes")} onCancel={() => setPending(undefined)}
        confirmLabel={t(replacement ? "Restore workspace" : "Import and save")}
        disabled={busy || (pending.revision !== undefined && pending.revision !== revision) ||
          (pending.document.mode === "COMPLETE" && !completed)}
        onConfirm={async () => {
          const result = pending.review && s
            ? await applyReviewedChange(pending.review, s, (action, extra) => run(action, { ...extra, importFlow: !operator }))
            : await run(pending.action, {
                document: ["archives", "recover-browser"].includes(pending.action) ? { ...pending.document, dryRun: false } : pending.document,
                apply: true, quiet: true, importFlow: pending.action !== "operator-profile",
              });
          if (result && ["IMPORTED", "RESTORED", "ARCHIVED"].includes(result.status)) {
            if (pending.review) setChanged(true);
            resetImport();
            setText("");
            setFilename("");
          } else if (result) {
            setPending(undefined);
            setError(result);
          }
        }}>
        {formatLabel && filename && <p className="hint">{filename} · {t(formatLabel)}</p>}
        {s && replacement && <p className="warning">{t("This replaces the current workspace data. Save a backup first if you want to keep a copy.")}</p>}
        {profileChange && <><p><strong>{profileChange.name}</strong></p>
          <ul>{profileChange.actions.map((item) => <li key={item.id}>{item.label ?? t(actionLabel(item.id))}</li>)}</ul></>}
        {(pending.action === "archives" || pending.action === "recover-browser") && details && <>
          {after && <p><strong>{after.label}</strong></p>}
          <p>{t("Calendars after import: {count}", { count: details.archiveCount ?? 0 })}</p>
          <p>{t("Confirmed assignments after import: {count}", { count: details.historyAssignmentsAfter ?? 0 })}</p>
        </>}
        {pending.document.mode === "COMPLETE" && <label>
          <input type="checkbox" checked={completed} onChange={(e) => setCompleted(e.target.checked)} />
          {t("I confirm these shifts were actually worked")}
        </label>}
        {["import-scenario", "setup"].includes(pending.action) && after && <>
          <p><strong>{after.label}</strong></p>
          <p>{t("Planning period {start} to {end}", { start: after.calendar.start, end: after.calendar.end })}</p>
          <dl className="config-summary">
            {groups.map((group) => <div key={group.label}>
              <dt>{group.label}</dt><dd>{s ? `${group.before} → ${group.count}` : group.count}</dd>
            </div>)}
          </dl>
          {groups.length > 0 && <details>
            <summary>{t("Review changed items")}</summary>
            <ul className="change-summary">{groups.flatMap((group) => group.details).map((line, i) => <li key={i}>{line}</li>)}</ul>
          </details>}
        </>}
        {changes.length > 0 && <ul className="change-summary">{changes.map((line, i) => <li key={i}>{line}</li>)}</ul>}
        {pending.review?.proposal && <p className="notice">{t("This creates a future revision proposal. The original publication remains official until its replacement is explicitly published.")}</p>}
        {(pending.result.preview as { historyRebuildRequired?: boolean })?.historyRebuildRequired &&
          <p className="warning">{t("These fairness changes require an explicit historical snapshot rebuild from original dated context before generation. Actual assignments remain preserved.")}</p>}
        <details><summary>{t("Technical preview")}</summary><pre>{JSON.stringify(pending.document, null, 2)}</pre></details>
      </ReviewDialog>}
    </section>
  );
}
