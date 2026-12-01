"""Close governance metadata dependencies and export v2 solution packages."""

import argparse
import base64
import hashlib
import io
import json
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from uuid import UUID

import security_schema_def as SEC
import schema_def as BASE
import v2_schema_def as V2
from build_domain_flows import FLOWS as DOMAIN_FLOWS, REFERENCES, payload as domain_payload
from build_v2_flows import FLOWS as SECURITY_FLOWS, payload as security_payload
from build_guided_flows import FLOWS as GUIDED_FLOWS, payload as guided_payload
from configure_guided_security import GUIDED_PROFILE_NAMES
from configure_domain_columns import PROFILES
from configure_domain_workspaces import ROLES
from deploy_v2_schema import Dataverse

AGENT_SCHEMA = "sams_AgenticUseCaseIntake"
SUBMITTER_ROLE = "Agentic Use Case Submitter"
# The agent's update skill files a requester change request on the submitter's behalf.
SUBMITTER_GRANTS = {f"prv{action}sams_inforequest" for action in ("create", "read", "append", "appendto")}
# Solutioning and Finance log their own hours, score and credit-forecast changes in Activity as they save them.
ACTIVITY_AUTHOR_ROLES = ("Use Case Studio Platform Team", "Use Case Studio Finance Team")
ACTIVITY_AUTHOR_GRANTS = {f"prv{action}sams_caseevent" for action in ("create", "read", "append")}
AGENT_SKILLS = ("intake-interview_Kq4w9Z", "assess-agentic-use-case_Tm7b2X", "save-agentic-use-case_Sv5c1R",
                "look-up-my-agentic-use-cases_Lk2u7M", "update-my-agentic-use-case_Up6d4T")


def required_profiles():
    return set(PROFILES) | GUIDED_PROFILE_NAMES


def release_workflows():
    return [*(security_payload(kind) for kind in SECURITY_FLOWS), *(domain_payload(kind) for kind in DOMAIN_FLOWS), *(guided_payload(kind) for kind in GUIDED_FLOWS)]


def include_governance(client):
    for table in [*SEC.TABLES, *V2.TABLES]:
        logical = table["schema"].lower()
        metadata = client.call("GET", f"EntityDefinitions(LogicalName='{logical}')?$select=MetadataId")
        client.call("POST", "AddSolutionComponent", {
            "ComponentId": metadata["MetadataId"], "ComponentType": 1,
            "SolutionUniqueName": V2.SOLUTION, "AddRequiredComponents": True,
            "DoNotIncludeSubcomponents": False,
        }, solution=False)
        print(f"[INCLUDED] v2/governance table {logical}", flush=True)
    for name in sorted(set(SEC.CHOICES) | set(BASE.CHOICES) | set(V2.CHOICES)):
        metadata = client.call("GET", f"GlobalOptionSetDefinitions(Name='{name}')?$select=MetadataId")
        client.call("POST", "AddSolutionComponent", {
            "ComponentId": metadata["MetadataId"], "ComponentType": 9,
            "SolutionUniqueName": V2.SOLUTION, "AddRequiredComponents": False,
        }, solution=False)
    print("[INCLUDED] domain/governance metadata and original intake choices; no catalog/configuration data or demonstration approvals exported.", flush=True)


