import { useEffect, useRef, useState } from "react";
import catalogue from "../operator-capabilities.json";
import { Icon } from "./icons";
import { useI18n } from "./i18n";
import type { Presentation } from "./calendar-export-model";

export type OperatorActionId = keyof typeof catalogue.actions;
type Guide = {
  launch: "AUTO" | "ON_REQUEST";
  steps: { target: string; instruction: string; completion: "CONTINUE" | "VALID_INPUT" }[];
};
export type OperatorAction = {
  id: OperatorActionId;
  label?: string;
  icon?: Parameters<typeof Icon>[0]["name"];
  showOptions?: boolean;
  defaults?: {
    view?: "week" | "month" | "day" | "horizon";
    period?: "WEEK" | "MONTH" | "HORIZON";
    layout?: Presentation["layout"];
    orientation?: Presentation["orientation"];
    compactHeader?: boolean;
    monthPerPage?: boolean;
    showLegendHours?: boolean;
    business?: string;
    employeeIds?: string[];
    shiftIds?: string[];
    showAbsences?: boolean;
    showRest?: boolean;
    showClosuresAndHolidays?: boolean;
    paper?: Presentation["paper"];
    mode?: Presentation["mode"];
    showPublishedDate?: boolean;
    showRevision?: boolean;
    days?: number;
  };
  guide?: Guide;
};
export type OperatorProfile = {
  format: "rostercore.operator-profile";
  schemaVersion: 1;
  name: string;
  initialAction: OperatorActionId;
  actions: OperatorAction[];
};
export type SearchMode = "AUTO" | "SINGLE" | "SCENARIO";
export const calculationAction = (id: OperatorActionId) => ["CALCULATE", "GENERATE", "EXTEND", "REGENERATE"].includes(id);
export const actionLabel = (id: OperatorActionId) => calculationAction(id) ? "Calculate shifts" : catalogue.actions[id].label;

export function OperatorSidebar({ profile, current, choose, expert }: {
  profile: OperatorProfile;
  current: OperatorActionId | undefined;
  choose: (action: OperatorActionId) => void;
  expert: () => void;
}) {
  const { t } = useI18n();
  const calculation = profile.actions.find((action) => action.id === "CALCULATE") ??
    profile.actions.find((action) => calculationAction(action.id));
  const actions = profile.actions.filter((action) => !calculationAction(action.id) || action === calculation);
  return <nav className="operator-actions" aria-label={t("Daily tasks")}>
    <strong>{profile.name}</strong>
    <div className="operator-task-list">
      {actions.map((action) => <button key={action.id} type="button"
      aria-current={current === action.id || (current && action === calculation && calculationAction(current)) ? "page" : undefined}
      onClick={() => choose(action.id)}>
      <Icon name={action.icon ?? catalogue.actions[action.id].icon as Parameters<typeof Icon>[0]["name"]} />
      {action.label ?? t(actionLabel(action.id))}
      </button>)}
    </div>
    <button className="quiet expert-link" type="button" onClick={expert}><Icon name="configuration" />{t("Expert management")}</button>
  </nav>;
}

export function GuidePanel({ guide }: { guide?: Guide }) {
  const { t } = useI18n();
  const panel = useRef<HTMLElement>(null);
  const [index, setIndex] = useState(guide?.launch === "AUTO" ? 0 : -1);
  const [found, setFound] = useState(false);
  const step = guide?.steps[index];
  useEffect(() => {
    if (!step || !panel.current) return;
    const surface = panel.current.closest("dialog") ?? panel.current.closest("main");
    if (!surface) return;
    const selector = '[data-guide="' + CSS.escape(step.target) + '"]';
    let target: HTMLElement | null | undefined;
    const bind = () => {
      const element = surface.querySelector<HTMLElement>(selector);
      if (element === target) return;
      target?.removeAttribute("data-guide-active");
      target = element;
      setFound(Boolean(target));
      if (target) {
        target.setAttribute("data-guide-active", "");
        target.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    };
    const complete = (event: Event) => {
      const control = event.target;
      if (step.completion !== "VALID_INPUT" || !(control instanceof HTMLElement) ||
          !target?.contains(control) ||
          !(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) ||
          (control instanceof HTMLInputElement && control.type === "search") ||
          !control.validity.valid || !control.value.trim()) return;
      setIndex((current) => current === index ? current + 1 : current);
    };
    bind();
    const observer = new MutationObserver(bind);
    observer.observe(surface, { childList: true, subtree: true });
    surface.addEventListener("change", complete);
    return () => {
      target?.removeAttribute("data-guide-active");
      observer.disconnect();
      surface.removeEventListener("change", complete);
    };
  }, [index, step]);
  if (!guide) return null;
  return <aside className="operator-guide" ref={panel} aria-label={t("Activity guide")}>
    {step ? <>
      <p role="status">{step.instruction}</p>
      {!found && <p className="hint">{t("Finish the current action to reach this step, or continue the guide.")}</p>}
      <div className="row">
        <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>{t("Back")}</button>
        <button type="button" onClick={() => setIndex(index + 1)}>{t(index + 1 === guide.steps.length ? "Finish guide" : "Continue")}</button>
        <button type="button" className="quiet" onClick={() => setIndex(-1)}>{t("Exit guide")}</button>
      </div>
    </> : <button type="button" className="quiet" onClick={() => setIndex(0)}>{t("Help me")}</button>}
  </aside>;
}
