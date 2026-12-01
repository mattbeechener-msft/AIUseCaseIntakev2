"""Secure mixed-table/private inputs and workflow outputs using supported metadata PUT.

Custom profiles are additive. No user/group memberships or existing broad role
assignments are removed. An unattended connection owner needs the dedicated
automation column profile plus appropriate table privileges, or an explicitly
approved equivalent; an ordinary product administrator cannot forge outputs.
"""

import argparse
import copy
import json
import time
from pathlib import Path
from uuid import NAMESPACE_URL, UUID, uuid5

from configure_domain_workspaces import all_rows
from deploy_v2_schema import Dataverse
from domain_schema_def import FINANCE_COLUMNS, USECASE_COLUMNS

B = 726410000
PROFILE_COMPONENT_TYPE = 70
PUBLIC = {
    "sams_usecase": [f"sams_{column[0]}".lower() for column in USECASE_COLUMNS if column[0] not in {"AssessmentRequestedOn", "AssessmentInputSnapshot"}] + ["sams_securitystatus", "sams_infoneeded"],
    "sams_domainreview": ["sams_authoritativecase", "sams_authoritativecycle", "sams_authoritativedomain", "sams_reviewedby", "sams_reviewedon", "sams_processingmessage", "sams_appliedrevision", "sams_processedrevision", "sams_appliedstate", "sams_applieddecision", "sams_appliednotes", "sams_appliedconditions", "sams_appliedrequesterresponse", *[f"sams_appliedstep{i}" for i in range(1, 5)]],
    "sams_financeestimate": ["sams_authoritativecase"],
    "sams_securitydecisionrequest": ["sams_processingstatus", "sams_processingmessage", "sams_processedon"],
    "sams_connector": ["sams_registrystatus", "sams_humanverified"],
    "sams_connectorassessment": ["sams_requiresreview", "sams_triggeredrules", "sams_triageerror", "sams_reviewerdecision"],
}
PLATFORM = {"sams_usecase": ["sams_reviewernotes", "sams_infoneeded", "sams_reviewedby", "sams_conversationsummary", "sams_conversationid", "sams_decisiondate", "sams_golivemonth"]}
LEGACY_FINANCE = {"sams_usecase": [f"sams_{column[0]}".lower() for column in FINANCE_COLUMNS]}
PRIVATE_SNAPSHOT = {"sams_usecase": ["sams_assessmentinputsnapshot"]}
POLICY = {"sams_connector": ["sams_registrystatus", "sams_humanverified"]}


def pairs(group):
    return {(table, column) for table, columns in group.items() for column in columns}


ALL = pairs(PUBLIC) | pairs(PLATFORM) | pairs(LEGACY_FINANCE) | pairs(PRIVATE_SNAPSHOT)
PROFILES = {
    "Use Case Studio Shared Status Reader": (pairs(PUBLIC), 4, 0, 0),
    "Use Case Studio Platform Detail Editor": (pairs(PLATFORM), 4, 4, 4),
    "Use Case Studio Legacy Finance Reader": (pairs(LEGACY_FINANCE), 4, 0, 0),
    "Use Case Studio Connector Policy Editor": (pairs(POLICY), 4, 4, 4),
    "Use Case Studio Automation Columns": (ALL, 4, 4, 4),
}
DERIVED = {"String": "String", "Memo": "Memo", "Money": "Money", "Decimal": "Decimal", "Picklist": "Picklist", "Boolean": "Boolean", "DateTime": "DateTime", "Integer": "Integer"}


def labels(value):
    return {(item["LanguageCode"], item["Label"]) for item in (value or {}).get("LocalizedLabels", [])}


def metadata_update(metadata, default=None, max_length=None):
    if not all(metadata.get(key) is True for key in ["CanBeSecuredForRead", "CanBeSecuredForCreate", "CanBeSecuredForUpdate"]):
        raise RuntimeError(f"Column cannot enforce the requested security: {metadata.get('LogicalName')}. Do not replace enforcement with UI hiding.")
    body = {key: copy.deepcopy(value) for key, value in metadata.items() if not key.startswith("@odata.")}
    body["@odata.type"] = f"Microsoft.Dynamics.CRM.{DERIVED[metadata['AttributeType']]}AttributeMetadata"
    body["IsSecured"] = True
    if default is not None:
        body["DefaultFormValue"] = default
    if max_length is not None:
        body["MaxLength"] = max_length
    return body