def validate_export(data, managed, dist):
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        failure = package.testzip()
        if failure:
            raise RuntimeError(f"Corrupt solution export entry: {failure}")
        manifest = ET.fromstring(package.read("solution.xml"))
        if manifest.findtext(".//UniqueName") != V2.SOLUTION or manifest.findtext(".//Version") != V2.VERSION:
            raise RuntimeError("The exported solution identity/version does not match the accepted release.")
        if manifest.findtext(".//Managed") != str(int(managed)):
            raise RuntimeError("The exported managed/unmanaged flag is incorrect.")
        components = {(row.get("type"), (row.get("id") or "").strip("{}").lower()) for row in manifest.findall(".//RootComponent")}
        customizations = ET.fromstring(package.read("customizations.xml"))
        entities = {row.findtext("Name", "").lower() for row in customizations.findall("./Entities/Entity")}
        required_entities = {table["schema"].lower() for table in [*SEC.TABLES, *V2.TABLES]}
        if not required_entities.issubset(entities):
            raise RuntimeError(f"Export is missing required tables: {sorted(required_entities - entities)}")
        roles = {row.get("name"): row for row in customizations.findall("./Roles/Role")}
        if not set(ROLES).issubset(roles):
            raise RuntimeError(f"Export is missing domain roles: {sorted(set(ROLES) - set(roles))}")
        finance_grants = {row.get("name", "").lower() for row in roles["Use Case Studio Finance Team"].findall("./RolePrivileges/RolePrivilege")}
        if finance_grants & {"prvwritesams_usecase", "prvcreatesams_financeestimate"}:
            raise RuntimeError("The Finance role still grants parent editing or direct estimate creation.")
        executive_grants = {row.get("name", "").lower() for row in roles["Use Case Studio Executive Reader"].findall("./RolePrivileges/RolePrivilege")}
        if any(name.startswith(("prvwrite", "prvcreate", "prvdelete", "prvassign", "prvshare")) and "sams_" in name for name in executive_grants):
            raise RuntimeError("The Executive role contains a custom-table write privilege.")
        submitter = roles.get(SUBMITTER_ROLE)
        submitter_grants = {row.get("name", "").lower() for row in submitter.findall("./RolePrivileges/RolePrivilege")} if submitter is not None else set()
        if not SUBMITTER_GRANTS.issubset(submitter_grants):
            raise RuntimeError("The Submitter role cannot send requester updates; it needs Create, Read, Append and AppendTo on sams_inforequest.")
        for name in ACTIVITY_AUTHOR_ROLES:
            grants = {row.get("name", "").lower() for row in roles[name].findall("./RolePrivileges/RolePrivilege")}
            if not ACTIVITY_AUTHOR_GRANTS.issubset(grants):
                raise RuntimeError(f"The {name} role cannot record its changes in Activity; it needs Create, Read and Append on sams_caseevent.")
            if grants & {"prvwritesams_caseevent", "prvdeletesams_caseevent"}:
                raise RuntimeError(f"The {name} role can edit or delete Activity entries; Activity must stay append-only.")
        profile_section = customizations.find("FieldSecurityProfiles")
        profiles = ET.tostring(profile_section, encoding="unicode") if profile_section is not None else ""
        if any(name not in profiles for name in required_profiles()):
            raise RuntimeError("Export does not contain every declared domain column-security profile.")
        references = {row.get("connectionreferencelogicalname") for row in customizations.findall("./connectionreferences/connectionreference")}
        if not set(REFERENCES.values()).issubset(references):
            raise RuntimeError("Export is missing a Dataverse, Teams or Outlook connection reference.")
        expected_workflows = release_workflows()
        entries = package.namelist()
        for expected in expected_workflows:
            identifier = expected["workflowid"].lower()
            if ("29", identifier) not in components:
                raise RuntimeError(f"Workflow is not a root component of this release: {expected['name']}")
            files = [name for name in entries if name.startswith("Workflows/") and name.lower().endswith(identifier + ".json")]
            if len(files) != 1:
                raise RuntimeError(f"Expected exactly one exported workflow definition: {expected['name']}")
            actual = json.loads(package.read(files[0]))["properties"]["definition"]
            for section in ["actions", "triggers", "contentVersion"]:
                if actual.get(section) != expected["clientdata"]["properties"]["definition"].get(section):
                    raise RuntimeError(f"Exported workflow {section} differs from source: {expected['name']}")
        apps = [name for name in entries if name.endswith("_CodeAppPackages/index.html")]
        # 2.4 ships both the original Studio app and Studio v2; verify the v2 bundle byte for byte.
        v2_apps = [name for name in apps if re.search(r"v2(_[0-9a-z]+)?_codeapppackages/index\.html$", name.lower())]
        if len(v2_apps) != 1:
            raise RuntimeError("Expected exactly one v2 Code App in the release.")
        if not any(name.lower().startswith(f"bots/{AGENT_SCHEMA.lower()}/") for name in entries):
            raise RuntimeError("Export is missing the intake agent.")
        missing_skills = [skill for skill in AGENT_SKILLS if f"botcomponents/{AGENT_SCHEMA}.skill.{skill}/data" not in entries]
        if missing_skills:
            raise RuntimeError(f"Export is missing agent skills the instructions rely on: {missing_skills}")
        prefix = v2_apps[0].removesuffix("index.html")
        files = [path for path in dist.rglob("*") if path.is_file()]
        if not (dist / "index.html").is_file() or len(files) < 3:
            raise RuntimeError("Build the Code App before packaging; no local bundle was available to verify.")
        for path in files:
            name = prefix + path.relative_to(dist).as_posix()
            if name not in entries or package.read(name) != path.read_bytes():
                raise RuntimeError(f"Exported Code App does not match the validated production build: {path.name}")
        return {
            "domainRolesVerified": True, "columnProfilesIncluded": True, "connectionReferencesIncluded": True,
            "workflowDefinitionsVerified": len(expected_workflows), "codeAppMatchesBuild": True,
            "nonAdminRuntimeTested": False, "cleanEnvironmentImportTested": False,
        }


def export(client, directory, dist):
    versions = client.call("GET", f"solutions?$select=version&$filter=uniquename eq '{V2.SOLUTION}'")["value"]
    if len(versions) != 1 or versions[0]["version"] != V2.VERSION:
        raise RuntimeError(f"Set the solution's release version to {V2.VERSION} before exporting; no package will be labelled with a version the server has not accepted.")
    results = []
    for managed in [False, True]:
        filename = f"{V2.SOLUTION}_{V2.VERSION.replace('.', '_')}_{'managed' if managed else 'unmanaged'}.zip"
        target = directory / filename
        if target.exists():
            raise RuntimeError(f"Package already exists; choose a new output directory rather than overwriting {target}.")
        result = client.call("POST", "ExportSolution", {"SolutionName": V2.SOLUTION, "Managed": managed}, solution=False)
        data = base64.b64decode(result["ExportSolutionFile"], validate=True)
        evidence = validate_export(data, managed, dist)
        target.write_bytes(data)
        result = {"file": filename, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "managed": managed, "zipVerified": True, **evidence}
        results.append(result)
        print(f"[EXPORTED] {filename}: {len(data)} bytes; identity, domain roles/profiles, {evidence['workflowDefinitionsVerified']} workflows and exact Code App build verified.", flush=True)
    (directory / "package-manifest.json").write_text(json.dumps({"solution": V2.SOLUTION, "version": V2.VERSION, "packages": results}, indent=2), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--include-governance", action="store_true")
    parser.add_argument("--dist", type=Path, default=Path(__file__).resolve().parent.parent / "code-app" / "dist")
    args = parser.parse_args()
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    who = client.call("GET", "WhoAmI")
    if UUID(who["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch. No solution membership changed.")
    args.output.mkdir(parents=True, exist_ok=True)
    if args.include_governance:
        include_governance(client)
    export(client, args.output, args.dist)


if __name__ == "__main__":
    main()
