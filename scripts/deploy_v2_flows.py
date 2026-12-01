"""Install generated v2 flows in the extension solution, initially Off."""

import argparse
import copy
import json
from pathlib import Path
from uuid import UUID, uuid4

from build_v2_flows import API, CONNECTION, FLOWS, REFERENCE, payload
from deploy_v2_schema import Dataverse, DataverseError


def ensure_reference(client, reference, api, connection_name, display_name):
    references = client.call("GET", f"connectionreferences?$select=connectionreferenceid,connectionid,connectorid&$filter=connectionreferencelogicalname eq '{reference}'")["value"]
    if len(references) > 1:
        raise RuntimeError(f"More than one connection reference exists for {reference}.")
    if references:
        if references[0]["connectionid"] != connection_name or references[0]["connectorid"] != api:
            raise RuntimeError(f"{reference} is already bound differently. Review it before replacing authentication.")
        reference_id = references[0]["connectionreferenceid"]
    else:
        reference_id = str(uuid4())
        client.call("POST", "connectionreferences", {
            "connectionreferenceid": reference_id,
            "connectionreferencelogicalname": reference,
            "connectionreferencedisplayname": display_name,
            "connectorid": api,
            "connectionid": connection_name,
        })
    print(f"[REFERENCE] {reference}: {reference_id}", flush=True)
    return reference_id


def install_workflow(client, portable, bindings, output, kind):
    workflow_id = portable["workflowid"]
    existing = client.optional(f"workflows({workflow_id})?$select=workflowid,statecode,clientdata,name")
    if existing and existing["statecode"] != 0:
        raise RuntimeError(f"{portable['name']} is active; disable explicitly before replacing its definition.")
    if existing:
        (output / f"backup-{kind}.json").write_text(json.dumps(existing, indent=2), encoding="utf-8")
    clientdata = copy.deepcopy(portable["clientdata"])
    for connector_name, reference in clientdata["properties"]["connectionReferences"].items():
        if connector_name not in bindings:
            raise RuntimeError(f"No explicit target connection was supplied for {connector_name}.")
        reference["connection"]["name"] = bindings[connector_name]
    fields = {**{key: portable[key] for key in ["name", "category", "type", "primaryentity"]}, "clientdata": json.dumps(clientdata)}
    if existing:
        try:
            client.call("PATCH", f"workflows({workflow_id})", fields)
        except DataverseError as error:
            message = str(error).lower()
            if error.status != 400 or ("unpublished active" not in message and "activeunpublished" not in message):
                raise
            print(f"[PUBLISH REQUIRED] Clear the specific active-unpublished workflow layer for {kind}; the update was rejected, not retried after an unknown write.", flush=True)
            client.call("POST", "PublishXml", {"ParameterXml": f"<importexportxml><workflows><workflow>{{{workflow_id}}}</workflow></workflows></importexportxml>"}, solution=False)
            client.call("PATCH", f"workflows({workflow_id})", fields)
    else:
        client.call("POST", "workflows", {**fields, "workflowid": workflow_id})
    client.call("POST", "PublishXml", {"ParameterXml": f"<importexportxml><workflows><workflow>{{{workflow_id}}}</workflow></workflows></importexportxml>"}, solution=False)
    solutions = client.call("GET", f"solutions?$select=solutionid&$filter=uniquename eq '{client.solution}'")["value"]
    if len(solutions) != 1:
        raise RuntimeError("The target extension solution is not uniquely installed.")
    membership_path = f"solutioncomponents?$select=objectid,_solutionid_value&$filter=componenttype eq 29 and objectid eq {workflow_id} and _solutionid_value eq {solutions[0]['solutionid']}"
    membership = client.call("GET", membership_path)["value"]
    if not membership:
        client.call("POST", "AddSolutionComponent", {"ComponentId": workflow_id, "ComponentType": 29, "SolutionUniqueName": client.solution, "AddRequiredComponents": True}, solution=False)
        membership = client.call("GET", membership_path)["value"]
    if not membership:
        raise RuntimeError(f"{kind} was not included in a solution. Flow remains Off.")
    deployed = client.read_after_write(f"workflows({workflow_id})?$select=workflowid,workflowidunique,name,statecode,statuscode,clientdata")
    actual = json.loads(deployed["clientdata"])
    for section in ["actions", "triggers", "parameters", "contentVersion"]:
        if actual["properties"]["definition"].get(section) != clientdata["properties"]["definition"].get(section):
            raise RuntimeError(f"Stored {section} do not match generated {kind} definition. Flow remains Off.")
    for connector_name, reference in clientdata["properties"]["connectionReferences"].items():
        actual_binding = actual["properties"]["connectionReferences"][connector_name].get("connection", {})
        if actual_binding.get("connectionReferenceLogicalName") != reference["connection"]["connectionReferenceLogicalName"] or actual_binding.get("name") != bindings[connector_name]:
            raise RuntimeError(f"Unexpected {connector_name} connection binding for {kind}. Flow remains Off.")
    result = {
        "kind": kind, "workflowId": workflow_id, "workflowInstallationId": deployed["workflowidunique"],
        "name": deployed["name"], "statecode": deployed["statecode"], "statuscode": deployed["statuscode"],
        "solutionMembership": membership, "definitionVerified": True, "runtimeTested": False,
    }
    print(f"[VERIFIED SOURCE / OFF] {kind}: workflow {workflow_id}; installation {deployed['workflowidunique']}; discover the runtime flow ID separately", flush=True)
    return result


def install(client, connection_name, output, kinds):
    ensure_reference(client, REFERENCE, API, connection_name, "Agentic Use Case v2 Dataverse")
    return [install_workflow(client, payload(kind), {CONNECTION: connection_name}, output, kind) for kind in kinds]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--dataverse-connection", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--kinds", nargs="+", choices=list(FLOWS), default=list(FLOWS))
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    who = client.call("GET", "WhoAmI")
    if UUID(who["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch. No flow or connection reference was changed.")
    args.output.mkdir(parents=True, exist_ok=True)
    results = install(client, args.dataverse_connection, args.output, args.kinds)
    (args.output / "flow-installation.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print("Source and solution bindings verified. Flows remain Off; activate and run real tests before claiming automation readiness.")


if __name__ == "__main__":
    main()
