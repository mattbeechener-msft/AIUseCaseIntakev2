import json
import re
import unittest

import build_guided_flows as G
from guided_schema_def import CATALOG_POLICY, KEYS, PLATFORM_PLAN, PROTECTED_OUTPUTS
from deploy_guided_flows import isolate_legacy_examples, runtime
import build_domain_flows as D
import build_v2_flows as L


def actions(tree, containers=()):
    for name, action in tree.items():
        yield name, action, containers
        for child in [action.get("actions", {}), action.get("else", {}).get("actions", {})]:
            yield from actions(child, (*containers, action["type"]))


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def balanced(expression):
    quoted = False
    depth = 0
    index = 0
    while index < len(expression):
        character = expression[index]
        if character == "'":
            if quoted and index + 1 < len(expression) and expression[index + 1] == "'":
                index += 2
                continue
            quoted = not quoted
        elif not quoted:
            if character == "(":
                depth += 1
            elif character == ")":
                depth -= 1
                if depth < 0:
                    return False
        index += 1
    return depth == 0 and not quoted


class GuidedFlowContracts(unittest.TestCase):
    def test_all_definitions_generate_without_network(self):
        self.assertEqual(len(G.FLOWS), 9)
        for kind in G.FLOWS:
            portable = G.payload(kind)
            self.assertEqual(portable["clientdata"]["properties"]["definition"]["contentVersion"], "2.3.0.0")
            self.assertIn(G.CONNECTION, portable["clientdata"]["properties"]["connectionReferences"])

    def test_action_names_references_and_scoped_run_after(self):
        def scope(tree):
            for action in tree.values():
                self.assertTrue(set(action.get("runAfter", {})).issubset(tree), action)
                scope(action.get("actions", {}))
                scope(action.get("else", {}).get("actions", {}))
        for kind in G.FLOWS:
            definition = G.build(kind)
            all_actions = list(actions(definition["actions"]))
            names = [name for name, _, _ in all_actions]
            self.assertEqual(len(names), len(set(names)), kind)
            for value in strings(definition):
                for reference in re.findall(r"(?:body|outputs|items)\('([^']+)'\)", value):
                    self.assertIn(reference, names, (kind, reference, value))
            scope(definition["actions"])

    def test_no_nested_initialization_or_loop_termination(self):
        for kind in G.FLOWS:
            for name, action, parents in actions(G.build(kind)["actions"]):
                if action["type"] == "InitializeVariable":
                    self.assertFalse(parents, (kind, name, parents))
                if action["type"] == "Terminate":
                    self.assertNotIn("Foreach", parents, (kind, name))
                if action["type"] == "Foreach":
                    self.assertEqual(action["runtimeConfiguration"]["concurrency"]["repetitions"], 1)

    def test_runtime_expressions_have_balanced_function_calls(self):
        for kind in G.FLOWS:
            for value in strings(G.build(kind)):
                if value.startswith("@") and not value.startswith("@{"):
                    self.assertTrue(balanced(value), (kind, value))
                    self.assertNotIn("filter(", value)

    def test_dataverse_host_and_input_only_trigger_contract(self):
        for kind in G.FLOWS:
            definition = G.build(kind)
            trigger = definition["triggers"]["When_input_changes"]
            self.assertEqual(trigger["type"], "OpenApiConnectionWebhook")
            self.assertEqual(trigger["runtimeConfiguration"]["concurrency"]["runs"], 1)
            for _, action, _ in actions(definition["actions"]):
                if action["type"] == "OpenApiConnection":
                    host = action["inputs"]["host"]
                    self.assertEqual(host["connectionName"], host["connectionReferenceName"])
        self.assertEqual(G.plan()["triggers"]["When_input_changes"]["inputs"]["parameters"]["subscriptionRequest"]["filteringattributes"], "sams_planinputrevision")
        self.assertEqual(G.connector_decision()["triggers"]["When_input_changes"]["inputs"]["parameters"]["subscriptionRequest"]["filteringattributes"], "sams_connectordecisionrevision")

    def test_authority_basis_and_policy_guards_are_present(self):
        decision = json.dumps(G.connector_decision())
        for field in ["sams_authoritativecase", "sams_authoritativecycle", "sams_authoritativedomain", "sams_casepolicyversion", "sams_illustrativeonly", "Outstanding_criteria"]:
            self.assertIn(field, decision)
        domain = json.dumps(G.domain())
        for field in ["sams_requestedbasis", "sams_reviewbasis", "PlanErrors", "PlanBlocks", "sams_appliedsecuritycontrols", "sams_appliedrequesterresponse"]:
            self.assertIn(field, domain)

    def test_coordinator_uses_direct_handoff_and_selective_check_resets(self):
        coordinator = json.dumps(G.coordinator())
        self.assertIn("Create_guided_security_case", coordinator)
        self.assertNotIn("Rescan_current_connector_inputs", coordinator)
        self.assertIn("Finance_costs_changed", coordinator)
        self.assertIn("Platform_scope_changed", coordinator)
        self.assertIn("sams_reviewbasis", coordinator)
        self.assertIn("sams_useplatformcredits", coordinator)

    def test_own_edits_and_in_flight_runs_do_not_bounce_a_completed_stage(self):
        definition = G.build("guided-coordinate")
        top = definition["actions"]
        self.assertEqual(list(top)[0], "Run_started")
        self.assertEqual(top["Get_case"]["runAfter"], {"Run_started": ["Succeeded"]})
        tree = dict((name, action) for name, action, _ in actions(top))
        for compose_name, summary_field in [("Platform_review", "sams_platformreviewstate"), ("Finance_review", "sams_financereviewstate"), ("Security_review", "sams_securitycheckliststate")]:
            gated = tree[compose_name]["inputs"]
            self.assertIn("ticks(outputs('Run_started'))", gated, compose_name)
            self.assertIn(f"setProperty(", gated)
            self.assertIn(summary_field, gated)
        for flag, summary_field in [("Platform_context_changed", "sams_platformreviewstate"), ("Platform_scope_changed", "sams_platformreviewstate"), ("Platform_tools_changed", "sams_platformreviewstate"), ("Platform_benefit_changed", "sams_platformreviewstate"), ("Finance_hours_changed", "sams_financereviewstate"), ("Finance_costs_changed", "sams_financereviewstate"), ("Finance_project_changed", "sams_financereviewstate"), ("Security_inputs_changed", "sams_securitycheckliststate")]:
            expression = tree[flag]["inputs"]
            self.assertTrue(balanced(expression), flag)
            self.assertIn(f"equals(body('Get_case')?['{summary_field}'],{G.B + 4})", expression, flag)
        for name in ["Enrolled_or_requested", "Queue_notifications"]:
            test = top[name]["expression"]["equals"][0]
            self.assertTrue(balanced(test), name)
            for signal in ["sams_assessmentrefreshrevision", "sams_assessmentmaterialrevision", "sams_assessmentrequestedon"]:
                self.assertIn(f"triggerBody()?['{signal}']", test, name)

    def test_platform_scope_changes_keep_the_open_review_basis(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-plan")["actions"]))
        reset = tree["Invalidate_scope_acknowledgment"]["inputs"]["parameters"]
        self.assertNotIn("item/sams_reviewbasis", reset)
        # Connector changes confirm in the background, often after the reviewer has already moved on with Save & continue,
        # so the Systems & connectors tick stays; the hand-off tick and draft outcome are confirmed again.
        self.assertNotIn("item/sams_step2", reset)
        self.assertIs(reset["item/sams_step4"], False)
        self.assertIsNone(reset["item/sams_reviewdecision"])

    def test_protected_identity_fields_are_not_alternate_key_members(self):
        protected = {(table, column) for table, columns in PROTECTED_OUTPUTS.items() for column in columns}
        for table, _, columns in KEYS:
            self.assertFalse(any((table, column) in protected for column in columns))
        self.assertIn("sams_catalogaliases", CATALOG_POLICY["sams_connector"])
        self.assertIn("sams_planinputrevision", PLATFORM_PLAN["sams_connectorassessment"])

    def test_legacy_isolation_handles_compose_inputs_and_is_idempotent(self):
        for definition in [D.coordinator(), D.domain_decision(), L.triage(), L.decision()]:
            isolate_legacy_examples(definition)
            self.assertFalse(isolate_legacy_examples(definition))

class DeploymentContracts(unittest.TestCase):
    def test_runtime_flow_falls_back_to_the_workflow_resource_id_when_unlisted(self):
        flow = lambda name: {"name": "runtime-id", "properties": {"displayName": name, "state": "Started"}}
        class Api:
            def __init__(self, name): self.name = name
            def flows(self): return []
            def flow(self, flow_id): return flow(self.name) if flow_id == "runtime-id" else None
        class Client:
            def call(self, method, path): return {"resourceid": "runtime-id"}
        self.assertEqual(runtime(Api("Plan"), "Plan", Client(), "workflow-id")["name"], "runtime-id")
        with self.assertRaises(RuntimeError):
            runtime(Api("Another flow"), "Plan", Client(), "workflow-id")
        with self.assertRaises(RuntimeError):
            runtime(Api("Plan"), "Plan")

class CaseActivityContracts(unittest.TestCase):
    def test_completed_reviews_write_one_keyed_activity_event_without_failing_the_review(self):
        tree = dict((name, (action, parents)) for name, action, parents in actions(G.build("guided-domain")["actions"]))
        write, parents = tree["Write_case_event"]
        self.assertEqual(write["inputs"]["parameters"]["entityName"], "sams_caseevents")
        self.assertIn("If", parents)
        fields = write["inputs"]["parameters"]
        self.assertIn("':decision',':stage'", fields["item/sams_eventkey"])
        self.assertIn(str(G.EVENT_DECISION), fields["item/sams_kind"])
        self.assertIn(str(G.EVENT_STAGE), fields["item/sams_kind"])
        handled, _ = tree["Case_activity_handled"]
        self.assertEqual(set(handled["runAfter"]["Record_case_activity"]), {"Succeeded", "Failed", "Skipped", "TimedOut"})
        record, _ = tree["Record_case_activity"]
        self.assertEqual(record["runAfter"], {"Refresh_case_review": ["Succeeded"]})

    def test_completing_a_reopened_review_adds_an_updated_entry(self):
        tree = dict((name, (action, parents)) for name, action, parents in actions(G.build("guided-domain")["actions"]))
        lookup = tree["Find_earlier_completion"][0]["inputs"]["parameters"]
        self.assertEqual(lookup["entityName"], "sams_caseevents")
        self.assertIn("':decision',':stage'", lookup["$filter"])
        fields = tree["Write_case_event"][0]["inputs"]["parameters"]
        self.assertEqual(tree["Write_case_event"][0]["runAfter"], {"Find_earlier_completion": ["Succeeded"]})
        for name in ["item/sams_eventkey", "item/sams_name", "item/sams_title"]:
            self.assertTrue(balanced(fields[name][1:]), name)
            self.assertIn("body('Find_earlier_completion')", fields[name])
        self.assertIn("':update:'", fields["item/sams_eventkey"])
        self.assertIn("'Final decision updated: '", fields["item/sams_title"])

    def test_requester_email_lists_every_condition_once_as_one_bulleted_list(self):
        tree = dict((name, (action, parents)) for name, action, parents in actions(G.build("guided-domain")["actions"]))
        response = tree["Public_final_response"][0]
        self.assertTrue(balanced(response["inputs"][1:]))
        self.assertIn("join(outputs('All_conditions'),concat(decodeUriComponent('%0A'),'- '))", response["inputs"])
        self.assertNotIn("sams_publicreviewconditions", response["inputs"])
        merged = tree["All_conditions"][0]["inputs"]
        self.assertEqual(merged, "@union(body('Decision_condition_bullets'),body('New_team_conditions'),body('Plan_condition_lines'))")
        kept = tree["New_team_conditions"][0]
        self.assertEqual(kept["type"], "Query")
        self.assertIn("not(contains(body('Decision_condition_lines'),toLower(item())))", kept["inputs"]["where"])
        self.assertIn("sams_publicreviewconditions", tree["Team_condition_lines"][0]["inputs"]["from"])
        # A bullet the author typed is removed, so no line is bulleted twice.
        for name in ["Decision_condition_items", "Team_condition_lines"]:
            select = tree[name][0]["inputs"]["select"]
            self.assertTrue(balanced(select[1:]), name)
            self.assertIn("startsWith(trim(item()),'- ')", select)

    def test_rejected_reviews_say_what_to_fix(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-domain")["actions"]))
        reason = tree["Rejection_reason"]["inputs"]
        self.assertTrue(balanced(reason[1:]))
        self.assertEqual(tree["Reject_guided_review"]["inputs"]["parameters"]["item/sams_processingmessage"], "@outputs('Rejection_reason')")
        for fragment in ["variables('PlanBlocks')", "outputs('Validated_controls')", "variables('PlanConditions')", "Record the required security controls", "choose Approved with conditions", G.GENERIC_REJECTION.replace("'", "''")]:
            self.assertIn(fragment, reason)
        # The app recognises a rejection by this prefix, so every message keeps it.
        for message in re.findall(r"'(Not applied[^']*(?:''[^']*)*)'", reason):
            self.assertTrue(message.startswith("Not applied. "), message)

    def test_enrollment_starts_activity_with_the_submission_and_agent_forecast(self):
        flow = G.build("guided-enroll")["actions"]
        tree = dict((name, action) for name, action, _ in actions(flow))
        self.assertEqual(tree["Write_submitted_event"]["inputs"]["parameters"]["item/sams_eventkey"], "@concat(body('Get_case')?['sams_usecaseid'],':submitted')")
        forecast = tree["Write_forecast_event"]["inputs"]["parameters"]
        self.assertEqual(forecast["item/sams_kind"], G.B + 1)
        self.assertNotIn("item/sams_team", forecast)
        self.assertIn("'Intake agent forecast '", forecast["item/sams_title"])
        self.assertEqual(tree["Record_agent_forecast"]["runAfter"], {"Write_submitted_event": ["Succeeded", "Failed"]})
        self.assertIn("Failed", flow["Intake_activity_handled"]["runAfter"]["Record_intake_activity"])

    def test_connector_decisions_appear_in_activity(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-connector-decision")["actions"]))
        fields = tree["Record_connector_activity"]["inputs"]["parameters"]
        self.assertEqual(fields["item/sams_kind"], G.B + 7)
        self.assertIn("':connector:'", fields["item/sams_eventkey"])
        for name in ["item/sams_title", "item/sams_detail", "item/sams_team"]:
            self.assertTrue(balanced(fields[name][1:]), name)
        self.assertIn("Failed", tree["Connector_activity_handled"]["runAfter"]["Record_connector_activity"])

    def test_platform_forecast_revisions_appear_in_activity_without_blocking_the_summary(self):
        cycle = G.build("guided-coordinate")["actions"]["Enrolled_or_requested"]["actions"]["Coordinate_cycle"]["actions"]
        self.assertEqual(cycle["Write_authoritative_summary"]["runAfter"], {"Record_value_activity": ["Succeeded", "Failed", "TimedOut", "Skipped"]})
        self.assertEqual(cycle["Record_value_activity"]["runAfter"], {"Record_forecast_activity": ["Succeeded", "Failed", "TimedOut", "Skipped"]})
        tree = dict((name, action) for name, action, _ in actions(cycle))
        test = tree["Forecast_revised"]["expression"]["equals"][0]
        self.assertTrue(balanced(test[1:]))
        self.assertIn("not(variables('NewCycle'))", test)
        self.assertIn("['platformTools']", test)
        fields = tree["Write_forecast_revision"]["inputs"]["parameters"]
        self.assertEqual((fields["item/sams_kind"], fields["item/sams_team"]), (G.B + 1, G.B))
        self.assertIn("'Solutioning revised the credit forecast to '", fields["item/sams_title"])

    def test_reverted_delivery_status_is_explained_in_activity(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-delivery")["actions"]))
        fields = tree["Record_revert_activity"]["inputs"]["parameters"]
        self.assertIn("':delivery-revert:'", fields["item/sams_eventkey"])
        self.assertTrue(balanced(fields["item/sams_title"][1:]))
        self.assertIn("Failed", tree["Revert_activity_handled"]["runAfter"]["Record_revert_activity"])

    def test_requester_answers_alert_the_team_that_asked(self):
        flow = G.build("guided-requester-update")["actions"]
        self.assertEqual(flow["Initialize_Cycle"]["type"], "InitializeVariable")
        tree = dict((name, action) for name, action, _ in actions(flow))
        self.assertNotIn("Require_one_configuration", tree)
        self.assertIn(f"sams_appliedstate eq {G.B + 3}", tree["Asking_reviews"]["inputs"]["parameters"]["$filter"])
        for name, owners in [("Alert_Platform_answer", [G.B, G.B + 2]), ("Alert_Security_answer", [G.B + 3]), ("Alert_Finance_answer", [G.B + 1])]:
            test = tree[name]["expression"]["equals"][0]
            for owner in owners:
                self.assertIn(f"contains(body('Asking_domains'),{owner})", test)
        self.assertIn("info-answered", json.dumps(flow))
        self.assertIn("Failed", tree["Asking_team_alert_handled"]["runAfter"]["Alert_asking_team"])
        dispatcher = json.dumps(D.dispatcher())
        self.assertIn("equals(body('Get_delivery')?['sams_event'],'info-answered')", dispatcher)

class LifecycleStatusContracts(unittest.TestCase):
    def test_coordinator_moves_status_but_never_overwrites_delivery_statuses(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-coordinate")["actions"]))
        status = tree["Write_authoritative_summary"]["inputs"]["parameters"]["item/sams_status"]
        self.assertTrue(balanced(status))
        for value in [G.B + 4, G.B + 7, G.B + 2, G.B + 3]:
            self.assertIn(str(value), status)
        self.assertTrue(status.startswith("@if(contains(createArray(726410005,726410006)"))


class SummaryMaintenanceContracts(unittest.TestCase):
    def test_coordinator_keeps_roi_and_quadrant_current(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-coordinate")["actions"]))
        params = tree["Write_authoritative_summary"]["inputs"]["parameters"]
        self.assertEqual(params["item/sams_forecastroipercent"], "@outputs('Forecast_roi')")
        self.assertEqual(params["item/sams_forecastannualbenefit"], "@outputs('Forecast_annual_benefit')")
        self.assertTrue(balanced(json.dumps(tree["Forecast_annual_benefit"]["inputs"])))
        self.assertNotIn("investment", tree["Forecast_annual_benefit"]["inputs"])
        quadrant = params["item/sams_valuequadrant"]
        self.assertTrue(balanced(quadrant))
        for name in ["Forecast_consumption", "Forecast_benefit", "Forecast_cost", "Forecast_complete", "Forecast_roi"]:
            self.assertTrue(balanced(json.dumps(tree[name]["inputs"])), name)
        self.assertIn("formatNumber", tree["Forecast_roi"]["inputs"])

    def test_finance_adjusted_hours_drive_the_business_case_without_reopening_existing_cases(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-coordinate")["actions"]))
        usable = "@coalesce(outputs('Financial_estimate')?['sams_hoursoverride'],body('Get_case')?['sams_hourssavedpermonth'])"
        self.assertEqual(tree["Financial_inputs"]["inputs"]["hours"]["hours"], usable)
        # The Finance fingerprint holds the same value as before for every case without an adjustment.
        self.assertEqual(tree["Finance_change_inputs"]["inputs"]["hours"]["hours"], usable)
        self.assertEqual(tree["Write_authoritative_summary"]["inputs"]["parameters"]["item/sams_forecasthourspermonth"], "@outputs('Financial_inputs')?['hours']?['hours']")
        self.assertIn("sams_hoursoverride", tree["List_financial_estimate"]["inputs"]["parameters"]["$select"])
        snapshot = tree["Current_input_snapshot"]["inputs"]
        self.assertNotIn("sams_hoursoverride", snapshot["platformBenefit"], "Finance's figure never reopens Solutioning")
        self.assertEqual(snapshot["v"], G.SNAPSHOT_VERSION)

    def test_finance_hours_and_score_changes_are_logged_once_without_reopening(self):
        tree = dict((name, action) for name, action, _ in actions(G.build("guided-coordinate")["actions"]))
        snapshot = tree["Current_input_snapshot"]["inputs"]
        self.assertIn("sams_hoursoverride", snapshot["financeHoursOverride"])
        self.assertIn("sams_valuescore", snapshot["scores"])
        reopen_flags = json.dumps({name: tree[name] for name in tree if name.endswith("_changed")})
        self.assertNotIn("financeHoursOverride", reopen_flags)
        self.assertNotIn("'scores'", reopen_flags)
        for test_name, event_name, kind, team in [("Finance_hours_revised", "Write_finance_hours_revision", G.B + 6, G.B + 1), ("Scores_revised", "Write_score_revision", G.B + 10, G.B)]:
            condition = tree[test_name]["expression"]["equals"][0]
            self.assertTrue(balanced(condition[1:]), test_name)
            self.assertIn("not(variables('NewCycle'))", condition)
            fields = tree[event_name]["inputs"]["parameters"]
            self.assertEqual((fields["item/sams_kind"], fields["item/sams_team"]), (kind, team))
            for name in ["item/sams_eventkey", "item/sams_title", "item/sams_detail"]:
                self.assertTrue(balanced(fields[name][1:]), f"{event_name} {name}")
        # No hours adjustment existed before the upgrade, so the first one is logged; earlier scores are unknown, so not.
        self.assertIn("coalesce(outputs('Previous_input_snapshot')?['financeHoursOverride'],'')", tree["Finance_hours_revised"]["expression"]["equals"][0])
        self.assertIn("?['scores'],null))", tree["Scores_revised"]["expression"]["equals"][0])
        self.assertIn("sams_hoursoverridereason", tree["Write_finance_hours_revision"]["inputs"]["parameters"]["item/sams_detail"])
        self.assertIn("sams_scorereason", tree["Write_score_revision"]["inputs"]["parameters"]["item/sams_detail"])

    def test_score_edits_refresh_the_quadrant_but_are_not_solutioning_inputs(self):
        trigger = json.dumps(D.input_change("platform-input")["triggers"])
        for name in D.SCORE_FIELDS:
            self.assertIn(name, trigger)
            self.assertNotIn(name, D.PLATFORM_FIELDS)
        legacy = dict((name, action) for name, action, _ in actions(D.coordinator()["actions"]))
        self.assertEqual(legacy["Write_authoritative_summary"]["inputs"]["parameters"]["item/sams_forecasthourspermonth"], "@body('Get_case')?['sams_hourssavedpermonth']")


class UpdateModelContracts(unittest.TestCase):
    def tree(self, kind):
        return dict((name, (action, parents)) for name, action, parents in actions(G.build(kind)["actions"]))

    def test_org_defaults_recalculate_roi_but_never_reopen_finance(self):
        tree = self.tree("guided-coordinate")
        snapshot = tree["Current_input_snapshot"][0]["inputs"]
        self.assertEqual(snapshot["v"], G.SNAPSHOT_VERSION)
        for key in ["financeHours", "financeCosts"]:
            self.assertIn("Finance_change_inputs", snapshot[key])
        change_inputs = json.dumps(tree["Finance_change_inputs"][0]["inputs"])
        self.assertNotIn("Finance_defaults", change_inputs)
        self.assertIn("Finance_defaults", json.dumps(tree["Financial_inputs"][0]["inputs"]))

    def test_changed_fingerprints_adopt_old_snapshots_as_the_baseline(self):
        self.assertIn(f"equals(outputs('Previous_input_snapshot')?['v'],{G.SNAPSHOT_VERSION})", G.changed("financeCosts"))

    def test_needs_information_questions_reach_the_requester(self):
        tree = self.tree("guided-coordinate")
        parts = tree["Info_needed_parts"][0]["inputs"]
        self.assertTrue(balanced(parts[1:]))
        for label in ["Platform", "Security", "Finance"]:
            self.assertIn(f"concat('{label}: ',trim(", parts)
        self.assertIn(f"['sams_appliedstate'],{G.B + 3})", parts)
        summary = tree["Write_authoritative_summary"][0]["inputs"]["parameters"]
        self.assertEqual(summary["item/sams_infoneeded"], "@outputs('Info_needed_text')")
        self.assertIn("sams_appliednotes", tree["List_cycle_reviews"][0]["inputs"]["parameters"]["$select"], "the question is read from the applied notes")
        self.assertIn("take(join(body('Info_needed_lines')", tree["Info_needed_text"][0]["inputs"])
        notify = tree["Notify_requester_info_needed"][0]
        self.assertIn("not(empty(outputs('Info_needed_text')))", notify["expression"]["equals"][0])
        key = tree["info_needed_event_key"][0]["inputs"]
        self.assertIn("info-needed", key)
        self.assertIn("outputs('Info_needed_key')", key)
        message = tree["info_needed_create_delivery_intent"][0]["inputs"]["parameters"]["item/sams_message"]
        self.assertTrue(balanced(message[1:]))
        self.assertIn("outputs('Info_needed_text')", message)

    def test_connector_summary_is_kept_current_from_the_plans_in_scope(self):
        tree = self.tree("guided-coordinate")
        record = tree["Record_connector_name"][0]
        self.assertIn("['sams_appliedincluded'],true)", record["expression"]["equals"][0])
        self.assertEqual(record["actions"]["Append_connector_name"]["inputs"]["name"], "PlanConnectorNames")
        summary = tree["Write_authoritative_summary"][0]["inputs"]["parameters"]["item/sams_connectorsummary"]
        self.assertTrue(balanced(summary[1:]))
        self.assertIn("union(variables('PlanConnectorNames'),variables('PlanConnectorNames'))", summary)
        self.assertIn("body('Get_case')?['sams_connectorsummary']", summary, "no plans yet keeps the existing summary")

    def test_prose_intake_outcomes_never_block_enrollment(self):
        tree = self.tree("guided-coordinate")
        content = tree["Parse_intake_outcomes"][0]["inputs"]["content"]
        self.assertTrue(balanced(content[1:]))
        self.assertIn("startsWith(trim(coalesce(body('Get_case')?['sams_intakeoutcomes'],'')),'[')", content)
        self.assertIn("string(body('Intake_outcome_statements'))", content)
        self.assertNotIn("maxLength", json.dumps(tree["Parse_intake_outcomes"][0]["inputs"]["schema"]))
        self.assertIn("split(", tree["Intake_outcome_lines"][0]["inputs"]["from"])
        self.assertEqual(tree["Intake_outcome_lines"][0]["inputs"]["select"], "@take(trim(item()),200)")
        cycle = G.build("guided-coordinate")["actions"]["Enrolled_or_requested"]["actions"]["Coordinate_cycle"]["actions"]
        after = [action["runAfter"]["Prepare_changed_intake_outcomes"] for action in cycle.values() if "Prepare_changed_intake_outcomes" in (action.get("runAfter") or {})]
        self.assertEqual(after, [["Succeeded", "Failed", "TimedOut"]])

    def test_cash_roi_and_value_type_inputs_are_kept_on_the_case(self):
        tree = self.tree("guided-coordinate")
        summary = tree["Write_authoritative_summary"][0]["inputs"]["parameters"]
        self.assertEqual(summary["item/sams_forecastcashroipercent"], "@outputs('Forecast_cash_roi')")
        self.assertEqual(summary["item/sams_forecastcashannualbenefit"], "@outputs('Forecast_cash_annual_benefit')")
        self.assertEqual(summary["item/sams_forecastbenefitfocus"], "@outputs('Financial_inputs')?['hours']?['focus']")
        self.assertNotIn("item/sams_benefitfocus", summary, "the legacy case copy stays untouched")
        complete = tree["Forecast_cash_complete"][0]["inputs"]
        self.assertTrue(balanced(complete[1:]))
        self.assertNotIn("['hours']?['hours']", complete, "cash ROI must not need redeployable hours")
        self.assertIn("['hours']?['cash']", complete)
        self.assertIn("greater(float(coalesce(outputs('Financial_inputs')?['hours']?['cash'],0)),0)", complete, "no cash benefit means no cash ROI, not -100%")
        roi = tree["Forecast_cash_roi"][0]["inputs"]
        self.assertTrue(balanced(roi[1:]))
        self.assertIn("sub(outputs('Forecast_cash_benefit'),outputs('Forecast_cost'))", roi)

    def test_catalog_edits_reopen_security_only_when_a_decision_stops_meeting_policy(self):
        tree = self.tree("guided-coordinate")
        fingerprint = tree["Record_policy_fingerprint"][0]["inputs"]["value"]
        self.assertIn("satisfied", fingerprint)
        self.assertNotIn("policy", fingerprint)
        for kind in ["guided-coordinate", "guided-domain"]:
            self.assertNotIn("sams_casepolicyversion'],string(", json.dumps(G.build(kind)))

    def test_decided_cases_accept_stage_work_only_while_an_update_is_pending(self):
        guard = G.active_case()
        self.assertIn("empty(body('Get_case')?['sams_decisionrecordedon'])", guard)
        self.assertIn(f"not(equals(body('Get_case')?['sams_decisionreviewstate'],{G.B + 4}))", guard)

    def test_owners_reopen_their_completed_review_with_a_reason(self):
        tree = self.tree("guided-domain")
        branch = tree["Reopen_or_reject"][0]
        test = branch["expression"]["equals"][0]
        self.assertTrue(balanced(test))
        self.assertIn(f"equals(body('Get_review')?['sams_reviewstate'],{G.B + 6})", test)
        self.assertIn(f"equals(body('Get_review')?['sams_appliedstate'],{G.B + 4})", test)
        self.assertIn("sams_notes", test)
        self.assertIn("Reject_guided_review", branch["else"]["actions"])
        reopen = tree["Reopen_review"][0]["inputs"]["parameters"]
        self.assertEqual(reopen["item/sams_appliedstate"], G.B + 6)
        self.assertIn(f"equals(body('Get_review')?['sams_authoritativedomain'],{G.B + 2})", reopen["item/sams_reviewedon"])
        self.assertIn("Reopened by", reopen["item/sams_processingmessage"])
        pending = tree["Mark_case_update_pending"][0]["inputs"]["parameters"]
        self.assertIn(str(G.B + 6), pending["item/sams_decisionreviewstate"])
        self.assertIn("sams_assessmentrefreshrevision", json.dumps(pending))
        normal = tree["Validate_guided_review"][0]["expression"]["equals"][0]
        self.assertTrue(normal.startswith(f"@and(not(equals(body('Get_review')?['sams_reviewstate'],{G.B + 6}))"))

    def test_update_pending_keeps_status_and_reopens_the_decision_for_platform(self):
        tree = self.tree("guided-coordinate")
        decision = tree["Decision_state"][0]["inputs"]
        self.assertTrue(balanced(decision))
        self.assertIn(f"createArray({G.B},{G.B + 6})", decision)
        status = tree["Write_authoritative_summary"][0]["inputs"]["parameters"]["item/sams_status"]
        self.assertIn(f"and(not(empty(outputs('Decision_review')?['sams_reviewedon'])),contains(createArray({G.B + 4},{G.B + 7})", status)
        self.assertIsNone(tree["Write_authoritative_summary"][0]["inputs"]["parameters"]["item/sams_assessmenterror"])

    def test_reopened_reviews_and_redecisions_notify_once_each(self):
        tree = self.tree("guided-coordinate")
        for prefix, stage in [("platform", "Platform"), ("security", "Security"), ("finance", "Finance")]:
            key = tree[f"{prefix}_again_event_key"][0]["inputs"]
            self.assertIn("domain-reopened", key)
            self.assertIn(f"outputs('{stage}_new_basis')", key)
            self.assertIn(f"outputs('{stage}_new_basis')", json.dumps(tree[{"Platform": "Reset_platform_request_and_output", "Finance": "Record_finance_readiness", "Security": "Record_security_checklist_readiness"}[stage]][0]))
        self.assertIn("decision-update-ready", tree["decision_update_event_key"][0]["inputs"])
        email_key = tree["completion_event_key"][0]["inputs"]
        self.assertTrue(balanced(email_key[1:]))
        self.assertIn("sams_reviewedon", email_key)
        earlier = tree["Earlier_decision_emails"][0]["inputs"]["parameters"]["$filter"]
        self.assertIn("not contains(sams_eventkey", earlier)
        self.assertNotIn("sams_cycle ne", earlier)

    def test_a_decision_already_emailed_under_an_older_key_is_not_resent(self):
        tree = self.tree("guided-coordinate")
        already = tree["Decision_already_emailed"][0]
        self.assertIn("createdon ge @{outputs('Decision_review')?['sams_reviewedon']}", already["inputs"]["parameters"]["$filter"])
        self.assertEqual(already["runAfter"], {"completion_existing_delivery": ["Succeeded"]})
        queue = tree["completion_queue_once"][0]
        self.assertEqual(queue["runAfter"], {"Decision_already_emailed": ["Succeeded"]})
        test = queue["expression"]["equals"][0]
        self.assertTrue(balanced(test[1:]))
        self.assertIn("length(body('Decision_already_emailed')?['value']),0)", test)

    def test_delivery_status_needs_an_approval_and_records_go_live_for_actuals(self):
        definition = G.build("guided-delivery")
        trigger = next(iter(definition["triggers"].values()))
        self.assertEqual(trigger["inputs"]["parameters"]["subscriptionRequest"]["filteringattributes"], "sams_status,sams_golivemonth")
        tree = dict((name, (action, parents)) for name, action, parents in actions(definition["actions"]))
        approved = tree["Approved_for_delivery"][0]["expression"]["equals"][0]
        self.assertIn("sams_decisionrecordedon", approved)
        self.assertIn(f"createArray({G.B},{G.B + 1})", approved)
        self.assertEqual(tree["Record_go_live_month"][0]["inputs"]["parameters"]["entityName"], "sams_financeestimates")
        copy = tree["Copy_go_live_for_actuals"][0]["expression"]["equals"][0]
        self.assertNotIn("substring(", copy)
        self.assertIn("startsWith(string(coalesce(", copy)
        self.assertIn("triggerBody()?['sams_status']", tree["Delivery_event_key"][0]["inputs"])
        # A re-run for an unchanged Live case keeps the recorded month instead of moving it to the current month.
        self.assertEqual(tree["Delivery_go_live"][0]["runAfter"], {"Find_delivery_estimate": ["Succeeded"]})
        go_live = tree["Delivery_go_live"][0]["inputs"]
        self.assertTrue(balanced(go_live[1:]))
        self.assertIn("coalesce(body('Get_case')?['sams_golivemonth'],first(body('Find_delivery_estimate')?['value'])?['sams_golivemonth'])", go_live)
        revert = tree["Revert_unapproved_delivery_status"][0]["inputs"]["parameters"]
        self.assertIn("reverted", revert["item/sams_assessmenterror"])
        self.assertNotIn(str(G.B + 6), revert["item/sams_status"].split("createArray")[0])

    def test_requester_updates_apply_only_safe_fields_for_the_submitter(self):
        definition = G.build("guided-requester-update")
        tree = dict((name, (action, parents)) for name, action, parents in actions(definition["actions"]))
        self.assertFalse(G.REQUESTER_SCHEMA["properties"]["changes"]["additionalProperties"])
        applied = tree["Apply_requester_changes"][0]["inputs"]["parameters"]
        fields = {key[len("item/"):] for key in applied if key.startswith("item/")}
        self.assertEqual(fields, set(G.REQUESTER_FIELDS))
        for forbidden in ["sams_status", "sams_recommendedtool", "sams_estimatedmonthlycredits", "sams_valuescore", "sams_submitteremail"]:
            self.assertNotIn(forbidden, fields)
        guard = tree["Apply_when_allowed"][0]["expression"]["equals"][0]
        self.assertIn("sams_submitteremail", guard)
        self.assertIn(f"createArray({G.B + 1},{G.B + 3})", guard)
        self.assertEqual(set(tree["Update_failed"][0]["runAfter"]["Process_update"]), {"Failed", "TimedOut"})

    def test_first_run_setup_creates_only_what_is_missing_and_finishes_with_the_teams(self):
        definition = G.build("guided-setup")
        trigger = definition["triggers"]["When_input_changes"]
        self.assertEqual(trigger["inputs"]["parameters"]["subscriptionRequest"]["message"], 1, "runs once, when the settings row is created")
        guard = trigger["conditions"][0]["expression"]
        self.assertIn("'default'", guard)
        self.assertIn("_sams_platformteamid_value", guard, "an install that already has teams is left alone")
        tree = dict((name, (action, parents)) for name, action, parents in actions(definition["actions"]))
        self.assertEqual(tree["Team_exists"][0]["type"], "If", "existing teams are reused, not duplicated")
        for name in ["Grant_role", "Grant_profile", "Grant_status_profile"]:
            self.assertEqual(tree[name][0]["inputs"]["host"]["operationId"], "AssociateEntities")
            self.assertEqual(set(tree[f"{name}_handled"][0]["runAfter"][name]), {"Succeeded", "Failed"}, "an existing link is not an error")
        teams = tree["Owner_teams"][0]["inputs"]
        self.assertEqual({row["role"] for row in teams}, {"Use Case Studio Platform Team", "Use Case Studio Security Team", "Use Case Studio Finance Team", "Use Case Studio Executive Reader", "Use Case Studio Product Admin"})
        admin = next(row for row in teams if row["name"] == "Use Case Studio Administration Owners")
        self.assertEqual(set(admin["profiles"]), {profile for row in teams for profile in row["profiles"]}, "administrators get every column profile")
        self.assertIn("Rates_missing", tree)
        self.assertIn("13.8", tree["Create_rates"][0]["inputs"]["parameters"]["item/sams_creditcostper1000"])
        self.assertEqual(len(tree["Starter_catalog"][0]["inputs"]), 55)
        self.assertNotIn("custom connector", " ".join(row["sams_name"] for row in tree["Starter_catalog"][0]["inputs"]))
        self.assertEqual(list(definition["actions"]["Set_up"]["actions"])[-1], "Assign_review_teams", "the app treats assigned teams as setup finished")


if __name__ == "__main__":
    unittest.main()
