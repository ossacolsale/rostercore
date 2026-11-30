"""Reviewed assignment changes and historical reconciliation through native archives."""
import copy
import unittest

import evolution as engine
from archives import created
from guided_planning import rotation_fixture


def action(scenario, catalogue, operation, *, dry=False, **fields):
    return engine.call("archives", scenario, dict(
        operation=operation, archives=catalogue, dryRun=dry, expectedRevision=scenario["revision"],
        at="2026-11-30T12:00:00Z", **fields))


def swap(left, right):
    return [{"employeeId": source["employeeId"], "date": source["date"], "shiftId": target["shiftId"]}
            for source, target in [(left, right), (right, left)]]


def choose(archive, day, shift, *, exclude=()):
    return next(row for row in archive["result"]["assignments"] if row["date"] == day
                and row["shiftId"] == shift and row["employeeId"] not in exclude)


def update(scenario, archives, source, edits, *, repair=False, dry=False, new_id="adjusted", **extra):
    dates = sorted(row["date"] for row in edits)
    return action(scenario, archives, "ADJUST", dry=dry, id=source["id"], newId=new_id,
                  archiveRevision=source["revision"], through=dates[-1],
                  changes=edits, repair=repair, **{"from": dates[0]}, **extra)


class Continuity(unittest.TestCase):
    def assertVerified(self, archive):
        self.assertEqual(engine.call("verify", archive["scenario"], archive["result"])["status"], "VERIFIED")

    def test_published_review_preference_and_atomic_multiple_people(self):
        scenario = rotation_fixture()
        source = created(scenario)
        published = action(scenario, [source], "PUBLISH", id=source["id"])
        current, official = published["scenario"], published["archives"][0]
        changes = swap(choose(source, "2026-11-09", "closing"), choose(source, "2026-11-09", "regular"))
        preview = update(current, [official], official, changes, dry=True)
        self.assertEqual(preview["status"], "PREVIEW", preview)
        self.assertTrue(preview["preview"]["official"])
        self.assertEqual(preview["archive"]["result"]["status"], "FEASIBLE")
        self.assertIn("FAIRNESS", preview["preview"]["preferences"])
        changes.extend(swap(choose(source, "2026-11-11", "closing"), choose(source, "2026-11-11", "regular")))
        applied = update(current, [official], official, changes)
        self.assertEqual(applied["status"], "ARCHIVED", applied)
        self.assertNotIn("scenario", applied)
        self.assertEqual(applied["archives"][0], official)
        self.assertEqual(len(applied["preview"]["changes"]), 4)
        proposal = applied["archive"]
        self.assertVerified(proposal)
        republish = action(current, applied["archives"], "PUBLISH", id=proposal["id"])
        self.assertEqual(republish["status"], "PUBLISHED", republish)
        self.assertEqual(republish["archives"][0]["state"], "SUPERSEDED")
        self.assertEqual(republish["scenario"]["history"], scenario["history"])

    def test_cross_date_swap_resolves_destination_variant(self):
        scenario = rotation_fixture(end="2026-11-11")
        scenario["constraints"] = []
        scenario["baseConstraintIds"] = []
        scenario["policies"] = []
        scenario["allowedShifts"] = []
        scenario["rotationRules"] = []
        scenario["shifts"][0]["variants"] = [
            dict(id="default", label="Default", priority=0, selector={}, scope={}, intervals=scenario["shifts"][0]["intervals"]),
            dict(id="wednesday", label="Wednesday", priority=1, selector={}, scope={"weekdays": [3]},
                 intervals=[{"start": "10:00", "end": "13:00", "endDayOffset": 0}]),
        ]
        scenario["publishedAssignments"] = [
            {"employeeId": "anna", "date": "2026-11-09", "shiftId": "regular"},
            {"employeeId": "anna", "date": "2026-11-11", "shiftId": "closing"},
        ]
        # Pin the source fixture only. The draft must be revalidated against the current rules.
        source = created(scenario)
        left = next(a for a in source["result"]["assignments"] if a["employeeId"] == "anna" and a["date"] == "2026-11-09")
        right = next(a for a in source["result"]["assignments"] if a["employeeId"] == "anna" and a["date"] == "2026-11-11")
        current = {**scenario, "publishedAssignments": []}
        adjusted = update(current, [source], source, swap(left, right))
        self.assertEqual(adjusted["status"], "ARCHIVED", adjusted)
        new = next(row["after"] for row in adjusted["preview"]["changes"] if row["date"] == "2026-11-11")
        self.assertEqual(new["variantId"], "wednesday")
        self.assertEqual(new["intervals"][0]["start"], "10:00")
        self.assertVerified(adjusted["archive"])

    def test_assisted_repair_keeps_the_reviewed_solution_and_surrounding_days(self):
        scenario = rotation_fixture()
        source = created(scenario)
        changed = choose(source, "2026-11-10", "closing")
        requested = [{key: changed[key] for key in ["employeeId", "date"]} | {"shiftId": "regular"}]
        self.assertEqual(update(scenario, [source], source, requested, dry=True)["status"], "INFEASIBLE")
        proposal = update(scenario, [source], source, requested, repair=True, dry=True)
        self.assertEqual(proposal["status"], "PREVIEW", proposal)
        self.assertGreaterEqual(len(proposal["preview"]["changes"]), 2)
        reviewed = proposal["archive"]["result"]
        accepted = update(scenario, [source], source, requested, repair=True,
                          reviewedAssignments=reviewed["assignments"],
                          reviewedWeeks=[dict(week=week["week"], profileId=week["profileId"])
                                         for week in reviewed["weekAssignments"]])
        self.assertEqual(accepted["status"], "ARCHIVED", accepted)
        self.assertEqual(accepted["archive"]["result"]["assignments"], reviewed["assignments"])
        self.assertTrue(all(change["date"] == "2026-11-10" for change in accepted["preview"]["changes"]))

    def test_hard_violation_can_be_observed_and_corrected(self):
        scenario = rotation_fixture()
        scenario["temporalRules"] = [dict(id="rest-from-closing", label="Avoid consecutive closes",
            type="FORBIDDEN_PAIR", selector={}, fromShiftIds=["closing"], toShiftIds=["closing"],
            offsetDays=1, scope={})]
        source = created(scenario)
        previous = choose(source, "2026-11-09", "closing")
        rest = next(row for row in source["result"]["assignments"] if row["date"] == "2026-11-10"
                    and row["employeeId"] == previous["employeeId"])
        closing = choose(source, "2026-11-10", "closing")
        pair = swap(rest, closing)
        forbidden = update(scenario, [source], source, pair, dry=True)
        self.assertEqual(forbidden["status"], "INFEASIBLE", forbidden)
        observed = action(scenario, [source], "RECONCILE", id=source["id"], archiveRevision=source["revision"],
                          through="2026-11-10", changes=pair, entryId="observed")
        self.assertEqual(observed["status"], "CONSOLIDATED", observed)
        official_actual = observed["scenario"]
        self.assertEqual(observed["archives"][0]["result"], source["result"])
        journal = official_actual["history"]["actualRevisions"]
        self.assertTrue(journal[0]["diagnostics"])
        solution = engine.call("solve", official_actual)
        self.assertIn(solution["status"], ["OPTIMAL", "FEASIBLE"], solution)
        self.assertFalse(any(row["employeeId"] == previous["employeeId"] and row["date"] == "2026-11-11" and
                             row["shiftId"] == "closing" for row in solution["assignments"]))
        self.assertEqual(engine.call("verify", official_actual, solution)["status"], "VERIFIED")
        future = action(official_actual, observed["archives"], "CREATE", id="later-calendar", result=solution,
                        createdAt="2026-11-30T12:00:00Z", source="test")
        corrected = action(official_actual, future["archives"], "RECTIFY", id=source["id"],
                           archiveRevision=observed["archives"][0]["revision"], through="2026-11-10",
                           changes=[
                               {"employeeId": row["employeeId"], "date": row["date"], "shiftId": row["shiftId"]}
                               for row in [rest, closing]], entryId="correction")
        self.assertEqual(corrected["status"], "CONSOLIDATED", corrected)
        self.assertEqual(corrected["archives"], future["archives"])
        self.assertEqual(len(corrected["scenario"]["history"]["actualRevisions"]), 2)
        saved = action(corrected["scenario"], corrected["archives"], "BACKUP", createdAt="2026-11-30T12:00:00Z")
        restored = action(scenario, [], "RESTORE", backup=saved["document"])
        self.assertEqual(restored["scenario"], corrected["scenario"])
        advanced = action(corrected["scenario"], corrected["archives"], "COMPLETE",
                          id="later-calendar", through="2026-11-11")
        self.assertEqual(advanced["status"], "CONSOLIDATED", advanced)
        self.assertEqual(advanced["scenario"]["history"]["actualRevisions"],
                         corrected["scenario"]["history"]["actualRevisions"])
        tampered = copy.deepcopy(corrected["scenario"])
        tampered["history"]["actualRevisions"][-1]["changes"][0]["before"] = None
        self.assertEqual(engine.call("validate", tampered)["diagnostics"][0]["code"], "ACTUAL_JOURNAL")

    def test_rectified_triplets_and_individual_ledger_are_replayed(self):
        scenario = rotation_fixture(3)
        scenario["rotationRules"][0]["size"] = 3
        source = created(scenario)
        done = action(scenario, [source], "COMPLETE", id=source["id"], through="2026-11-09")
        left = choose(source, "2026-11-09", "closing")
        right = choose(source, "2026-11-09", "regular")
        changed = action(done["scenario"], done["archives"], "RECTIFY", id=source["id"],
                         archiveRevision=done["archives"][0]["revision"], through="2026-11-09",
                         changes=swap(left, right), entryId="triplet")
        self.assertEqual(changed["status"], "CONSOLIDATED", changed)
        previous = done["scenario"]["history"]
        history = changed["scenario"]["history"]
        self.assertEqual(previous["fairnessSnapshots"], history["fairnessSnapshots"])
        trio = history["rotationSnapshots"][0]["combinations"][0]
        self.assertEqual(len(trio), 3)
        self.assertIn(right["employeeId"], trio)
        self.assertNotIn(left["employeeId"], trio)
        result = engine.call("solve", changed["scenario"])
        self.assertIn(result["status"], ["OPTIMAL", "FEASIBLE"], result)
        ledger = {person["employeeId"]: person["initialActual"] for person in result["fairness"][0]["employees"]}
        self.assertEqual(ledger[left["employeeId"]], 0)
        self.assertEqual(ledger[right["employeeId"]], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
