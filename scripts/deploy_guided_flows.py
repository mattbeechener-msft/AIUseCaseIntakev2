"""Install guided flows Off; explicitly partition legacy cycles at cutover."""

import argparse
import copy
import json
import time
from pathlib import Path
from uuid import UUID

import build_domain_flows as D
import build_guided_flows as G
import build_v2_flows as L
from deploy_v2_flows import ensure_reference, install_workflow
from deploy_v2_schema import Dataverse
from flow_runtime import FlowApi


def connection(client):
    rows = client.call("GET", f"connectionreferences?$select=connectionid,connectorid&$filter=connectionreferencelogicalname eq '{G.REFERENCE}'")["value"]
    if len(rows) != 1 or rows[0]["connectorid"] != L.API or not rows[0]["connectionid"]:
        raise RuntimeError("The existing v2 Dataverse connection binding is missing or ambiguous. Authentication was not replaced.")
    return rows[0]["connectionid"]


def runtime(flow_api, name, client=None, workflow_id=None):
    matches = [row for row in flow_api.flows() if row["properties"]["displayName"] == name]
    if len(matches) == 1:
        return matches[0]
    # The maker listing omits flows the signed-in user does not own; the Dataverse row records its runtime flow ID.
    if not matches and client and workflow_id:
        resource = client.call("GET", f"workflows({workflow_id})?$select=resourceid").get("resourceid")
        found = flow_api.flow(resource) if resource else None
        if found and found["properties"]["displayName"] == name:
            return found
    raise RuntimeError(f"Expected one runtime flow named {name}; inspect rather than starting a duplicate.")


def inactive(client, workflow_id):
    for attempt in range(12):
        state = client.call("GET", f"workflows({workflow_id})?$select=statecode")
        if state["statecode"] == 0:
            return
        if attempt < 11:
            time.sleep(2)
    raise RuntimeError("The runtime stopped but metadata is not yet inactive. Inspect before replacing the definition.")


