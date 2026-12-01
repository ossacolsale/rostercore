#include "rostercore/core.hpp"
#include <algorithm>
#include <functional>

namespace rostercore {
namespace {
constexpr auto path = "/rotationRules";

std::vector<int> targets(const Scenario &s, const Json &slot) {
  std::vector<int> result;
  for (const auto &id : slot["shiftIds"]) {
    auto shift = std::find_if(s.shifts.begin(), s.shifts.end(),
                              [&](const Shift &item) { return id == item.id; });
    if (shift == s.shifts.end() || shift->kind != "WORKING")
      throw Error("ROTATION_SHIFT", path, "Rotation targets must be working shift IDs: " + id.get<std::string>());
    result.push_back(int(shift - s.shifts.begin()));
  }
  return result;
}

std::string fingerprint(Json rule) {
  rule.erase("label");
  rule.erase("priority");
  return integrityHash(rule);
}

using DailyAssignments = std::map<int, std::map<int, int>>;
DailyAssignments dailyAssignments(const Scenario &s, const Json &assignments) {
  std::map<std::string, int> employees, shifts;
  for (size_t i = 0; i < s.employees.size(); ++i)
    employees[s.employees[i].id] = int(i);
  for (size_t i = 0; i < s.shifts.size(); ++i)
    shifts[s.shifts[i].id] = int(i);
  DailyAssignments result;
  for (const auto &a : assignments)
    result[day(a["date"])][employees.at(a["employeeId"])] = shifts.at(a["shiftId"]);
  return result;
}
} // namespace

std::vector<RotationOccurrence>
rotationOccurrences(const Scenario &s, const Json &rule, int d,
                    const std::string &profile, size_t limit,
                    const std::map<int, int> *actual) {
  if (d < day(rule["startOn"]) || s.excluded(d) || !s.matches(rule, d, profile))
    return {};
  auto candidates = [&](const Json &slot, const std::vector<int> &shiftIds) {
    std::vector<RotationMember> result;
    for (int employee : s.select(slot["selector"], d, {}, profile)) {
      std::vector<int> admissible;
      if (!actual)
        admissible = s.domain(employee, d, profile);
      else if (actual->contains(employee))
        admissible.push_back(actual->at(employee));
      std::vector<int> included;
      for (int shift : shiftIds)
        if (std::find(admissible.begin(), admissible.end(), shift) != admissible.end())
          included.push_back(shift);
      if (!included.empty()) result.push_back({employee, std::move(included)});
    }
    return result;
  };
  const bool ordered = rule.contains("positions");
  std::vector<RotationOccurrence> occurrences;
  std::vector<RotationMember> chosen;
  auto record = [&]() {
    if (occurrences.size() == limit)
      throw Error("ROTATION_LIMIT", path, "Rotation exceeds 50,000 candidate events across rules, days and profile choices. Narrow its scope, workforce or group size.");
    RotationKey key;
    for (const auto &member : chosen)
      key.push_back(s.employees[member.employee].id);
    if (!ordered) std::sort(key.begin(), key.end());
    occurrences.push_back({std::move(key), chosen});
  };
  if (ordered) {
    std::vector<std::vector<RotationMember>> slots;
    std::set<std::pair<int, int>> memberships;
    for (const auto &slot : rule["positions"]) {
      auto people = candidates(slot, targets(s, slot));
      if (people.empty()) return {};
      for (const auto &person : people)
        for (int shift : person.shifts)
          if (!memberships.emplace(person.employee, shift).second)
            throw Error("ROTATION_POSITION_OVERLAP", path, "An eligible person and shift matches more than one position on " + date(d) + ". Specify distinguishable shifts or roles.");
      slots.push_back(std::move(people));
    }
    chosen.resize(slots.size());
    std::vector<size_t> order;
    for (size_t i = 0; i < slots.size(); ++i) order.push_back(i);
    std::stable_sort(order.begin(), order.end(), [&](size_t a, size_t b) {
      return slots[a].size() < slots[b].size();
    });
    std::set<int> used;
    size_t branches = 0;
    std::function<void(size_t)> enumerate = [&](size_t step) {
      if (step == order.size()) return record();
      if (++branches > 6 * rotationOccurrenceLimit)
        throw Error("ROTATION_LIMIT", path, "Rotation position combinations exceed the candidate exploration limit. Narrow their eligible workforce.");
      const size_t slot = order[step];
      for (const auto &person : slots[slot]) {
        if (!used.insert(person.employee).second) continue;
        chosen[slot] = person;
        enumerate(step + 1);
        used.erase(person.employee);
      }
    };
    enumerate(0);
  } else {
    const size_t size = rule["size"];
    const auto &group = rule["group"];
    auto enumerateGroup = [&](const std::vector<int> &shifts) {
      auto people = candidates(group, shifts);
      std::function<void(size_t)> enumerate = [&](size_t begin) {
        if (chosen.size() == size) return record();
        for (size_t i = begin; i + size - chosen.size() <= people.size(); ++i) {
          chosen.push_back(people[i]);
          enumerate(i + 1);
          chosen.pop_back();
        }
      };
      enumerate(0);
    };
    auto shifts = targets(s, group);
    if (rule["event"] == "SHIFT")
      for (int shift : shifts) enumerateGroup({shift});
    else
      enumerateGroup(shifts);
  }
  return occurrences;
}

void validateRotations(const Scenario &s) {
  std::set<std::string> ids, employees, profiles;
  if (!s.source.contains("rotationRules") && !s.source["history"].contains("rotationSnapshots"))
    return;
  if (s.source["schemaVersion"] < 4)
    throw Error("SCHEMA_VERSION", path, "Rotation requires scenario schema 4.");
  for (const auto &person : s.employees) employees.insert(person.id);
  for (const auto &profile : s.source.value("weekProfiles", Json::array()))
    profiles.insert(profile["id"]);
  size_t limit = rotationOccurrenceLimit;
  for (const auto &rule : s.source.value("rotationRules", Json::array())) {
    if (!ids.insert(rule["id"]).second)
      throw Error("DUPLICATE_ID", path, "Each rotation rule must have a distinct ID.");
    day(rule["startOn"]);
    auto scope = rule.value("scope", Json::object());
    if (scope.contains("start")) day(scope["start"]);
    if (scope.contains("end")) day(scope["end"]);
    if (scope.contains("start") && scope.contains("end") && scope["end"] < scope["start"])
      throw Error("DATE_RANGE", path, "Rotation scope ends before it starts.");
    for (const auto &d : scope.value("excludedDates", Json::array())) day(d);
    for (const auto &profile : scope.value("weekProfileIds", Json::array()))
      if (!profiles.contains(profile))
        throw Error("REFERENCE", path, "Unknown rotation week profile: " + profile.get<std::string>());
    auto slots = rule.contains("positions") ? rule["positions"] : Json::array({rule["group"]});
    for (const auto &slot : slots) {
      targets(s, slot);
      const auto &selector = slot["selector"];
      s.select(selector);
      for (const auto &id : selector.value("employeeIds", Json::array()))
        if (!employees.contains(id)) throw Error("REFERENCE", path, "Unknown rotation employee: " + id.get<std::string>());
    }
    for (int d : s.days)
      for (const auto &profile : s.weekOptions(d).value("profileIds", Json::array()))
        limit -= rotationOccurrences(s, rule, d, profile, limit).size();
  }
  if (!s.source["history"].contains("rotationSnapshots")) return;
  std::set<std::pair<int, std::string>> actualCells;
  for (const auto &assignment : s.source["history"]["assignments"])
    actualCells.emplace(day(assignment["date"]), assignment["employeeId"]);
  std::set<std::tuple<std::string, std::string, int>> snapshots;
  for (const auto &snapshot : s.source["history"].value("rotationSnapshots", Json::array())) {
    int d = day(snapshot["date"]);
    if (d >= s.days.front() ||
        !snapshots.emplace(snapshot["ruleId"], snapshot["fingerprint"], d).second)
      throw Error("ROTATION_HISTORY", "/history/rotationSnapshots", "Rotation snapshots must be unique and precede the current horizon.");
    std::set<RotationKey> combinations;
    for (const auto &group : snapshot["combinations"]) {
      if (!combinations.insert(group.get<RotationKey>()).second)
        throw Error("ROTATION_HISTORY", "/history/rotationSnapshots", "Duplicate consolidated combination.");
      for (const auto &id : group)
        if (!actualCells.contains({d, id}))
          throw Error("ROTATION_HISTORY", "/history/rotationSnapshots", "A consolidated combination references a person without actual work that day.");
    }
  }
}

std::map<RotationKey, int> rotationHistory(const Scenario &s, const Json &rule) {
  std::map<RotationKey, int> result;
  auto key = fingerprint(rule);
  for (const auto &snapshot : s.source["history"].value("rotationSnapshots", Json::array()))
    if (snapshot["ruleId"] == rule["id"] && snapshot["fingerprint"] == key)
      for (const auto &members : snapshot["combinations"])
        ++result[members.get<RotationKey>()];
  return result;
}

Json rotationSnapshots(const Scenario &s, const Json &assignments, int through) {
  auto result = Json::array();
  const auto rules = s.source.value("rotationRules", Json::array());
  if (rules.empty()) return result;
  const auto days = dailyAssignments(s, assignments);
  for (const auto &rule : rules) {
    const auto key = fingerprint(rule);
    for (const auto &[d, cells] : days) {
      if (d > through) break;
      auto events = rotationOccurrences(s, rule, d, s.profile(d), rotationOccurrenceLimit, &cells);
      if (events.empty()) continue;
      std::vector<RotationKey> combinations;
      for (auto &event : events) combinations.push_back(std::move(event.members));
      std::sort(combinations.begin(), combinations.end());
      result.push_back({{"ruleId", rule["id"]}, {"date", date(d)}, {"fingerprint", key}, {"combinations", combinations}});
    }
  }
  return result;
}

Json rotationReport(const Scenario &s, const Json &assignments) {
  auto result = Json::array();
  const auto snapshots = rotationSnapshots(s, assignments, s.days.back());
  for (const auto &rule : s.source.value("rotationRules", Json::array())) {
    const auto prior = rotationHistory(s, rule);
    std::map<RotationKey, int> planned;
    for (const auto &snapshot : snapshots)
      if (snapshot["ruleId"] == rule["id"])
        for (const auto &members : snapshot["combinations"])
          ++planned[members.get<RotationKey>()];
    auto counts = Json::array();
    int total = 0, repetitions = 0;
    for (const auto &[members, occurrences] : planned) {
      int before = prior.contains(members) ? prior.at(members) : 0;
      repetitions += occurrences - (before == 0);
      total += occurrences;
      counts.push_back({{"members", members}, {"planned", occurrences}, {"completed", before}});
    }
    result.push_back({{"ruleId", rule["id"]}, {"distinct", planned.size()}, {"events", total},
                      {"repetitions", repetitions}, {"combinations", counts}});
  }
  return result;
}
} // namespace rostercore
