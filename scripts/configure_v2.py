"""Install additive v2 roles and an explicitly unconfirmed ROI configuration."""

import argparse
from uuid import UUID, uuid4

from deploy_v2_schema import Dataverse

READ = {"Read": "Global"}
EDIT = {"Create": "Global", "Read": "Global", "Write": "Global", "Append": "Global", "AppendTo": "Global"}
REFERENCE = {"Read": "Global", "AppendTo": "Global"}
TABLES = (
    "sams_usecase", "sams_usecasesystem", "sams_roiconfiguration", "sams_roiactual",
    "sams_businessoutcome", "sams_connector", "sams_governanceclass",
    "sams_governancerule", "sams_connectorassessment", "sams_securityreview",
    "sams_securitydecisionrequest",
)
REVIEWER = {
    "sams_usecase": EDIT, "sams_usecasesystem": EDIT,
    "sams_roiconfiguration": READ, "sams_roiactual": EDIT, "sams_businessoutcome": EDIT,
    "sams_connector": REFERENCE, "sams_governanceclass": REFERENCE,
    "sams_governancerule": READ, "sams_connectorassessment": EDIT,
    "sams_securityreview": REFERENCE,
}
SECURITY_REVIEWER = {
    **{table: READ for table in TABLES if table != "sams_securitydecisionrequest"},
    "sams_securityreview": REFERENCE,
    "sams_securitydecisionrequest": {"Create": "Basic", "Read": "Global", "Append": "Basic"},
}
ADMIN = {
    table: {
        **EDIT, "Delete": "Global",
        **({"Assign": "Global", "Share": "Global"} if table != "sams_roiconfiguration" else {}),
    }
    for table in TABLES
}
ROLES = {
    "Agentic Use Case v2 Reviewer": REVIEWER,
    "Agentic Use Case Security Reviewer": SECURITY_REVIEWER,
    "Agentic Use Case v2 Admin": ADMIN,
}


def initialize_governance(client, apply=False):
    classes = client.call("GET", "sams_governanceclasses?$select=sams_governanceclassid,sams_code,sams_description")["value"]
    rules = client.call("GET", "sams_governancerules?$select=sams_governanceruleid,sams_name")["value"]
    if any("V2 example configuration" not in (row.get("sams_description") or "") for row in classes) or any(not row["sams_name"].startswith("V2 example - ") for row in rules):
        print("[PRESERVED] Existing customer governance classes/rules were not replaced.")
        return
    class_ids = {}
    for rank, (code, name) in enumerate([
        ("A", "Personal productivity"), ("B", "Team / fusion solutions"),
        ("C", "Mission-critical customer-hosted systems"), ("D", "Mission-critical hosted services"),
    ], 1):
        existing = [row for row in classes if row.get("sams_code") == code]
        if len(existing) > 1:
            raise RuntimeError(f"Duplicate governance class code {code}; review before seeding.")
        identifier = existing[0]["sams_governanceclassid"] if existing else str(uuid4())
        class_ids[code] = identifier
        if existing:
            continue
        print(f"[{'APPLY' if apply else 'PLAN'}] Example governance class {code}; not a platform DLP policy")
        if apply:
            client.call("POST", "sams_governanceclasses", {
                "sams_governanceclassid": identifier, "sams_name": name, "sams_code": code, "sams_rank": rank,
                "sams_description": "V2 example configuration. Customer governance must validate this hierarchy; no DLP policy is created or changed.",
            })
    for name, condition, reason, threshold in [
        ("Higher-governance connectors", 0, "Connector floor is at or above the configured mission-critical class.", "C"),
        ("Unverified registry entry", 1, "Customer connector approval and evidence require review.", None),
        ("External audience", 4, "External-facing use cases require security review.", None),
        ("Sensitive or unknown information", 5, "Sensitive or unknown information requires security review.", None),
        ("Write access", 6, "Target-system writes require security review.", None),
    ]:
        full_name = "V2 example - " + name
        if any(row["sams_name"] == full_name for row in rules):
            continue
        print(f"[{'APPLY' if apply else 'PLAN'}] {full_name}")
        if apply:
            fields = {
                "sams_governanceruleid": str(uuid4()), "sams_name": full_name, "sams_active": True,
                "sams_priority": 100 + condition, "sams_conditiontype": 726410000 + condition,
                "sams_ruleaction": 726410000, "sams_reason": reason,
            }
            if threshold:
                fields["sams_ClassThresholdId@odata.bind"] = f"/sams_governanceclasses({class_ids[threshold]})"
            client.call("POST", "sams_governancerules", fields)
    print("No connectors were imported or approved. Validate example policy before use.")


