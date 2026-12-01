import json
import re
import unittest

from build_domain_flows import B, CONNECTION, FLOWS, REFERENCES, delivery_failure_state, payload
from build_v2_flows import decision

ENVIRONMENT_SPECIFIC = re.compile(r"\.crm\d*\.dynamics\.com|onmicrosoft\.com|[\w.+-]+@(?!odata\b)[\w-]+(\.[\w-]+)+|/environments/[0-9a-f-]{36}|shared-[a-z0-9]+-[0-9a-f]{8}-", re.I)


def actions_in(actions, depth=0):
    for name, action in actions.items():
        yield name, action, depth
        yield from actions_in(action.get("actions", {}), depth + 1)
        yield from actions_in(action.get("else", {}).get("actions", {}), depth + 1)


def check_loop_actions(actions, in_loop=False):
    for name, action in actions.items():
        if in_loop and action["type"] in ["Terminate", "InitializeVariable"]:
            raise AssertionError(f"{name}: {action['type']} is not supported inside Foreach")
        check_loop_actions(action.get("actions", {}), in_loop or action["type"] == "Foreach")
        check_loop_actions(action.get("else", {}).get("actions", {}), in_loop)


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
    stack = []
    index = 0
    while index < len(expression):
        character = expression[index]
        if quoted:
            if character == "'":
                if index + 1 < len(expression) and expression[index + 1] == "'":
                    index += 2
                    continue
                quoted = False
        elif character == "'":
            quoted = True
        elif character in "([{":
            stack.append(character)
        elif character in ")]}":
            if not stack or stack.pop() != {")": "(", "]": "[", "}": "{"}[character]:
                return False
        index += 1
    return not quoted and not stack