def verify_column(client, path, original, attempts=10, interval=2, expected_max=None):
    for attempt in range(attempts):
        read_path = path + (f"/Microsoft.Dynamics.CRM.{DERIVED[original['AttributeType']]}AttributeMetadata" if expected_max is not None else "")
        actual = client.call("GET", read_path + "?$select=IsSecured,DisplayName,Description" + (",MaxLength" if expected_max is not None else ""))
        if actual["IsSecured"] is True and (expected_max is None or actual["MaxLength"] >= expected_max) and labels(actual.get("DisplayName")) == labels(original.get("DisplayName")) and labels(actual.get("Description")) == labels(original.get("Description")):
            return
        if attempt + 1 < attempts:
            print(f"[READ WAIT] Column metadata propagation: {original['LogicalName']}; no write repeated.", flush=True)
            time.sleep(interval)
    raise RuntimeError(f"Column security/label read-back failed: {path}. Inspect accepted metadata before rerunning.")


def secure_columns(client, output, apply, columns_to_secure=None):
    tables = {}
    requested = ALL if columns_to_secure is None else set(columns_to_secure)
    if not requested.issubset(ALL):
        raise ValueError("Requested columns must belong to the declared domain security policy.")
    for table, column in sorted(requested):
        tables.setdefault(table, []).append(column)
    output.mkdir(parents=True, exist_ok=True)
    for table, columns in tables.items():
        metadata = client.call("GET", f"EntityDefinitions(LogicalName='{table}')/Attributes?$select=LogicalName,AttributeType,IsSecured,CanBeSecuredForRead,CanBeSecuredForCreate,CanBeSecuredForUpdate")["value"]
        by_name = {row["LogicalName"]: row for row in metadata}
        for column in columns:
            info = by_name.get(column)
            if not info:
                raise RuntimeError(f"Missing column {table}.{column}; finish domain metadata first.")
            if not all(info.get(key) is True for key in ["CanBeSecuredForRead", "CanBeSecuredForCreate", "CanBeSecuredForUpdate"]):
                raise RuntimeError(f"Unsupported security on {table}.{column}; no equivalent UI-only claim was made.")
            if not apply:
                print(f"[PLAN] {table}.{column}: secured; explicit profile permissions.", flush=True)
                continue
            path = f"EntityDefinitions(LogicalName='{table}')/Attributes(LogicalName='{column}')"
            original = client.call("GET", path + f"/Microsoft.Dynamics.CRM.{DERIVED[info['AttributeType']]}AttributeMetadata")
            default = B + 1 if (table, column) == ("sams_connector", "sams_registrystatus") else None
            max_length = 1000000 if (table, column) == ("sams_usecase", "sams_assessmentinputsnapshot") else None
            if not original["IsSecured"] or (default is not None and original.get("DefaultFormValue") != default) or (max_length is not None and original["MaxLength"] < max_length):
                (output / f"{table}.{column}.json").write_text(json.dumps(original, indent=2), encoding="utf-8")
                client.call("PUT", path, metadata_update(original, default, max_length))
            verify_column(client, path, original, expected_max=max_length)
            print(f"[SECURED] {table}.{column}", flush=True)
    if apply:
        xml = "<importexportxml><entities>" + "".join(f"<entity>{table}</entity>" for table in sorted(tables)) + "</entities></importexportxml>"
        client.call("POST", "PublishXml", {"ParameterXml": xml}, solution=False)


