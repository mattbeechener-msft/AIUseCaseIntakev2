"""Extend v2 column/role policy without changing any user memberships."""

import argparse
import json
from pathlib import Path
from uuid import UUID

import configure_domain_columns as C
import configure_domain_workspaces as W
from deploy_v2_schema import Dataverse
from guided_schema_def import CATALOG_POLICY, PLATFORM_PLAN, PROTECTED_OUTPUTS
from v24_schema_def import PROTECTED_OUTPUTS as V24_OUTPUTS

LEGACY_PRIVATE = {"sams_connectorassessment": [
    "sams_requestreason", "sams_reviewernotes", "sams_evidencesourcenotes",
    "sams_fieldsrequiringvalidation", "sams_finalrecommendation", "sams_businessuseraction",
]}
GUIDED_PROFILE_NAMES = {
    "Use Case Studio Platform Connector Plan Editor",
    "Use Case Studio Legacy Security Detail Editor",
}
PLATFORM_OUTPUTS = {("sams_usecase", "sams_valuequadrant")}


def policy():
    public = C.pairs(C.PUBLIC) | C.pairs(PROTECTED_OUTPUTS) | C.pairs(CATALOG_POLICY) | C.pairs(PLATFORM_PLAN) | C.pairs(V24_OUTPUTS)
    private = C.pairs(LEGACY_PRIVATE)
    C.ALL.update(public | private)
    all_columns = C.ALL
    C.PROFILES["Use Case Studio Shared Status Reader"] = (public, 4, 0, 0)
    # Solutioning saves the quadrant with the scores it sets, so the matrix, list filters and sorting update at once.
    C.PROFILES["Use Case Studio Platform Detail Editor"] = (C.pairs(C.PLATFORM) | PLATFORM_OUTPUTS, 4, 4, 4)
    C.PROFILES["Use Case Studio Connector Policy Editor"] = (C.pairs(C.POLICY) | C.pairs(CATALOG_POLICY), 4, 4, 4)
    C.PROFILES["Use Case Studio Platform Connector Plan Editor"] = (C.pairs(PLATFORM_PLAN), 4, 4, 4)
    C.PROFILES["Use Case Studio Legacy Security Detail Editor"] = (private, 4, 4, 4)
    C.PROFILES["Use Case Studio Automation Columns"] = (all_columns, 4, 4, 4)
    return all_columns


def team(client, name):
    rows = client.call("GET", f"teams?$select=teamid&$filter=name eq 'Use Case Studio {name} Owners'")["value"]
    if len(rows) != 1:
        raise RuntimeError(f"Expected the existing {name} owner team. No replacement team/user was created.")
    return rows[0]["teamid"]


def configure(client, output, apply=False):
    columns = policy()
    C.secure_columns(client, output / "column-backups", apply)
    if not apply:
        return {"proposedSecuredColumns": len(columns), "userMembershipsChanged": False}
    units = client.call("GET", "businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")["value"]
    if len(units) != 1:
        raise RuntimeError("The existing root business unit could not be identified.")
    roles = W.install_roles(client, units[0]["businessunitid"])
    profiles = C.install_profiles(client)
    C.bind_profiles(client, profiles)
    for name in ["Platform", "Administration"]:
        C.bind_profile(client, profiles["Use Case Studio Platform Connector Plan Editor"], team(client, name))
    for name in ["Security", "Administration"]:
        C.bind_profile(client, profiles["Use Case Studio Connector Policy Editor"], team(client, name))
        C.bind_profile(client, profiles["Use Case Studio Legacy Security Detail Editor"], team(client, name))
    result = {"securedColumns": len(columns), "roles": roles, "profiles": profiles, "userMembershipsChanged": False, "nonAdminRuntimeTested": False}
    (output / "guided-column-policy.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    if UUID(client.call("GET", "WhoAmI")["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch. No column or role was changed.")
    args.output.mkdir(parents=True, exist_ok=True)
    print(json.dumps(configure(client, args.output, args.apply), indent=2))


if __name__ == "__main__":
    main()