class DomainFlowTests(unittest.TestCase):
    def test_all_ten_workflows_are_generated_portably(self):
        self.assertEqual(len(FLOWS), 10)
        identifiers = set()
        for kind in FLOWS:
            workflow = payload(kind)
            identifiers.add(workflow["workflowid"])
            definition = workflow["clientdata"]["properties"]["definition"]
            self.assertEqual(definition["contentVersion"], "2.3.1.0" if kind == "notify" else "2.2.1.0" if kind in ["enroll", "coordinate", "domain-decision"] else "2.2.0.0")
            self.assertEqual(next(iter(definition["triggers"].values()))["runtimeConfiguration"]["concurrency"]["runs"], 1)
            text = json.dumps(workflow)
            self.assertIsNone(ENVIRONMENT_SPECIFIC.search(text), kind)
        self.assertEqual(len(identifiers), len(FLOWS))

    def test_actions_have_unique_names_valid_dependencies_and_top_level_variables(self):
        for kind in FLOWS:
            actions = list(actions_in(payload(kind)["clientdata"]["properties"]["definition"]["actions"]))
            names = [name for name, _, _ in actions]
            self.assertEqual(len(names), len(set(names)), f"{kind}: duplicate action names")
            known = set(names)
            for name, action, depth in actions:
                if action["type"] == "InitializeVariable":
                    self.assertEqual(depth, 0, f"{kind}/{name}: nested initialization")
                for dependency in action.get("runAfter", {}):
                    self.assertIn(dependency, known, f"{kind}/{name}: missing {dependency}")
                if action["type"] == "Foreach":
                    self.assertEqual(action["runtimeConfiguration"]["concurrency"]["repetitions"], 1)

    def test_generated_runtime_expressions_have_balanced_delimiters(self):
        failures = []
        for kind in FLOWS:
            for expression in strings(payload(kind)):
                if expression.startswith("@") and not balanced(expression[1:]):
                    failures.append((kind, expression))
        self.assertEqual(failures, [])

    def test_termination_and_initialization_never_appear_in_foreach(self):
        for kind in FLOWS:
            check_loop_actions(payload(kind)["clientdata"]["properties"]["definition"]["actions"])

    def test_create_and_provider_operations_never_automatically_retry(self):
        sends = []
        for kind in FLOWS:
            for name, action, _ in actions_in(payload(kind)["clientdata"]["properties"]["definition"]["actions"]):
                inputs = action.get("inputs", {})
                operation = inputs.get("host", {}).get("operationId") if isinstance(inputs, dict) else None
                if operation in ["CreateRecord", "SendEmailV2", "PostCardToConversation"]:
                    self.assertEqual(action["inputs"]["retryPolicy"], {"type": "none"}, (kind, name))
                if operation in ["SendEmailV2", "PostCardToConversation"]:
                    sends.append((kind, name))
        self.assertEqual(len(sends), 4)
        self.assertTrue(all(kind == "notify" for kind, _ in sends))

    def test_platform_enrollment_does_not_run_on_historical_updates(self):
        trigger = next(iter(payload("enroll")["clientdata"]["properties"]["definition"]["triggers"].values()))
        self.assertEqual(trigger["inputs"]["parameters"]["subscriptionRequest"]["message"], 1)
        coordinator = payload("coordinate")["clientdata"]["properties"]["definition"]
        condition = coordinator["actions"]["Enrolled_or_requested"]["expression"]
        self.assertIn("sams_assessmentcycle", json.dumps(condition))
        self.assertIn("NewCycle", json.dumps(condition))

    def test_only_validated_outputs_drive_the_stage_machine(self):
        coordinator = payload("coordinate")["clientdata"]["properties"]["definition"]
        text = json.dumps(coordinator)
        self.assertIn("sams_appliedstate", text)
        self.assertIn("sams_applieddecision", text)
        self.assertIn("sams_authoritativecase", text)
        self.assertIn("sams_authoritativecycle", text)
        self.assertIn("sams_authoritativedomain", text)
        self.assertNotIn("sams_status", coordinator["triggers"]["When_input_changes"]["inputs"]["parameters"]["subscriptionRequest"]["filteringattributes"])
        self.assertIn("ReviewIntegrity", text)

    def test_snapshot_scope_excludes_actual_observations_and_actual_project_spend(self):
        coordinator = payload("coordinate")["clientdata"]["properties"]["definition"]
        nodes = {name: action for name, action, _ in actions_in(coordinator["actions"])}
        finance = json.dumps(nodes["Financial_inputs"]["inputs"])
        for field in ["sams_projectcostactual", "sams_projectcostactualmonth", "sams_golivemonth", "sams_roiactual", "sams_actualhourspermonth", "sams_actualsreviewedon"]:
            self.assertNotIn(field, finance)
        self.assertIn("sams_projectcostforecast", finance)
        self.assertIn("sams_hourssavedpermonth", finance)
        self.assertIn("licensingDefault", finance)

    def test_material_invalidation_is_per_domain_not_a_global_approval_reset(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        self.assertIn("Platform_inputs_changed", nodes["Platform_state"]["inputs"])
        self.assertNotIn("Finance_inputs_changed", nodes["Platform_state"]["inputs"])
        self.assertIn("Finance_inputs_changed", nodes["Finance_state"]["inputs"])
        self.assertIn("Security_inputs_changed", json.dumps(nodes["Invalidate_affected_security"]))
        self.assertNotIn("Platform_inputs_changed", json.dumps(nodes["Invalidate_affected_security"]))

    def test_process_modes_are_pinned_to_the_existing_cycle(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        for domain in ["security", "finance"]:
            mode = json.dumps(nodes[f"Snapshot_{domain}_mode"])
            self.assertIn("NewCycle", mode)
            self.assertIn(f"sams_assessment{domain}required", mode)
            self.assertIn(f"sams_{domain}enabled", mode)

    def test_notification_failures_do_not_reverse_completed_assessments(self):
        actions = payload("coordinate")["clientdata"]["properties"]["definition"]["actions"]
        fields = actions["Notification_queue_failed"]["inputs"]["parameters"]
        self.assertNotIn("item/sams_assessmentstate", fields)
        self.assertIn("item/sams_assessmenterror", fields)
        self.assertEqual(actions["Queue_notifications"]["runAfter"], {"Enrolled_or_requested": ["Succeeded"]})

    def test_sender_is_pending_only_and_never_replays_sending_or_unknown(self):
        definition = payload("notify")["clientdata"]["properties"]["definition"]
        pending = json.dumps(definition["actions"]["Pending_delivery_only"]["expression"])
        self.assertIn(str(B), pending)
        self.assertIn("sams_deliverystate", pending)
        self.assertIn("Already_processed_or_uncertain", definition["actions"]["Pending_delivery_only"]["else"]["actions"])
        nodes = {name: action for name, action, _ in actions_in(definition["actions"])}
        self.assertIn("Mark_sending_before_provider", nodes)
        self.assertIn("Record_provider_acceptance", nodes)
        self.assertIn("sams_testrecipient", json.dumps(nodes["Validate_delivery_safety"]))

    def test_sender_uses_the_live_verified_teams_body_shapes(self):
        nodes = {name: action for name, action, _ in actions_in(payload("notify")["clientdata"]["properties"]["definition"]["actions"])}
        individual = nodes["Send_teams_individual"]["inputs"]["parameters"]
        channel = nodes["Send_teams_channel"]["inputs"]["parameters"]
        group = nodes["Send_teams_group_chat"]["inputs"]["parameters"]
        self.assertEqual(individual["location"], "Chat with Flow bot")
        self.assertEqual(channel["location"], "Channel")
        self.assertIn("body/recipient/groupId", channel)
        self.assertIn("body/recipient/channelId", channel)
        self.assertEqual(group["location"], "Group chat")
        self.assertIn("body/recipient", group)
        self.assertEqual(set(payload("notify")["clientdata"]["properties"]["connectionReferences"]), set(REFERENCES))

    def test_messages_are_html_escaped_and_never_include_domain_evidence(self):
        nodes = {name: action for name, action, _ in actions_in(payload("notify")["clientdata"]["properties"]["definition"]["actions"])}
        html = nodes["Safe_message_html"]["inputs"]
        for entity in ["&amp;", "&lt;", "&gt;", "&quot;", "&#39;"]:
            self.assertIn(entity, html)
        coordinator = payload("coordinate")["clientdata"]["properties"]["definition"]
        queue = json.dumps(coordinator["actions"]["Queue_notifications"])
        self.assertNotIn("sams_guardrails", queue)
        self.assertNotIn("sams_projectcostforecast", queue)
        self.assertIn("sams_eventkey", queue)

    def test_uncertain_provider_acceptance_is_not_a_failed_safe_to_retry_label(self):
        for status in [0, 408, 500, 502, 504]:
            self.assertEqual(delivery_failure_state(status), B + 4)
        for status in [400, 401, 403, 404, 429]:
            self.assertEqual(delivery_failure_state(status), B + 3)

    def test_security_requests_are_bound_to_current_cycle_and_platform_prerequisite(self):
        text = json.dumps(decision())
        self.assertIn("sams_assessmentcycle", text)
        self.assertIn("sams_platformreviewdecision", text)
        self.assertIn("sams_assessmentsecurityrequired", text)
        self.assertIn("Get_current_case", text)
        self.assertNotIn("FinanceROI", text)

    def test_applied_evidence_is_copied_only_on_validated_requests(self):
        nodes = {name: action for name, action, _ in actions_in(payload("domain-decision")["clientdata"]["properties"]["definition"]["actions"])}
        accepted = nodes["Record_validated_revision"]["inputs"]["parameters"]
        rejected = nodes["Reject_domain_request"]["inputs"]["parameters"]
        self.assertIn("item/sams_appliednotes", accepted)
        self.assertIn("item/sams_appliedconditions", accepted)
        self.assertNotIn("item/sams_appliednotes", rejected)
        self.assertNotIn("item/sams_appliedconditions", rejected)

    def test_each_cycle_has_four_team_owned_stage_rows(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        for stage in ["platform", "finance", "security", "decision"]:
            self.assertIn(f"Create_{stage}_review", nodes)
        owner = nodes["Create_decision_review"]["inputs"]["parameters"]["item/ownerid@odata.bind"]
        self.assertIn("_sams_platformteamid_value", owner)
        self.assertNotIn("_sams_decisionteamid_value", owner)

    def test_checklist_completion_is_enforced_server_side_and_progress_is_preserved(self):
        nodes = {name: action for name, action, _ in actions_in(payload("domain-decision")["clientdata"]["properties"]["definition"]["actions"])}
        guard = json.dumps(nodes["Validate_domain_request"]["expression"])
        for index in range(1, 5):
            self.assertIn(f"sams_step{index}", guard)
            self.assertIn(f"item/sams_appliedstep{index}", nodes["Record_validated_revision"]["inputs"]["parameters"])
        self.assertIn("sams_assessmentjourneyversion", guard)
        self.assertIn("sams_requesterresponse", guard)
        self.assertIn("Invalid_final_placements", guard)
        self.assertIn("sams_decisionrecordedon", guard)

    def test_completed_reviews_do_not_automatically_complete_the_assessment(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        overall = nodes["Overall_state"]["inputs"]
        self.assertIn("Decision_state", overall)
        self.assertIn("Decision_count", overall)
        self.assertIn(str(B + 6), overall)
        self.assertIn("Reviews_resolved", nodes["Decision_state"]["inputs"])

    def test_final_email_is_only_queued_after_explicit_final_decision_with_safe_response(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        notify = json.dumps(nodes["Notify_submitter_after_decision"])
        self.assertIn("Decision_state", notify)
        self.assertIn("sams_reviewedon", notify)
        self.assertIn("final-decision", notify)
        self.assertIn("sams_appliedrequesterresponse", notify)
        self.assertNotIn("sams_appliednotes", notify)
        self.assertNotIn("assessment-complete", notify)

    def test_optional_notifications_require_the_product_mode_and_platform_decision_has_a_prompt(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        self.assertIn("sams_financeenabled", json.dumps(nodes["Notify_finance_when_ready"]["expression"]))
        self.assertIn("sams_securityenabled", json.dumps(nodes["Notify_security_when_ready"]["expression"]))
        self.assertIn("decision-ready", json.dumps(nodes["Notify_decision_when_ready"]))

    def test_customer_delivery_copy_uses_preview_not_test_and_dispatch_rechecks_final_state(self):
        text = json.dumps(payload("coordinate"))
        self.assertNotIn("TEST - ", text)
        self.assertIn("Delivery preview - ", text)
        sender = json.dumps(payload("notify"))
        self.assertIn("sams_decisionrecordedon", sender)
        self.assertIn("sams_decisionreviewstate", sender)
        self.assertIn("final-decision", sender)
        self.assertIn("delivery-check", sender)
        self.assertIn("Action needed: ", text)
        self.assertNotIn("This notification is not an approval", text)
        self.assertIn("Open the case in Agentic Use Case Studio", sender)
        self.assertNotIn("Open assessment status", sender)

    def test_final_email_dispatch_accepts_both_supported_protocols_without_relaxing_safety(self):
        nodes = {name: action for name, action, _ in actions_in(payload("notify")["clientdata"]["properties"]["definition"]["actions"])}
        guard = json.dumps(nodes["Validate_delivery_safety"]["expression"])
        self.assertIn("contains(createArray(2,3),outputs('Notification_case')?['sams_assessmentjourneyversion'])", guard)
        for requirement in ["sams_decisionrecordedon", "sams_decisionreviewstate", "sams_assessmentstate", "sams_assessmentcycle", "sams_testonly", "sams_testrecipient"]:
            self.assertIn(requirement, guard)

    def test_legacy_cycles_are_not_automatically_decided_or_emailed(self):
        actions = payload("coordinate")["clientdata"]["properties"]["definition"]["actions"]
        for name in ["Enrolled_or_requested", "Queue_notifications"]:
            self.assertIn("sams_assessmentjourneyversion", json.dumps(actions[name]["expression"]))
            self.assertIn("NewCycle", json.dumps(actions[name]["expression"]))

    def test_request_results_are_correlated_to_the_specific_input_not_an_older_rejection(self):
        nodes = {name: action for name, action, _ in actions_in(payload("domain-decision")["clientdata"]["properties"]["definition"]["actions"])}
        for name in ["Record_validated_revision", "Reject_domain_request", "Domain_request_failed"]:
            self.assertIn("sams_inputrevision", nodes[name]["inputs"]["parameters"]["item/sams_processedrevision"])

    def test_creation_automatically_uses_a_stable_initial_cycle_and_stage_one(self):
        nodes = {name: action for name, action, _ in actions_in(payload("enroll")["clientdata"]["properties"]["definition"]["actions"])}
        fields = nodes["Set_initial_request"]["inputs"]["parameters"]
        self.assertIn("sams_usecaseid", fields["item/sams_assessmentrequestedon"])
        self.assertNotIn("guid()", fields["item/sams_assessmentrequestedon"])
        self.assertEqual(fields["item/sams_assessmentstate"], B + 1)
        self.assertEqual(fields["item/sams_platformreviewstate"], B + 1)

    def test_initial_preparation_preserves_existing_security_until_review_action(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        guard = json.dumps(nodes["Reset_new_cycle_security"]["expression"])
        self.assertIn("sams_assessmentcycle", guard)
        self.assertIn("sams_assessmentrequestedon", guard)
        self.assertIn("sams_usecaseid", guard)


class NotificationClarityContracts(unittest.TestCase):
    def test_teams_alerts_are_cards_with_an_open_button_and_reviewers_see_names(self):
        sender = payload("notify")["clientdata"]["properties"]["definition"]
        nodes = {name: action for name, action, _ in actions_in(sender["actions"])}
        card = nodes["Teams_card"]["inputs"]
        self.assertEqual(card["type"], "AdaptiveCard")
        self.assertIn("Action.OpenUrl", card["actions"])
        self.assertIn("Open the case", card["actions"])
        self.assertIn("Delivery preview", card["body"])
        for name in ["Send_teams_channel", "Send_teams_group_chat", "Send_teams_individual"]:
            self.assertEqual(nodes[name]["inputs"]["host"]["operationId"], "PostCardToConversation")
            self.assertEqual(nodes[name]["inputs"]["parameters"]["body/messageBody"], "@string(outputs('Teams_card'))")
        queue = json.dumps(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"]["Queue_notifications"])
        self.assertIn("Requester_name", queue)
        self.assertIn("systemusers", queue)

    def test_a_repeat_decision_is_worded_as_an_update(self):
        nodes = {name: action for name, action, _ in actions_in(payload("coordinate")["clientdata"]["properties"]["definition"]["actions"])}
        notify = json.dumps(nodes["Notify_submitter_after_decision"])
        self.assertIn("Earlier_decision_emails", notify)
        self.assertIn("Updated: ", notify)
        self.assertIn("{greeting}", notify)

    def test_reminders_only_follow_sent_alerts_and_are_deduplicated(self):
        flow = payload("remind")["clientdata"]["properties"]["definition"]
        self.assertEqual(next(iter(flow["triggers"].values()))["type"], "Recurrence")
        text = json.dumps(flow)
        self.assertIn("sams_deliverystate eq 726410002", text)
        self.assertIn("|reminder|", text)
        self.assertIn("Existing_reminder", text)
        self.assertIn("decision-reminder", json.dumps(payload("notify")))
        self.assertEqual(set(payload("remind")["clientdata"]["properties"]["connectionReferences"]), {CONNECTION})


class NotificationRoutingContracts(unittest.TestCase):
    def test_dispatcher_sends_update_and_actuals_alerts_only_in_their_state(self):
        text = json.dumps(payload("notify"))
        self.assertIn("decision-update-ready", text)
        self.assertIn("equals(body('Get_delivery')?['sams_event'],'actuals-due'),equals(outputs('Notification_case')?['sams_status'],726410006)", text)
        self.assertIn("&pane=actuals", text)

    def test_requester_is_emailed_a_question_only_while_the_case_needs_information(self):
        text = json.dumps(payload("notify"))
        self.assertIn("equals(body('Get_delivery')?['sams_event'],'info-needed')", text)
        self.assertIn("equals(outputs('Notification_case')?['sams_status'],726410003)", text)
        self.assertIn("equals(body('Get_delivery')?['sams_event'],'final-decision')", text)

    def test_actuals_reminder_asks_finance_once_for_the_post_go_live_review(self):
        definition = payload("actuals-remind")["clientdata"]["properties"]["definition"]
        trigger = next(iter(definition["triggers"].values()))
        self.assertEqual(trigger["recurrence"]["frequency"], "Month")
        tree = {name: action for name, action, _ in actions_in(definition["actions"])}
        self.assertIn("sams_status eq 726410006", tree["List_live_cases"]["inputs"]["parameters"]["$filter"])
        self.assertNotIn("Find_reported_month", tree, "monthly check-ins are no longer requested")
        self.assertEqual(tree["Review_months"]["inputs"], "@coalesce(first(body('List_finance_defaults')?['value'])?['sams_actualsreviewmonths'],3)")
        self.assertEqual(tree["Find_live_estimate"]["inputs"]["parameters"]["$select"], "sams_golivemonth,sams_actualsreviewedon")
        # One key per case, go-live month and recipient: no period in it, so the reminder is never repeated.
        key = tree["Actuals_reminder_key"]["inputs"]
        self.assertIn("|actuals-review|", key)
        self.assertIn("take(string(coalesce(first(body('Find_live_estimate')?['value'])?['sams_golivemonth'],'')),7)", key)
        created = tree["Create_actuals_reminder"]["inputs"]["parameters"]
        self.assertEqual(created["item/sams_event"], "actuals-due")
        self.assertEqual(created["item/sams_domain"], 726410002)
        self.assertIn("Post-go-live review due: ", created["item/sams_subject"])
        due = tree["Remind_when_review_due"]["expression"]
        text = json.dumps(due)
        self.assertIn("empty(first(body('Find_live_estimate')?['value'])?['sams_actualsreviewedon'])", text)
        self.assertIn("addToTime(", text)
        self.assertIn("outputs('Review_months')", text)
        # and() evaluates every argument, so a Live case without a go-live month must not break the date arithmetic.
        self.assertIn("coalesce(first(body('Find_live_estimate')?['value'])?['sams_golivemonth'],'2999-12-01')", text)


if __name__ == "__main__":
    unittest.main()
