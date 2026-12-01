"""Deploy additive v2 metadata without changing shared PAC/Azure CLI profiles.

Dry-run is the default. Applying requires an explicit expected organization ID.
Tokens stay in memory. Writes are never automatically retried.
"""

import argparse
import json
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from uuid import UUID

import v2_schema_def as S
from schema_def import CHOICES as BASE_CHOICES


class DataverseError(RuntimeError):
    def __init__(self, method, path, status, payload):
        super().__init__(f"{method} {path}: HTTP {status}: {payload}")
        self.status = status


class Dataverse:
    def __init__(self, environment, tenant, solution=S.SOLUTION, api_url=None):
        parsed = urllib.parse.urlsplit(environment)
        if parsed.scheme != "https" or not parsed.hostname or parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.username is not None or parsed.password is not None or parsed.port not in (None, 443):
            raise ValueError("Use the HTTPS organization origin, not an app/API URL.")
        api = urllib.parse.urlsplit(api_url or environment)
        allowed_hosts = {parsed.hostname, parsed.hostname.replace(".", ".api.", 1)}
        if api.scheme != "https" or api.hostname not in allowed_hosts or api.username is not None or api.password is not None or api.port not in (None, 443) or api.query or api.fragment or api.path not in ("", "/", "/api/data/v9.2", "/api/data/v9.2/"):
            raise ValueError("Use the verified environment's HTTPS Web API endpoint from Developer resources.")
        UUID(tenant)
        az = shutil.which("az")
        if not az:
            raise RuntimeError("Azure CLI is required. Sign in to the target tenant before deploying.")
        result = subprocess.run(
            [az, "account", "get-access-token", "--tenant", tenant, "--resource", environment.rstrip("/"), "--query", "accessToken", "--output", "tsv"],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode or not result.stdout.strip():
            raise RuntimeError(f"Tenant-scoped authentication failed; no metadata was changed. {result.stderr.strip()}")
        self._token = result.stdout.strip()
        self.base = f"https://{api.netloc}/api/data/v9.2/"
        self.solution = solution

    def call(self, method, path, body=None, solution=True, encoded=False, if_match=None):
        headers = {
            "Authorization": f"Bearer {self._token}",
            "Accept": "application/json",
            "OData-Version": "4.0",
            "Content-Type": "application/json; charset=utf-8",
        }
        if if_match is not None:
            if method not in {"PATCH", "PUT", "DELETE"}:
                raise ValueError("Optimistic concurrency applies only to an explicit update/delete.")
            headers["If-Match"] = if_match
        if solution and method != "GET":
            headers["MSCRM.SolutionUniqueName"] = self.solution
        if method == "PUT":
            headers["MSCRM.MergeLabels"] = "true"
        if encoded and method != "GET":
            raise ValueError("Only verified read-only paging paths may already be URL-encoded.")
        encoded_body = json.dumps(body).encode("utf-8") if body is not None else None
        url = self.base + (path if encoded else urllib.parse.quote(path, safe="/?$&=,()'@"))
        request = urllib.request.Request(url, data=encoded_body, headers=headers, method=method)
        attempts = 3 if method == "GET" else 1
        for attempt in range(attempts):
            try:
                with urllib.request.urlopen(request, timeout=600 if path == "ExportSolution" else 90) as response:
                    data = response.read()
                    return json.loads(data) if data else None
            except urllib.error.HTTPError as error:
                raise DataverseError(method, path, error.code, error.read().decode("utf-8", "replace")) from error
            except (urllib.error.URLError, TimeoutError) as error:
                if method == "GET" and attempt + 1 < attempts:
                    print(f"[READ RETRY {attempt + 1}/{attempts - 1}] Temporary transport failure for {path}: {error}", file=sys.stderr, flush=True)
                    time.sleep(2 ** (attempt + 1))
                    continue
                qualifier = "The write outcome is unknown. Inspect live state before rerunning." if method != "GET" else "No response received after bounded read-only retries."
                raise RuntimeError(f"{method} {path}: {qualifier} {error}") from error

    def optional(self, path):
        try:
            return self.call("GET", path)
        except DataverseError as error:
            if error.status != 404:
                raise
            return None

    def read_after_write(self, path, attempts=10, interval=2):
        for attempt in range(attempts):
            result = self.optional(path)
            if result is not None:
                return result
            if attempt + 1 < attempts:
                time.sleep(interval)
        raise RuntimeError(f"The write was accepted but metadata is not readable yet: {path}. Inspect live state before rerunning.")


class SchemaDeployment:
    def __init__(self, client, apply=False, output=print):
        self.client = client
        self.apply = apply
        self.output = output
        self.choice_ids = {}
        self.actions = []

    def change(self, description, path, body, solution=True):
        self.actions.append(description)
        self.output(f"[{'APPLY' if self.apply else 'PLAN'}] {description}")
        if self.apply:
            return self.client.call("POST", path, body, solution=solution)
        return None

    def ensure_solution(self):
        # A standalone v2 install (the released package) carries every table it needs, so only creating the v2
        # solution from source needs the v1 base solution, for its publisher.
        extension = self.client.call("GET", f"solutions?$select=solutionid,version&$filter=uniquename eq '{S.SOLUTION}'")["value"]
        if extension:
            self.output(f"[EXISTS] {S.SOLUTION} version {extension[0]['version']}")
            current = tuple(int(part) for part in extension[0]["version"].split("."))
            desired = tuple(int(part) for part in S.VERSION.split("."))
            if current > desired:
                raise RuntimeError(f"The deployed solution is newer than this source ({S.VERSION}); no downgrade attempted.")
            if current < desired:
                self.output(f"[RELEASE ACTION] Set solution version to {S.VERSION} before export. Additive schema deployment is not blocked by release-version administration.")
            return
        base = self.client.call("GET", f"solutions?$select=solutionid,_publisherid_value&$filter=uniquename eq '{S.BASE_SOLUTION}'")["value"]
        if len(base) != 1:
            raise RuntimeError(f"Import the {S.SOLUTION} package, or install exactly one {S.BASE_SOLUTION} solution to build v2 from source.")
        self.change("Create v2 extension solution", "solutions", {
            "uniquename": S.SOLUTION,
            "friendlyname": "Agentic Use Case Intake v2",
            "version": S.VERSION,
            "publisherid@odata.bind": f"/publishers({base[0]['_publisherid_value']})",
        }, solution=False)

    def ensure_choices(self):
        needed = set(S.CHOICES) | {"sams_securityreviewstatus", "sams_securitydecision"}
        for name in sorted(needed):
            existing = self.client.optional(f"GlobalOptionSetDefinitions(Name='{name}')")
            if existing:
                self.choice_ids[name] = existing["MetadataId"]
                self.output(f"[EXISTS] choice {name}")
                if name in S.CHOICES:
                    present = {option["Value"] for option in existing["Options"]}
                    for value, text in S.CHOICES[name][1]:
                        if value not in present:
                            self.change(f"Add choice option {name}.{value}: {text}", "InsertOptionValue", {
                                "OptionSetName": name, "Value": value, "Label": S.label(text), "SolutionUniqueName": S.SOLUTION,
                            })
                continue
            if name not in S.CHOICES:
                raise RuntimeError(f"Existing security prerequisite is missing: {name}")
            display, options = S.CHOICES[name]
            self.change(f"Create choice {name}", "GlobalOptionSetDefinitions", {
                "@odata.type": "Microsoft.Dynamics.CRM.OptionSetMetadata",
                "Name": name,
                "DisplayName": S.label(display),
                "OptionSetType": "Picklist",
                "IsGlobal": True,
                "Options": [{"Value": value, "Label": S.label(text)} for value, text in options],
            })
            if self.apply:
                created = self.client.read_after_write(f"GlobalOptionSetDefinitions(Name='{name}')?$select=MetadataId")
                self.choice_ids[name] = created["MetadataId"]

    def column_body(self, column):
        if column[2] == "choice" and column[3]["set"] not in self.choice_ids:
            if self.apply:
                raise RuntimeError(f"Choice not resolved: {column[3]['set']}")
            return None
        return S.column_body(column, self.choice_ids)

    def ensure_columns(self, logical, columns, existing):
        expected_types = {"string": "String", "email": "String", "memo": "Memo", "money": "Money", "decimal": "Decimal", "int": "Integer", "bool": "Boolean", "choice": "Picklist", "date": "DateTime", "datetime": "DateTime"}
        for column in columns:
            name = f"sams_{column[0]}".lower()
            if name in existing:
                if existing[name]["AttributeType"] != expected_types[column[2]]:
                    raise RuntimeError(f"Schema drift at {logical}.{name}: expected {expected_types[column[2]]}, found {existing[name]['AttributeType']}. No destructive conversion attempted.")
                if column[2] in {"memo", "string"} and column[3].get("widen"):
                    kind = "Memo" if column[2] == "memo" else "String"
                    path = f"EntityDefinitions(LogicalName='{logical}')/Attributes(LogicalName='{name}')"
                    current = self.client.call("GET", path + f"/Microsoft.Dynamics.CRM.{kind}AttributeMetadata")
                    if current["MaxLength"] < column[3]["max"]:
                        description = f"Widen {logical}.{name} to {column[3]['max']} without truncation"
                        self.actions.append(description)
                        self.output(f"[{'APPLY' if self.apply else 'PLAN'}] {description}")
                        if self.apply:
                            body = {key: value for key, value in current.items() if not key.startswith("@odata.")}
                            body["@odata.type"] = f"Microsoft.Dynamics.CRM.{kind}AttributeMetadata"
                            body["MaxLength"] = column[3]["max"]
                            self.client.call("PUT", path, body)
                            for attempt in range(10):
                                actual = self.client.call("GET", path + f"/Microsoft.Dynamics.CRM.{kind}AttributeMetadata?$select=MaxLength")
                                if actual["MaxLength"] >= column[3]["max"]:
                                    break
                                if attempt < 9:
                                    time.sleep(2)
                            else:
                                raise RuntimeError(f"Column length was updated but not verified: {logical}.{name}. Inspect before repeating.")
                if column[2] == "choice" and "default" in column[3]:
                    path = f"EntityDefinitions(LogicalName='{logical}')/Attributes(LogicalName='{name}')"
                    current = self.client.call("GET", path + "/Microsoft.Dynamics.CRM.PicklistAttributeMetadata")
                    if current.get("DefaultFormValue") != column[3]["default"]:
                        description = f"Set creation default {logical}.{name} to {column[3]['default']}"
                        self.actions.append(description)
                        self.output(f"[{'APPLY' if self.apply else 'PLAN'}] {description}")
                        if self.apply:
                            body = {key: value for key, value in current.items() if not key.startswith("@odata.")}
                            body["@odata.type"] = "Microsoft.Dynamics.CRM.PicklistAttributeMetadata"
                            body["DefaultFormValue"] = column[3]["default"]
                            self.client.call("PUT", path, body)
                continue
            self.change(f"Add {logical}.{name}", f"EntityDefinitions(LogicalName='{logical}')/Attributes", self.column_body(column))

    def ensure_tables(self):
        for table in S.TABLES:
            logical = table["schema"].lower()
            existing = self.client.optional(f"EntityDefinitions(LogicalName='{logical}')?$select=MetadataId,OwnershipType")
            if not existing:
                self.change(f"Create table {logical}", "EntityDefinitions", {
                    "@odata.type": "Microsoft.Dynamics.CRM.EntityMetadata",
                    "SchemaName": table["schema"],
                    "DisplayName": S.label(table["display"]),
                    "DisplayCollectionName": S.label(table["plural"]),
                    "Description": S.label(table["description"]),
                    "OwnershipType": table["ownership"],
                    "HasActivities": False,
                    "HasNotes": False,
                    "IsAuditEnabled": {"Value": True},
                    "Attributes": [{
                        "@odata.type": "Microsoft.Dynamics.CRM.StringAttributeMetadata",
                        "SchemaName": "sams_Name",
                        "IsPrimaryName": True,
                        "MaxLength": 200,
                        "DisplayName": S.label("Name"),
                        "RequiredLevel": S.required(True),
                    }, *[self.column_body(column) for column in table["columns"]]],
                })
                if self.apply:
                    self.client.read_after_write(f"EntityDefinitions(LogicalName='{logical}')?$select=MetadataId")
            elif existing["OwnershipType"] != table["ownership"]:
                raise RuntimeError(f"Ownership drift at {logical}; expected {table['ownership']}.")
            attributes = self.client.read_after_write(f"EntityDefinitions(LogicalName='{logical}')/Attributes?$select=LogicalName,AttributeType")["value"] if existing or self.apply else []
            self.ensure_columns(logical, table["columns"], {row["LogicalName"]: row for row in attributes})
        for logical, columns in S.EXISTING_COLUMNS.items():
            attributes = self.client.call("GET", f"EntityDefinitions(LogicalName='{logical}')/Attributes?$select=LogicalName,AttributeType")["value"]
            self.ensure_columns(logical, columns, {row["LogicalName"]: row for row in attributes})

    def ensure_relationships(self):
        for schema, parent, child, lookup, display in S.RELATIONSHIPS:
            if self.client.optional(f"RelationshipDefinitions(SchemaName='{schema}')?$select=MetadataId"):
                continue
            self.change(f"Create relationship {schema}", "RelationshipDefinitions", {
                "@odata.type": "Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata",
                "SchemaName": schema,
                "ReferencedEntity": parent,
                "ReferencingEntity": child,
                "CascadeConfiguration": S.RESTRICT_DELETE,
                "AssociatedMenuConfiguration": {"Behavior": "UseCollectionName", "Group": "Details", "Order": 10000},
                "Lookup": {
                    "@odata.type": "Microsoft.Dynamics.CRM.LookupAttributeMetadata",
                    "SchemaName": lookup,
                    "DisplayName": S.label(display),
                    "RequiredLevel": S.required(referencing_required(parent, child)),
                },
            })

    def ensure_keys(self):
        pending = []
        for logical, schema, attributes in S.KEYS:
            entity = self.client.optional(f"EntityDefinitions(LogicalName='{logical}')?$select=MetadataId")
            keys = self.client.call("GET", f"EntityDefinitions(LogicalName='{logical}')/Keys?$select=SchemaName,KeyAttributes,EntityKeyIndexStatus")["value"] if entity else []
            existing = next((key for key in keys if key["SchemaName"] == schema), None)
            if existing and sorted(existing["KeyAttributes"]) != sorted(attributes):
                raise RuntimeError(f"Alternate key drift at {schema}.")
            if not existing:
                self.change(f"Create unique key {schema}", f"EntityDefinitions(LogicalName='{logical}')/Keys", {
                    "@odata.type": "Microsoft.Dynamics.CRM.EntityKeyMetadata",
                    "SchemaName": schema,
                    "DisplayName": S.label(schema.removeprefix("sams_")),
                    "KeyAttributes": attributes,
                })
            if self.apply:
                pending.append((logical, schema))
        return pending

    def ensure_labels(self):
        """Renamed option labels (S.RELABELED) are updated in place: the stored value, and every saved case, stays."""
        self.relabeled = set()
        for name, value in S.RELABELED:
            label = dict(BASE_CHOICES[name][1])[value]
            existing = self.client.optional(f"GlobalOptionSetDefinitions(Name='{name}')")
            option = next((row for row in (existing or {}).get("Options", []) if row["Value"] == value), None)
            if not option:
                continue
            current = {row["LanguageCode"]: row["Label"] for row in option["Label"]["LocalizedLabels"]}.get(1033)
            if current != label:
                self.change(f"Relabel choice option {name}.{value}: {current} -> {label}", "UpdateOptionValue", {
                    "OptionSetName": name, "Value": value, "Label": S.label(label), "MergeLabels": False, "SolutionUniqueName": S.SOLUTION,
                })
                self.relabeled.add(name)

    def publish(self):
        entities = sorted({table["schema"].lower() for table in S.TABLES} | set(S.EXISTING_COLUMNS))
        optionsets = sorted(set(S.CHOICES) | getattr(self, "relabeled", set()))
        xml = "<importexportxml><entities>" + "".join(f"<entity>{name}</entity>" for name in entities) + "</entities><optionsets>" + "".join(f"<optionset>{name}</optionset>" for name in optionsets) + "</optionsets></importexportxml>"
        if self.apply:
            self.client.call("POST", "PublishXml", {"ParameterXml": xml}, solution=False)
            self.output("[VERIFIED] PublishXml accepted for the listed v2 tables and choices.")

    def run(self):
        self.ensure_solution()
        self.ensure_choices()
        self.ensure_labels()
        self.ensure_tables()
        self.ensure_relationships()
        pending = self.ensure_keys()
        self.publish()
        return pending


def wait_for_keys(client, keys, attempts=12, interval=10):
    for attempt in range(attempts):
        remaining = []
        for logical, schema in keys:
            rows = client.call("GET", f"EntityDefinitions(LogicalName='{logical}')/Keys?$select=SchemaName,EntityKeyIndexStatus")["value"]
            key = next((row for row in rows if row["SchemaName"] == schema), None)
            status = key["EntityKeyIndexStatus"] if key else "NotFound"
            print(f"[KEY] {schema}: {status}", flush=True)
            if status == "Failed":
                raise RuntimeError(f"Key {schema} failed. Inspect the Dataverse async job before proceeding.")
            if status != "Active":
                remaining.append((logical, schema))
        if not remaining:
            return
        keys = remaining
        if attempt + 1 < attempts:
            time.sleep(interval)
    raise RuntimeError(f"Metadata was deployed but alternate keys are not yet active: {keys}. Do not claim the migration complete.")


def referencing_required(parent, child):
    return not (parent == "team" or child == "sams_notificationdelivery")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--api-url", help="Verified Web API origin/endpoint from Developer resources; authentication still uses the organization URL.")
    parser.add_argument("--expected-org-id")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.apply and not args.expected_org_id:
        parser.error("--apply requires --expected-org-id to guard the target.")
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    identity = client.call("GET", "WhoAmI")
    if args.expected_org_id and UUID(identity["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization identity mismatch. No metadata was changed.")
    print(f"[TARGET] Organization {identity['OrganizationId']}; user {identity['UserId']}; mode {'apply' if args.apply else 'dry-run'}", flush=True)
    deployment = SchemaDeployment(client, apply=args.apply)
    keys = deployment.run()
    if args.apply:
        wait_for_keys(client, keys)
    if args.report:
        actual_solution = client.call("GET", f"solutions?$select=version&$filter=uniquename eq '{S.SOLUTION}'")["value"]
        args.report.write_text(json.dumps({
            "mode": "apply" if args.apply else "dry-run",
            "organizationId": identity["OrganizationId"],
            "solution": S.SOLUTION,
            "version": actual_solution[0]["version"] if actual_solution else None,
            "targetVersion": S.VERSION,
            "actions": deployment.actions,
            "keysVerified": bool(args.apply),
            "rolesConfigured": False,
            "applicationDeployed": False,
            "flowsDeployed": False,
        }, indent=2), encoding="utf-8")
    print("V2 metadata deployment verified; role/data/app/flow work remains." if args.apply else f"Dry-run complete: {len(deployment.actions)} proposed changes. No writes made.", flush=True)


if __name__ == "__main__":
    main()
