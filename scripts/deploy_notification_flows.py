"""Replace live domain flows (by default the Notification Dispatcher and Review Reminders) in place, then start them.

Reuses the existing solution connection references (never creates new authentication). Each flow is stopped,
reinstalled from build_domain_flows and started again; the final state is verified in Dataverse and the runtime.

Usage: python scripts/deploy_notification_flows.py --expected-org-id <org id> [--kinds notify remind]
"""

import argparse
import tempfile
import time
from pathlib import Path
from uuid import UUID

import build_domain_flows as D
from deploy_guided_flows import inactive
from deploy_v2_flows import install_workflow
from deploy_v2_schema import Dataverse
from flow_runtime import FlowApi


def bindings(client):
    result = {}
    for api, reference in D.REFERENCES.items():
        rows = client.call("GET", f"connectionreferences?$select=connectionid&$filter=connectionreferencelogicalname eq '{reference}'")["value"]
        if len(rows) != 1 or not rows[0]["connectionid"]:
            raise RuntimeError(f"Connection reference {reference} is missing or unbound. Nothing was changed.")
        result[api] = rows[0]["connectionid"]
    return result


def find(api, name):
    matches = [row for row in api.flows() if row["properties"]["displayName"] == name]
    if len(matches) > 1:
        raise RuntimeError(f"More than one runtime flow is named {name}; inspect before replacing.")
    return matches[0] if matches else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True, help="Dataverse URL, for example https://<org>.crm.dynamics.com")
    parser.add_argument("--tenant", required=True, help="Microsoft Entra tenant ID")
    parser.add_argument("--environment-id", required=True, help="Power Platform environment ID")
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--kinds", nargs="+", choices=list(D.FLOWS), default=["notify", "remind"])
    parser.add_argument("--output", type=Path, default=Path(tempfile.gettempdir()) / "aucs-notification-flows")
    parser.add_argument("--settle-seconds", type=int, default=60, help="Wait after restarting flows while Dataverse triggers re-subscribe (0 to skip).")
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant)
    if UUID(client.call("GET", "WhoAmI")["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch. Nothing was changed.")
    api = FlowApi(args.tenant, args.environment_id)
    bound = bindings(client)
    args.output.mkdir(parents=True, exist_ok=True)
    for kind in args.kinds:
        name = D.FLOWS[kind]
        payload = D.payload(kind)
        used = {key: bound[key] for key in payload["clientdata"]["properties"]["connectionReferences"]}
        found = find(api, name)
        if found and found["properties"]["state"] == "Started":
            api.set_state(found["name"], name, False)
            inactive(client, payload["workflowid"])
        install_workflow(client, payload, used, args.output, kind)
        found = None
        for _ in range(15):
            found = find(api, name)
            if found:
                break
            time.sleep(4)
        if not found:
            raise RuntimeError(f"{name} was installed but its runtime flow is not visible yet; start it from Power Automate.")
        if found["properties"]["state"] != "Started":
            found = api.set_state(found["name"], name, True)
        state = client.call("GET", f"workflows({payload['workflowid']})?$select=statecode,statuscode")
        print(f"{name}: runtime {found['properties']['state']}, statecode {state['statecode']}", flush=True)
    # A restarted flow can miss a Dataverse change for about a minute while its trigger re-subscribes.
    if args.settle_seconds > 0:
        print(f"[SETTLE] Waiting {args.settle_seconds} s for flow triggers to re-subscribe before testing.", flush=True)
        time.sleep(args.settle_seconds)
        print("[READY] Flow triggers have had time to re-subscribe.")


if __name__ == "__main__":
    main()
