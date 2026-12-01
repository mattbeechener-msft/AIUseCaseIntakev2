"""Static contracts supplement, but never replace, real cloud-flow runs."""

import json
import re
import unittest

from build_v2_flows import B, CONNECTION, payload
from configure_v2 import REVIEWER, SECURITY_REVIEWER

ENVIRONMENT_SPECIFIC = re.compile(r"\.crm\d*\.dynamics\.com|onmicrosoft\.com|[\w.+-]+@(?!odata\b)[\w-]+(\.[\w-]+)+|/environments/[0-9a-f-]{36}|shared-[a-z0-9]+-[0-9a-f]{8}-", re.I)


def walk_actions(actions):
    for name, action in actions.items():
        yield name, action
        yield from walk_actions(action.get("actions", {}))
        yield from walk_actions(action.get("else", {}).get("actions", {}))


class FlowContracts(unittest.TestCase):
    def test_portable_definitions_contain_no_customer_connection_or_tenant(self):
        for kind in ["triage", "rescan", "decision"]:
            serialized = json.dumps(payload(kind))
            self.assertIsNone(ENVIRONMENT_SPECIFIC.search(serialized), kind)

    def test_trigger_inputs_never_include_their_own_outputs_or_lookups(self):
        for kind in ["triage", "rescan"]:
            definition = payload(kind)["clientdata"]["properties"]["definition"]
            trigger = definition["triggers"]["When_input_changes"]
            self.assertEqual(trigger["type"], "OpenApiConnectionWebhook")
            selected = trigger["inputs"]["parameters"]["subscriptionRequest"]["filteringattributes"]
            self.assertNotIn("id_assessment", selected)
            self.assertNotIn("requiresreview", selected)
            self.assertNotIn("securitystatus", selected)
            self.assertNotIn("triggeredrules", selected)

    def test_shared_variables_have_sequential_loops_and_top_level_initialization(self):
        definition = payload("triage")["clientdata"]["properties"]["definition"]
        initializers = {name for name, action in definition["actions"].items() if action["type"] == "InitializeVariable"}
        for name, action in walk_actions(definition["actions"]):
            if action["type"] == "InitializeVariable":
                self.assertIn(name, initializers)
            if action["type"] == "Foreach":
                self.assertEqual(action["runtimeConfiguration"]["concurrency"]["repetitions"], 1)

    def test_structured_expressions_use_runtime_prefixes(self):
        for kind in ["triage", "decision"]:
            for _, action in walk_actions(payload(kind)["clientdata"]["properties"]["definition"]["actions"]):
                def check(value):
                    if isinstance(value, dict):
                        for nested in value.values():
                            check(nested)
                    elif isinstance(value, list):
                        for nested in value:
                            check(nested)
                    elif isinstance(value, str) and any(value.startswith(prefix) for prefix in ["variables(", "body(", "items(", "int(", "length("]):
                        self.fail(f"Missing @ prefix: {value}")
                check(action.get("expression"))

    def test_all_connector_actions_use_the_connection_reference_and_safe_create_retries(self):
        for kind in ["triage", "rescan", "decision"]:
            for _, action in walk_actions(payload(kind)["clientdata"]["properties"]["definition"]["actions"]):
                if action["type"] != "OpenApiConnection":
                    continue
                inputs = action["inputs"]
                self.assertEqual(inputs["host"]["connectionReferenceName"], CONNECTION)
                if inputs["host"]["operationId"] == "CreateRecord":
                    self.assertEqual(inputs["retryPolicy"]["type"], "none")

    def test_human_approval_uses_current_registry_and_trusted_createdby(self):
        serialized = json.dumps(payload("decision"))
        for required in ["_createdby_value", "sams_humanverified", "sams_registrystatus", "sams_MinimumFloorId", "Invalid_placements", "sams_guardrails"]:
            self.assertIn(required, serialized)
        self.assertNotIn("item/sams_humanverified", serialized)
        self.assertNotIn("item/sams_registrystatus", serialized)

    def test_reviewers_cannot_write_final_reviews_or_decision_requests(self):
        self.assertNotIn("Write", REVIEWER["sams_securityreview"])
        self.assertNotIn("sams_securitydecisionrequest", REVIEWER)
        self.assertNotIn("Write", SECURITY_REVIEWER["sams_securityreview"])
        self.assertEqual(SECURITY_REVIEWER["sams_securitydecisionrequest"]["Create"], "Basic")
        self.assertNotIn("Write", SECURITY_REVIEWER["sams_securitydecisionrequest"])

    def test_no_integer_empty_function_or_untyped_floor_comparison(self):
        serialized = json.dumps(payload("triage"))
        self.assertNotIn("empty(items('Evaluate_assessments')?['sams_aiconfidence'])", serialized)
        self.assertIn("int(coalesce(", serialized)
        self.assertIn("sams_inputrevision", serialized)

    def test_approval_stages_are_explicit_allowlist(self):
        serialized = json.dumps(payload("decision"))
        self.assertIn("createArray(" + ",".join(str(B+i) for i in range(1, 9)) + ")", serialized)

    def test_run_after_dependencies_stay_in_their_own_container(self):
        def check(actions):
            for name, action in actions.items():
                for dependency in action.get("runAfter", {}):
                    self.assertIn(dependency, actions, f"{name} references {dependency} outside its container")
                check(action.get("actions", {}))
                check(action.get("else", {}).get("actions", {}))
        for kind in ["triage", "rescan", "decision"]:
            check(payload(kind)["clientdata"]["properties"]["definition"]["actions"])


if __name__ == "__main__":
    unittest.main()
