import unittest
from unittest.mock import MagicMock, patch

from flow_runtime import FlowApi, environment_content_host, trusted_run_content

ENVIRONMENT = "12345678-9abc-4def-8123-456789abcdef"


class RunContentOriginTests(unittest.TestCase):
    def test_modern_origin_is_bound_to_the_exact_environment_and_content_path(self):
        host = environment_content_host(ENVIRONMENT)
        self.assertEqual(host, "123456789abc4def8123456789abcd.ef.environment.api.powerplatformusercontent.com")
        self.assertTrue(trusted_run_content(f"https://{host}/powerautomate/automations/direct/contents?sig=opaque", ENVIRONMENT))
        self.assertFalse(trusted_run_content(f"https://{host}/unrelated/path", ENVIRONMENT))
        self.assertFalse(trusted_run_content(f"https://{environment_content_host('11111111-1111-4111-8111-111111111111')}/powerautomate/automations/direct/contents", ENVIRONMENT))

    def test_environment_api_host_is_accepted_only_for_the_same_environment_and_path(self):
        api_host = "123456789abc4def8123456789abcd.ef.environment.api.powerplatform.com"
        self.assertTrue(trusted_run_content(f"https://{api_host}/powerautomate/automations/direct/workflows/x/run", ENVIRONMENT))
        self.assertFalse(trusted_run_content(f"https://{api_host}/unrelated/path", ENVIRONMENT))
        self.assertFalse(trusted_run_content("https://111111111111411181111111111111.11.environment.api.powerplatform.com/powerautomate/automations/direct/x", ENVIRONMENT))
        self.assertFalse(trusted_run_content(f"https://{api_host}.evil.example/powerautomate/automations/direct/x", ENVIRONMENT))

    def test_lookalikes_credentials_non_tls_and_unexpected_ports_are_rejected(self):
        host = environment_content_host(ENVIRONMENT)
        for uri in [
            f"http://{host}/powerautomate/automations/direct/contents",
            f"https://{host}.example.com/powerautomate/automations/direct/contents",
            f"https://user@{host}/powerautomate/automations/direct/contents",
            f"https://{host}:8443/powerautomate/automations/direct/contents",
            "https://127.0.0.1/powerautomate/automations/direct/contents",
        ]:
            self.assertFalse(trusted_run_content(uri, ENVIRONMENT), uri)

    def test_existing_microsoft_run_content_origins_remain_supported(self):
        self.assertTrue(trusted_run_content("https://prod-01.westus.logic.azure.com/workflows/contents", ENVIRONMENT))
        self.assertTrue(trusted_run_content("https://api.flow.microsoft.com/run/contents", ENVIRONMENT))
        self.assertFalse(trusted_run_content("https://evilpowerautomate.com/run/contents", ENVIRONMENT))

    def client(self):
        client = FlowApi.__new__(FlowApi)
        client.base = "https://api.flow.microsoft.com/controlled/"
        client._token = "unit-token"
        return client

    def test_only_safe_reads_retry_a_transport_timeout(self):
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b'{"value":[]}'
        with patch("flow_runtime.urllib.request.urlopen", side_effect=[TimeoutError("read"), response]) as open_url, patch("flow_runtime.time.sleep"):
            self.assertEqual(self.client().call("GET", "items"), {"value": []})
            self.assertEqual(open_url.call_count, 2)

    def test_writes_are_never_retried_after_unknown_transport_outcomes(self):
        with patch("flow_runtime.urllib.request.urlopen", side_effect=TimeoutError("write")) as open_url:
            with self.assertRaisesRegex(RuntimeError, "Inspect the actual state"):
                self.client().call("POST", "operation", {})
            self.assertEqual(open_url.call_count, 1)


if __name__ == "__main__":
    unittest.main()
