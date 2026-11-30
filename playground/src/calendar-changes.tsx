import { useState } from "react";
import { type Scenario, type Result, id } from "./model";
import type { ScheduleArchive } from "./archives";
import type { CalendarCell } from "./calendar-export-model";
import { Text, Select } from "./editors";
import { IntervalEditor } from "./interval-editor";
import type { Interval } from "./evolution-model";
import { useI18n } from "./i18n";
import { coreAction } from "./api";
import type { Run } from "./api";
import {
  type ChangeSet,
  type ChangeReview,
  reviewChange,
  applyReviewedChange,
  proposedCalendar,
} from "./change-review";
import { summarizeChanges } from "./change-summary";
import { notifyError, notifyResult } from "./notifications";
import { Modal } from "./review-dialog";
import { GuidePanel, type OperatorAction, type SearchMode } from "./operator-profile";
export function CalendarChanges({
  s,
  archive,
  archives,
  run,
  initialCell,
  initialPerson,
  peopleOnly = false,
  initialAction = "ABSENCE",
  operator,
  preference,
  onClose,
}: {
  s: Scenario;
  archive?: ScheduleArchive;
  archives: ScheduleArchive[];
  run: Run;
  initialCell?: CalendarCell;
  initialPerson?: string;
  peopleOnly?: boolean;
  initialAction?: string;
  operator?: OperatorAction;
  preference?: SearchMode | null;
  onClose: () => void;
}) {
  const { t, diagnostic } = useI18n();
  const [action, setAction] = useState(initialAction),
    [person, setPerson] = useState(
      initialCell?.employeeId ?? initialPerson ?? s.employees[0]?.id ?? "",
    ),
    [from, setFrom] = useState(initialCell?.date ?? s.calendar.start),
    [end, setEnd] = useState(initialCell?.date ?? s.calendar.start),
    [name, setName] = useState(initialAction === "RENAME" ? s.employees.find((employee) => employee.id === initialPerson)?.label ?? "" : ""),
    [role, setRole] = useState(s.employeeTypes[0]?.id ?? ""),
    [shift, setShift] = useState(
      s.shifts.find((sh) => sh.kind === "WORKING")?.id ?? "",
    ),
    [intervals, setIntervals] = useState<Interval[]>(() =>
      structuredClone(
        s.shifts.find((sh) => sh.kind === "WORKING")?.intervals ?? [],
      ),
    ),
    [pattern, setPattern] = useState(""),
    [attribute, setAttribute] = useState(
      s.attributeDefinitions?.find((a) => a.type === "ENUM")?.id ?? "",
    ),
    [value, setValue] = useState(""),
    [absence, setAbsence] = useState(""),
    [authorize, setAuthorize] = useState(false),
    [review, setReview] = useState<ChangeReview>(),
    [doc, setDoc] = useState<ChangeSet>(),
    [error, setError] = useState<Result>(),
    [working, setWorking] = useState(false),
    [regenerate, setRegenerate] = useState(!operator || operator.showOptions === true),
    [searchMode, setSearchMode] = useState<SearchMode>(preference ?? "AUTO");
  const earliest =
    !["RENAME", "REMOVE_ABSENCE"].includes(action) && s.history.through && s.history.through >= from
      ? s.history.through
      : undefined;
  const hard = action === "HOURS" || action === "CLOSURE";
  const official = proposedCalendar(s, archives, from);
  const affectedFrom = from < s.calendar.start ? s.calendar.start : from;
  const build = async () => {
    const context = await coreAction("context", s, {}, { silent: true });
    if (context.status !== "CONTEXT") {
      notifyResult(context);
      return;
    }
    const hashes = (
      context.context as {
        entityHashes: Record<string, Record<string, string>>;
      }
    ).entityHashes;
    const operations: Record<string, unknown>[] = [];
    if (action === "ABSENCE") {
      const entry = {
        id: absence || id("unavailable"),
        selector: { employeeIds: [person] },
        scope: { start: from, end },
        state: "ABSENT",
      };
      operations.push(
        absence
          ? {
              op: "REPLACE_AVAILABILITY",
              value: entry,
              expectedEntityHash: hashes.availability[absence],
            }
          : { op: "CREATE_AVAILABILITY", value: entry },
      );
    } else if (action === "REMOVE_ABSENCE") {
      operations.push({ op: "DELETE_AVAILABILITY", id: absence,
        expectedEntityHash: hashes.availability[absence] });
    } else if (action === "RENAME") {
      operations.push({ op: "RENAME_EMPLOYEE", employeeId: person, label: name.trim() });
    } else if (action === "END") {
      operations.push({ op: "END_EMPLOYMENT", employeeId: person, effectiveFrom: from });
    } else if (action === "CLOSURE") {
      const reopen = new Date(end + "T12:00:00Z");
      reopen.setUTCDate(reopen.getUTCDate() + 1);
      operations.push({
        op: "SET_CLOSURES",
        value: [
          ...(s.calendar.closures ?? []),
          {
            id: id("closure"),
            label: t("Business closure"),
            validFrom: from,
            validTo: reopen.toISOString().slice(0, 10),
            selector: {},
            reason: t("Business closure"),
            exceptions: [],
          },
        ],
      });
    } else if (action === "PERSON")
      operations.push({
        op: "CREATE_EMPLOYEE",
        value: {
          id: id("person"),
          label: name.trim(),
          typeId: role,
          attributes: {},
          employment: { validFrom: from },
          versions: [],
          ...(pattern ? { workPatternId: pattern } : {}),
        },
      });
    else if (action === "PATTERN" || action === "CONTRACT")
      operations.push({
        op: "UPDATE_EMPLOYEE",
        employeeId: person,
        effectiveFrom: from,
        patch:
          action === "PATTERN"
            ? { workPatternId: pattern || null }
            : { attributes: { [attribute]: value } },
      });
    else if (action === "HOURS") {
      const selected = structuredClone(s.shifts.find((sh) => sh.id === shift)!);
      if (!selected.variants?.length)
        selected.variants = [
          {
            id: selected.id,
            label: t("Existing hours"),
            priority: 0,
            selector: {},
            scope: {},
            intervals: selected.intervals,
          },
        ];
      selected.variants.push({
        id: id("hours"),
        label: t("Future working hours"),
        priority: Math.max(...selected.variants.map((v) => v.priority), 0) + 1,
        selector: {},
        scope: { start: from },
        intervals,
      });
      operations.push({
        op: "REPLACE_SHIFT",
        value: selected,
        expectedEntityHash: hashes.shifts[shift],
      });
    }
    return {
      format: "rostercore.scenario-change-set",
      schemaVersion: 1,
      id: id("change"),
      scenarioId: s.id,
      expectedRevision: s.revision,
      allowHardRuleChanges: hard && authorize,
      referenceDate: from,
      operations,
    } as ChangeSet;
  };
  const preview = async (proposal = false) => {
    setWorking(true);
    setError(undefined);
    try {
      if (action === "REGENERATE") {
        if (official) {
          const check = await coreAction(
            "archives",
            s,
            {
              document: {
                operation: "REVISE",
                id: official.id,
                from: affectedFrom,
                archives,
                expectedRevision: s.revision,
                dryRun: true,
              },
            },
            { silent: true },
          );
          if (check.status !== "PREVIEW") {
            setError(check);
            return;
          }
        }
        setReview({
          scenario: s,
          document: {
            format: "rostercore.scenario-change-set",
            schemaVersion: 1,
            id: id("regenerate"),
            scenarioId: s.id,
            expectedRevision: s.revision,
            allowHardRuleChanges: false,
            operations: [],
          },
          result: { status: "PREVIEW", diagnostics: [] },
          signature: JSON.stringify(s),
          ...(official
            ? { proposal: { archiveId: official.id, from: affectedFrom } }
            : {}),
        });
        return;
      }
      const document = doc ?? (await build());
      if (!document) return;
      setDoc(document);
      const result = await reviewChange(
        s,
        document,
        archives,
        proposal && official
          ? { archiveId: official.id, from: affectedFrom }
          : undefined,
      );
      if (result.result.status === "PREVIEW") setReview(result);
      else {
        setError(result.result);
        if (
          !result.result.diagnostics.some((d) =>
            ["PROTECTED_ASSIGNMENT", "CLOSURE_PROTECTED_CONFLICT"].includes(
              d.code,
            ),
          )
        )
          notifyResult(result.result);
      }
    } catch (e) {
      notifyError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  const apply = async () => {
    if (!review) return;
    setWorking(true);
    try {
      const regeneration = archive && {
        from: affectedFrom,
        previousArchiveId: archive.id,
        stabilityPriority: "AFTER_FAIRNESS",
      };
      const result = action === "REGENERATE"
        ? await run(regeneration ? "regenerate" : "solve", {
            proposal: review.proposal,
            document: regeneration,
            searchMode,
          })
        : await applyReviewedChange(review, s, run, regenerate && action !== "RENAME" ? regeneration : undefined);
      if (
        result &&
        !["VALIDATION_ERROR", "MODEL_INVALID"].includes(result.status)
      )
        onClose();
      else if (result) setError(result);
    } catch (e) {
      notifyError((e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  const options = [
    { id: "ABSENCE", label: t("Record or change unavailability") },
    { id: "REMOVE_ABSENCE", label: t("Remove unavailability") },
    { id: "RENAME", label: t("Change a colleague’s name") },
    { id: "END", label: t("End employment") },
    { id: "CLOSURE", label: t("Add a business closure") },
    { id: "HOURS", label: t("Change standard working hours") },
    { id: "PERSON", label: t("Add a colleague") },
    { id: "CONTRACT", label: t("Change a contract") },
    { id: "PATTERN", label: t("Change a work pattern") },
    { id: "REGENERATE", label: t("Regenerate future dates") },
  ];
  const title = operator?.id === "REGENERATE" ? "Regenerate future shifts" : peopleOnly
    ? initialAction === "PERSON" ? "Add a colleague" : initialAction === "ABSENCE" ? "Record leave or absence" : "Edit person"
    : "Modify planning";
  return (
    <Modal title={t(review ? "Review planning change" : title)}
      label={t(title)} onClose={onClose} dismissible={!working}
      actions={<>
        <button
          disabled={working}
          onClick={
            review
              ? () => {
                  setReview(undefined);
                  setDoc(undefined);
                }
              : onClose
          }
        >
          {t(review ? "Back" : "Cancel")}
        </button>
        <button
          className="primary"
          disabled={
            working ||
            (!review &&
              ((hard && !authorize) ||
                (["PERSON", "RENAME"].includes(action) && !name.trim()) ||
                (action === "PERSON" && !role) ||
                (action === "REMOVE_ABSENCE" && !absence) ||
                (action === "CONTRACT" && !value) ||
                Boolean(earliest)))
          }
          onClick={() => (review ? apply() : preview())}
        >
          {t(
            working
              ? "Working..."
              : review
                ? "Apply planning change"
                : "Preview planning change",
          )}
        </button>
      </>}>
      <GuidePanel guide={operator?.guide} />
      {!review ? (
        <>
          {operator?.id !== "REGENERATE" && <Select
            label={t("What do you want to do?")}
            value={action}
            options={options.filter(({ id }) => operator?.id === "ABSENCE"
              ? ["ABSENCE", "REMOVE_ABSENCE"].includes(id)
              : !peopleOnly || !["REGENERATE", "HOURS", "CLOSURE"].includes(id))}
            onChange={(v) => {
              setAction(v);
              if (v === "RENAME") setName(s.employees.find((employee) => employee.id === person)?.label ?? "");
              setAbsence("");
              setDoc(undefined);
              setError(undefined);
            }}
          />}
          {!["PERSON", "HOURS", "CLOSURE", "REGENERATE"].includes(action) && (
            <div data-guide="absence.person"><Select
              label={t("Person")}
              value={person}
              options={s.employees}
              onChange={(v) => {
                setPerson(v);
                if (action === "RENAME") setName(s.employees.find((employee) => employee.id === v)?.label ?? "");
                setAbsence("");
                setDoc(undefined);
              }}
            /></div>
          )}
          {["ABSENCE", "REMOVE_ABSENCE"].includes(action) && (
            <>
              <Select
                label={t("Unavailability entry")}
                value={absence}
                options={[
                  { id: "", label: t(action === "ABSENCE" ? "New unavailability" : "Choose an item") },
                  ...s.availability
                    .filter(
                      (a) =>
                        a.selector.employeeIds?.length === 1 &&
                        a.selector.employeeIds[0] === person &&
                        Object.keys(a.selector).length === 1 &&
                        Object.keys(a.scope).every((key) => ["start", "end"].includes(key)),
                    )
                    .map((a) => ({
                      id: a.id,
                      label:
                        (a.scope.start ?? s.calendar.start) +
                        " - " +
                        (a.scope.end ?? s.calendar.end),
                    })),
                ]}
                onChange={(v) => {
                  setAbsence(v);
                  setDoc(undefined);
                  const a = s.availability.find((a) => a.id === v);
                  if (a) {
                    setFrom(a.scope.start ?? s.calendar.start);
                    setEnd(a.scope.end ?? s.calendar.end);
                  }
                }}
              />
              <p className="hint">
                {t(
                  "The calendar will show generic unavailability. This form does not collect medical details.",
                )}
              </p>
            </>
          )}
          {!["RENAME", "REMOVE_ABSENCE"].includes(action) && <div className="row">
            <div data-guide={action === "REGENERATE" ? "regeneration.start" : "absence.start"}><Text
              label={t("Effective from")}
              type="date"
              value={from}
              onChange={(v) => {
                setFrom(v);
                setDoc(undefined);
              }}
            /></div>
            {["ABSENCE", "CLOSURE"].includes(action) && (
              <div data-guide="absence.end"><Text
                label={t("Through, inclusive")}
                type="date"
                value={end}
                onChange={(v) => {
                  setEnd(v);
                  setDoc(undefined);
                }}
              /></div>
            )}
          </div>}
          {["PERSON", "RENAME"].includes(action) && (
            <>
              <Text
                label={t("Colleague name")}
                value={name}
                onChange={(v) => {
                  setName(v);
                  setDoc(undefined);
                }}
              />
              {action === "PERSON" && <Select
                label={t("Role")}
                value={role}
                options={s.employeeTypes}
                onChange={(v) => {
                  setRole(v);
                  setDoc(undefined);
                }}
              />}
            </>
          )}
          {["PATTERN", "PERSON"].includes(action) && (
            <Select
              label={t("Work pattern")}
              value={pattern}
              options={[
                { id: "", label: t("Use automatic rules") },
                ...(s.workPatterns ?? []),
              ]}
              onChange={(v) => {
                setPattern(v);
                setDoc(undefined);
              }}
            />
          )}
          {action === "CONTRACT" && (
            <>
              <Select
                label={t("Contract attribute")}
                value={attribute}
                options={(s.attributeDefinitions ?? []).filter(
                  (a) => a.type === "ENUM",
                )}
                onChange={(v) => {
                  setAttribute(v);
                  setValue("");
                  setDoc(undefined);
                }}
              />
              <Select
                label={t("New contract")}
                value={value}
                options={(
                  s.attributeDefinitions?.find((a) => a.id === attribute)
                    ?.values ?? []
                ).map((v) => ({ id: String(v), label: String(v) }))}
                onChange={(v) => {
                  setValue(v);
                  setDoc(undefined);
                }}
              />
            </>
          )}
          {action === "HOURS" && (
            <>
              <Select
                label={t("Shift")}
                value={shift}
                options={s.shifts.filter((sh) => sh.kind === "WORKING")}
                onChange={(v) => {
                  setShift(v);
                  const sh = s.shifts.find((sh) => sh.id === v);
                  setIntervals(
                    sh?.intervals.length
                      ? sh.intervals
                      : (sh?.variants?.[0]?.intervals ?? []),
                  );
                  setDoc(undefined);
                }}
              />
              <IntervalEditor
                value={intervals}
                onChange={(v) => {
                  setIntervals(v);
                  setDoc(undefined);
                }}
              />
            </>
          )}
          {hard && (
            <label>
              <input
                type="checkbox"
                checked={authorize}
                onChange={(e) => {
                  setAuthorize(e.target.checked);
                  setDoc(undefined);
                }}
              />
              {t("I authorize this change to opening or working-time rules")}
            </label>
          )}
          {earliest && (
            <p className="warning">
              {t("Confirmed work is protected. Choose a date after {date}.", {
                date: earliest,
              })}
            </p>
          )}
          {error && (
            <div role="alert">
              {error.diagnostics.some((d) =>
                ["PROTECTED_ASSIGNMENT", "CLOSURE_PROTECTED_CONFLICT"].includes(
                  d.code,
                ),
              ) && (
                <p>
                  {t(
                    "This change affects protected work. Create a future revision proposal; the original calendar stays official until you publish its replacement.",
                  )}
                </p>
              )}
              {error.diagnostics.map((d) => (
                <p key={d.code}>{diagnostic(d)}</p>
              ))}
              {official &&
                !earliest &&
                error.diagnostics.some((d) =>
                  [
                    "PROTECTED_ASSIGNMENT",
                    "CLOSURE_PROTECTED_CONFLICT",
                  ].includes(d.code),
                ) && (
                  <button disabled={working} onClick={() => preview(true)}>
                    {t("Preview as a revision proposal")}
                  </button>
                )}
            </div>
          )}
          {archive && action !== "REGENERATE" && (!operator || operator.showOptions) && (
            <label>
              <input
                type="checkbox"
                checked={regenerate}
                onChange={(e) => setRegenerate(e.target.checked)}
              />
              {t("Regenerate the affected future dates after applying")}
            </label>
          )}
        </>
      ) : (
        <>
          <ul className="change-summary" data-guide={action === "REGENERATE" ? "regeneration.review" : "absence.review"}>
            {(action === "REGENERATE"
              ? [
                  t(
                    "Regenerate from {date}, preserving earlier and confirmed work.",
                    { date: affectedFrom },
                  ),
                ]
              : summarizeChanges(
                  review.document as unknown as Record<string, unknown>,
                  s,
                  t,
                )
            ).map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
          {review.proposal && (
            <p className="notice">
              {t(
                "This creates a future revision proposal. The original publication remains official until its replacement is explicitly published.",
              )}
            </p>
          )}
          {action === "REGENERATE" && <label><input type="checkbox" checked={searchMode === "AUTO"}
            onChange={(event) => setSearchMode(event.target.checked ? "AUTO" : "SINGLE")} />
            {t("Use all available resources to speed up calculation")}</label>}
          <p>
            {t("Confirmed work and its historical balances are preserved.")}
          </p>
          <details className="advanced-only">
            <summary>{t("Technical preview")}</summary>
            <pre>
              {JSON.stringify(
                {
                  ...(review.result.preview as Record<string, unknown>),
                  scenario: undefined,
                },
                null,
                2,
              )}
            </pre>
          </details>
        </>
      )}
    </Modal>
  );
}
