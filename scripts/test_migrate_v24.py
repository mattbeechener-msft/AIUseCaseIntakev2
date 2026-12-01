"""Offline contracts for the 2.4 migration's pure decisions."""

import json
import unittest

import migrate_v24 as M

B = M.B
RATES = {"sams_hourlycost": 75, "sams_agentlicensingcost": 250, "sams_workflowlicensingcost": 100, "sams_creditcostper1000": 10, "_transactioncurrencyid_value": "usd"}


def case(**values):
    return {"sams_usecaseid": "case", "sams_usecasenumber": "AUC-1", "sams_estimatedmonthlycredits": 15000, "sams_hourssavedpermonth": 80, "sams_recommendedtool": B + 3, **values}


def estimate(**values):
    return {"sams_financeestimateid": "est", "sams_cashsavedpermonth": 100, "sams_hourlycostoverride": None, "sams_monthlylicensingcost": None,
            "sams_consumptioncostoverride": None, "sams_projectcostforecast": 15000, "sams_othermonthlycost": 0, "sams_costtemplate": None,
            "_transactioncurrencyid_value": "usd", "sams_useplatformcredits": True, **values}


class MigrationTests(unittest.TestCase):
    def test_economic_benefit_needs_only_hours_and_the_hourly_cost(self):
        # 80 h x 12 x $75 + $100 x 12 = 73,200, the same benefit the ROI worked example uses.
        self.assertEqual(M.annual_benefit(case(), estimate(), RATES), 73200)
        self.assertEqual(M.annual_benefit(case(), None, RATES), 72000)
        self.assertEqual(M.annual_benefit(case(), estimate(sams_cashsavedpermonth=None, sams_projectcostforecast=None), RATES), 72000)
        self.assertEqual(M.annual_benefit(case(), estimate(sams_hourlycostoverride=90), RATES), 80 * 12 * 90 + 1200)
        self.assertIsNone(M.annual_benefit(case(sams_hourssavedpermonth=None), estimate(), RATES))
        self.assertIsNone(M.annual_benefit(case(), estimate(_transactioncurrencyid_value="eur"), RATES))

    def test_roi_matches_the_app_forecast_worked_example(self):
        # code-app/tests/finance.test.ts: benefit 73,200; cost 19,800; ROI 53,400 / 19,800.
        self.assertEqual(M.forecast_roi(case(), estimate(), RATES), round(53400 / 19800 * 100, 1))

    def test_finance_adjusted_hours_replace_the_solutioning_estimate_in_the_business_case(self):
        adjusted = estimate(sams_hoursoverride=40)
        self.assertEqual(M.usable_hours(case(), adjusted), 40)
        self.assertEqual(M.usable_hours(case(), adjusted | {"sams_hoursoverride": 0}), 0, "zero is a real adjustment, not blank")
        self.assertEqual(M.usable_hours(case(), estimate()), 80)
        self.assertEqual(M.usable_hours(case(), None), 80)
        self.assertEqual(M.annual_benefit(case(), adjusted, RATES), 40 * 12 * 75 + 1200)
        self.assertEqual(M.forecast_roi(case(), adjusted, RATES), round((40 * 12 * 75 + 1200 - 19800) / 19800 * 100, 1))
        self.assertEqual(M.forecast_roi(case(sams_hourssavedpermonth=None), adjusted, RATES), M.forecast_roi(case(), adjusted, RATES))

    def test_roi_is_unknown_when_any_input_is_unknown_or_currency_differs(self):
        self.assertIsNone(M.forecast_roi(case(sams_hourssavedpermonth=None), estimate(), RATES))
        self.assertIsNone(M.forecast_roi(case(), estimate(sams_cashsavedpermonth=None), RATES))
        self.assertIsNone(M.forecast_roi(case(), estimate(_transactioncurrencyid_value="eur"), RATES))
        self.assertIsNone(M.forecast_roi(case(), estimate(), {**RATES, "sams_creditcostper1000": None}))

    def test_cash_roi_ignores_redeployable_time_and_needs_no_hours(self):
        # Same cost as the worked example (19,800); cash only: 1,200 a year -> (1,200 - 19,800) / 19,800.
        self.assertEqual(M.forecast_cash_roi(case(), estimate(), RATES), round((1200 - 19800) / 19800 * 100, 1))
        self.assertEqual(M.forecast_cash_roi(case(sams_hourssavedpermonth=None), estimate(sams_cashsavedpermonth=3000), RATES), round((36000 - 19800) / 19800 * 100, 1))
        self.assertIsNone(M.forecast_cash_roi(case(), estimate(sams_cashsavedpermonth=None), RATES))
        self.assertIsNone(M.forecast_cash_roi(case(), estimate(sams_cashsavedpermonth=0), RATES), "a time-only case has no cash ROI, not -100%")
        self.assertIsNone(M.forecast_cash_roi(case(), estimate(sams_projectcostforecast=None), RATES))
        self.assertEqual(M.annual_cash_benefit(estimate(), RATES), 1200)
        self.assertIsNone(M.annual_cash_benefit(estimate(sams_cashsavedpermonth=None), RATES))
        self.assertIsNone(M.annual_cash_benefit(None, RATES))

    def test_roi_uses_finance_credit_override_and_case_price(self):
        base = M.forecast_roi(case(), estimate(), RATES)
        cheaper = M.forecast_roi(case(), estimate(sams_useplatformcredits=False, sams_creditsmonthlyoverride=5000), RATES)
        priced = M.forecast_roi(case(), estimate(sams_creditpriceper1000=20), RATES)
        self.assertGreater(cheaper, base)
        self.assertLess(priced, base)

    def test_workflow_template_uses_workflow_licensing_default(self):
        workflow = M.forecast_roi(case(sams_recommendedtool=M.WORKFLOW_TOOL), estimate(), RATES)
        agent = M.forecast_roi(case(), estimate(), RATES)
        self.assertGreater(workflow, agent)

    def test_redundant_consumption_override_is_cleared(self):
        action, changes, _ = M.classify_consumption(case(sams_estimatedmonthlycredits=18000), estimate(sams_consumptioncostoverride=180), RATES)
        self.assertEqual(action, "clear-redundant")
        self.assertEqual(changes, {"sams_consumptioncostoverride": None})

    def test_zero_credit_override_moves_to_other_running_costs(self):
        action, changes, _ = M.classify_consumption(case(sams_estimatedmonthlycredits=0), estimate(sams_consumptioncostoverride=150, sams_othermonthlycost=200), RATES)
        self.assertEqual(action, "move-to-other")
        self.assertEqual(changes, {"sams_othermonthlycost": 350, "sams_consumptioncostoverride": None})

    def test_differing_or_unknown_overrides_are_left_for_finance(self):
        self.assertEqual(M.classify_consumption(case(sams_estimatedmonthlycredits=75000), estimate(sams_consumptioncostoverride=81000), RATES)[0], "finance-review")
        self.assertEqual(M.classify_consumption(case(sams_estimatedmonthlycredits=None), estimate(sams_consumptioncostoverride=5), RATES)[0], "finance-review")
        self.assertEqual(M.classify_consumption(case(), estimate(), RATES)[0], "none")

    def test_migration_preserves_cost_totals_exactly(self):
        lines = M.cost_lines(case(), estimate(sams_monthlylicensingcost=450, sams_projectcostforecast=65000))
        self.assertEqual([(line["kind"], line["quantity"] * line["unit"]) for line in lines], [(B, 450), (B + 1, 65000)])
        self.assertEqual(M.cost_lines(case(), estimate(sams_projectcostforecast=None)), [])

    def test_band_thresholds_match_the_rubric(self):
        self.assertEqual([M.band_for(value) for value in (0, 750, 24999, 25000, 250000, 250001, None)], [B, B + 1, B + 1, B + 2, B + 2, B + 3, None])

    def test_quadrant_uses_three_or_more_as_high_and_matches_the_app(self):
        self.assertEqual(M.QUADRANT_CUTOFF, 3)
        self.assertEqual([M.quadrant_for(*pair) for pair in [(4, 4), (3, 3), (3, 2), (2, 4), (1, 1), (None, 4), (4, 0)]], [B, B, B + 1, B + 2, B + 3, None, None])

    def test_connector_summary_uses_included_plans_then_target_systems(self):
        assessments = [
            {"_sams_usecaseid_assessment_value": "case", "_sams_connectorid_assessment_value": "sp", "sams_planprotocol": 3, "sams_appliedincluded": True},
            {"_sams_usecaseid_assessment_value": "case", "_sams_connectorid_assessment_value": "old", "sams_planprotocol": 3, "sams_appliedincluded": False},
            {"_sams_usecaseid_assessment_value": "case", "_sams_connectorid_assessment_value": "sp", "sams_planprotocol": 2},
        ]
        names = {"sp": "SharePoint", "old": "Removed"}
        self.assertEqual(M.connector_summary("case", assessments, names, []), "SharePoint")
        self.assertEqual(M.connector_summary("other", assessments, names, [{"_sams_usecaseid_value": "other", "sams_name": "SAP"}]), "SAP")
        self.assertIsNone(M.connector_summary("none", assessments, names, []))

    def test_events_are_keyed_for_idempotency_and_only_from_recorded_facts(self):
        reviews = [
            {"sams_domainreviewid": "r1", "_sams_usecaseid_value": "case", "sams_domain": B + 3, "sams_reviewedon": "2026-10-20T00:00:00Z", "sams_appliedstate": M.COMPLETED, "sams_applieddecision": B + 1},
            {"sams_domainreviewid": "r2", "_sams_usecaseid_value": "case", "sams_domain": B + 2, "sams_reviewedon": "2026-10-22T00:00:00Z", "sams_appliedstate": M.COMPLETED, "sams_applieddecision": B},
            {"sams_domainreviewid": "r3", "_sams_usecaseid_value": "case", "sams_domain": B + 1, "sams_reviewedon": None, "sams_appliedstate": B + 2},
        ]
        events = M.case_events(case(createdon="2026-10-01T00:00:00Z"), reviews, [], {}, [])
        self.assertEqual([item["key"] for item in events], ["case:submitted", "case:forecast", "r1:stage", "r2:decision"])
        self.assertEqual(events[2]["team"], "security")
        self.assertEqual(events[3]["title"], "Final decision: Accepted")
        self.assertEqual(len({item["key"] for item in events}), len(events))
    def test_step_subset_never_writes_excluded_finance_data(self):
        calls = []

        class Client:
            def call(self, method, path, body=None):
                calls.append((method, path))

        migration = M.Migration(Client(), apply=True, steps=["summary", "events"])
        migration.write("PATCH", "sams_financeestimates(est)", {"sams_consumptioncostoverride": None}, "consumption")
        migration.write("POST", "sams_financecostlines", {}, "costlines")
        migration.write("PATCH", "sams_usecases(case)", {"sams_connectorsummary": "SharePoint"}, "summary")
        migration.write("POST", "sams_caseevents", {}, "events")
        self.assertEqual(calls, [("PATCH", "sams_usecases(case)"), ("POST", "sams_caseevents")])
        self.assertEqual(M.Migration(Client(), apply=False).write("POST", "sams_caseevents", {}, "events"), None)
        self.assertEqual(len(calls), 2)

    def test_snapshot_backfill_adds_scores_in_the_coordinator_format_and_keeps_other_keys(self):
        raw = json.dumps({"v": 2, "finance": "{\"hours\":{\"hours\":80}}", "outcomes": "[\"Faster é\"]"})
        updated = json.loads(M.snapshot_with_scores(case(sams_assessmentinputsnapshot=raw, sams_valuescore=4, sams_feasibilityscore=2)))
        self.assertEqual(updated["scores"], "[4,2]", "matches string(createArray(4,2)) so the next run sees no change")
        self.assertEqual({key: value for key, value in updated.items() if key != "scores"}, json.loads(raw))
        self.assertEqual(json.loads(M.snapshot_with_scores(case(sams_assessmentinputsnapshot=raw)))["scores"], "[null,null]")
        self.assertIsNone(M.snapshot_with_scores(case(sams_assessmentinputsnapshot=json.dumps({"v": 2, "scores": "[1,1]"}), sams_valuescore=5)))
        self.assertIsNone(M.snapshot_with_scores(case()))


if __name__ == "__main__":
    unittest.main()