def install(client, output, kinds):
    binding = connection(client)
    ensure_reference(client, G.REFERENCE, L.API, binding, "Use Case Studio Dataverse")
    output.mkdir(parents=True, exist_ok=True)
    result = [install_workflow(client, G.payload(kind), {G.CONNECTION: binding}, output, kind) for kind in kinds]
    (output / "guided-flow-installation.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


def isolate_legacy_examples(definition):
    changed = False
    def visit(tree):
        nonlocal changed
        for name, action in tree.items():
            inputs = action.get("inputs", {})
            parameters = inputs.get("parameters", {}) if isinstance(inputs, dict) else {}
            expand = parameters.get("$expand", "")
            if "sams_ConnectorId_Assessment(" in expand and "sams_illustrativeonly" not in expand:
                parameters["$expand"] = expand.replace("sams_humanverified,", "sams_humanverified,sams_illustrativeonly,", 1)
                changed = True
            if parameters.get("entityName") == "sams_domainreviews" and action.get("inputs", {}).get("host", {}).get("operationId") == "CreateRecord" and "item/sams_reviewprotocol" not in parameters:
                parameters["item/sams_reviewprotocol"] = 2
                changed = True
            if action["type"] == "Query" and name in {"Invalid_placements", "Invalid_final_placements"}:
                old = action["inputs"]["where"]
                if "sams_illustrativeonly" not in old:
                    action["inputs"]["where"] = "@or(equals(item()?['sams_ConnectorId_Assessment']?['sams_illustrativeonly'],true)," + old.removeprefix("@") + ")"
                    changed = True
            visit(action.get("actions", {}))
            visit(action.get("else", {}).get("actions", {}))
    visit(definition["actions"])
    return changed


def partition(client, flow_api, output):
    output.mkdir(parents=True, exist_ok=True)
    binding = connection(client)
    specifications = [
        (D.payload("coordinate"), "and(not(equals(triggerBody()?['sams_assessmentjourneyversion'],3)),not(equals(triggerBody()?['sams_requestedjourneyversion'],3)))", "legacy-coordinate"),
        (D.payload("domain-decision"), "not(equals(triggerBody()?['sams_reviewprotocol'],3))", "legacy-domain"),
        (L.payload("triage"), "not(equals(triggerBody()?['sams_planprotocol'],3))", "legacy-triage"),
        (L.payload("rescan"), "not(equals(triggerBody()?['sams_assessmentjourneyversion'],3))", "legacy-rescan"),
        (L.payload("decision"), None, "legacy-human-scope"),
    ]
    results = []
    for portable, guard, kind in specifications:
        saved = client.call("GET", f"workflows({portable['workflowid']})?$select=clientdata,name,statecode")
        if saved["name"] != portable["name"]:
            raise RuntimeError("Unexpected legacy workflow identity. No definition was replaced.")
        data = json.loads(saved["clientdata"])
        definition = data["properties"]["definition"]
        trigger = next(iter(definition["triggers"].values()))
        expected = {"expression": "@" + guard} if guard else None
        conditions = list(trigger.get("conditions", []))
        isolation_changed = isolate_legacy_examples(definition)
        if (expected is None or expected in conditions) and not isolation_changed:
            results.append({"kind": kind, "alreadyPartitioned": True})
            continue
        before = runtime(flow_api, portable["name"])
        (output / f"pre-cutover-{kind}.json").write_text(json.dumps(saved, indent=2), encoding="utf-8")
        if before["properties"]["state"] == "Started":
            flow_api.set_state(before["name"], portable["name"], False)
        inactive(client, portable["workflowid"])
        trigger["conditions"] = [*conditions, expected] if expected and expected not in conditions else conditions
        replacement = {**copy.deepcopy(portable), "clientdata": data}
        installed = install_workflow(client, replacement, {G.CONNECTION: binding}, output, kind)
        flow_api.set_state(before["name"], portable["name"], True)
        results.append(installed)
    expected_signal = {"equals": ["@or(not(empty(body('Get_case')?['sams_assessmentcycle'])),equals(body('Get_case')?['sams_requestedjourneyversion'],3))", True]}
    for signal in ["target-input", "finance-input"]:
        target = D.payload(signal)
        saved = client.call("GET", f"workflows({target['workflowid']})?$select=clientdata,name,statecode")
        target_data = json.loads(saved["clientdata"])
        target_actions = target_data["properties"]["definition"]["actions"]
        if target_actions["Recalculate_enrolled_case"]["expression"] != expected_signal:
            before = runtime(flow_api, target["name"])
            (output / f"pre-{signal}-signal.json").write_text(json.dumps(saved, indent=2), encoding="utf-8")
            if before["properties"]["state"] == "Started":
                flow_api.set_state(before["name"], target["name"], False)
            inactive(client, target["workflowid"])
            target_actions["Recalculate_enrolled_case"]["expression"] = expected_signal
            results.append(install_workflow(client, {**target, "clientdata": target_data}, {G.CONNECTION: binding}, output, f"shared-{signal}-signal"))
            flow_api.set_state(before["name"], target["name"], True)
    enrollment = runtime(flow_api, D.FLOWS["enroll"])
    if enrollment["properties"]["state"] == "Started":
        flow_api.set_state(enrollment["name"], D.FLOWS["enroll"], False)
    (output / "legacy-partition.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    return results


def activate(client, flow_api, output, kinds):
    result = []
    for kind in kinds:
        found = runtime(flow_api, G.FLOWS[kind], client, G.payload(kind)["workflowid"])
        if found["properties"]["state"] != "Started":
            found = flow_api.set_state(found["name"], G.FLOWS[kind], True)
        workflow = client.call("GET", f"workflows({G.payload(kind)['workflowid']})?$select=statecode,statuscode")
        if workflow["statecode"] != 1 or workflow["statuscode"] != 2 or found["properties"]["state"] != "Started":
            raise RuntimeError(f"{kind} did not reach verified active state. No runtime success was inferred.")
        result.append({"kind": kind, "runtimeId": found["name"], "name": found["properties"]["displayName"], "state": found["properties"]["state"], **workflow})
    output.mkdir(parents=True, exist_ok=True)
    (output / "guided-flow-activation.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


def replace_active(client, flow_api, output, kinds):
    output.mkdir(parents=True, exist_ok=True)
    binding = connection(client)
    result = []
    for kind in kinds:
        found = runtime(flow_api, G.FLOWS[kind], client, G.payload(kind)["workflowid"])
        was_started = found["properties"]["state"] == "Started"
        if was_started:
            flow_api.set_state(found["name"], G.FLOWS[kind], False)
        inactive(client, G.payload(kind)["workflowid"])
        result.append(install_workflow(client, G.payload(kind), {G.CONNECTION: binding}, output, kind))
        if was_started:
            flow_api.set_state(found["name"], G.FLOWS[kind], True)
    (output / "guided-flow-update.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["install", "partition", "activate", "update"])
    parser.add_argument("--environment", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--environment-id", required=True)
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--kinds", nargs="+", choices=list(G.FLOWS), default=list(G.FLOWS))
    parser.add_argument("--settle-seconds", type=int, default=60, help="Wait after update/activate while Dataverse triggers re-subscribe (0 to skip).")
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    if UUID(client.call("GET", "WhoAmI")["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch. No workflow was changed.")
    if args.operation == "install":
        result = install(client, args.output, args.kinds)
    else:
        api = FlowApi(args.tenant, args.environment_id)
        result = partition(client, api, args.output) if args.operation == "partition" else replace_active(client, api, args.output, args.kinds) if args.operation == "update" else activate(client, api, args.output, args.kinds)
    print(json.dumps(result, indent=2))
    # A restarted flow can miss a Dataverse change for about a minute while its trigger re-subscribes.
    if args.operation in {"update", "activate"} and args.settle_seconds > 0:
        print(f"[SETTLE] Waiting {args.settle_seconds} s for flow triggers to re-subscribe before testing.", flush=True)
        time.sleep(args.settle_seconds)
        print("[READY] Flow triggers have had time to re-subscribe.")


if __name__ == "__main__":
    main()
