"""Native recurring exclusion, combination objective and historical replay regressions."""
import copy
import unittest

import evolution as engine
from change_sets import apply, base


def rotation_fixture(count=2, end="2026-11-13"):
    scenario = base()
    scenario["calendar"]["end"] = end
    scenario["search"]["maxTimeSeconds"] = 8
    scenario["dutyRequirements"] = []
    scenario["spacingRules"] = []
    scenario["constraints"] = [dict(
        id="required-closing",
        scope={"weekdays": [1, 2, 3, 4, 5]},
        expression=dict(op="COUNT", shiftId="closing", comparison="EQ", selector={}, count=count),
    )]
    scenario["baseConstraintIds"] = ["required-closing"]
    scenario["rotationRules"] = [dict(
        id="changing-team", event="SHIFT", priority=1, startOn=scenario["calendar"]["start"],
        size=2, group={"selector": {}, "shiftIds": ["closing"]},
    )]
    return scenario


class GuidedPlanning(unittest.TestCase):
    def solve(self, scenario):
        result = engine.call("solve", scenario)
        self.assertEqual(result["status"], "OPTIMAL", result.get("diagnostics"))
        self.assertEqual(engine.call("verify", scenario, result)["status"], "VERIFIED")
        return result

    def test_pairs_preserve_optimal_fairness_and_replay_phase(self):
        scenario = rotation_fixture()
        original = copy.deepcopy(scenario)
        del original["rotationRules"]
        old = self.solve(original)
        result = self.solve(scenario)
        self.assertEqual(old["fairness"][0]["metrics"], result["fairness"][0]["metrics"])
        self.assertEqual(result["phases"][-1]["metric"], "COMBINATION_REPETITIONS")
        report = result["rotations"][0]
        self.assertEqual((report["events"], report["distinct"], report["repetitions"]), (5, 5, 0))
        result["phases"][-1]["valueScaled"] += 1
        self.assertIn("ROTATION_MISMATCH", [d["code"] for d in engine.call("verify", scenario, result)["diagnostics"]])

    def test_triples_subgroups_and_distinguishable_positions(self):
        scenario = rotation_fixture(3, "2026-11-11")
        scenario["policies"] = []
        group = scenario["rotationRules"][0]
        scenario["rotationRules"] += [
            {**group, "id": "triples", "size": 3, "priority": 2},
            dict(id="roles", event="DAY", startOn=group["startOn"], priority=3, positions=[
                dict(selector={}, shiftIds=["closing"]),
                dict(selector={}, shiftIds=["regular"]),
            ]),
        ]
        scenario["availability"] = [dict(id="leave", selector={"employeeIds": ["anna"]},
                                         scope={"start": "2026-11-09", "end": "2026-11-09"}, state="ABSENT")]
        result = self.solve(scenario)
        self.assertEqual([item["events"] for item in result["rotations"]], [9, 3, 15])
        assignments = {(item["date"], item["employeeId"]): item["shiftId"] for item in result["assignments"]}
        self.assertNotIn(("2026-11-09", "anna"), assignments)
        for combination in result["rotations"][2]["combinations"]:
            a, b = combination["members"]
            self.assertTrue(any(assignments.get((d, a)) == "closing" and assignments.get((d, b)) == "regular"
                                for d, _ in assignments))

    def test_confirmed_occurrences_only_contribute_across_periods(self):
        scenario = rotation_fixture(end="2026-11-10")
        scenario["policies"] = []
        scenario["rotationRules"][0]["group"]["selector"]["employeeIds"] = ["anna", "sara"]
        scenario["allowedShifts"].append(dict(id="lock-selection", selector={"employeeIds": ["anna", "sara"]},
                                              shiftIds=["closing"], scope={}, allowRequiredRest=True))
        result = self.solve(scenario)
        report = result["rotations"][0]
        self.assertEqual((report["events"], report["distinct"], report["repetitions"]), (2, 1, 1))
        done = engine.call("consolidate", scenario, result, "2026-11-09")["scenario"]
        self.assertEqual(len(done["history"]["rotationSnapshots"]), 1)
        later = self.solve(done)
        self.assertEqual(later["rotations"][0]["combinations"][0]["completed"], 1)
        self.assertEqual(later["rotations"][0]["repetitions"], 1)

    def test_recurring_profile_exclusion_respects_override_and_manual_dates(self):
        scenario = rotation_fixture(end="2026-12-13")
        scenario["policies"] = []
        scenario["rotationRules"] = []
        calendar = scenario["calendar"]
        calendar["excludedWeekProfileIds"] = ["special"]
        calendar["excludedDates"] = ["2026-11-18"]
        scenario["weekConfiguration"]["recurrences"] = [dict(
            id="four-weeks", label="Rotating profiles", anchor="2026-11-09", validFrom="2026-11-09",
            sequence=["special", "ordinary", "ordinary", "ordinary"],
        )]
        scenario["weekConfiguration"]["manual"] = [dict(
            week="2026-11-09", profileId="ordinary", overrideRecurrence=True,
            reason="Holiday staffing", waiveFrequencyIds=[],
        )]
        result = self.solve(scenario)
        excluded = {item["date"] for item in result["calendarStates"] if item["state"] == "EXCLUDED"}
        self.assertEqual(excluded, {"2026-11-18", *(f"2026-12-{d:02}" for d in range(7, 14))})
        self.assertTrue(all(a["date"] not in excluded for a in result["assignments"]))
        scenario["weekConfiguration"]["recurrences"] = []
        scenario["weekConfiguration"]["automatic"] = {"profileIds": ["ordinary", "special"], "validFrom": "2026-11-09"}
        self.assertEqual(engine.call("validate", scenario)["diagnostics"][0]["code"], "WEEK_EXCLUSION_AMBIGUOUS")

    def test_typed_change_and_candidate_limit(self):
        scenario = rotation_fixture()
        rule = scenario.pop("rotationRules")[0]
        change = dict(format="rostercore.scenario-change-set", schemaVersion=1, id="create-rotation",
                      scenarioId=scenario["id"], expectedRevision=scenario["revision"], allowHardRuleChanges=True,
                      operations=[{"op": "CREATE_ROTATION_RULE", "value": rule}])
        preview = apply(scenario, change, dry=True)
        self.assertEqual(preview["status"], "PREVIEW")
        self.assertEqual(preview["preview"]["scenario"]["rotationRules"], [rule])
        scenario["rotationRules"] = [{**rule, "size": 6}]
        for i in range(25):
            scenario["employees"].append({**scenario["employees"][0], "id": f"synthetic-{i}"})
        validation = engine.call("validate", scenario)
        self.assertEqual(validation["diagnostics"][0]["code"], "ROTATION_LIMIT")


if __name__ == "__main__":
    unittest.main(verbosity=2)
