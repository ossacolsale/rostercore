import { ExportDialog } from "./calendar-export-dialog";
import { calendarToday, shiftDate } from "./work-completion";
import { useState } from "react";
import { type Scenario, type Result, download } from "./model";
import { useI18n } from "./i18n";
import { ReviewDialog } from "./review-dialog";
import { notifyError } from "./notifications";
import { Text } from "./editors";
export type ScheduleArchive = {
  format: "rostercore.schedule-archive";
  schemaVersion: 1;
  id: string;
  revision: number;
  scenarioId: string;
  scenarioRevision: number;
  configurationHash: string;
  state: "DRAFT" | "PUBLISHED" | "COMPLETED" | "SUPERSEDED";
  period: { start: string; end: string };
  scenarioEncoding: string;
  events: { state: string; at: string; completedThrough?: string }[];
  publishedLocks: import("./model").Assignment[];
  scenario: Scenario;
  result: Result;
  createdAt: string;
  completedThrough?: string;
  supersedesId?: string;
  integrityHash: string;
};
export type ArchiveRequest = Record<string, unknown> & { operation: string };
export function textDownload(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ScheduleLibrary({
  s,
  archives,
  activeId,
  run,
  onCompare,
  calendarOnly = false,
  comparisonScenarioId,
}: {
  comparisonScenarioId?: string;
  s: Scenario;
  archives: ScheduleArchive[];
  activeId?: string;
  run: (
    action: string,
    extra?: Record<string, unknown>,
  ) => Promise<Result | undefined>;
  onCompare: (result: Result) => void;
  calendarOnly?: boolean;
}) {
  const { t } = useI18n();
  const [pending, setPending] = useState<{
      request: ArchiveRequest;
      preview: Record<string, unknown>;
    }>();
  const request = (data: ArchiveRequest, dryRun: boolean) => ({
    ...data,
    dryRun,
    expectedRevision: s.revision,
    at: new Date().toISOString(),
  });
  const review = async (data: ArchiveRequest) => {
    const incomingArchive = data.archive as ScheduleArchive | undefined;
    const through =
      data.operation === "COMPLETE"
        ? String(data.through)
        : data.mode === "COMPLETE"
          ? incomingArchive?.completedThrough
          : undefined;
    if (
      (data.operation === "COMPLETE" || data.mode === "COMPLETE") &&
      (!through || through > calendarToday(s.calendar.timezone))
    ) {
      notifyError(
        "Future work cannot be confirmed as completed. Choose a date on or before today.",
      );
      return;
    }
    const document = request(data, true);
    const r = await run("archives", { document });
    if (r?.status === "PREVIEW")
      setPending({
        request: document,
        preview: r.preview as Record<string, unknown>,
      });
  };
  const read = async (data: ArchiveRequest) =>
    await run("archives", { document: request(data, false) });
  const backup = async (history = false) => {
    const r = await read({
      operation: "BACKUP",
      createdAt: new Date().toISOString(),
    });
    if (r?.document)
      download(
        `${s.id}.${history ? "history-context" : "workspace"}.json`,
        r.document,
      );
  };
  return (
    <section className="panel schedule-library">
      <div className="section-head">
        <h2>{t("Saved calendars")}</h2>
        {!calendarOnly && <button onClick={() => backup()}>{t("Export complete workspace backup")}</button>}
      </div>
      {!calendarOnly && s.history.assignments.length > 0 && <details>
        <summary>{t("Confirmed work and history")}</summary>
        <div className="row">
          <button onClick={() => backup(true)}>{t("Export consolidated history with context")}</button>
          <button onClick={() => review({ operation: "REBUILD_HISTORY", useCurrentCategoryMembership: true })}>
            {t("Rebuild historical quotas from completed calendars")}
          </button>
        </div>
      </details>}
      {!archives.length && (
        <p className="hint">
          {t(
            "Generated calendars are saved here automatically after independent verification. Export a workspace backup for a portable copy.",
          )}
        </p>
      )}
      <div className="archive-list">
        {[...archives].reverse().map((a) => (
          <ArchiveCard
            key={a.id}
            a={a}
            calendarOnly={calendarOnly}
            s={s}
            active={a.id === activeId}
            onReview={review}
            onRead={read}
            canCompare={comparisonScenarioId === a.scenarioId}
            onCompare={() => onCompare(a.result)}
          />
        ))}
      </div>
      {pending && (
        <ReviewDialog
          title={t("Confirm calendar operation")}
          onCancel={() => setPending(undefined)}
          onConfirm={async () => {
            const r = await run("archives", {
              document: { ...pending.request, dryRun: false },
            });
            if (
              r &&
              !["VALIDATION_ERROR", "MODEL_INVALID"].includes(r.status)
            ) {
              setPending(undefined);
            }
          }}
        >
          <p>
            {t("Operation")}: {t(String(pending.preview.operation))}
          </p>
          <p>
            {t("Revision")}: {String(pending.preview.beforeRevision)} →{" "}
            {String(pending.preview.afterRevision)}
          </p>
          <p>
            {t("History assignments")}:{" "}
            {String(pending.preview.historyAssignmentsBefore)} →{" "}
            {String(pending.preview.historyAssignmentsAfter)}
          </p>
          <p>
            {t("Protected future assignments")}:{" "}
            {String(pending.preview.publishedLocksBefore)} →{" "}
            {String(pending.preview.publishedLocksAfter)}
          </p>
          {Array.isArray(pending.preview.overlappingCalendars) &&
            pending.preview.overlappingCalendars.length > 0 && (
              <p className="warning">
                {t("Overlapping calendars detected: {count}", {
                  count: pending.preview.overlappingCalendars.length,
                })}
              </p>
            )}
          <p className="hint">
            {t(
              "Original calendars remain available. Conflicting official assignments and actual history cannot be overwritten silently.",
            )}
          </p>
          {pending.preview.operation === "REBUILD_HISTORY" && (
            <p className="warning">
              {t(
                "Recalculate quotas using the current fairness categories and the original workforce, hours and availability in completed archives. Actual assignments remain unchanged. Missing historical context stops the operation.",
              )}
            </p>
          )}
          {pending.preview.operation === "COMPLETE" && (
            <p className="warning">
              {t(
                "Confirm only shifts that were actually worked. Publication alone does not confirm completed work.",
              )}
            </p>
          )}
          <details className="advanced-only">
            <summary>{t("Technical preview")}</summary>
            <pre>
              {JSON.stringify(
                {
                  ...pending.preview,
                  archives: undefined,
                  scenario: undefined,
                },
                null,
                2,
              )}
            </pre>
          </details>
        </ReviewDialog>
      )}
    </section>
  );
}
function ArchiveCard({
  a,
  s,
  active,
  onReview,
  onRead,
  onCompare,
  canCompare,
  calendarOnly,
}: {
  a: ScheduleArchive;
  s: Scenario;
  active: boolean;
  onReview: (request: ArchiveRequest) => Promise<void>;
  onRead: (request: ArchiveRequest) => Promise<Result | undefined>;
  onCompare: () => void;
  canCompare: boolean;
  calendarOnly: boolean;
}) {
  const { t, locale } = useI18n();
  const yesterday = shiftDate(calendarToday(s.calendar.timezone), -1);
  const [exporting, setExporting] = useState(false),
    [actualConfirmed, setActualConfirmed] = useState(false);
  const [through, setThrough] = useState(
      a.completedThrough ??
        (yesterday < a.period.end
          ? yesterday
          : a.period.end),
    ),
    [from, setFrom] = useState(
      s.calendar.start > a.period.start ? s.calendar.start : a.period.start,
    );
  return (
    <article className={`item-card ${active ? "selected-archive" : ""}`}>
      <div className="archive-card-heading">
        <div><h3>{a.scenario.label}</h3>
          <p>{a.period.start} – {a.period.end} · {new Date(a.createdAt).toLocaleDateString(locale)}</p>
          {a.completedThrough && <p>{t("Completed through {date}", { date: a.completedThrough })}</p>}
        </div>
        <span className={`status-tag ${a.state.toLowerCase()}`}>{t(a.state)}</span>
      </div>
      <div className="row">
        <button onClick={() => onRead({ operation: "OPEN", id: a.id })}>
          {t("Open calendar")}
        </button>
        {!calendarOnly && <><button onClick={() => setExporting(true)}>
          {t("Export calendar")}
        </button>
        <button
          disabled={!canCompare}
          title={
            !canCompare
              ? t(
                  "Generate or open a calendar from this scenario before comparing.",
                )
              : undefined
          }
          onClick={onCompare}
        >
          {t("Compare with current calendar")}
        </button></>}
      </div>
      {!calendarOnly && a.scenarioId === s.id && a.state !== "SUPERSEDED" && (
        <details>
          <summary>{t("Publication, completed work and revisions")}</summary>
          <div className="row">
            <button
              onClick={() => onReview({ operation: "PUBLISH", id: a.id })}
            >
              {t("Publish this calendar")}
            </button>
            <Text
              label={t("Actually worked through")}
              type="date"
              value={through}
              onChange={setThrough}
            />
            <label>
              <input
                type="checkbox"
                checked={actualConfirmed}
                onChange={(e) => setActualConfirmed(e.target.checked)}
              />
              {t("I confirm these shifts were actually worked")}
            </label>
            <button
              disabled={!actualConfirmed || through < a.period.start || through > yesterday}
              onClick={() =>
                onReview({ operation: "COMPLETE", id: a.id, through })
              }
            >
              {t("Confirm completed work")}
            </button>
          </div>
          {(a.state === "PUBLISHED" || a.state === "COMPLETED") && (
            <div className="row">
              <Text
                label={t("Proposal effective from")}
                type="date"
                value={from}
                onChange={setFrom}
              />
              <button
                disabled={from > a.period.end}
                onClick={() =>
                  onReview({ operation: "REVISE", id: a.id, from })
                }
              >
                {t("Create a revision proposal")}
              </button>
            </div>
          )}
        </details>
      )}
      {exporting && (
        <ExportDialog archive={a} onClose={() => setExporting(false)} />
      )}
      <details className="advanced-only">
        <summary>{t("Stable references and provenance")}</summary>
        <p>
          {a.id} · {t("Revision")}: {a.revision}
        </p>
        <code>{a.configurationHash}</code>
      </details>
    </article>
  );
}
