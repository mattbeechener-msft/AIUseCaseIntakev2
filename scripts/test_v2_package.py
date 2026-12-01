import io
import json
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import package_v2 as P


class PackageTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.dist = Path(self.directory.name)
        (self.dist / "assets").mkdir()
        (self.dist / "index.html").write_text('<script src="./assets/index-current.js"></script>')
        (self.dist / "assets" / "index-current.js").write_text("console.log('current');")
        (self.dist / "assets" / "index-current.css").write_text(":root { color-scheme: light; }")

    def archive(self, managed=False, mutate=None):
        manifest = ET.Element("ImportExportXml")
        solution = ET.SubElement(manifest, "SolutionManifest")
        for name, value in [("UniqueName", P.V2.SOLUTION), ("Version", P.V2.VERSION), ("Managed", str(int(managed)))]:
            ET.SubElement(solution, name).text = value
        roots = ET.SubElement(solution, "RootComponents")
        customizations = ET.Element("ImportExportXml")
        entities = ET.SubElement(customizations, "Entities")
        for table in [*P.SEC.TABLES, *P.V2.TABLES]:
            ET.SubElement(ET.SubElement(entities, "Entity"), "Name").text = table["schema"].lower()
        roles = ET.SubElement(customizations, "Roles")
        for name in P.ROLES:
            role = ET.SubElement(roles, "Role", {"name": name})
            grants = ET.SubElement(role, "RolePrivileges")
            if name in P.ACTIVITY_AUTHOR_ROLES:
                for action in ["Create", "Read", "Append"]:
                    ET.SubElement(grants, "RolePrivilege", {"name": f"prv{action}sams_CaseEvent", "level": "Basic"})
        submitter = ET.SubElement(ET.SubElement(roles, "Role", {"name": P.SUBMITTER_ROLE}), "RolePrivileges")
        for action in ["Create", "Read", "Append", "AppendTo"]:
            ET.SubElement(submitter, "RolePrivilege", {"name": f"prv{action}sams_InfoRequest", "level": "Basic"})
        profiles = ET.SubElement(customizations, "FieldSecurityProfiles")
        for name in P.required_profiles():
            ET.SubElement(profiles, "FieldSecurityProfile", {"name": name})
        references = ET.SubElement(customizations, "connectionreferences")
        for name in P.REFERENCES.values():
            ET.SubElement(references, "connectionreference", {"connectionreferencelogicalname": name})
        entries = {}
        for workflow in P.release_workflows():
            identifier = workflow["workflowid"]
            ET.SubElement(roots, "RootComponent", {"type": "29", "id": identifier})
            entries[f"Workflows/{workflow['name']}-{identifier}.json"] = json.dumps(workflow["clientdata"]).encode()
        for file in self.dist.rglob("*"):
            if file.is_file():
                entries["CanvasApps/v2_CodeAppPackages/" + file.relative_to(self.dist).as_posix()] = file.read_bytes()
        entries["bots/sams_AgenticUseCaseIntake/bot.xml"] = b"<bot />"
        for skill in P.AGENT_SKILLS:
            entries[f"botcomponents/{P.AGENT_SCHEMA}.skill.{skill}/data"] = b"kind: InlineAgentSkill"
        if mutate:
            mutate(manifest, customizations, entries)
        entries["solution.xml"] = ET.tostring(manifest)
        entries["customizations.xml"] = ET.tostring(customizations)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            for name, data in entries.items():
                archive.writestr(name, data)
        return buffer.getvalue()

    def test_exact_artifacts_validate_for_managed_and_unmanaged_exports(self):
        for managed in [False, True]:
            result = P.validate_export(self.archive(managed), managed, self.dist)
            self.assertEqual(result["workflowDefinitionsVerified"], 22)
            self.assertTrue(result["codeAppMatchesBuild"])
            self.assertTrue(result["domainRolesVerified"])
            self.assertFalse(result["nonAdminRuntimeTested"])
            self.assertFalse(result["cleanEnvironmentImportTested"])

    def test_a_stale_version_cannot_be_relabelled_as_the_current_release(self):
        def mutate(manifest, _, entries):
            manifest.find(".//Version").text = "2.0.0.1"
        with self.assertRaisesRegex(RuntimeError, "identity/version"):
            P.validate_export(self.archive(mutate=mutate), False, self.dist)

    def test_managed_flag_is_checked_not_inferred_from_filename(self):
        with self.assertRaisesRegex(RuntimeError, "managed/unmanaged"):
            P.validate_export(self.archive(False), True, self.dist)

    def test_missing_domain_metadata_or_profiles_are_explicit_failures(self):
        def missing_table(_, customizations, entries):
            entities = customizations.find("Entities")
            entities.remove(next(row for row in entities if row.findtext("Name") == "sams_domainreview"))
        def missing_profile(_, customizations, entries):
            section = customizations.find("FieldSecurityProfiles")
            section.remove(section[0])
        def missing_skill(_, customizations, entries):
            del entries[f"botcomponents/{P.AGENT_SCHEMA}.skill.update-my-agentic-use-case_Up6d4T/data"]
        for change, message in [(missing_table, "required tables"), (missing_profile, "column-security"), (missing_skill, "agent skills")]:
            with self.assertRaisesRegex(RuntimeError, message):
                P.validate_export(self.archive(mutate=change), False, self.dist)

    def test_domain_role_privileges_must_match_the_isolation_contract(self):
        def extra_finance_privilege(_, customizations, entries):
            role = next(row for row in customizations.find("Roles") if row.get("name") == "Use Case Studio Finance Team")
            ET.SubElement(role.find("RolePrivileges"), "RolePrivilege", {"name": "prvCreateSams_FinanceEstimate"})
        def executive_write(_, customizations, entries):
            role = next(row for row in customizations.find("Roles") if row.get("name") == "Use Case Studio Executive Reader")
            ET.SubElement(role.find("RolePrivileges"), "RolePrivilege", {"name": "prvWritesams_RoiActual"})
        def submitter_cannot_request_updates(_, customizations, entries):
            role = next(row for row in customizations.find("Roles") if row.get("name") == P.SUBMITTER_ROLE)
            grants = role.find("RolePrivileges")
            grants.remove(next(row for row in grants if row.get("name") == "prvCreatesams_InfoRequest"))
        def finance_cannot_log_activity(_, customizations, entries):
            grants = next(row for row in customizations.find("Roles") if row.get("name") == "Use Case Studio Finance Team").find("RolePrivileges")
            grants.remove(next(row for row in grants if row.get("name") == "prvCreatesams_CaseEvent"))
        def platform_can_edit_activity(_, customizations, entries):
            role = next(row for row in customizations.find("Roles") if row.get("name") == "Use Case Studio Platform Team")
            ET.SubElement(role.find("RolePrivileges"), "RolePrivilege", {"name": "prvWritesams_CaseEvent"})
        for change, message in [(extra_finance_privilege, "Finance role"), (executive_write, "Executive role"), (submitter_cannot_request_updates, "Submitter role"),
                                (finance_cannot_log_activity, "record its changes in Activity"), (platform_can_edit_activity, "append-only")]:
            with self.assertRaisesRegex(RuntimeError, message):
                P.validate_export(self.archive(mutate=change), False, self.dist)

    def test_missing_connection_references_are_detected(self):
        def mutate(_, customizations, entries):
            section = customizations.find("connectionreferences")
            section.remove(section[-1])
        with self.assertRaisesRegex(RuntimeError, "connection reference"):
            P.validate_export(self.archive(mutate=mutate), False, self.dist)

    def test_stale_flow_actions_and_triggers_fail_exact_source_verification(self):
        def mutate(_, customizations, entries):
            name = next(name for name in entries if name.startswith("Workflows/"))
            workflow = json.loads(entries[name])
            workflow["properties"]["definition"]["triggers"] = {}
            entries[name] = json.dumps(workflow).encode()
        with self.assertRaisesRegex(RuntimeError, "workflow triggers"):
            P.validate_export(self.archive(mutate=mutate), False, self.dist)

    def test_a_flow_outside_the_solution_cannot_pass_based_only_on_its_file(self):
        def mutate(manifest, customizations, entries):
            components = manifest.find(".//RootComponents")
            components.remove(components[0])
        with self.assertRaisesRegex(RuntimeError, "root component"):
            P.validate_export(self.archive(mutate=mutate), False, self.dist)

    def test_stale_app_bytes_fail_even_when_the_html_references_the_expected_filename(self):
        def mutate(_, customizations, entries):
            entries["CanvasApps/v2_CodeAppPackages/assets/index-current.js"] = b"console.log('old');"
        with self.assertRaisesRegex(RuntimeError, "production build"):
            P.validate_export(self.archive(mutate=mutate), False, self.dist)


if __name__ == "__main__":
    unittest.main()