def configure(client, apply=False):
    units = client.call("GET", "businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")["value"]
    if len(units) != 1:
        raise RuntimeError("Could not identify exactly one root business unit.")
    unit = units[0]["businessunitid"]
    names = sorted({f"prv{action}{table}" for tables in ROLES.values() for table, actions in tables.items() for action in actions})
    privileges = client.call("GET", "privileges?$select=privilegeid,name&$filter=" + " or ".join(f"name eq '{name}'" for name in names))["value"]
    privilege_ids = {row["name"].lower(): row["privilegeid"] for row in privileges}
    for name, tables in ROLES.items():
        grants = []
        for table, actions in tables.items():
            for action, depth in actions.items():
                privilege = f"prv{action}{table}".lower()
                if privilege not in privilege_ids:
                    raise RuntimeError(f"Required privilege missing: {privilege}. Verify published schema.")
                grants.append({"PrivilegeId": privilege_ids[privilege], "Depth": depth, "BusinessUnitId": unit})
        existing = client.call("GET", f"roles?$select=roleid&$filter=name eq '{name}' and _businessunitid_value eq {unit}")["value"]
        print(f"[{'APPLY' if apply else 'PLAN'}] {name}: {len(grants)} explicit table privileges")
        if not apply:
            continue
        if not existing:
            role_id = str(uuid4())
            client.call("POST", "roles", {"roleid": role_id, "name": name, "businessunitid@odata.bind": f"/businessunits({unit})"})
        else:
            role_id = existing[0]["roleid"]
        client.call("POST", f"roles({role_id})/Microsoft.Dynamics.CRM.AddPrivilegesRole", {"Privileges": grants})
        print(f"[ROLE] {name}: {role_id}; no user assignments changed")
    configurations = client.call("GET", "sams_roiconfigurations?$select=sams_roiconfigurationid&$filter=sams_code eq 'default'")["value"]
    if len(configurations) > 1:
        raise RuntimeError("Duplicate default ROI configurations exist.")
    if not configurations:
        initialize_configuration(client, apply)
    print("V2 roles/configuration installed." if apply else "Read-only role/configuration plan complete.")


# Planning price per 1,000 Copilot Credits: $0.01 a credit, slightly higher in Canadian dollars. Finance can change it.
CREDIT_PRICE_DEFAULTS = {"USD": 10.0, "CAD": 13.8}


def initialize_configuration(client, apply=False):
    """Create the unconfirmed ROI defaults in the organization's base currency, so the solution inherits the tenant's currency."""
    organization = client.call("GET", "organizations?$select=_basecurrencyid_value")["value"]
    base = organization[0].get("_basecurrencyid_value") if organization else None
    currencies = client.call("GET", "transactioncurrencies?$select=transactioncurrencyid,isocurrencycode&$filter=statecode eq 0")["value"]
    currency = next((row for row in currencies if row["transactioncurrencyid"] == base), None)
    if not currency:
        print("[ACTION NEEDED] The organization base currency could not be read. Create the configuration in Configuration > Finance defaults; no currency guessed.")
        return None
    code = currency["isocurrencycode"]
    price = CREDIT_PRICE_DEFAULTS.get(code)
    print(f"[{'APPLY' if apply else 'PLAN'}] Initial unconfirmed configuration in the organization currency {code}; hourly rate 75, "
          f"credit price {'unknown' if price is None else f'{price:g} per 1,000'}, licensing unknown")
    body = {
        "sams_roiconfigurationid": str(uuid4()), "sams_name": "Organization ROI defaults",
        "sams_code": "default", "sams_reportingcurrency": code,
        "sams_hourlycost": 75, "sams_workingweeks": 46,
        "sams_conservativereduction": 25, "sams_ambitiousincrease": 25,
        "sams_financereviewed": False,
        "transactioncurrencyid@odata.bind": f"/transactioncurrencies({currency['transactioncurrencyid']})",
    }
    if price is not None:
        body["sams_creditcostper1000"] = price
    if apply:
        client.call("POST", "sams_roiconfigurations", body)
    return body


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--initialize-governance", action="store_true", help="Initialize a small example class/rule model only when there is no customer-owned policy.")
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    identity = client.call("GET", "WhoAmI")
    if UUID(identity["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization identity mismatch. No configuration was changed.")
    configure(client, apply=args.apply)
    if args.initialize_governance:
        initialize_governance(client, apply=args.apply)


if __name__ == "__main__":
    main()
