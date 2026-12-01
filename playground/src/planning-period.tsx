import { useState } from "react";
import type { Run } from "./api";
import type { ScheduleArchive } from "./archives";
import { AssignmentEditor } from "./assignment-editor";
import { useI18n } from "./i18n";
import type { Scenario } from "./model";
import { GuidePanel, type OperatorAction, type SearchMode } from "./operator-profile";
import { Modal } from "./review-dialog";
import { notifyResult } from "./notifications";
import { calendarToday, shiftDate } from "./work-completion";

function monthEnd(value: string) {
  const date = new Date(value + "T12:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

type PeriodPreview = {
  period: { start: string; end: string };
  calculation: { start: string; end: string };
  excludedDates: string[];
  officialAssignments: number;
  officialProposal?: boolean;
  fallback: boolean;
};

export function PlanningPeriod({ scenario, archive, archives, run, preference, workspaceRevision, operator, onClose }: {
  scenario: Scenario;
  archive?: ScheduleArchive;
  archives: ScheduleArchive[];
  run: Run;
  preference?: SearchMode | null;
  workspaceRevision: number;
  operator?: OperatorAction;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const current = scenario.calendar;
  const recent = archive?.scenarioId === scenario.id && archive.state !== "SUPERSEDED" ? archive : undefined;
  const next = recent && recent.period.end < current.start ? current.start : shiftDate(current.end, 1);
  const initial = recent && operator?.id !== "REGENERATE" ? next : current.start;
  const inputEnd = (start: string) => operator?.defaults?.days ? shiftDate(start, operator.defaults.days - 1) : monthEnd(start);
  const [start, setStart] = useState(initial);
  const [end, setEnd] = useState(initial === next ? inputEnd(next) : current.end);
  const [keepEarlier, setKeepEarlier] = useState<boolean>();
  const [searchMode, setSearchMode] = useState<SearchMode>(preference ?? "AUTO");
  const [review, setReview] = useState<{ period: PeriodPreview; revision: number }>();
  const [working, setWorking] = useState(false);
  const [considered, setConsidered] = useState<string>();
  const [showActual, setShowActual] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const [requestId] = useState(() => "period-" + crypto.randomUUID());
  const yesterday = shiftDate(calendarToday(current.timezone), -1);
  const asOf = (candidate: ScheduleArchive) => candidate.period.end < yesterday ? candidate.period.end : yesterday;
  const official = archives.filter((a) => a.scenarioId === scenario.id &&
    scenario.archiveState?.publishedIds.includes(a.id) && a.state !== "SUPERSEDED");
  const toConfirm = official.find((a) => a.period.start <= current.start && asOf(a) >= current.start &&
    (!a.completedThrough || a.completedThrough < asOf(a)));
  const showDecision = Boolean(toConfirm && considered !== toConfirm.id);
  const overlappingExtension = Boolean(recent && end > current.end && start >= current.start && start <= current.end);
  const source = official.find((a) => a.period.start <= current.start && a.period.end >= current.end) ??
    (recent && recent.period.end >= current.start ? recent : undefined);
  const valid = start && end && start <= end && (!overlappingExtension || keepEarlier !== undefined);
  const reset = (begin: string, last: string) => {
    setStart(begin); setEnd(last); setKeepEarlier(undefined); setReview(undefined);
  };
  const complete = async () => {
    if (!toConfirm) return;
    setWorking(true);
    try {
      const result = await run("archives", { document: { operation: "COMPLETE", id: toConfirm.id, through: asOf(toConfirm),
        expectedRevision: scenario.revision, dryRun: false, at: new Date().toISOString() } });
      if (result?.status === "CONSOLIDATED") setConsidered(toConfirm.id);
    } finally { setWorking(false); }
  };
  const calculate = async () => {
    setWorking(true);
    try {
      const bounds = review?.period.calculation;
      const proposed = overlappingExtension && keepEarlier ? next : start;
      const unconfirmed = deferred && proposed <= yesterday && proposed <= current.end
        ? (next <= yesterday ? next : shiftDate(yesterday, 1)) : proposed;
      const from = bounds?.start ?? (scenario.history.through && unconfirmed <= scenario.history.through
        ? current.start : unconfirmed);
      const last = bounds?.end ?? end;
      if (from > last) return;
      const mode = source && last > current.end && from >= current.start ? "EXTEND" :
        from === current.start && last === current.end ? "CURRENT" :
        source && from >= current.start && last <= current.end ? "REGENERATE" : "NEW";
      const result = await run("plan-period", {
        document: { mode, start: from, end: last, id: requestId, ...(source ? { archiveId: source.id } : {}) },
        searchMode, apply: Boolean(review), quiet: !review, ...(review ? { reviewRevision: review.revision } : {}),
      });
      if (result?.status === "PREVIEW") setReview({ period: result.preview as PeriodPreview, revision: workspaceRevision });
      else if (result && ["OPTIMAL", "FEASIBLE"].includes(result.status)) onClose();
      else if (result?.diagnostics.length && !review) notifyResult(result, "plan-period");
    } finally { setWorking(false); }
  };

  if (showActual && toConfirm) return <AssignmentEditor scenario={scenario} archive={toConfirm} task="actual"
    run={run} workspaceRevision={workspaceRevision} onClose={() => setShowActual(false)}
    onSaved={() => { setConsidered(toConfirm.id); setReview(undefined); }} />;

  return <Modal title={t("Calculate shifts")} onClose={onClose} dismissible={!working} actions={<>
    <button disabled={working} onClick={review ? () => setReview(undefined) : onClose}>{t(review ? "Back" : "Cancel")}</button>
    {!showDecision && <button className="primary" disabled={working || !valid ||
      Boolean(review && review.revision !== workspaceRevision) || Boolean(scenario.history.through && end <= scenario.history.through) ||
      Boolean(deferred && end <= yesterday && end <= current.end)}
      onClick={calculate}>{t(review ? "Calculate" : "Review planning period")}</button>}
  </>}>
    <GuidePanel guide={operator?.guide} />
    {showDecision && toConfirm ? <section data-guide="completion.decision">
      <h3>{t("Were the previous shifts worked as planned?")}</h3>
      <p><strong>{toConfirm.scenario.label}</strong> · {current.start} – {asOf(toConfirm)}</p>
      <div className="row">
        <button disabled={working} onClick={complete}>{t("Yes, confirm the work performed")}</button>
        <button disabled={working} onClick={() => setShowActual(true)}>{t("No, record what changed")}</button>
        <button disabled={working} onClick={() => { setDeferred(true); setConsidered(toConfirm.id); }}>{t("Confirm later")}</button>
      </div>
    </section> : review ? <div data-guide={operator?.id === "REGENERATE" ? "regeneration.review" : "generation.review"}>
      <p>{t("Calculate shifts from {start} to {end}", review.period.calculation)}</p>
      {review.period.period.start !== review.period.calculation.start || review.period.period.end !== review.period.calculation.end
        ? <p>{t("Planning period {start} to {end}", review.period.period)}</p> : null}
      {review.period.officialProposal ? <p className="notice">{t("The official calendar stays in force until you publish this proposal.")}</p> :
        review.period.officialAssignments > 0 && <p>{t("{count} official assignments remain protected.", { count: review.period.officialAssignments })}</p>}
      {review.period.excludedDates.length > 0 && <details open={review.period.excludedDates.length <= 14}>
        <summary>{t("Excluded dates ({count})", { count: review.period.excludedDates.length })}</summary>
        <p>{review.period.excludedDates.join(", ")}</p>
      </details>}
      {review.period.fallback && <p className="warning">{t("CPU detection failed. The calculation will use one worker.")}</p>}
    </div> : <>
      {deferred && <p className="notice">{t("The earlier days stay in the plan. Until you confirm the work, actual fairness, rotation and rest balances can still change.")}</p>}
      {recent && <div className="row">
        <button type="button" onClick={() => reset(next, inputEnd(next))}>{t("Next period")}</button>
        <button type="button" onClick={() => reset(current.start, current.end)}>{t("Current period")}</button>
      </div>}
      <div className="row">
        <label className="field" data-guide={operator?.id === "REGENERATE" ? "regeneration.start" : "generation.start"}><span>{t("Start date")}</span>
          <input type="date" required value={start} onChange={(e) => { setStart(e.target.value); setKeepEarlier(undefined); }} />
        </label>
        <label className="field" data-guide="generation.end"><span>{t("End date")}</span>
          <input type="date" required min={start} value={end} onChange={(e) => { setEnd(e.target.value); setKeepEarlier(undefined); }} />
        </label>
      </div>
      {overlappingExtension && <fieldset className="bare-fields">
        <legend>{t("Do you want to keep shifts already planned in these dates?")}</legend>
        <label><input type="radio" name="keep-earlier" checked={keepEarlier === true} onChange={() => setKeepEarlier(true)} />
          {t("Keep them and calculate only the new days")}</label>
        <label><input type="radio" name="keep-earlier" checked={keepEarlier === false} onChange={() => setKeepEarlier(false)} />
          {t("Recalculate the selected dates")}</label>
      </fieldset>}
      <label><input type="checkbox" checked={searchMode === "AUTO"}
        onChange={(e) => setSearchMode(e.target.checked ? "AUTO" : "SINGLE")} />
        {t("Use all available resources to speed up calculation")}</label>
    </>}
  </Modal>;
}
