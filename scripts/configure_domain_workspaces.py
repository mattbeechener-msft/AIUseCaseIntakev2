"""Install domain roles/configuration and migrate estimates without changing users.

No existing user/team memberships are added or removed. Finance values are copied
once into a finance-only table because a role allowed to update the mixed parent
table could otherwise rename/change platform records (the primary name cannot
use column security).
"""

import argparse
import json
from pathlib import Path
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL

from deploy_v2_schema import Dataverse
from domain_schema_def import FINANCE_COLUMNS, TABLES, USECASE_COLUMNS, DECISION_EMAIL_BODY, DECISION_EMAIL_SUBJECT
from v24_schema_def import TABLES as V24_TABLES

READ = {"Read": "Global"}
LINK = {"Read": "Global", "AppendTo": "Global"}
EDIT = {"Create": "Global", "Read": "Global", "Write": "Global", "Append": "Global", "AppendTo": "Global"}
DOMAIN_WRITE = {"Read": "Basic", "Write": "Basic"}
# 2.4: shared notes and information requests are readable by every reviewer; authors edit their own. Activity is
# append-only: flows write most entries, and Solutioning and Finance add the entries for their own changes as they save
# them (so they show at once). Nobody but Product Admin can edit or delete an entry.
REVIEW_COLLABORATION = {
    "sams_casenote": {"Create": "Basic", "Read": "Global", "Write": "Basic", "Append": "Basic"},
    "sams_inforequest": {"Create": "Basic", "Read": "Global", "Write": "Basic", "Append": "Basic"},
    "sams_caseevent": READ,
}
ACTIVITY_AUTHOR = {"Create": "Basic", "Read": "Global", "Append": "Basic"}
CORE = {"sams_usecase": LINK, "sams_usecasesystem": READ, "sams_productconfiguration": READ, "sams_connector": LINK, "sams_connectorassessment": READ, **REVIEW_COLLABORATION}
PLATFORM = {**CORE, "sams_usecase": EDIT, "sams_usecasesystem": EDIT, "sams_domainreview": DOMAIN_WRITE, "sams_connectorassessment": EDIT, "sams_connector": {"Create": "Basic", **LINK}, "sams_caseevent": ACTIVITY_AUTHOR}
SECURITY = {
    **CORE, "sams_connector": {"Create": "Basic", "Write": "Global", **LINK}, "sams_governanceclass": LINK, "sams_governancerule": READ,
    "sams_connectorassessment": EDIT, "sams_securityreview": LINK,
    "sams_domainreview": DOMAIN_WRITE,
    "sams_securitydecisionrequest": {"Create": "Basic", "Read": "Global", "Append": "Basic"},
}
FINANCE = {
    **CORE, "sams_financeestimate": {"Read": "Global", "Write": "Global", "Append": "Global", "AppendTo": "Global"}, "sams_roiactual": EDIT,
    "sams_businessoutcome": EDIT, "sams_roiconfiguration": EDIT, "sams_domainreview": DOMAIN_WRITE,
    "sams_financecostline": {**EDIT, "Delete": "Global"}, "sams_caseevent": ACTIVITY_AUTHOR,
}
EXECUTIVE = {
    **CORE, "sams_financeestimate": READ, "sams_roiactual": READ,
    "sams_businessoutcome": READ, "sams_roiconfiguration": READ,
    "sams_casenote": READ, "sams_inforequest": READ, "sams_financecostline": READ,
}
CUSTOM_TABLES = {
    "sams_usecase", "sams_usecasesystem", "sams_roiconfiguration", "sams_roiactual", "sams_businessoutcome",
    "sams_connector", "sams_governanceclass", "sams_governancerule", "sams_connectorassessment",
    "sams_securityreview", "sams_securitydecisionrequest",
} | {table["schema"].lower() for table in TABLES} | {table["schema"].lower() for table in V24_TABLES}
ADMIN = {table: {**EDIT, "Delete": "Global", **({"Assign": "Global", "Share": "Global"} if table not in {"sams_roiconfiguration", "sams_productconfiguration"} else {})} for table in CUSTOM_TABLES}
ROLES = {
    "Use Case Studio Platform Team": PLATFORM,
    "Use Case Studio Security Team": SECURITY,
    "Use Case Studio Finance Team": FINANCE,
    "Use Case Studio Executive Reader": EXECUTIVE,
    "Use Case Studio Product Admin": ADMIN,
}
TEAM_ROLES = {
    "Platform": "Use Case Studio Platform Team", "Security": "Use Case Studio Security Team",
    "Finance": "Use Case Studio Finance Team", "Executive": "Use Case Studio Executive Reader",
    "Administration": "Use Case Studio Product Admin",
}


