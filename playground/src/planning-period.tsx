import { useState } from "react";
import type { Run } from "./api";
import { useI18n } from "./i18n";
import type { Scenario } from "./model";
import { GuidePanel, type OperatorAction, type SearchMode } from "./operator-profile";
import { Modal } from "./review-dialog";
import { notifyResult } from "./notifications";

function after(value: string, days: number) {
  const date = new Date(value + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function monthEnd(value: string) {
  const date = new Date(value + "T12:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

type PeriodPreview = {
  period: { start: string; end: string };
  excludedDates: string[];
  officialAssignments: number;
  search: Scenario["search"];
  fallback: boolean;
  historyRebuildRequired?: boolean;
};

export function PlanningPeriod({ scenario, mode, run, preference, operator, onClose }: {
  scenario: Scenario;
  mode: "NEW" | "EXTEND" | "CURRENT";
  run: Run;
  preference?: SearchMode | null;
  operator?: OperatorAction;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const next = after(scenario.calendar.end, 1);
  const nextMonth = after(monthEnd(scenario.calendar.end), 1);
  const initial = mode === "EXTEND" ? next : mode === "NEW" ? nextMonth : scenario.calendar.start;
  const [start, setStart] = useState(initial);
  const [end, setEnd] = useState(mode === "CURRENT" ? scenario.calendar.end :
    operator?.defaults?.days ? after(initial, operator.defaults.days - 1) : monthEnd(initial));
  const [searchMode, setSearchMode] = useState<SearchMode>(preference ?? "AUTO");
  const [review, setReview] = useState<PeriodPreview>();
  const [working, setWorking] = useState(false);
  const [requestId] = useState(() => "period-" + crypto.randomUUID());
  const current = mode === "CURRENT";
  const generate = async () => {
    setWorking(true);
    try {
      if (current) {
        const result = await run("solve", { searchMode });
        if (result && ["OPTIMAL", "FEASIBLE"].includes(result.status)) onClose();
      } else {
        const result = await run("plan-period", {
          document: { mode, start, end, id: requestId }, searchMode, apply: Boolean(review), quiet: !review,
        });
        if (result?.status === "PREVIEW") setReview(result.preview as PeriodPreview);
        else if (result && ["OPTIMAL", "FEASIBLE"].includes(result.status)) onClose();
        else if (result?.diagnostics.length && !review) {
          notifyResult(result, "plan-period");
        }
      }
    } finally {
      setWorking(false);
    }
  };
  const title = mode === "EXTEND" ? "Extend planning" : mode === "NEW" ? "Calculate new shifts" : "Generate schedule";
  return <Modal title={t(title)} onClose={onClose} dismissible={!working} actions={<>
    <button disabled={working} onClick={review ? () => setReview(undefined) : onClose}>{t(review ? "Back" : "Cancel")}</button>
    <button className="primary" disabled={working || !start || !end || start > end || review?.historyRebuildRequired}
      onClick={generate}>{t(current || review ? "Calculate" : "Review planning period")}</button>
  </>}>
    <GuidePanel guide={operator?.guide} />
    {review ? <div data-guide="generation.review">
      <p>{t("Planning period {start} to {end}", review.period)}</p>
      <p>{t("{count} official assignments remain protected.", { count: review.officialAssignments })}</p>
      {review.excludedDates.length > 0 && <details open={review.excludedDates.length <= 14}>
        <summary>{t("Excluded dates ({count})", { count: review.excludedDates.length })}</summary>
        <p>{review.excludedDates.join(", ")}</p>
      </details>}
      {review.historyRebuildRequired && <p className="warning">{t("An expert must rebuild the historical fairness snapshots before this calculation.")}</p>}
      {review.fallback && <p className="warning">{t("CPU detection failed. The calculation will use one worker.")}</p>}
    </div> : <>
      <div className="row">
        <label className="field" data-guide="generation.start"><span>{t("Start date")}</span>
          <input type="date" required value={start} readOnly={current || mode === "EXTEND"} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field" data-guide="generation.end"><span>{t("End date")}</span>
          <input type="date" required min={start} value={end} readOnly={current} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      <label><input type="checkbox" checked={searchMode === "AUTO"}
        onChange={(e) => setSearchMode(e.target.checked ? "AUTO" : "SINGLE")} />
        {t("Use all available resources to speed up calculation")}</label>
      <p className="hint">{t(searchMode === "AUTO" ? "Parallel calculations can return different valid schedules." :
        searchMode === "SCENARIO" ? "The calculation will use the expert's search settings." : "Use a single worker for repeatable calculations.")}</p>
      {(!operator || operator.showOptions) && <label><input type="checkbox" checked={searchMode === "SCENARIO"}
        onChange={(e) => setSearchMode(e.target.checked ? "SCENARIO" : "SINGLE")} />{t("Use expert search settings")}</label>}
    </>}
  </Modal>;
}
