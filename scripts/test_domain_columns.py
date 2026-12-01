import unittest
from unittest.mock import MagicMock, patch

from configure_domain_columns import ALL, B, PROFILES, metadata_update, verify_column
from configure_domain_workspaces import all_rows
from deploy_v2_schema import Dataverse


class DomainColumnTests(unittest.TestCase):
    def test_metadata_security_update_preserves_type_precision_labels_and_original(self):
        original = {
            "LogicalName": "sams_hourlycostoverride", "AttributeType": "Money", "Precision": 4, "IsSecured": False,
            "CanBeSecuredForRead": True, "CanBeSecuredForCreate": True, "CanBeSecuredForUpdate": True,
            "DisplayName": {"LocalizedLabels": [{"Label": "Employee rate", "LanguageCode": 1033}, {"Label": "Taux horaire", "LanguageCode": 1036}]},
            "@odata.context": "metadata-context",
        }
        updated = metadata_update(original)
        self.assertTrue(updated["IsSecured"])
        self.assertEqual(updated["Precision"], 4)
        self.assertEqual(updated["DisplayName"], original["DisplayName"])
        self.assertNotIn("@odata.context", updated)
        self.assertFalse(original["IsSecured"])

    def test_unsupported_column_security_is_an_explicit_error(self):
        with self.assertRaisesRegex(RuntimeError, "cannot enforce"):
            metadata_update({"LogicalName": "sams_name", "CanBeSecuredForUpdate": False})

    def test_human_profiles_cannot_write_assessment_outputs_or_change_review_domain(self):
        for name, (columns, read, create, update) in PROFILES.items():
            if name == "Use Case Studio Automation Columns":
                continue
            if ("sams_domainreview", "sams_authoritativedomain") in columns:
                self.assertEqual((read, create, update), (4, 0, 0))
            if ("sams_usecase", "sams_assessmentstate") in columns:
                self.assertEqual((create, update), (0, 0))

    def test_legacy_finance_is_private_and_read_only_not_a_second_canonical_editor(self):
        columns, read, create, update = PROFILES["Use Case Studio Legacy Finance Reader"]
        self.assertIn(("sams_usecase", "sams_projectcostforecast"), columns)
        self.assertEqual((read, create, update), (4, 0, 0))
        self.assertEqual(PROFILES["Use Case Studio Automation Columns"][0], ALL)
        for name, (columns, _, _, _) in PROFILES.items():
            if name != "Use Case Studio Automation Columns":
                self.assertNotIn(("sams_usecase", "sams_assessmentinputsnapshot"), columns)

    def test_registry_proposals_use_a_nonapproved_server_default(self):
        original = {"LogicalName": "sams_registrystatus", "AttributeType": "Picklist", "DefaultFormValue": B + 2, **{key: True for key in ["CanBeSecuredForRead", "CanBeSecuredForCreate", "CanBeSecuredForUpdate"]}}
        self.assertEqual(metadata_update(original, B + 1)["DefaultFormValue"], B + 1)
        self.assertEqual(original["DefaultFormValue"], B + 2)

    def test_metadata_put_merges_labels_and_paging_does_not_double_encode_tokens(self):
        client = object.__new__(Dataverse)
        client.base = "https://tenant.example/api/data/v9.2/"
        client.solution = "test"
        client._token = "unit-test"
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b'{"value":[]}'
        with patch("deploy_v2_schema.urllib.request.urlopen", return_value=response) as request:
            client.call("PUT", "EntityDefinitions(LogicalName='case')/Attributes", {"IsSecured": True})
            self.assertEqual(request.call_args.args[0].get_header("Mscrm.mergelabels"), "true")
            client.call("GET", "items?$skiptoken=opaque%26value%25end", encoded=True)
            self.assertIn("opaque%26value%25end", request.call_args.args[0].full_url)
            self.assertNotIn("%2526", request.call_args.args[0].full_url)
        with self.assertRaisesRegex(ValueError, "read-only"):
            client.call("POST", "items", {}, encoded=True)

    def test_paging_must_stay_on_the_authenticated_environment(self):
        client = MagicMock()
        client.base = "https://tenant.example/api/data/v9.2/"
        client.call.return_value = {"value": [], "@odata.nextLink": "https://unrelated.example/api/data/v9.2/items"}
        with self.assertRaisesRegex(RuntimeError, "origin"):
            all_rows(client, "items")
        self.assertEqual(client.call.call_count, 1)

    def test_column_replication_delay_retries_only_reads(self):
        client = MagicMock()
        client.call.side_effect = [{"IsSecured": False}, {"IsSecured": True}]
        verify_column(client, "metadata", {"LogicalName": "protected"}, interval=0)
        self.assertEqual(client.call.call_count, 2)
        self.assertTrue(all(call.args[0] == "GET" for call in client.call.call_args_list))

    def test_alternate_key_members_are_not_falsely_treated_as_securable(self):
        self.assertNotIn(("sams_domainreview", "sams_domain"), ALL)
        self.assertNotIn(("sams_domainreview", "sams_cycle"), ALL)
        self.assertIn(("sams_domainreview", "sams_authoritativedomain"), ALL)
        self.assertIn(("sams_domainreview", "sams_authoritativecycle"), ALL)
        self.assertIn(("sams_financeestimate", "sams_authoritativecase"), ALL)


if __name__ == "__main__":
    unittest.main()