def all_rows(client, path):
    result = client.call("GET", path)
    rows = list(result["value"])
    while result.get("@odata.nextLink"):
        next_link = result["@odata.nextLink"]
        if not next_link.startswith(client.base):
            raise RuntimeError("Unexpected paging origin; do not send credentials to an unverified endpoint.")
        result = client.call("GET", next_link[len(client.base):], encoded=True)
        rows.extend(result["value"])
    return rows


def install_roles(client, unit):
    names = sorted({f"prv{action}{table}" for tables in ROLES.values() for table, actions in tables.items() for action in actions})
    privileges = client.call("GET", "privileges?$select=privilegeid,name&$filter=" + " or ".join(f"name eq '{name}'" for name in names))["value"]
    privilege_ids = {row["name"].lower(): row["privilegeid"] for row in privileges}
    role_ids = {}
    for name, tables in ROLES.items():
        existing = client.call("GET", f"roles?$select=roleid&$filter=name eq '{name}' and _businessunitid_value eq {unit}")["value"]
        if len(existing) > 1:
            raise RuntimeError(f"Duplicate role {name}.")
        role_id = existing[0]["roleid"] if existing else str(uuid4())
        if not existing:
            client.call("POST", "roles", {"roleid": role_id, "name": name, "businessunitid@odata.bind": f"/businessunits({unit})"})
        grants = []
        for table, actions in tables.items():
            for action, depth in actions.items():
                key = f"prv{action}{table}".lower()
                if key not in privilege_ids:
                    raise RuntimeError(f"Published table privilege is missing: {key}")
                grants.append({"PrivilegeId": privilege_ids[key], "Depth": depth, "BusinessUnitId": unit})
        client.call("POST", f"roles({role_id})/Microsoft.Dynamics.CRM.AddPrivilegesRole", {"Privileges": grants})
        role_ids[name] = role_id
        print(f"[ROLE] {name}: {len(grants)} explicit privileges; no user assignments.", flush=True)
    return role_ids


def remove_obsolete_finance_create(client, role_id):
    current = client.call("GET", f"RetrieveRolePrivilegesRole(RoleId={role_id})")["RolePrivileges"]
    matches = client.call("GET", "privileges?$select=privilegeid&$filter=name eq 'prvCreatesams_financeestimate'")["value"]
    if len(matches) != 1:
        raise RuntimeError("The financial estimate Create privilege could not be identified.")
    privilege_id = matches[0]["privilegeid"]
    if any(row["PrivilegeId"] == privilege_id for row in current):
        client.call("POST", f"roles({role_id})/Microsoft.Dynamics.CRM.RemovePrivilegeRole", {"Privilege": {"@odata.type": "Microsoft.Dynamics.CRM.privilege", "privilegeid": privilege_id}})
    after = client.call("GET", f"RetrieveRolePrivilegesRole(RoleId={role_id})")["RolePrivileges"]
    if any(row["PrivilegeId"] == privilege_id for row in after):
        raise RuntimeError("Obsolete human estimate-creation authority is still present.")
    print("[ROLE] Finance estimate creation is reserved for enrollment/migration. Currency association remains permitted; immutable case binding is separately enforced.", flush=True)


