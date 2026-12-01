"""Tenant-scoped Flow management reads and explicit start/stop operations."""

import json
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from uuid import UUID


def environment_content_host(environment):
    identifier = UUID(environment).hex
    return f"{identifier[:-2]}.{identifier[-2:]}.environment.api.powerplatformusercontent.com"


def environment_content_hosts(environment):
    """Power Automate serves run content from the environment's usercontent host and, since late 2026, its API host."""
    identifier = UUID(environment).hex
    prefix = f"{identifier[:-2]}.{identifier[-2:]}.environment.api"
    return {f"{prefix}.powerplatformusercontent.com", f"{prefix}.powerplatform.com"}


def trusted_run_content(uri, environment):
    parsed = urllib.parse.urlsplit(uri)
    host = parsed.hostname or ""
    if parsed.scheme != "https" or parsed.username is not None or parsed.password is not None or parsed.port not in {None, 443}:
        return False
    legacy = host.endswith((".logic.azure.com", ".powerautomate.com", ".flow.microsoft.com"))
    modern = host in environment_content_hosts(environment) and parsed.path.startswith("/powerautomate/automations/")
    return legacy or modern


class FlowApi:
    def __init__(self, tenant, environment):
        UUID(tenant)
        UUID(environment)
        self.environment = environment
        az = shutil.which("az")
        if not az:
            raise RuntimeError("Azure CLI is required for tenant-scoped flow verification.")
        token = subprocess.run([az, "account", "get-access-token", "--tenant", tenant, "--resource", "https://service.flow.microsoft.com/", "--query", "accessToken", "--output", "tsv"], capture_output=True, text=True, check=False)
        if token.returncode or not token.stdout.strip():
            raise RuntimeError(f"Flow authentication failed. {token.stderr.strip()}")
        self._token = token.stdout.strip()
        self.base = f"https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple/environments/{environment}/"

    def call(self, method, path, body=None):
        request = urllib.request.Request(self.base + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers={"Authorization": f"Bearer {self._token}", "Accept": "application/json", "Content-Type": "application/json"})
        attempts = 2 if method == "GET" else 1
        for attempt in range(attempts):
            try:
                with urllib.request.urlopen(request, timeout=90) as response:
                    data = response.read()
                    return json.loads(data) if data else None
            except urllib.error.HTTPError as error:
                raise RuntimeError(f"Flow {method} {path.split('?')[0]}: HTTP {error.code}: {error.read().decode('utf-8', 'replace')}") from error
            except (urllib.error.URLError, TimeoutError) as error:
                if method == "GET" and attempt + 1 < attempts:
                    print(f"[FLOW READ RETRY] Temporary transport failure for {path.split('?')[0]}; no write repeated.", file=sys.stderr, flush=True)
                    time.sleep(1)
                    continue
                qualifier = "Inspect the actual state before repeating this command." if method != "GET" else "Flow management did not return a response after bounded read-only attempts."
                raise RuntimeError(f"Flow {method} {path.split('?')[0]}: {qualifier} {error}") from error

    def flows(self):
        result = self.call("GET", "flows?api-version=2016-11-01")
        values = list(result.get("value", []))
        while result.get("nextLink"):
            next_link = result["nextLink"]
            if not next_link.startswith(self.base):
                raise RuntimeError("Unexpected Flow paging origin; authentication was not forwarded.")
            result = self.call("GET", next_link[len(self.base):])
            values.extend(result.get("value", []))
        return values

    def flow(self, flow_id):
        UUID(flow_id)
        return self.call("GET", f"flows/{flow_id}?api-version=2016-11-01")

    def set_state(self, flow_id, expected_name, enabled):
        current = self.flow(flow_id)
        if current["properties"]["displayName"] != expected_name:
            raise RuntimeError("Unexpected flow identity. It was not started/stopped.")
        operation = "start" if enabled else "stop"
        self.call("POST", f"flows/{flow_id}/{operation}?api-version=2016-11-01")
        actual = self.flow(flow_id)
        expected = "Started" if enabled else "Stopped"
        if actual["properties"]["state"] != expected:
            raise RuntimeError(f"The {operation} request was accepted but has not been verified: {actual['properties']['state']}. Inspect before retrying.")
        return actual

    def runs(self, flow_id, top=5):
        UUID(flow_id)
        return self.call("GET", f"flows/{flow_id}/runs?api-version=2016-11-01&$top={top}")["value"]

    def actions(self, flow_id, run_id):
        UUID(flow_id)
        return self.call("GET", f"flows/{flow_id}/runs/{urllib.parse.quote(run_id, safe='')}/actions?api-version=2016-11-01")["value"]

    def action_payload(self, action, part="outputs"):
        uri = action.get("properties", {}).get(part + "Link", {}).get("uri")
        if not uri:
            return {}
        if not trusted_run_content(uri, self.environment):
            parsed = urllib.parse.urlsplit(uri)
            raise RuntimeError(f"Unexpected run-content origin ({parsed.scheme}://{parsed.hostname or 'missing-host'}); expected environment {self.environment}. No credentials or content were forwarded.")
        with urllib.request.urlopen(uri, timeout=60) as response:
            return json.load(response)
