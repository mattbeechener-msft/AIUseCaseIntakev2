import unittest

from configure_v2 import initialize_configuration, initialize_governance


class EmptyGovernance:
    def __init__(self):
        self.writes = []

    def call(self, method, path, body=None):
        if method == "GET":
            return {"value": []}
        self.writes.append((path, body))


class SetupTests(unittest.TestCase):
    def test_governance_initialization_has_no_connector_approval_or_bulk_catalog(self):
        client = EmptyGovernance()
        initialize_governance(client, apply=True)
        self.assertEqual(len(client.writes), 9)
        self.assertEqual({table for table, _ in client.writes}, {"sams_governanceclasses", "sams_governancerules"})
        self.assertTrue(all(body["sams_ruleaction"] == 726410000 for table, body in client.writes if table == "sams_governancerules"))

    def test_read_only_setup_does_not_create_example_rows(self):
        client = EmptyGovernance()
        initialize_governance(client)
        self.assertEqual(client.writes, [])

    def test_customer_policy_is_preserved(self):
        client = EmptyGovernance()
        def call(method, path, body=None):
            if method != "GET":
                self.fail("Customer governance must not be overwritten.")
            if path.startswith("sams_governanceclasses"):
                return {"value": [{"sams_governanceclassid": "customer", "sams_code": "CUSTOM", "sams_description": "Customer approved policy"}]}
            return {"value": []}
        client.call = call
        initialize_governance(client, apply=True)


class Organization:
    def __init__(self, base, currencies):
        self.base, self.currencies, self.writes = base, currencies, []

    def call(self, method, path, body=None):
        if method != "GET":
            self.writes.append((path, body))
            return None
        if path.startswith("organizations"):
            return {"value": [{"_basecurrencyid_value": self.base}]}
        return {"value": self.currencies}


class ConfigurationTests(unittest.TestCase):
    CURRENCIES = [{"transactioncurrencyid": "usd", "isocurrencycode": "USD"}, {"transactioncurrencyid": "cad", "isocurrencycode": "CAD"}]

    def test_configuration_inherits_the_tenant_base_currency_even_with_several_currencies(self):
        client = Organization("cad", self.CURRENCIES)
        body = initialize_configuration(client, apply=True)
        self.assertEqual(body["sams_reportingcurrency"], "CAD")
        self.assertEqual(body["transactioncurrencyid@odata.bind"], "/transactioncurrencies(cad)")
        self.assertEqual(body["sams_creditcostper1000"], 13.8)
        self.assertNotIn("sams_agentlicensingcost", body)
        self.assertEqual(client.writes, [("sams_roiconfigurations", body)])

    def test_usd_defaults_to_a_cent_a_credit_and_other_currencies_leave_the_price_unknown(self):
        self.assertEqual(initialize_configuration(Organization("usd", self.CURRENCIES))["sams_creditcostper1000"], 10.0)
        euro = initialize_configuration(Organization("eur", [{"transactioncurrencyid": "eur", "isocurrencycode": "EUR"}]))
        self.assertNotIn("sams_creditcostper1000", euro)

    def test_no_currency_is_guessed_when_the_base_currency_is_unreadable(self):
        client = Organization(None, self.CURRENCIES)
        self.assertIsNone(initialize_configuration(client, apply=True))
        self.assertEqual(client.writes, [])


if __name__ == "__main__":
    unittest.main()
