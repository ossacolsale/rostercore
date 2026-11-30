import { useState } from "react";
import type { Run } from "./api";
import type { ScheduleArchive } from "./archives";
import { intervalHours, type CalendarCell } from "./calendar-export-model";
import { Select } from "./editors";
import { useI18n } from "./i18n";
import type { Assignment, Result, Scenario } from "./model";
import { GuidePanel, type OperatorAction } from "./operator-profile";
import { notifyMessage } from "./notifications";
import { Modal } from "./review-dialog";
import { calendarToday, shiftDate } from "./work-completion";

type Edit = { employeeId: string; date: string; shiftId: string | null };
type Difference = { employeeId: string; date: string; before: Assignment | null; after: Assignment | null };
type Review = { changes?: Difference[]; preferences?: string[]; official?: boolean;
  actual?: { changes: Difference[]; diagnostics: Result["diagnostics"] }; needsReview?: string[] };
export type AssignmentTask = "swap" | "replace" | "actual";
const key = (row: Pick<Assignment, "employeeId" | "date">) => row.employeeId + "|" + row.date;

export function AssignmentEditor({ scenario, archive, run, workspaceRevision, task, initial, operator, onClose, onSaved }: {
  scenario: Scenario; archive: ScheduleArchive; run: Run; workspaceRevision: number;
  task: AssignmentTask; initial?: CalendarCell; operator?: OperatorAction; onClose: () => void; onSaved?: () => void;
}) {
  const { t, diagnostic } = useI18n();
  const actual = task === "actual";
  const today = calendarToday(scenario.calendar.timezone);
  const yesterday = shiftDate(today, -1);
  const rectifying = Boolean(actual && initial && archive.completedThrough && initial.date <= archive.completedThrough);
  const minDate = actual ? rectifying ? archive.period.start : scenario.calendar.start :
    today > scenario.calendar.start ? today : scenario.calendar.start;
  const maxDate = actual ? rectifying ? archive.completedThrough! :
    yesterday < archive.period.end ? yesterday : archive.period.end :
    archive.period.end < scenario.calendar.end ? archive.period.end : scenario.calendar.end;
  const reference = rectifying ? scenario.history.assignments : archive.result.assignments ?? [];
  const dated = archive.scenario;
  const selectable = reference.filter((row) => row.date >= minDate && row.date <= maxDate);
  const [method, setMethod] = useState<"swap" | "replace">(task === "swap" ? "swap" : "replace");
  const [employee, setEmployee] = useState(initial?.employeeId ?? dated.employees[0]?.id ?? "");
  const [date, setDate] = useState(initial?.date ?? minDate);
  const [shift, setShift] = useState("");
  const [first, setFirst] = useState(initial?.shiftId ? key(initial) : "");
  const [second, setSecond] = useState("");
  const [through, setThrough] = useState(rectifying ? initial!.date : maxDate);
  const [reason, setReason] = useState("");
  const [changes, setChanges] = useState<Edit[]>([]);
  const [failure, setFailure] = useState<Result>();
  const [review, setReview] = useState<{ result: Result; repair: boolean; revision: number }>();
  const [working, setWorking] = useState(false);
  const [entryId] = useState(() => crypto.randomUUID());
  const title = actual ? (rectifying ? "Correct recorded work" : "Record changes in actual work") :
    task === "swap" ? "Swap shifts" : "Edit assignments";
  const name = (id: string) => dated.employees.find((p) => p.id === id)?.label ?? id;
  const shiftName = (id: string) => dated.shifts.find((s) => s.id === id)?.label ?? id;
  const summary = (row: Assignment | null) => row
    ? [shiftName(row.shiftId), row.intervals?.map((interval) => intervalHours(interval, t)).join(", ")].filter(Boolean).join(" · ")
    : t("No work recorded");
  const rows = new Map(selectable.map((row) => [key(row), row]));
  const choices = selectable.map((row) => ({ id: key(row), label: `${row.date} · ${name(row.employeeId)} · ${summary(row)}` }));
  const pending = method === "swap" && rows.has(first) && rows.has(second) && first !== second
    ? [{ ...rows.get(first)!, shiftId: rows.get(second)!.shiftId }, { ...rows.get(second)!, shiftId: rows.get(first)!.shiftId }]
    : method === "replace" && employee && date >= minDate && date <= maxDate && shift
      ? [{ employeeId: employee, date, shiftId: shift === "|none" ? null : shift }] : [];
  const combined = () => {
    const edits = new Map(changes.map((row) => [key(row), row]));
    for (const { employeeId, date, shiftId } of pending)
      edits.set(key({ employeeId, date }), { employeeId, date, shiftId });
    return [...edits.values()].filter((row) =>
      (rows.get(key(row))?.shiftId ?? null) !== row.shiftId);
  };
  const expected = review?.result.preview as Review | undefined;
  const deltas = expected?.actual?.changes ?? expected?.changes;
  const send = async (repair: boolean, apply = false) => {
    setWorking(true);
    setFailure(undefined);
    try {
      const edits = combined();
      const dates = edits.map((row) => row.date).sort();
      const base = { id: archive.id, archiveRevision: archive.revision, expectedRevision: scenario.revision,
        at: new Date().toISOString(), changes: edits, dryRun: !apply };
      const reviewed = apply && repair ? review?.result.archive?.result : undefined;
      const document = actual
        ? { ...base, operation: rectifying ? "RECTIFY" : "RECONCILE", entryId: "actual-" + entryId,
            through, ...(reason.trim() ? { reason: reason.trim() } : {}) }
        : { ...base, operation: "ADJUST", newId: "schedule-" + entryId, repair, from: dates[0], through: dates.at(-1),
          ...(reviewed ? { reviewedAssignments: reviewed.assignments,
            reviewedWeeks: reviewed.weekAssignments?.map(({ week, profileId }) => ({ week, profileId })) ?? [] } : {}) };
      const result = await run("archives", { document, quiet: true, ...(apply ? { reviewRevision: review?.revision } : {}) });
      if (result?.status === "PREVIEW") setReview({ result, repair, revision: workspaceRevision });
      else if (result && ["ARCHIVED", "CONSOLIDATED"].includes(result.status)) {
        notifyMessage(actual ? "Actual work saved" : "Reviewed assignments saved");
        onSaved?.();
        onClose();
      } else if (result) {
        setReview(undefined);
        setFailure(result);
      }
    } finally { setWorking(false); }
  };
  const edits = combined();
  const invalid = !edits.length || (actual && (through < minDate || through > maxDate || edits.some((row) => row.date > through)));
  return <Modal title={t(title)} onClose={onClose} dismissible={!working} actions={<>
    <button disabled={working} onClick={review ? () => setReview(undefined) : onClose}>{t(review ? "Back" : "Cancel")}</button>
    <button className="primary" disabled={working || invalid || Boolean(review && review.revision !== workspaceRevision)}
      onClick={() => void send(review?.repair ?? false, Boolean(review))}>{t(review ? "Save reviewed changes" : "Review assignment changes")}</button>
  </>}>
    <GuidePanel guide={operator?.guide} />
    {review ? <div data-guide="assignment.review">
      {expected?.official && <p className="notice">{t("The official calendar stays in force until you publish this proposal.")}</p>}
      <div className="table-scroll"><table className="assignment-review"><thead><tr><th>{t("Person")}</th><th>{t("Date")}</th><th>{t("Before")}</th><th>{t("After")}</th></tr></thead>
        <tbody>{deltas?.map((change) => <tr key={key(change)}><td>{name(change.employeeId)}</td><td>{change.date}</td>
          <td>{summary(change.before)}</td><td>{summary(change.after)}</td></tr>)}</tbody></table></div>
      {expected?.preferences?.length ? <p className="notice">{t("The new plan meets mandatory rules. These preferences get worse: {preferences}.", {
        preferences: expected.preferences.map((preference) => t(({ FAIRNESS: "Fairness", SPACING: "Spacing", ROTATION: "Rotation" } as Record<string, string>)[preference] ?? preference)).join(", "),
      })}</p> : null}
      {expected?.actual?.diagnostics.length ? <div className="warning">
        <p>{t("The recorded work has planning discrepancies. You can confirm what actually happened.")}</p>
        <details><summary>{t("Technical details")}</summary><ul>{expected.actual.diagnostics.map((item, index) =>
          <li key={index}><code>{item.code}</code> {diagnostic(item)}</li>)}</ul></details>
      </div> : null}
      {expected?.needsReview?.length ? <p className="notice">{t("Recheck future schedules after saving these changes.")}</p> : null}
    </div> : <>
      {actual && <div className="row">
        <label className="field" data-guide="completion.period"><span>{t(rectifying ? "Correct recorded work through" : "Actually worked through")}</span>
          <input type="date" min={minDate} max={maxDate} value={through} onChange={(e) => setThrough(e.target.value)} />
        </label>
        <label className="field"><span>{t("Reason (optional)")}</span><input maxLength={256} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </div>}
      <div data-guide="assignment.target">
        <Select label={t("What changed?")} value={method} onChange={(value) => setMethod(value as typeof method)}
          options={[{ id: "swap", label: t("Swap shifts") }, { id: "replace", label: t("Change a shift") }]} />
        {method === "swap" ? <>
          <Select label={t("First assignment")} value={first} options={choices} onChange={setFirst} />
          <div data-guide="assignment.second"><Select label={t("Assignment to swap with")} value={second}
            options={choices.filter(({ id }) => id !== first)} onChange={setSecond} /></div>
        </> : <>
          <Select label={t("Person")} value={employee} options={dated.employees} onChange={setEmployee} />
          <div className="row">
            <label className="field"><span>{t("Date")}</span><input type="date" min={minDate} max={maxDate} value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <div data-guide="assignment.shift"><Select label={t("Shift")} value={shift} onChange={setShift} options={[
              ...dated.shifts, ...(actual ? [{ id: "|none", label: t("No work recorded") }] : []),
            ]} /></div>
          </div>
          {employee && date && <p className="hint">{t("Before")} · {summary(rows.get(key({ employeeId: employee, date })) ?? null)}</p>}
        </>}
      </div>
      <button disabled={working || !pending.length} onClick={() => {
        setChanges(combined()); setFirst(""); setSecond(""); setShift(""); setFailure(undefined);
      }}>{t("Add another change")}</button>
      {changes.length > 0 && <ul className="change-summary">{changes.map((row) => <li key={key(row)}>
        {name(row.employeeId)} · {row.date} · {row.shiftId ? shiftName(row.shiftId) : t("No work recorded")}{" "}
        <button className="quiet" onClick={() => setChanges(changes.filter((change) => key(change) !== key(row)))}>{t("Remove")}</button>
      </li>)}</ul>}
      {failure && <div role="alert" className="warning">
        <p>{t(actual ? "The actual work could not be recorded." : "These assignments cannot be saved together.")}</p>
        {failure.diagnostics.map((item, index) => <p key={index}>{diagnostic(item)}</p>)}
        {!actual && !invalid && <button disabled={working} onClick={() => void send(true)}>{t("Find a solution on the affected dates")}</button>}
      </div>}
    </>}
  </Modal>;
}
