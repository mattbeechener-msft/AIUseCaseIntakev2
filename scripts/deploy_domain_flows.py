"""Install domain workflows Off; preserve explicit connection bindings."""

import argparse
import json
from pathlib import Path
from uuid import UUID

from build_domain_flows import CONNECTION, FLOWS, OUTLOOK, REFERENCES, TEAMS, payload
from deploy_v2_flows import ensure_reference, install_workflow
from deploy_v2_schema import Dataverse


def install(client, bindings, output, kinds):
    used = {name for kind in kinds for name in payload(kind)["clientdata"]["properties"]["connectionReferences"]}
    for name in sorted(used):
        ensure_reference(client, REFERENCES[name], f"/providers/Microsoft.PowerApps/apis/{name}", bindings[name], f"Use Case Studio {name.removeprefix('shared_')}")
    return [install_workflow(client, payload(kind), bindings, output, kind) for kind in kinds]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--dataverse-connection", required=True)
    parser.add_argument("--teams-connection", required=True)
    parser.add_argument("--outlook-connection", required=True)
    parser.add_argument("--kinds", nargs="+", choices=list(FLOWS), default=list(FLOWS))
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    if UUID(client.call("GET", "WhoAmI")["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch. No connection reference or workflow changed.")
    args.output.mkdir(parents=True, exist_ok=True)
    result = install(client, {CONNECTION: args.dataverse_connection, TEAMS: args.teams_connection, OUTLOOK: args.outlook_connection}, args.output, args.kinds)
    (args.output / "domain-flow-installation.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print("Generated definitions and solution-aware bindings verified. Workflows remain Off until activation and real runtime UAT.", flush=True)


if __name__ == "__main__":
    main()
