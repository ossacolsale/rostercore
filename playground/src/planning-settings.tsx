import { useState } from "react";
import type { Run } from "./api";
import type { ScheduleArchive } from "./archives";
import { applyReviewedChange, reviewChange, type ChangeReview } from "./change-review";
import { Multi } from "./editors";
import { useI18n } from "./i18n";
import { id, type Scenario } from "./model";
import { notifyError, notifyResult } from "./notifications";
import { ReviewDialog } from "./review-dialog";

export function PlanningSettings({ scenario, archives, run, busy }: {
  scenario: Scenario;
  archives: ScheduleArchive[];
  run: Run;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [excluded, setExcluded] = useState(scenario.calendar.excludedWeekProfileIds ?? []);
  const [search, setSearch] = useState(scenario.search);
  const [review, setReview] = useState<ChangeReview>();
  const [working, setWorking] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const calendarChanged = JSON.stringify(excluded) !== JSON.stringify(scenario.calendar.excludedWeekProfileIds ?? []);
  const searchChanged = JSON.stringify(search) !== JSON.stringify(scenario.search);
  const searchValid = Number.isInteger(search.workers) && search.workers >= 1 && search.workers <= 32 &&
    Number.isInteger(search.seed) && search.seed >= 0 && search.seed <= 1000000 &&
    Number.isFinite(search.maxTimeSeconds) && search.maxTimeSeconds >= 0 && search.maxTimeSeconds <= 600;
  const preview = async () => {
    setWorking(true);
    setAuthorized(false);
    try {
      const changes: Record<string, unknown>[] = [];
      if (calendarChanged)
        changes.push({ op: "SET_CALENDAR", value: { ...scenario.calendar, excludedWeekProfileIds: excluded } });
      if (searchChanged) changes.push({ op: "SET_SEARCH", value: search });
      const reviewed = await reviewChange(scenario, {
        format: "rostercore.scenario-change-set", schemaVersion: 1, id: id("settings"),
        scenarioId: scenario.id, expectedRevision: scenario.revision,
        allowHardRuleChanges: calendarChanged, operations: changes,
      }, archives);
      if (reviewed.result.status === "PREVIEW") setReview(reviewed);
      else notifyResult(reviewed.result);
    } catch (error) {
      notifyError((error as Error).message);
    } finally {
      setWorking(false);
    }
  };
  return <details className="form-group">
    <summary>{t("Calendar and search settings")}</summary>
    {(scenario.weekProfiles?.length ?? 0) > 0 &&
      <Multi label={t("Week profiles excluded from planning")} options={scenario.weekProfiles ?? []}
        values={excluded} onChange={setExcluded} showIdentifiers={false} />}
    <div className="row">
      <label className="field"><span>{t("Maximum calculation time (seconds)")}</span>
        <input type="number" min={0} max={600} step="any" value={Number.isNaN(search.maxTimeSeconds) ? "" : search.maxTimeSeconds}
          onChange={(event) => setSearch({ ...search, maxTimeSeconds: event.target.valueAsNumber })} /></label>
      <label className="field"><span>{t("Search workers")}</span>
        <input type="number" min={1} max={32} disabled={search.deterministic} value={Number.isNaN(search.workers) ? "" : search.workers}
          onChange={(event) => setSearch({ ...search, workers: event.target.valueAsNumber })} /></label>
      <label className="field"><span>{t("Search seed")}</span>
        <input type="number" min={0} max={1000000} value={Number.isNaN(search.seed) ? "" : search.seed}
          onChange={(event) => setSearch({ ...search, seed: event.target.valueAsNumber })} /></label>
    </div>
    <label><input type="checkbox" checked={search.deterministic} onChange={(event) => setSearch({
      ...search, deterministic: event.target.checked, workers: event.target.checked ? 1 : search.workers,
    })} />{t("Deterministic search")}</label>
    <button disabled={busy || working || !searchValid || !(calendarChanged || searchChanged)} onClick={preview}>
      {t("Review settings")}</button>
    {review && <ReviewDialog title={t("Review settings")} onCancel={() => setReview(undefined)}
      disabled={busy || (calendarChanged && !authorized)} onConfirm={async () => {
        const result = await applyReviewedChange(review, scenario, run);
        if (result?.status === "IMPORTED") setReview(undefined);
      }}>
      {calendarChanged && <>
        <p>{t("Excluded week profiles: {profiles}", { profiles: excluded.map((profile) =>
          scenario.weekProfiles?.find((item) => item.id === profile)?.label ?? profile).join(", ") || "—" })}</p>
        <label><input type="checkbox" checked={authorized} onChange={(event) => setAuthorized(event.target.checked)} />
          {t("Explicitly authorize changes to calendar, definitions and hard rules")}</label>
      </>}
      {searchChanged && <p>{t("Calculation budget: {seconds} seconds, {workers} workers.", {
        seconds: search.maxTimeSeconds, workers: search.workers,
      })}</p>}
    </ReviewDialog>}
  </details>;
}
