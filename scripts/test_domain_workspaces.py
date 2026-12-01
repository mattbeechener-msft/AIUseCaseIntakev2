import unittest
from unittest.mock import Mock

from configure_domain_workspaces import EXECUTIVE, FINANCE, PLATFORM, ROLES, install_configuration, migrate_estimates, upgrade_decision_template


class DomainWorkspaceTests(unittest.TestCase):
    def test_finance_cannot_edit_the_platform_parent(self):
        self.assertNotIn("Write", FINANCE["sams_usecase"])
        self.assertNotIn("Create", FINANCE["sams_usecase"])
        self.assertEqual(FINANCE["sams_financeestimate"]["Write"], "Global")
        self.assertNotIn("Create", FINANCE["sams_financeestimate"])
        self.assertEqual(FINANCE["sams_financeestimate"]["Append"], "Global")
        self.assertNotIn("sams_financeestimate", PLATFORM)

    def test_executive_is_read_only_in_every_domain(self):
        for actions in EXECUTIVE.values():
            self.assertFalse(set(actions) & {"Create", "Write", "Delete", "Assign", "Share", "Append"})
        self.assertNotIn("sams_domainreview", EXECUTIVE)
        self.assertNotIn("sams_securityreview", EXECUTIVE)

    def test_human_review_rows_are_precreated_and_team_scoped(self):
        for role in (PLATFORM, FINANCE):
            self.assertEqual(role["sams_domainreview"], {"Read": "Basic", "Write": "Basic"})

    def test_activity_is_append_only_for_the_teams_that_log_their_own_changes(self):
        for role in (PLATFORM, FINANCE):
            self.assertEqual(role["sams_caseevent"], {"Create": "Basic", "Read": "Global", "Append": "Basic"})
        for name, role in ROLES.items():
            if name != "Use Case Studio Product Admin":
                self.assertFalse({"Write", "Delete"} & set(role["sams_caseevent"]), name)
        self.assertEqual(ROLES["Use Case Studio Security Team"]["sams_caseevent"], {"Read": "Global"})

    def test_security_owns_catalog_classification_but_not_advanced_governance_rules(self):
        security = ROLES["Use Case Studio Security Team"]
        self.assertEqual(security["sams_securitydecisionrequest"]["Create"], "Basic")
        self.assertEqual(security["sams_connector"]["Write"], "Global")
        self.assertNotIn("Write", security["sams_governancerule"])
        self.assertEqual(security["sams_domainreview"], {"Read": "Basic", "Write": "Basic"})

    def test_new_install_defaults_platform_only_and_all_delivery_off(self):
        client = Mock()
        client.call.return_value = {"value": []}
        install_configuration(client, {"platform": "p", "security": "s", "finance": "f"}, "signed-in@example.com", "https://apps.powerapps.com/play")
        body = client.call.call_args.args[2]
        self.assertFalse(body["sams_securityenabled"])
        self.assertFalse(body["sams_financeenabled"])
        self.assertTrue(body["sams_testonly"])
        self.assertFalse(body["sams_completionemailenabled"])
        for domain in ["platform", "security", "finance"]:
            self.assertFalse(body[f"sams_{domain}teamsenabled"])

    def test_existing_configuration_is_never_silently_replaced(self):
        client = Mock()
        client.call.return_value = {"value": [{"sams_productconfigurationid": "existing"}]}
        self.assertEqual(install_configuration(client, {}, "signed-in@example.com", ""), "existing")
        self.assertEqual(client.call.call_count, 1)

    def test_custom_email_wording_is_not_overwritten_during_upgrade(self):
        client = Mock()
        client.call.return_value = {"value": [{"sams_productconfigurationid": "existing", "sams_emailsubject": "Customer-approved subject", "sams_emailbody": "Customer-approved wording", "sams_revision": 13}]}
        upgrade_decision_template(client)
        self.assertEqual(client.call.call_count, 1)

    def test_new_install_email_contains_the_final_outcome_and_requester_response(self):
        client = Mock()
        client.call.return_value = {"value": []}
        install_configuration(client, {"platform": "p", "security": "s", "finance": "f"}, "signed-in@example.com", "https://apps.powerapps.com/play")
        fields = client.call.call_args.args[2]
        self.assertIn("{decision}", fields["sams_emailbody"])
        self.assertIn("{nextSteps}", fields["sams_emailbody"])
        self.assertFalse(fields["sams_completionemailenabled"])

    def test_existing_values_zero_unknown_currency_and_actuals_are_copied_not_revalued(self):
        parent = {
            "sams_usecaseid": "00000000-0000-0000-0000-000000000001", "sams_name": "Invoice processing",
            "sams_usecasenumber": "UC-001", "_transactioncurrencyid_value": "currency",
            "sams_cashsavedpermonth": 0, "sams_hourlycostoverride": 77.25,
            "sams_monthlylicensingcost": None, "sams_consumptionreviewed": False,
            "sams_projectcostactual": 12345.67, "sams_projectcostactualmonth": "2026-07-01",
        }
        client = Mock()
        bodies = []

        def call(method, path, body=None, **kwargs):
            if path.startswith("sams_usecases?"):
                return {"value": [parent]}
            if path.startswith("sams_financeestimates?"):
                return {"value": []}
            if method == "POST":
                bodies.append(body)
                return None
            if path.startswith("sams_financeestimates("):
                return parent
            raise AssertionError(f"Unexpected {method} {path}")

        client.call.side_effect = call
        self.assertEqual(len(migrate_estimates(client, "finance-team")), 1)
        self.assertEqual(len(bodies), 1)
        self.assertEqual(bodies[0]["sams_hourlycostoverride"], 77.25)
        self.assertEqual(bodies[0]["sams_cashsavedpermonth"], 0)
        self.assertIsNone(bodies[0]["sams_monthlylicensingcost"])
        self.assertFalse(bodies[0]["sams_consumptionreviewed"])
        self.assertEqual(bodies[0]["transactioncurrencyid@odata.bind"], "/transactioncurrencies(currency)")
        self.assertEqual(bodies[0]["ownerid@odata.bind"], "/teams(finance-team)")
        self.assertTrue(all(call.args[0] != "PATCH" for call in client.call.call_args_list))

    def test_existing_finance_estimates_are_preserved(self):
        client = Mock()
        client.call.side_effect = [{"value": [{"sams_usecaseid": "existing-parent"}]}, {"value": [{"_sams_usecaseid_value": "existing-parent", "sams_authoritativecase": "existing-parent"}]}]
        self.assertEqual(migrate_estimates(client, "finance-team"), [])
        self.assertEqual(client.call.call_count, 2)


if __name__ == "__main__":
    unittest.main()