def install_teams(client, unit, role_ids):
    result = {}
    for domain, role_name in TEAM_ROLES.items():
        name = f"Use Case Studio {domain} Owners"
        rows = client.call("GET", f"teams?$select=teamid,teamtype&$filter=name eq '{name}' and _businessunitid_value eq {unit}")["value"]
        if len(rows) > 1:
            raise RuntimeError(f"Duplicate owner team {name}.")
        team_id = rows[0]["teamid"] if rows else str(uuid4())
        if rows and rows[0]["teamtype"] != 0:
            raise RuntimeError(f"Existing team {name} has a different team type; preserve it and configure explicitly.")
        if not rows:
            client.call("POST", "teams", {"teamid": team_id, "name": name, "teamtype": 0, "businessunitid@odata.bind": f"/businessunits({unit})", "description": "Domain owner team. Add approved users or replace with the customer's Entra group team during onboarding."})
        association = client.call("GET", f"teams({team_id})/teamroles_association?$select=roleid")["value"]
        if not any(row["roleid"] == role_ids[role_name] for row in association):
            client.call("POST", f"teams({team_id})/teamroles_association/$ref", {"@odata.id": client.base + f"roles({role_ids[role_name]})"}, solution=False)
        result[domain.lower()] = team_id
        print(f"[TEAM] {domain}: {team_id}; membership unchanged.", flush=True)
    return result


def install_configuration(client, teams, test_recipient, app_url, preserve_enabled_reviews=False):
    rows = client.call("GET", "sams_productconfigurations?$select=sams_productconfigurationid&$filter=sams_code eq 'default'")["value"]
    if rows:
        print("[PRESERVED] Existing product configuration not overwritten.", flush=True)
        return rows[0]["sams_productconfigurationid"]
    config_id = str(uuid4())
    client.call("POST", "sams_productconfigurations", {
        "sams_productconfigurationid": config_id, "sams_name": "Organization product settings", "sams_code": "default",
        "sams_revision": 1, "sams_securityenabled": preserve_enabled_reviews, "sams_financeenabled": preserve_enabled_reviews,
        "sams_testonly": True, "sams_testrecipient": test_recipient, "sams_completionemailenabled": False,
        "sams_emailsubject": DECISION_EMAIL_SUBJECT, "sams_emailbody": DECISION_EMAIL_BODY,
        "sams_appurl": app_url,
        **{f"sams_{domain}teamsenabled": False for domain in ["platform", "security", "finance"]},
        **{f"sams_{domain}destination": 726410000 for domain in ["platform", "security", "finance"]},
        **{f"sams_{domain.title()}TeamId@odata.bind": f"/teams({teams[domain]})" for domain in ["platform", "security", "finance"]},
    })
    print(f"[CONFIG] Security/Finance enabled: {preserve_enabled_reviews}; sending Off, designated recipient configured.", flush=True)
    return config_id


def finance_estimate_id(usecase):
    return str(uuid5(NAMESPACE_URL, f"urn:use-case-studio:finance:{usecase}"))


def upgrade_decision_template(client):
    rows = client.call("GET", "sams_productconfigurations?$select=sams_productconfigurationid,sams_emailsubject,sams_emailbody,sams_revision&$filter=sams_code eq 'default'")["value"]
    if len(rows) != 1:
        raise RuntimeError("Expected exactly one organization configuration before upgrading the decision message.")
    row = rows[0]
    previous_subject = "Use-case assessment completed - {useCaseNumber}"
    previous_body = "Your use-case assessment has been completed. The team will share the next steps with you. You can view the current status using the link below.\n\n{useCaseNumber}: {useCaseTitle}\n{statusLink}"
    if row.get("sams_emailsubject") == previous_subject and row.get("sams_emailbody") == previous_body:
        client.call("PATCH", f"sams_productconfigurations({row['sams_productconfigurationid']})", {"sams_emailsubject": DECISION_EMAIL_SUBJECT, "sams_emailbody": DECISION_EMAIL_BODY, "sams_revision": row["sams_revision"] + 1})
        print("[CONFIG] Default message updated for the explicit final decision and requester-facing next steps; sending toggles unchanged.", flush=True)
    else:
        print("[PRESERVED] Existing message wording retained. Enabled final-decision email requires {decision} and {nextSteps}.", flush=True)