def install_profiles(client):
    identifiers = {}
    for name, (columns, read, create, update) in PROFILES.items():
        profile_id = str(uuid5(NAMESPACE_URL, f"urn:use-case-studio:field-profile:{name}"))
        existing = client.call("GET", f"fieldsecurityprofiles?$select=fieldsecurityprofileid&$filter=name eq '{name}'")["value"]
        if len(existing) > 1 or (existing and existing[0]["fieldsecurityprofileid"] != profile_id):
            raise RuntimeError(f"Profile name collision: {name}. Preserve the customer's profile and resolve explicitly.")
        if not existing:
            client.call("POST", "fieldsecurityprofiles", {"fieldsecurityprofileid": profile_id, "name": name, "description": "Use Case Studio domain column policy. Assignment is additive; table and record privileges still apply."})
        current = all_rows(client, f"fieldpermissions?$select=fieldpermissionid,entityname,attributelogicalname,canread,cancreate,canupdate&$filter=_fieldsecurityprofileid_value eq {profile_id}")
        known = {(row["entityname"], row["attributelogicalname"]): row for row in current}
        for table, column in sorted(columns):
            body = {"entityname": table, "attributelogicalname": column, "canread": read, "cancreate": create, "canupdate": update}
            previous = known.get((table, column))
            if not previous:
                client.call("POST", "fieldpermissions", {**body, "fieldsecurityprofileid@odata.bind": f"/fieldsecurityprofiles({profile_id})"})
            elif any(previous[key] != body[key] for key in ["canread", "cancreate", "canupdate"]):
                client.call("PATCH", f"fieldpermissions({previous['fieldpermissionid']})", body)
        actual = all_rows(client, f"fieldpermissions?$select=entityname,attributelogicalname,canread,cancreate,canupdate&$filter=_fieldsecurityprofileid_value eq {profile_id}")
        actual_grants = {(row["entityname"], row["attributelogicalname"]): (row["canread"], row["cancreate"], row["canupdate"]) for row in actual}
        if any(actual_grants.get(pair) != (read, create, update) for pair in columns):
            raise RuntimeError(f"Profile read-back mismatch: {name}.")
        client.call("POST", "AddSolutionComponent", {"ComponentId": profile_id, "ComponentType": PROFILE_COMPONENT_TYPE, "SolutionUniqueName": client.solution, "AddRequiredComponents": True}, solution=False)
        identifiers[name] = profile_id
        print(f"[PROFILE] {name}: {len(columns)} verified permissions.", flush=True)
    return identifiers


def bind_profile(client, profile_id, team_id):
    existing = client.call("GET", f"teams({team_id})/teamprofiles_association?$select=fieldsecurityprofileid")["value"]
    if not any(row["fieldsecurityprofileid"] == profile_id for row in existing):
        client.call("POST", f"teams({team_id})/teamprofiles_association/$ref", {"@odata.id": client.base + f"fieldsecurityprofiles({profile_id})"}, solution=False)


def bind_profiles(client, profiles):
    default_teams = all_rows(client, "teams?$select=teamid&$filter=isdefault eq true")
    for team in default_teams:
        bind_profile(client, profiles["Use Case Studio Shared Status Reader"], team["teamid"])
    for domain in ["Platform", "Security", "Finance", "Executive", "Administration"]:
        teams = client.call("GET", f"teams?$select=teamid&$filter=name eq 'Use Case Studio {domain} Owners'")["value"]
        if len(teams) != 1:
            raise RuntimeError(f"Configure exactly one {domain} owner team before assigning column profiles.")
        names = ["Use Case Studio Shared Status Reader"]
        if domain in ["Platform", "Administration"]:
            names += ["Use Case Studio Platform Detail Editor"]
        if domain in ["Finance", "Executive", "Administration"]:
            names += ["Use Case Studio Legacy Finance Reader"]
        if domain == "Administration":
            names += ["Use Case Studio Connector Policy Editor"]
        for name in names:
            bind_profile(client, profiles[name], teams[0]["teamid"])
    print("[BINDINGS] Existing default teams can read shared status on records already accessible to them. Domain profiles bound to empty/configured domain teams; no user memberships changed.", flush=True)
    print("[AUTOMATION] Automation Columns profile is deliberately unassigned. Configure the customer's approved connection owner at deployment; the authenticated sandbox administrator already has platform bypass.", flush=True)


def audit_legacy_roles(client):
    result = []
    for name in ["Agentic Use Case v2 Reviewer", "Agentic Use Case Security Reviewer", "Agentic Use Case v2 Admin"]:
        roles = client.call("GET", f"roles?$select=roleid&$filter=name eq '{name}'")["value"]
        for role in roles:
            users = all_rows(client, f"roles({role['roleid']})/systemuserroles_association?$select=systemuserid")
            teams = all_rows(client, f"roles({role['roleid']})/teamroles_association?$select=teamid")
            result.append({"role": name, "roleId": role["roleid"], "directUserAssignments": len(users), "teamAssignments": len(teams)})
    print("[AUDIT] Legacy broad roles were not silently removed or narrowed:", result, flush=True)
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
        raise RuntimeError("Organization mismatch. No column permissions were changed.")
    secure_columns(client, args.output / "column-backups", args.apply)
    if args.apply:
        profiles = install_profiles(client)
        bind_profiles(client, profiles)
        audit = audit_legacy_roles(client)
        (args.output / "column-security.json").write_text(json.dumps({"securedColumns": len(ALL), "profiles": profiles, "legacyRoleAudit": audit, "nonAdminRuntimeTested": False, "userMembershipsChanged": False}, indent=2), encoding="utf-8")
        print("Column policy and profile read-back verified. This is not nonadmin runtime proof.", flush=True)


if __name__ == "__main__":
    main()
