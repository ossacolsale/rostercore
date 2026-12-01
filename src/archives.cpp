#include "rostercore/core.hpp"
#include <algorithm>
#include <cmath>
#include <sstream>
namespace rostercore {
namespace {
Json portableNumbers(const Json &value) {
  if (value.is_array()) {
    Json result = Json::array();
    for (auto &x : value)
      result.push_back(portableNumbers(x));
    return result;
  }
  if (value.is_object()) {
    Json result = Json::object();
    for (auto it = value.begin(); it != value.end(); ++it)
      result[it.key()] = portableNumbers(it.value());
    return result;
  }
  if (value.is_number_float()) {
    double number = value.get<double>();
    if (std::isfinite(number) && std::trunc(number) == number &&
        std::abs(number) <= 9007199254740991.0)
      return Json(static_cast<int64_t>(number));
  }
  if (value.is_number_integer()) {
    long double number = value.get<long double>();
    if (std::abs(number) > 9007199254740991.0L)
      throw Error("NUMERIC_LIMIT", "/",
                  "Portable archives require exact JSON integers within the "
                  "JavaScript safe-integer range");
  }
  return value;
}
} // namespace
std::string integrityHash(const Json &document) {
  auto copy = portableNumbers(document);
  copy.erase("integrityHash");
  return sha256(copy.dump());
}
std::string configurationHash(const Json &scenario) {
  return scenario.value("schemaVersion", 1) >= 4 ? integrityHash(scenario)
                                                 : sha256(scenario.dump());
}
namespace {
std::string cell(const Json &a) {
  return a["employeeId"].get<std::string>() + ":" +
         a["date"].get<std::string>();
}
void seal(Json &a) { a["integrityHash"] = integrityHash(a); }
void ensure(bool ok, const std::string &code, const std::string &message) {
  if (!ok)
    throw Error(code, "/archives", message);
}
Json originalScenario(const Json &a) {
  auto original = Json::parse(a["scenarioEncoding"].get<std::string>());
  ensure(portableNumbers(original) == portableNumbers(a["scenario"]),
         "ARCHIVE_CONTEXT",
         "Original context encoding differs from its readable scenario");
  return original;
}
void checkArchive(const Json &a) {
  validateSchema(a, "schedule-archive");
  ensure(a["integrityHash"] == integrityHash(a), "ARCHIVE_INTEGRITY",
         "Archive integrity hash does not match its canonical content");
  auto s = originalScenario(a);
  auto &r = a["result"];
  validate(s);
  ensure(a["scenarioId"] == s["id"] && a["scenarioRevision"] == s["revision"],
         "ARCHIVE_IDENTITY",
         "Archive scenario identity/revision differs from its context");
  ensure(
      a["configurationHash"] == configurationHash(s) &&
          r.value("metadata", Json::object()).value("configurationHash", "") ==
              a["configurationHash"].get<std::string>(),
      "CONFIGURATION_MISMATCH",
      "Archive result does not belong to its original scenario");
  ensure(a["period"]["start"] == s["calendar"]["start"] &&
             a["period"]["end"] == s["calendar"]["end"],
         "ARCHIVE_PERIOD", "Archive period differs from its scenario");
  ensure(a["engineVersion"] == r["metadata"]["engineVersion"] &&
             a["solverVersion"] == r["metadata"]["backendVersion"],
         "ARCHIVE_VERSION",
         "Archive engine/backend metadata differs from its result");
  ensure(!a.contains("supersedesId") || a["supersedesId"] != a["id"],
         "ARCHIVE_REVISION", "A revision cannot supersede itself");
  ensure(r["status"] == "OPTIMAL" || r["status"] == "FEASIBLE",
         "ARCHIVE_INVALID",
         "Archive creation requires a feasible or optimal scheduling result");
  auto verified = verify(s, r);
  ensure(verified["status"] == "VERIFIED", "ARCHIVE_INVALID",
         "Archived schedule fails independent verification: " +
             verified["diagnostics"].dump());
  ensure(a["state"] != "COMPLETED" || a.contains("completedThrough"),
         "ARCHIVE_STATE",
         "Completed archives require an explicitly confirmed prefix");
  if (a.contains("completedThrough"))
    ensure(day(a["completedThrough"]) >= day(a["period"]["start"]) &&
               day(a["completedThrough"]) <= day(a["period"]["end"]),
           "ARCHIVE_PERIOD", "Completed prefix is outside the archived period");
  std::map<std::string, Json> assignments;
  for (auto &x : r["assignments"])
    assignments[cell(x)] = x;
  for (auto &x : a["publishedLocks"])
    ensure(assignments.contains(cell(x)) && assignments.at(cell(x)) == x,
           "ARCHIVE_LOCK",
           "Published lock differs from the archived assignment");
}
std::string immutableHash(const Json &a) {
  return integrityHash(Json{{"id", a["id"]},
                            {"scenarioEncoding", a["scenarioEncoding"]},
                            {"result", a["result"]},
                            {"period", a["period"]}});
}
void transition(Json &a, const std::string &state, const std::string &at) {
  if (a["state"] != state) {
    a["state"] = state;
    a["revision"] = a["revision"].get<int>() + 1;
    a["events"].push_back({{"state", state}, {"at", at}});
  }
  seal(a);
}
void archiveState(Json &s) {
  s["schemaVersion"] = 4;
  if (!s.contains("archiveState"))
    s["archiveState"] = {{"publishedIds", Json::array()},
                         {"completedIds", Json::array()}};
}
bool has(const Json &ids, const Json &id) {
  return std::find(ids.begin(), ids.end(), id) != ids.end();
}
void add(Json &ids, const Json &id) {
  if (!has(ids, id))
    ids.push_back(id);
}
void remove(Json &ids, const Json &id) {
  Json next = Json::array();
  for (auto &x : ids)
    if (x != id)
      next.push_back(x);
  ids = next;
}
void identities(const Json &s, const Json &a) {
  ensure(s["id"] == a["scenarioId"], "ARCHIVE_SCENARIO",
         "Archive belongs to another scenario; explicitly restore its context "
         "or a workspace backup");
  std::set<std::string> employees, shifts;
  for (auto &e : s["employees"])
    employees.insert(e["id"]);
  for (auto &t : s["shifts"])
    shifts.insert(t["id"]);
  for (auto &x : a["result"]["assignments"])
    ensure(employees.contains(x["employeeId"]) && shifts.contains(x["shiftId"]),
           "ARCHIVE_REFERENCE",
           "Missing stable employee/shift identifier; restore the archived "
           "context or perform an explicit migration");
}
void publish(Json &s, Json &a, Json &catalogue, const std::string &at) {
  identities(s, a);
  ensure(a["state"] != "SUPERSEDED", "ARCHIVE_STATE",
         "A superseded revision cannot be published again");
  archiveState(s);
  if (has(s["archiveState"]["publishedIds"], a["id"]) &&
      a["state"] != "SUPERSEDED") {
    bool intact = true;
    for (auto &x : a["publishedLocks"])
      if (day(x["date"]) >= day(s["calendar"]["start"])) {
        bool present = false;
        for (auto &lock : s["publishedAssignments"])
          present |= lock == x;
        intact &= present;
      }
    if (intact) {
      seal(a);
      return;
    }
  }
  if (a.contains("supersedesId")) {
    bool found = false;
    for (auto &old : catalogue)
      if (old["id"] == a["supersedesId"]) {
        ensure(old["state"] != "SUPERSEDED" &&
                   has(s["archiveState"]["publishedIds"], old["id"]),
               "ARCHIVE_REVISION",
               "Revise the currently active publication, not a stale or "
               "reference revision");
        found = true;
        std::set<std::string> keys;
        for (auto &x : old["publishedLocks"])
          keys.insert(cell(x));
        Json kept = Json::array();
        for (auto &x : s["publishedAssignments"])
          if (!keys.contains(cell(x)) ||
              day(x["date"]) < day(s["calendar"]["start"]))
            kept.push_back(x);
        s["publishedAssignments"] = kept;
        transition(old, "SUPERSEDED", at);
        remove(s["archiveState"]["publishedIds"], old["id"]);
      }
    ensure(found, "ARCHIVE_REVISION", "The superseded archive is missing");
  }
  std::map<std::string, Json> locks;
  for (auto &x : s["publishedAssignments"])
    locks[cell(x)] = x;
  for (auto &x : a["result"]["assignments"])
    if (day(x["date"]) >= day(s["calendar"]["start"])) {
      auto key = cell(x);
      ensure(!locks.contains(key) || locks.at(key) == x, "ARCHIVE_OVERLAP",
             "Publication conflicts with an official locked assignment; create "
             "an explicit revision");
      locks[key] = x;
    }
  s["publishedAssignments"] = Json::array();
  for (auto &[key, value] : locks) {
    (void)key;
    s["publishedAssignments"].push_back(value);
  }
  a["publishedLocks"] = a["result"]["assignments"];
  add(s["archiveState"]["publishedIds"], a["id"]);
  s.erase("proposal");
  if (a["source"] == "manual-adjustment" || a["source"] == "reviewed-recalculation")
    s.erase("replanning");
  validate(s);
  int first = std::max(day(s["calendar"]["start"]), day(a["period"]["start"])),
      last = std::min(day(s["calendar"]["end"]), day(a["period"]["end"]));
  if (first <= last) {
    Json probe = s, r = a["result"];
    probe["calendar"]["start"] = date(first);
    probe["calendar"]["end"] = date(last);
    r.erase("fairness");
    r.erase("quality");
    r.erase("workload");
    r.erase("rotations");
    r.erase("phases");
    for (auto key :
         {"assignments", "coverage", "calendarStates", "calendarDays"})
      if (r.contains(key)) {
        Json keep = Json::array();
        for (auto &row : r[key])
          if (day(row["date"]) >= first && day(row["date"]) <= last)
            keep.push_back(row);
        r[key] = keep;
      }
    if (r.contains("weekAssignments")) {
      Json weeks = Json::array();
      for (auto row : r["weekAssignments"])
        if (isoMonday(day(row["week"])) >= isoMonday(first) &&
            isoMonday(day(row["week"])) <= isoMonday(last)) {
          row.erase("origin");
          weeks.push_back(row);
        }
      r["weekAssignments"] = weeks;
    }
    auto checked = verify(probe, r);
    ensure(checked["status"] == "VERIFIED", "ARCHIVE_CURRENT_CONFLICT",
           "Archived assignments are incompatible with the current "
           "workforce/calendar: " +
               checked["diagnostics"].dump());
  }
  transition(a, a.contains("completedThrough") ? "COMPLETED" : "PUBLISHED", at);
  seal(a);
}
void complete(Json &s, Json &a, const std::string &through,
              const std::string &at) {
  identities(s, a);
  ensure(a["state"] != "SUPERSEDED", "ARCHIVE_STATE",
         "Complete the active revision, not a superseded plan");
  ensure(!a.contains("completedThrough") ||
             day(through) >= day(a["completedThrough"]),
         "ARCHIVE_COMPLETION", "Completed history cannot be moved backwards");
  for (const auto &locked : s["publishedAssignments"])
    ensure(locked["date"] < s["calendar"]["start"] || locked["date"] >= a["period"]["start"],
           "ACTUAL_GAP", "Confirm the earlier unrecorded official days before confirming this calendar.");
  auto replay = consolidate(originalScenario(a), a["result"], through);
  ensure(replay["status"] == "CONSOLIDATED", "ARCHIVE_COMPLETION",
         "Cannot independently replay the completed prefix");
  auto incoming = replay["scenario"]["history"];
  // Replay confirmed deviations when advancing the same archive's prefix.
  auto reconciled = s["history"].value("actualRevisions", Json::array());
  std::set<std::string> editedDays;
  std::map<std::string, Json> replayedCells;
  for (const auto &row : incoming["assignments"])
    replayedCells[cell(row)] = row;
  const auto sourceHash = immutableHash(a);
  for (const auto &entry : reconciled)
    for (const auto &change : entry["changes"])
      if (day(change["date"]) <= day(through) &&
          (change["date"] < a["period"]["start"] ||
           (entry["archiveId"] == a["id"] && entry["contextHash"] == sourceHash))) {
          editedDays.insert(change["date"]);
          if (change["after"].is_null()) replayedCells.erase(cell(change));
          else replayedCells[cell(change)] = change["after"];
      }
  incoming["assignments"] = Json::array();
  for (const auto &[key, row] : replayedCells) incoming["assignments"].push_back(row);
  for (auto &actual : incoming["assignments"])
    for (auto &official : s["publishedAssignments"])
      if (cell(actual) == cell(official))
        ensure(actual == official, "ARCHIVE_OVERLAP",
               "Completed work conflicts with a protected official assignment; "
               "reconcile the publication through an explicit revision first");
  std::map<std::string, Json> cells;
  for (auto &x : s["history"]["assignments"])
    cells[cell(x)] = x;
  for (auto &x : incoming["assignments"]) {
    auto key = cell(x);
    ensure(
        !cells.contains(key) || cells.at(key) == x, "ARCHIVE_HISTORY_CONFLICT",
        "Imported completed work conflicts with existing actual assignments");
    cells[key] = x;
  }
  s["history"]["assignments"] = Json::array();
  for (auto &[key, value] : cells) {
    (void)key;
    s["history"]["assignments"].push_back(value);
  }
  std::map<std::string, Json> snapshots;
  for (auto &x : s["history"]["fairnessSnapshots"])
    snapshots[x["objectiveId"].get<std::string>() + ":" +
              x["date"].get<std::string>()] = x;
  for (auto &x : incoming["fairnessSnapshots"]) {
    auto key = x["objectiveId"].get<std::string>() + ":" +
               x["date"].get<std::string>();
    ensure(!snapshots.contains(key) || snapshots.at(key) == x,
           "HISTORY_REBUILD_REQUIRED",
           "Participation snapshots differ; rebuild explicitly from original "
           "dated contexts");
    snapshots[key] = x;
  }
  s["history"]["fairnessSnapshots"] = Json::array();
  for (auto &[key, value] : snapshots) {
    (void)key;
    s["history"]["fairnessSnapshots"].push_back(value);
  }
  auto rotations = s["history"].value("rotationSnapshots", Json::array());
  for (const auto &snapshot : incoming.value("rotationSnapshots", Json::array())) {
    if (editedDays.contains(snapshot["date"])) continue;
    auto existing = std::find_if(rotations.begin(), rotations.end(), [&](const Json &row) {
      return row["ruleId"] == snapshot["ruleId"] && row["fingerprint"] == snapshot["fingerprint"] &&
             row["date"] == snapshot["date"];
    });
    ensure(existing == rotations.end() || *existing == snapshot, "ROTATION_HISTORY",
           "Consolidated combinations differ from the original dated archive.");
    if (existing == rotations.end()) rotations.push_back(snapshot);
  }
  if (!rotations.empty()) s["history"]["rotationSnapshots"] = rotations;
  int stop = std::max(day(through), s["history"].contains("through")
                                        ? day(s["history"]["through"])
                                        : day(through));
  s["history"]["through"] = date(stop);
  s["calendar"]["start"] =
      date(std::max(day(s["calendar"]["start"]), stop + 1));
  if (day(s["calendar"]["end"]) < day(s["calendar"]["start"]))
    s["calendar"]["end"] = s["calendar"]["start"];
  if (replay["scenario"].contains("weekConfiguration")) {
    if (!s.contains("weekConfiguration"))
      s["weekConfiguration"] = {{"manual", Json::array()},
                                {"recurrences", Json::array()},
                                {"frequencies", Json::array()},
                                {"history", Json::array()}};
    auto &weeks = s["weekConfiguration"]["history"];
    for (auto &w : replay["scenario"]["weekConfiguration"]["history"]) {
      bool found = false;
      for (auto &old : weeks)
        if (isoMonday(day(old["week"])) == isoMonday(day(w["week"]))) {
          ensure(old["profileId"] == w["profileId"], "ARCHIVE_HISTORY_CONFLICT",
                 "Consolidated week choices conflict");
          found = true;
        }
      if (!found)
        weeks.push_back(w);
    }
  }
  Json locks = Json::array();
  for (auto &x : s["publishedAssignments"])
    if (day(x["date"]) > stop)
      locks.push_back(x);
  s["publishedAssignments"] = locks;
  archiveState(s);
  add(s["archiveState"]["completedIds"], a["id"]);
  if (stop >= day(a["period"]["end"]))
    remove(s["archiveState"]["publishedIds"], a["id"]);
  bool advancing = a.contains("completedThrough") &&
                   day(through) > day(a["completedThrough"]);
  bool wasCompleted = a["state"] == "COMPLETED";
  a["completedThrough"] = through;
  if (advancing && wasCompleted) {
    a["revision"] = a["revision"].get<int>() + 1;
    a["events"].push_back(
        {{"state", "COMPLETED"}, {"at", at}, {"completedThrough", through}});
  }
  transition(a, "COMPLETED", at);
  if (!wasCompleted)
    a["events"].back()["completedThrough"] = through;
  seal(a);
  validate(s);
  Scenario check(s);
  for (auto &p : check.activePolicies)
    historicalLedger(check, p["objective"]);
}
Json makeDraft(const Json &scenario, const Json &result, const Json &id,
               const Json &at, const Json &source, const Json &supersedes = nullptr) {
  Json a = {
      {"format", "rostercore.schedule-archive"},
      {"schemaVersion", 1},
      {"id", id},
      {"revision", 1},
      {"scenarioId", scenario["id"]},
      {"scenarioRevision", scenario["revision"]},
      {"configurationHash", configurationHash(scenario)},
      {"engineVersion", result["metadata"]["engineVersion"]},
      {"solverVersion", result["metadata"]["backendVersion"]},
      {"period",
       {{"start", scenario["calendar"]["start"]},
        {"end", scenario["calendar"]["end"]}}},
      {"state", "DRAFT"},
      {"createdAt", at},
      {"source", source},
      {"scenario", scenario},
      {"scenarioEncoding", scenario.dump()},
      {"result", result},
      {"publishedLocks", Json::array()},
      {"events",
       Json::array({{{"state", "DRAFT"}, {"at", at}}})}};
  if (!supersedes.is_null())
    a["supersedesId"] = supersedes;
  else if (scenario.contains("proposal"))
    a["supersedesId"] = scenario["proposal"]["supersedesId"];
  seal(a);
  checkArchive(a);
  return a;
}

using CellMap = std::map<std::pair<std::string, std::string>, Json>;
std::pair<std::string, std::string> assignmentKey(const Json &row) {
  return {row["employeeId"], row["date"]};
}
CellMap assignmentIndex(const Json &assignments) {
  CellMap result;
  for (const auto &row : assignments) result[assignmentKey(row)] = row;
  return result;
}
Json assignmentRows(const CellMap &index) {
  auto rows = Json::array();
  for (const auto &[key, value] : index)
    if (!value.is_null()) rows.push_back(value);
  return rows;
}
Json difference(const CellMap &before, const CellMap &after) {
  auto keys = before;
  keys.insert(after.begin(), after.end());
  auto rows = Json::array();
  for (const auto &[key, value] : keys) {
    auto a = before.contains(key) ? before.at(key) : Json(nullptr);
    auto b = after.contains(key) ? after.at(key) : Json(nullptr);
    if (a != b)
      rows.push_back({{"employeeId", key.first}, {"date", key.second},
                      {"before", a}, {"after", b}});
  }
  return rows;
}
void checkEdits(const Scenario &s, const Json &changes, int first, int last) {
  std::set<std::pair<std::string, std::string>> cells;
  for (const auto &row : changes) {
    int d = day(row["date"]);
    ensure(d >= first && d <= last, "ASSIGNMENT_DATE", "A change is outside the reviewed dates.");
    ensure(cells.insert(assignmentKey(row)).second, "ASSIGNMENT_DUPLICATE",
           "Each person and date can be changed once per proposal.");
    ensure(std::any_of(s.employees.begin(), s.employees.end(), [&](const Employee &p) { return row["employeeId"] == p.id; }),
           "REFERENCE", "Unknown person in the requested changes.");
    ensure(row["shiftId"].is_null() ||
           std::any_of(s.shifts.begin(), s.shifts.end(), [&](const Shift &t) { return row["shiftId"] == t.id; }),
           "REFERENCE", "Unknown shift in the requested changes.");
  }
}
std::set<std::string> changedPreferences(const Json &before, const Json &after) {
  std::set<std::string> result;
  auto worse = [](const Json &a, const Json &b) {
    return checked(a["numerator"], b["denominator"], true) <
           checked(b["numerator"], a["denominator"], true);
  };
  for (const auto &previous : before.value("fairness", Json::array()))
    for (const auto &now : after.value("fairness", Json::array()))
      if (previous["objectiveId"] == now["objectiveId"])
        for (auto it = previous["metrics"].begin(); it != previous["metrics"].end(); ++it)
          if (now["metrics"].contains(it.key()) && worse(it.value(), now["metrics"][it.key()]))
            result.insert("FAIRNESS");
  for (const auto &previous : before.value("rotations", Json::array()))
    for (const auto &now : after.value("rotations", Json::array()))
      if (previous["ruleId"] == now["ruleId"] && now["repetitions"] > previous["repetitions"])
        result.insert("ROTATION");
  for (const auto &previous : before.value("workload", Json::array()))
    for (const auto &now : after.value("workload", Json::array()))
      if (previous["ruleId"] == now["ruleId"] && previous["employeeId"] == now["employeeId"] &&
          now["mode"] == "SOFT" && now["penalty"] > previous["penalty"])
        result.insert("SPACING");
  return result;
}

Json adjustedDraft(Json context, const Json &base, const Json *official,
                   const Json &request, const std::string &at) {
  const int first = day(request["from"]), last = day(request["through"]);
  const bool repair = request["repair"];
  ensure(base["state"] != "SUPERSEDED" &&
         day(base["period"]["start"]) <= day(context["calendar"]["start"]) &&
         (day(base["period"]["end"]) >= day(context["calendar"]["end"]) ||
          (repair && last == day(context["calendar"]["end"]) && day(base["period"]["end"]) >= first - 1)) &&
         first >= day(context["calendar"]["start"]) && last <= day(context["calendar"]["end"]) && first <= last,
         "ASSIGNMENT_PERIOD", "Choose a saved calendar that covers the current planning horizon and the selected dates.");
  ensure(repair || !request["changes"].empty(), "ASSIGNMENT_EMPTY", "Add at least one assignment change.");
  checkEdits(Scenario(context), request["changes"], first, last);
  auto before = assignmentIndex(base["result"]["assignments"]);
  const std::string begin = context["calendar"]["start"], end = context["calendar"]["end"];
  for (auto it = before.begin(); it != before.end(); )
    if (it->first.second < begin || it->first.second > end) it = before.erase(it);
    else ++it;
  auto pinned = before;
  if (repair) {
    for (auto it = pinned.begin(); it != pinned.end(); ) {
      int d = day(it->first.second);
      if (d >= first && d <= last) it = pinned.erase(it);
      else ++it;
    }
  }
  for (const auto &row : request["changes"]) pinned[assignmentKey(row)] = row;
  // The archive carries proposal context. The workspace retains its official locks
  // until publication of the replacement.
  if (official) {
    const auto previousLocks = assignmentIndex((*official)["publishedLocks"]);
    const auto keptInProposal = assignmentIndex(base["scenario"]["publishedAssignments"]);
    auto locks = Json::array();
    for (const auto &locked : context["publishedAssignments"]) {
      int d = day(locked["date"]);
      const auto key = assignmentKey(locked);
      const bool reviewedEarlier = base["id"] != (*official)["id"] &&
          !keptInProposal.contains(key);
      if ((!reviewedEarlier && (d < first || d > last)) ||
          !previousLocks.contains(key) || previousLocks.at(key) != locked)
        locks.push_back(locked);
    }
    context["publishedAssignments"] = locks;
    const auto earlier = base["scenario"].value("proposal", Json::object());
    const std::string from = request["from"];
    context["proposal"] = {{"supersedesId", (*official)["id"]},
                           {"from", std::min(from, earlier.value("from", from))}};
  } else {
    context.erase("proposal");
  }
  context.erase("replanning");
  context["schemaVersion"] = 4;
  auto weeks = Json::array();
  for (const auto &week : base["result"].value("weekAssignments", Json::array())) {
    int d = day(week["week"]);
    if (d >= isoMonday(day(begin)) && d <= day(end) &&
        (!repair || (d < first && first > day(begin)) || (d + 6 > last && last < day(end))))
      weeks.push_back(week);
  }
  auto fixed = Json::array();
  for (const auto &[key, value] : pinned) fixed.push_back(value);
  const bool reviewed = request.contains("reviewedAssignments");
  if (reviewed) {
    auto saved = assignmentIndex(request["reviewedAssignments"]);
    ensure(saved.size() == request["reviewedAssignments"].size() && request.contains("reviewedWeeks"),
           "ASSIGNMENT_REVIEW", "Review the repaired calendar again.");
    for (const auto &[key, row] : pinned) {
      auto found = saved.find(key);
      ensure(row["shiftId"].is_null() ? found == saved.end() :
          found != saved.end() && found->second["shiftId"] == row["shiftId"] &&
          (!row.contains("intervals") || found->second["intervals"] == row["intervals"]),
          "ASSIGNMENT_REVIEW", "The reviewed repair does not preserve the requested and protected assignments.");
    }
    for (const auto &[key, row] : saved)
      ensure(pinned.contains(key) || (day(key.second) >= first && day(key.second) <= last),
             "ASSIGNMENT_REVIEW", "The repair introduces an assignment outside the selected dates.");
    fixed = request["reviewedAssignments"];
    for (const auto &week : request["reviewedWeeks"]) weeks.push_back(week);
  }
  auto result = solveWithAssignments(context, fixed, weeks, request["from"], request["through"], repair && !reviewed);
  if (result["status"] != "FEASIBLE" && result["status"] != "OPTIMAL")
    return result;
  auto out = response("PREVIEW");
  out["archive"] = makeDraft(context, result, request["newId"], at,
                            repair ? "reviewed-recalculation" : "manual-adjustment");
  out["preview"] = {{"changes", difference(before, assignmentIndex(result["assignments"]))},
                    {"preferences", changedPreferences(base["result"], result)},
                    {"official", official != nullptr}};
  return out;
}

Json reconcileActual(Json &current, Json &archive, const Json &request, const std::string &at) {
  const bool correction = request["operation"] == "RECTIFY";
  const int stop = day(request["through"]);
  const int start = day(archive["period"]["start"]);
  const int currentStart = day(current["calendar"]["start"]);
  ensure(stop >= start && stop <= day(archive["period"]["end"]), "ACTUAL_PERIOD",
         "Choose a date within the saved calendar.");
  const auto sourceHash = immutableHash(archive);
  auto journal = current["history"].value("actualRevisions", Json::array());
  for (const auto &entry : journal)
    ensure(entry["id"] != request["entryId"], "ACTUAL_DUPLICATE", "This change has already been recorded.");
  if (correction) {
    ensure(archive.contains("completedThrough") && stop <= day(archive["completedThrough"]) &&
           current.contains("archiveState") && has(current["archiveState"]["completedIds"], archive["id"]),
           "ACTUAL_CONTEXT", "Open the original completed calendar to correct its actual work.");
  } else {
    ensure(start <= currentStart && stop >= currentStart, "ACTUAL_GAP",
           "Choose a calendar that covers the first unconfirmed day before recording this period.");
  }

  auto dated = originalScenario(archive);
  Scenario old(dated);
  resolveResultWeeks(old, archive["result"]);
  checkEdits(old, request["changes"], correction ? start : currentStart, stop);
  std::set<std::string> affected;
  for (const auto &edit : request["changes"]) affected.insert(edit["date"]);
  auto base = assignmentIndex(archive["result"]["assignments"]);
  for (const auto &entry : journal) {
    if (entry["archiveId"] == archive["id"] && entry["contextHash"] == sourceHash) {
      for (const auto &row : entry["changes"]) {
        if (row["after"].is_null()) base.erase(assignmentKey(row));
        else base[assignmentKey(row)] = row["after"];
      }
    }
  }

  if (!correction) complete(current, archive, request["through"], at);
  auto actual = assignmentIndex(current["history"]["assignments"]);
  // Rebuild a day only when its source accounts for all its recorded cells.
  // This avoids mixing different dated workforce contexts.
  auto affectedCells = [&](const CellMap &index) {
    CellMap cells;
    for (const auto &[key, row] : index)
      if (affected.contains(key.second)) cells[key] = row;
    return cells;
  };
  ensure(affectedCells(base) == affectedCells(actual), "ACTUAL_CONTEXT",
         "The recorded days differ from this calendar and its revisions. Open their original context.");
  const auto before = affectedCells(actual);
  for (const auto &row : request["changes"]) {
    const auto key = assignmentKey(row);
    if (row["shiftId"].is_null()) {
      actual.erase(key);
      continue;
    }
    const int d = day(row["date"]);
    auto person = std::find_if(old.employees.begin(), old.employees.end(),
                              [&](const Employee &e) { return e.id == key.first; });
    auto shift = std::find_if(old.shifts.begin(), old.shifts.end(), [&](const Shift &t) { return row["shiftId"] == t.id; });
    auto concrete = old.intervals(int(person - old.employees.begin()), d, int(shift - old.shifts.begin()));
    ensure(!concrete.is_null(), "ACTUAL_INTERVALS",
           "No original dated hours exist for this person and shift. Recover the dated context first.");
    auto assignment = row;
    assignment["intervals"] = concrete["intervals"];
    assignment["variantId"] = concrete["id"];
    if (!old.profile(d).empty()) assignment["weekProfileId"] = old.profile(d);
    actual[key] = assignment;
  }
  auto edited = affectedCells(actual);
  auto changes = difference(before, edited);
  ensure(!changes.empty(), "ASSIGNMENT_EMPTY", "There are no differences to record.");

  // Compare neighboring actual intervals as facts. Overnight work across two
  // dates cannot be entered twice for the same person.
  auto nextHistory = assignmentRows(actual);
  for (const auto &[key, row] : edited) {
    int d = day(key.second);
    auto extent = [&](const Json &a) {
      return requirementSpans(old, Json{{"intervals", a.value("intervals", Json::array())}}, day(a["date"]));
    };
    auto spans = extent(row);
    for (int delta : {-1, 1}) {
      auto neighbor = actual.find({key.first, date(d + delta)});
      if (neighbor == actual.end()) continue;
      // Earlier native archives can omit concrete intervals. In that case the
      // immutable original variant supplies them for the structural check.
      auto adjacent = neighbor->second;
      if (!adjacent.contains("intervals")) {
        auto e = std::find_if(old.employees.begin(), old.employees.end(), [&](const Employee &p) { return p.id == key.first; });
        auto t = std::find_if(old.shifts.begin(), old.shifts.end(), [&](const Shift &s) { return adjacent["shiftId"] == s.id; });
        ensure(e != old.employees.end() && t != old.shifts.end(), "ACTUAL_CONTEXT", "Missing original neighboring assignment context.");
        auto concrete = old.intervals(int(e - old.employees.begin()), d + delta, int(t - old.shifts.begin()));
        ensure(!concrete.is_null(), "ACTUAL_CONTEXT", "Missing original neighboring assignment hours.");
        adjacent["intervals"] = concrete["intervals"];
      }
      for (const auto &[left, right] : spans)
        for (const auto &[otherLeft, otherRight] : extent(adjacent))
          ensure(std::max(left, otherLeft) >= std::min(right, otherRight),
                 "ACTUAL_OVERLAP", "Actual work intervals for the same person overlap across two dates.");
    }
  }

  // Audit the observed part of the original horizon as a fixed plan. The
  // verdict is evidence on the receipt, never a condition for observed work.
  auto audit = dated;
  audit["calendar"]["end"] = request["through"];
  audit["publishedAssignments"] = Json::array();
  audit.erase("replanning");
  audit.erase("proposal");
  audit["search"]["maxTimeSeconds"] = 2;
  audit["search"]["workers"] = 1;
  audit["search"]["deterministic"] = true;
  auto auditRows = Json::array(), auditWeeks = Json::array();
  for (const auto &[key, row] : actual)
    if (day(row["date"]) >= start && day(row["date"]) <= stop) auditRows.push_back(row);
  for (const auto &week : archive["result"].value("weekAssignments", Json::array()))
    if (day(week["week"]) <= stop) auditWeeks.push_back(week);
  auto diagnostics = Json::array();
  auto record = [&](const Json &item) {
    diagnostics.push_back({{"code", item["code"]}, {"path", item["path"]}, {"message", item["message"]}});
  };
  try {
    auto checked = solveWithAssignments(audit, auditRows, auditWeeks, audit["calendar"]["start"], request["through"], false);
    for (const auto &diagnostic : checked["diagnostics"]) record(diagnostic);
    if (checked["status"] != "FEASIBLE" && diagnostics.empty())
      record({{"code", "ACTUAL_CHECK_UNPROVED"}, {"path", "/changes"},
              {"message", "Compatibility with planning rules could not be established."}});
  } catch (const Error &error) {
    record({{"code", error.code}, {"path", error.path}, {"message", error.what()}});
  }

  current["history"]["assignments"] = nextHistory;
  auto rotations = Json::array();
  for (const auto &row : current["history"].value("rotationSnapshots", Json::array()))
    if (!affected.contains(row["date"])) rotations.push_back(row);
  for (const auto &row : rotationSnapshots(old, assignmentRows(edited), stop))
    rotations.push_back(row);
  if (!rotations.empty() || current["history"].contains("rotationSnapshots"))
    current["history"]["rotationSnapshots"] = rotations;
  auto entry = Json{{"schemaVersion", 1}, {"id", request["entryId"]}, {"archiveId", archive["id"]},
                    {"contextHash", sourceHash}, {"sourceArchiveRevision", request["archiveRevision"]},
                    {"recordedRevision", current["revision"].get<int>() + 1}, {"at", at}, {"mode", request["operation"]},
                    {"through", request["through"]}, {"changes", changes}, {"diagnostics", diagnostics}};
  if (request.contains("reason")) entry["reason"] = request["reason"];
  current["schemaVersion"] = 4;
  current["history"]["actualRevisions"].push_back(entry);
  validate(current);
  Scenario continuity(current);
  for (const auto &policy : continuity.activePolicies)
    historicalLedger(continuity, policy["objective"]);
  return entry;
}
std::string quoted(std::string text) {
  if (!text.empty() &&
      (text[0] == '=' || text[0] == '+' || text[0] == '-' || text[0] == '@'))
    text = "'" + text;
  std::string out = "\"";
  for (char c : text) {
    out += c;
    if (c == '\"')
      out += '\"';
  }
  return out + "\"";
}
std::string csv(const Json &a) {
  std::map<std::string, std::string> names, shifts;
  for (auto &e : a["scenario"]["employees"])
    names[e["id"]] = e["label"];
  for (auto &s : a["scenario"]["shifts"])
    shifts[s["id"]] = s["label"];
  std::ostringstream out;
  out << "Date,Employee ID,Employee,Shift ID,Shift,Actual intervals,Week "
         "profile\r\n";
  for (auto &x : a["result"]["assignments"])
    out << quoted(x["date"]) << ',' << quoted(x["employeeId"]) << ','
        << quoted(names[x["employeeId"]]) << ',' << quoted(x["shiftId"]) << ','
        << quoted(shifts[x["shiftId"]]) << ','
        << quoted(x.value("intervals", Json::array()).dump()) << ','
        << quoted(x.value("weekProfileId", "")) << "\r\n";
  return out.str();
}
} // namespace
Json archiveOperation(const Json &scenario, const Json &request) {
  validate(scenario);
  validateSchema(request, "archive-request");
  Json current = scenario, catalogue = request["archives"];
  std::set<std::string> ids;
  for (auto &a : catalogue) {
    checkArchive(a);
    ensure(ids.insert(a["id"]).second, "ARCHIVE_IDENTITY",
           "Duplicate archive IDs in the workspace");
  }
  const std::string operation = request["operation"],
                    at = request.value("at", "unspecified");
  bool dry = request["dryRun"];
  bool read = operation == "OPEN" || operation == "CSV" ||
              operation == "VIEW" || operation == "BACKUP";
  if (!read)
    ensure(request.contains("expectedRevision") &&
               request["expectedRevision"] == scenario["revision"],
           "REVISION_CONFLICT",
           "The scenario changed after this archive operation was prepared");
  auto find = [&](const Json &id) -> Json & {
    for (auto &a : catalogue)
      if (a["id"] == id)
        return a;
    throw Error("ARCHIVE_REFERENCE", "/archives",
                "Unknown archive ID: " + id.get<std::string>());
  };
  auto out = response(dry ? "PREVIEW" : "IMPORTED");
  Json overlap = Json::array();
  if (operation == "CREATE") {
    auto a = makeDraft(scenario, request["result"], request["id"], request["createdAt"],
                       request["source"], request.value("supersedesId", Json(nullptr)));
    ensure(!ids.contains(a["id"]), "ARCHIVE_IDENTITY",
           "Choose a new ID for every generated revision");
    catalogue.push_back(a);
    out["archive"] = a;
    if (!dry)
      out["status"] = "ARCHIVED";
  } else if (operation == "ADJUST") {
    auto &base = find(request["id"]);
    identities(current, base);
    ensure(base["revision"] == request["archiveRevision"], "REVISION_CONFLICT",
           "The saved calendar changed. Review the changes again.");
    ensure(!ids.contains(request["newId"]), "ARCHIVE_IDENTITY", "Choose a new revision ID.");
    auto publications = current.value("archiveState", Json::object()).value("publishedIds", Json::array());
    const Json *official = has(publications, base["id"]) ? &base : nullptr;
    if (!official && base.contains("supersedesId") && has(publications, base["supersedesId"]))
      official = &find(base["supersedesId"]);
    auto adjusted = adjustedDraft(current, base, official, request, at);
    if (adjusted["status"] != "PREVIEW" || dry) return adjusted;
    catalogue.push_back(adjusted["archive"]);
    adjusted["status"] = "ARCHIVED";
    adjusted["archives"] = catalogue;
    return adjusted;
  } else if (operation == "IMPORT") {
    Json incoming = request["archive"];
    checkArchive(incoming);
    const std::string mode = request["mode"];
    if (mode == "RESTORE_CONTEXT")
      current = originalScenario(incoming);
    else
      identities(current, incoming);
    for (auto &a : catalogue)
      if (a["id"] != incoming["id"] &&
          a["scenarioId"] == incoming["scenarioId"] &&
          day(a["period"]["start"]) <= day(incoming["period"]["end"]) &&
          day(incoming["period"]["start"]) <= day(a["period"]["end"]))
        overlap.push_back({{"id", a["id"]}, {"state", a["state"]}});
    if (ids.contains(incoming["id"])) {
      auto &old = find(incoming["id"]);
      ensure(immutableHash(old) == immutableHash(incoming), "ARCHIVE_IDENTITY",
             "This archive ID already identifies different immutable content");
    } else
      catalogue.push_back(incoming);
    auto &a = find(incoming["id"]);
    if (mode == "PUBLISH")
      publish(current, a, catalogue, at);
    else if (mode == "COMPLETE") {
      ensure(incoming.contains("completedThrough"), "ARCHIVE_COMPLETION",
             "Only an explicitly completed prefix can be imported into actual "
             "history");
      complete(current, a, incoming["completedThrough"], at);
    }
    out["archive"] = a;
  } else if (operation == "PUBLISH") {
    auto &a = find(request["id"]);
    publish(current, a, catalogue, at);
    out["archive"] = a;
    if (!dry)
      out["status"] = "PUBLISHED";
  } else if (operation == "COMPLETE") {
    auto &a = find(request["id"]);
    complete(current, a, request["through"], at);
    out["archive"] = a;
    if (!dry)
      out["status"] = "CONSOLIDATED";
  } else if (operation == "RECONCILE" || operation == "RECTIFY") {
    auto &base = find(request["id"]);
    identities(current, base);
    ensure(base["revision"] == request["archiveRevision"], "REVISION_CONFLICT",
           "The saved calendar changed. Review actual work again.");
    ensure(request.contains("at"), "ACTUAL_TIMESTAMP", "Record when the actual work was confirmed.");
    auto entry = reconcileActual(current, base, request, at);
    out["preview"] = {{"actual", entry}, {"needsReview", Json::array()}};
    for (const auto &other : catalogue)
      if (other["scenarioId"] == current["id"] && other["state"] != "SUPERSEDED" &&
          other["period"]["end"] >= current["calendar"]["start"])
        out["preview"]["needsReview"].push_back(other["id"]);
    if (!dry) {
      current["revision"] = scenario["revision"].get<int>() + 1;
      out["scenario"] = current;
      out["archives"] = catalogue;
      out["status"] = "CONSOLIDATED";
    }
    return out;
  } else if (operation == "REBUILD_HISTORY") {
    Json contexts = {{"format", "rostercore.history-contexts"},
                     {"schemaVersion", 1},
                     {"scenarios", Json::array()}};
    std::set<std::string> dates;
    for (auto &actual : current["history"]["assignments"])
      dates.insert(actual["date"]);
    const auto journal = current["history"].value("actualRevisions", Json::array());
    for (auto &atDate : dates) {
      const Json *found = nullptr;
      const Json *origin = nullptr;
      for (const auto &entry : journal)
        if (std::any_of(entry["changes"].begin(), entry["changes"].end(),
                        [&](const Json &change) { return change["date"] == atDate; }))
          origin = &entry;
      for (auto &a : catalogue)
        if (a["scenarioId"] == current["id"] &&
            a.contains("completedThrough") &&
            a["period"]["start"].get<std::string>() <= atDate &&
            a["completedThrough"].get<std::string>() >= atDate) {
          if (origin) {
            if ((*origin)["archiveId"] == a["id"] && (*origin)["contextHash"] == immutableHash(a)) {
              found = &a;
              break;
            }
            continue;
          }
          bool same = true;
          for (auto &actual : current["history"]["assignments"])
            if (actual["date"] == atDate) {
              bool match = false;
              for (auto &row : a["result"]["assignments"])
                match |= row == actual;
              same &= match;
            }
          if (same) {
            found = &a;
            break;
          }
        }
      ensure(found != nullptr, "ARCHIVE_CONTEXT_REQUIRED",
             "No completed archive supplies the original eligibility context "
             "for " +
                 atDate +
                 ". Import original historical contexts explicitly; no quota "
                 "weights were guessed.");
      auto context = originalScenario(*found);
      if (context.contains("weekConfiguration"))
        for (const auto &week : (*found)["result"].value("weekAssignments", Json::array()))
          if (day(week["week"]) == isoMonday(day(atDate)) && week["profileId"] != "") {
            auto &history = context["weekConfiguration"]["history"];
            if (std::none_of(history.begin(), history.end(), [&](const Json &row) { return row["week"] == week["week"]; }))
              history.push_back({{"week", week["week"]}, {"profileId", week["profileId"]}});
          }
      context["calendar"]["start"] = atDate;
      context["calendar"]["end"] = atDate;
      context["history"] = {{"assignments", Json::array()},
                            {"fairnessSnapshots", Json::array()}};
      context["publishedAssignments"] = Json::array();
      context.erase("replanning");
      context.erase("proposal");
      // Explicit reconstruction uses today's category membership over actual
      // historical shifts, while retaining the archived workforce, hours,
      // availability and weekly context.
      for (auto &shift : context["shifts"])
        for (auto &now : current["shifts"])
          if (shift["id"] == now["id"])
            shift["fairnessTags"] = now.value("fairnessTags", Json::array());
      context["schemaVersion"] = 4;
      contexts["scenarios"].push_back(context);
    }
    auto rebuilt = rebuildHistory(current, contexts, false);
    ensure(rebuilt.contains("scenario"), "ARCHIVE_CONTEXT_REQUIRED",
           "Historical reconstruction failed: " + rebuilt.dump());
    auto candidate = rebuilt["scenario"];
    candidate["revision"] = current["revision"];
    current = candidate;
    out["preview"]["historyRebuilt"] = true;
  } else if (operation == "REVISE") {
    auto &a = find(request["id"]);
    identities(current, a);
    ensure(a["state"] == "PUBLISHED" || a["state"] == "COMPLETED",
           "ARCHIVE_STATE", "Create a revision from an official calendar");
    int from = day(request["from"]);
    ensure(from >= day(current["calendar"]["start"]) &&
               from <= day(a["period"]["end"]),
           "ARCHIVE_PERIOD",
           "A proposal can change only unconsolidated future dates");
    std::set<std::string> keys;
    for (auto &x : a["publishedLocks"])
      if (day(x["date"]) >= from)
        keys.insert(cell(x));
    Json kept = Json::array();
    for (auto &x : current["publishedAssignments"])
      if (!keys.contains(cell(x)))
        kept.push_back(x);
    current["publishedAssignments"] = kept;
    current["schemaVersion"] = 4;
    current["proposal"] = {{"supersedesId", a["id"]},
                           {"from", request["from"]}};
  } else if (operation == "OPEN") {
    auto &a = find(request["id"]);
    out["status"] = "OPENED";
    out["restoredSchedule"] = {{"scenario", originalScenario(a)},
                               {"result", a["result"]},
                               {"archiveId", a["id"]},
                               {"scenarioEncoding", a["scenarioEncoding"]}};
  } else if (operation == "VIEW") {
    out["status"] = "EXPORTED";
    out["document"] = calendarView(find(request["id"]), request["options"]);
  } else if (operation == "CSV") {
    out["status"] = "EXPORTED";
    if (request.contains("options")) {
      out["document"] = calendarView(find(request["id"]), request["options"]);
      out["csv"] = calendarViewCsv(out["document"]);
    } else
      out["csv"] = csv(find(request["id"]));
  } else if (operation == "BACKUP") {
    Json backup = {{"format", "rostercore.workspace-backup"},
                   {"schemaVersion", 1},
                   {"scenario", scenario},
                   {"archives", catalogue},
                   {"createdAt", request["createdAt"]}};
    seal(backup);
    out["status"] = "EXPORTED";
    out["document"] = backup;
  } else if (operation == "RESTORE") {
    auto backup = request["backup"];
    validateSchema(backup, "workspace-backup");
    ensure(backup["integrityHash"] == integrityHash(backup),
           "ARCHIVE_INTEGRITY", "Workspace backup hash does not match");
    validate(backup["scenario"]);
    std::set<std::string> restoredIds;
    for (auto &a : backup["archives"]) {
      checkArchive(a);
      ensure(restoredIds.insert(a["id"]).second, "ARCHIVE_IDENTITY",
             "Backup contains duplicate archive IDs");
    }
    current = backup["scenario"];
    catalogue = backup["archives"];
    if (!dry)
      out["status"] = "RESTORED";
  }
  bool changed = current != scenario;
  if (changed && operation != "RESTORE")
    current["revision"] = scenario["revision"].get<int>() + 1;
  validate(current);
  bool rebuiltHistory = operation == "REBUILD_HISTORY";
  out["preview"] = {
      {"historyRebuilt", rebuiltHistory},
      {"operation", operation},
      {"overlappingCalendars", overlap},
      {"scenarioChanged", changed},
      {"beforeRevision", scenario["revision"]},
      {"afterRevision", current["revision"]},
      {"historyAssignmentsBefore", scenario["history"]["assignments"].size()},
      {"historyAssignmentsAfter", current["history"]["assignments"].size()},
      {"publishedLocksBefore", scenario["publishedAssignments"].size()},
      {"publishedLocksAfter", current["publishedAssignments"].size()},
      {"archiveCount", catalogue.size()}};
  if (dry) {
    out["preview"]["scenario"] = current;
    out["preview"]["archives"] = catalogue;
  } else if (!read) {
    out["archives"] = catalogue;
    if (changed)
      out["scenario"] = current;
  }
  return out;
}
} // namespace rostercore