def migrate_estimates(client, finance_team):
    columns = [f"sams_{column[0]}".lower() for column in FINANCE_COLUMNS]
    records = all_rows(client, "sams_usecases?$select=sams_usecaseid,sams_name,sams_usecasenumber,_transactioncurrencyid_value," + ",".join(columns))
    existing = all_rows(client, "sams_financeestimates?$select=sams_financeestimateid,_sams_usecaseid_value,sams_authoritativecase")
    for row in existing:
        if not row.get("sams_authoritativecase"):
            client.call("PATCH", f"sams_financeestimates({row['sams_financeestimateid']})", {"sams_authoritativecase": row["_sams_usecaseid_value"]})
        elif row["sams_authoritativecase"] != row["_sams_usecaseid_value"]:
            raise RuntimeError("A financial estimate has a conflicting immutable initiative binding. No reparenting was accepted.")
    known = {row["_sams_usecaseid_value"] for row in existing}
    created = []
    for row in records:
        usecase = row["sams_usecaseid"]
        if usecase in known:
            continue
        estimate_id = finance_estimate_id(usecase)
        fields = {column: row.get(column) for column in columns if column in row}
        fields.update({
            "sams_financeestimateid": estimate_id, "sams_name": f"{row.get('sams_usecasenumber') or row['sams_name']} / financial estimate"[:200],
            "sams_UseCaseId@odata.bind": f"/sams_usecases({usecase})",
            "sams_authoritativecase": usecase,
            "ownerid@odata.bind": f"/teams({finance_team})",
        })
        currency = row.get("_transactioncurrencyid_value")
        if currency:
            fields["transactioncurrencyid@odata.bind"] = f"/transactioncurrencies({currency})"
        client.call("POST", "sams_financeestimates", fields)
        read_back = client.call("GET", f"sams_financeestimates({estimate_id})?$select=" + ",".join(columns))
        for column in columns:
            if column in row and read_back.get(column) != row[column]:
                raise RuntimeError(f"Finance migration did not reconcile {usecase}.{column}; source row was not changed.")
        created.append(estimate_id)
    print(f"[MIGRATION] {len(created)} estimates copied and reconciled; {len(existing)} existing estimates preserved. Original parent values unchanged.", flush=True)
    return created


def configure(client, test_recipient, app_url, preserve_enabled_reviews=False):
    who = client.call("GET", "WhoAmI")
    user = client.call("GET", f"systemusers({who['UserId']})?$select=internalemailaddress")
    if test_recipient.casefold() != user["internalemailaddress"].casefold():
        raise RuntimeError("The authorized unattended test recipient must be the authenticated account.")
    units = client.call("GET", "businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")["value"]
    if len(units) != 1:
        raise RuntimeError("Expected one root business unit.")
    roles = install_roles(client, units[0]["businessunitid"])
    remove_obsolete_finance_create(client, roles["Use Case Studio Finance Team"])
    teams = install_teams(client, units[0]["businessunitid"], roles)
    config = install_configuration(client, teams, test_recipient, app_url, preserve_enabled_reviews)
    upgrade_decision_template(client)
    estimates = migrate_estimates(client, teams["finance"])
    bindings = all_rows(client, "sams_financeestimates?$select=sams_authoritativecase,_sams_usecaseid_value")
    if any(row.get("sams_authoritativecase") != row["_sams_usecaseid_value"] for row in bindings):
        raise RuntimeError("Financial parent-binding read-back did not reconcile. App publication is blocked.")
    return {"roles": roles, "ownerTeams": teams, "productConfigurationId": config, "newEstimates": estimates, "userMembershipsChanged": False, "notificationsEnabled": False, "nonAdminRuntimeTested": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--designated-recipient", "--test-recipient", dest="test_recipient", required=True, help="Authorized signed-in recipient for controlled delivery setup; the older argument name remains supported.")
    parser.add_argument("--app-url", required=True)
    parser.add_argument("--preserve-existing-reviews", action="store_true", help="Explicitly keep both already-enabled domain experiences. New installations default to platform-only.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    if UUID(client.call("GET", "WhoAmI")["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch; no role/data changes.")
    result = configure(client, args.test_recipient, args.app_url, args.preserve_existing_reviews)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print("Domain roles/configuration and estimate migration verified. Column-security profiles, team membership and nonadmin UAT remain separate acceptance steps.", flush=True)


if __name__ == "__main__":
    main()
