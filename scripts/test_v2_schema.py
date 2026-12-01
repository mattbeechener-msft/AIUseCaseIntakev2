"""Offline contracts for the additive v2 migration."""

import unittest
import urllib.error
from unittest.mock import MagicMock, Mock, patch

import v2_schema_def as S
from deploy_v2_schema import Dataverse, DataverseError, SchemaDeployment


class V2SchemaTests(unittest.TestCase):
    def test_extends_existing_identity_and_integer_hours_instead_of_duplicating_them(self):
        names = [column[0].lower() for column in S.USECASE_COLUMNS]
        self.assertNotIn("hourssavedpermonth", names)
        self.assertNotIn("status", names)
        self.assertNotIn("usecasenumber", names)
        self.assertEqual(len(names), len(set(names)))

    def test_existing_financial_tables_plus_small_domain_extensions(self):
        self.assertEqual(len(S.TABLES), 12)
        self.assertEqual(S.TABLES[0]["ownership"], "OrganizationOwned")
        organization_owned = {table["schema"] for table in S.TABLES if table["ownership"] == "OrganizationOwned"}
        self.assertEqual(organization_owned, {"sams_RoiConfiguration", "sams_ProductConfiguration"})

    def test_v24_review_redesign_is_additive_and_team_owned(self):
        import v24_schema_def as V24
        names = {table["schema"] for table in V24.TABLES}
        self.assertEqual(names, {"sams_FinanceCostLine", "sams_CaseNote", "sams_InfoRequest", "sams_CaseEvent"})
        self.assertTrue(all(table["ownership"] == "UserOwned" for table in V24.TABLES))
        self.assertEqual(S.VERSION, "2.5.0.0")
        roi = next(column for column in S.EXISTING_COLUMNS["sams_usecase"] if column[0] == "ForecastRoiPercent")
        self.assertLess(S.column_body(roi, {})["MinValue"], 0)
        self.assertIn(("sams_caseevent", "sams_CaseEvent_EventKey", ["sams_eventkey"]), S.KEYS)
        self.assertEqual(len(V24.EVENT_KINDS), len(V24.CHOICES["sams_caseeventkind"][1]))

    def test_all_choices_are_existing_or_declared(self):
        allowed = set(S.CHOICES) | {"sams_securityreviewstatus", "sams_securitydecision"}
        columns = [column for table in S.TABLES for column in table["columns"]]
        columns += [column for group in S.EXISTING_COLUMNS.values() for column in group]
        for column in columns:
            if column[2] == "choice":
                self.assertIn(column[3]["set"], allowed)
            self.assertTrue(S.column_body(column, {name: "00000000-0000-0000-0000-000000000001" for name in allowed}))

    def test_money_is_nonnegative_and_precise(self):
        body = S.column_body(("Cost", "Cost", "money", {}), {})
        self.assertEqual(body["MinValue"], 0)
        self.assertEqual(body["Precision"], 2)
        self.assertEqual(body["PrecisionSource"], 0)
        self.assertEqual(S.column_body(("Rate", "Rate", "money", {"precision": 4}), {})["Precision"], 4)

    def test_month_fields_are_date_only(self):
        body = S.column_body(("Period", "Reporting Month", "date", {"required": True}), {})
        self.assertEqual(body["DateTimeBehavior"]["Value"], "DateOnly")
        self.assertEqual(body["Format"], "DateOnly")
        self.assertEqual(body["RequiredLevel"]["Value"], "ApplicationRequired")

    def test_hours_use_a_sensible_dataverse_decimal_range(self):
        body = S.column_body(("HoursSaved", "Hours", "decimal", {}), {})
        self.assertEqual(body["MaxValue"], 1000000)

    def test_unique_months_and_configuration_are_protected(self):
        self.assertIn(("sams_roiactual", "sams_RoiActual_UseCasePeriod", ["sams_usecaseid", "sams_period"]), S.KEYS)
        self.assertIn(("sams_roiconfiguration", "sams_RoiConfiguration_Code", ["sams_code"]), S.KEYS)

    def test_governance_defaults_do_not_grant_customer_approval(self):
        verified = next(column for column in S.EXISTING_COLUMNS["sams_connector"] if column[0] == "HumanVerified")
        self.assertFalse(S.column_body(verified, {})["DefaultValue"])
        self.assertEqual(S.RESTRICT_DELETE["Delete"], "Restrict")

    def test_permission_errors_are_not_treated_as_missing_metadata(self):
        client = object.__new__(Dataverse)
        client.call = Mock(side_effect=DataverseError("GET", "metadata", 403, "Denied"))
        with self.assertRaises(DataverseError):
            client.optional("metadata")
        client.call = Mock(side_effect=DataverseError("GET", "metadata", 404, "Absent"))
        self.assertIsNone(client.optional("metadata"))

    def test_delayed_metadata_reads_are_retried_without_repeating_the_write(self):
        client = object.__new__(Dataverse)
        client.optional = Mock(side_effect=[None, {"MetadataId": "created"}])
        self.assertEqual(client.read_after_write("metadata", interval=0), {"MetadataId": "created"})
        self.assertEqual(client.optional.call_count, 2)
        client.optional = Mock(return_value=None)
        with self.assertRaisesRegex(RuntimeError, "write was accepted"):
            client.read_after_write("metadata", attempts=2, interval=0)

    def test_schema_drift_is_not_silently_converted(self):
        deployment = SchemaDeployment(Mock(), output=lambda text: None)
        with self.assertRaisesRegex(RuntimeError, "Schema drift"):
            deployment.ensure_columns("sams_usecase", [next(column for column in S.USECASE_COLUMNS if column[0] == "Department")], {
                "sams_department": {"AttributeType": "Integer"}
            })

    def test_dry_run_never_posts(self):
        client = Mock()
        deployment = SchemaDeployment(client, output=lambda text: None)
        deployment.change("Proposed table", "EntityDefinitions", {})
        client.call.assert_not_called()
        self.assertEqual(deployment.actions, ["Proposed table"])

    def test_choice_upgrade_only_appends_missing_numeric_values(self):
        client = Mock()
        client.optional.return_value = {"MetadataId": "existing", "Options": [{"Value": 726410000, "Label": {"LocalizedLabels": [{"Label": "Customer translation", "LanguageCode": 1033}]}}]}
        deployment = SchemaDeployment(client, apply=True, output=lambda text: None)
        with patch.object(S, "CHOICES", {"sams_assessmentdomain": ("Assessment Domain", [(726410000, "Platform"), (726410002, "Decision")])}):
            deployment.ensure_choices()
        calls = [call for call in client.call.call_args_list if call.args[0] != "GET"]
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0].args[1], "InsertOptionValue")
        self.assertEqual(calls[0].args[2]["Value"], 726410002)
        self.assertEqual(calls[0].args[2]["OptionSetName"], "sams_assessmentdomain")
        self.assertFalse(any(call.args[0] in ["PUT", "DELETE"] for call in calls))

    def test_a_renamed_option_is_relabelled_in_place_once(self):
        old = {"Options": [{"Value": 726410004, "Label": {"LocalizedLabels": [{"Label": "Copilot Studio - GitHub Copilot harness", "LanguageCode": 1033}]}}]}
        client = Mock(); client.optional.return_value = old
        deployment = SchemaDeployment(client, apply=True, output=lambda text: None)
        deployment.ensure_labels()
        posted = [call.args for call in client.call.call_args_list if call.args[0] == "POST"]
        self.assertEqual([(args[1], args[2]["OptionSetName"], args[2]["Value"], args[2]["Label"]["LocalizedLabels"][0]["Label"]) for args in posted], [("UpdateOptionValue", "sams_agentictool", 726410004, "Copilot Studio - Microsoft Copilot harness")])
        self.assertEqual(deployment.relabeled, {"sams_agentictool"})
        renamed = {"Options": [{"Value": 726410004, "Label": {"LocalizedLabels": [{"Label": "Copilot Studio - Microsoft Copilot harness", "LanguageCode": 1033}]}}]}
        client = Mock(); client.optional.return_value = renamed
        deployment = SchemaDeployment(client, apply=True, output=lambda text: None)
        deployment.ensure_labels()
        self.assertEqual(deployment.actions, [], "an environment already using the new name is left alone")

    def test_creation_defaults_are_platform_review_without_changing_existing_record_data(self):
        defaults = {column[0]: column[3].get("default") for column in S.EXISTING_COLUMNS["sams_usecase"]}
        self.assertEqual(defaults["AssessmentState"], 726410001)
        self.assertEqual(defaults["PlatformReviewState"], 726410001)
        client = Mock()
        client.call.return_value = {
            "LogicalName": "sams_assessmentstate", "DefaultFormValue": -1, "IsSecured": True,
            "DisplayName": {"LocalizedLabels": [{"LanguageCode": 1033, "Label": "Assessment state"}, {"LanguageCode": 1036, "Label": "Etat"}]},
        }
        deployment = SchemaDeployment(client, apply=True, output=lambda text: None)
        deployment.ensure_columns("sams_usecase", [("AssessmentState", "Assessment state", "choice", {"set": "sams_overallassessmentstate", "default": 726410001})], {"sams_assessmentstate": {"AttributeType": "Picklist"}})
        request = client.call.call_args
        self.assertEqual(request.args[0], "PUT")
        self.assertIn("EntityDefinitions", request.args[1])
        self.assertTrue(request.args[2]["IsSecured"])
        self.assertEqual(len(request.args[2]["DisplayName"]["LocalizedLabels"]), 2)
        self.assertEqual(request.args[2]["DefaultFormValue"], 726410001)

    def test_new_tables_include_scalar_columns_in_the_initial_metadata_request(self):
        client = Mock()
        client.optional.return_value = None
        deployment = SchemaDeployment(client, output=lambda text: None)
        deployment.choice_ids = {name: "00000000-0000-0000-0000-000000000001" for name in S.CHOICES}
        with patch.object(S, "TABLES", [S.TABLES[-1]]), patch.object(S, "EXISTING_COLUMNS", {}), patch.object(deployment, "change") as change:
            deployment.ensure_tables()
        table = change.call_args_list[0].args[2]
        self.assertTrue(table["Attributes"][0]["IsPrimaryName"])
        self.assertEqual(len(table["Attributes"]), 1 + len(S.TABLES[-1]["columns"]))
        self.assertIn("sams_EventKey", {column["SchemaName"] for column in table["Attributes"]})

    def test_unknown_type_fails_explicitly(self):
        with self.assertRaisesRegex(ValueError, "Unsupported"):
            S.column_body(("Broken", "Broken", "unrecognized", {}), {})

    def test_only_read_operations_retry_a_transient_transport_failure(self):
        client = object.__new__(Dataverse)
        client.base = "https://tenant.example/api/data/v9.2/"
        client.solution = S.SOLUTION
        client._token = "unit-test"
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b'{"value":[]}'
        with patch("deploy_v2_schema.urllib.request.urlopen", side_effect=[urllib.error.URLError("DNS test"), response]) as request, patch("deploy_v2_schema.time.sleep"):
            self.assertEqual(client.call("GET", "items"), {"value": []})
            self.assertEqual(request.call_count, 2)
        with patch("deploy_v2_schema.urllib.request.urlopen", side_effect=TimeoutError("unit-test")) as request:
            with self.assertRaisesRegex(RuntimeError, "write outcome is unknown"):
                client.call("POST", "items", {"name": "case"})
            self.assertEqual(request.call_count, 1)

    def test_verified_api_alias_preserves_the_organization_token_resource(self):
        with patch("deploy_v2_schema.shutil.which", return_value="az"), patch("deploy_v2_schema.subprocess.run", return_value=Mock(returncode=0, stdout="test-token", stderr="")) as token:
            client = Dataverse("https://tenant.crm.dynamics.com", "00000000-0000-0000-0000-000000000000", api_url="https://tenant.api.crm.dynamics.com/api/data/v9.2/")
            self.assertEqual(client.base, "https://tenant.api.crm.dynamics.com/api/data/v9.2/")
            self.assertIn("https://tenant.crm.dynamics.com", token.call_args.args[0])

    def test_api_override_cannot_send_a_token_to_an_unrelated_host(self):
        with patch("deploy_v2_schema.subprocess.run") as token:
            with self.assertRaisesRegex(ValueError, "verified environment"):
                Dataverse("https://tenant.crm.dynamics.com", "00000000-0000-0000-0000-000000000000", api_url="https://unrelated.example")
            token.assert_not_called()


if __name__ == "__main__":
    unittest.main()
