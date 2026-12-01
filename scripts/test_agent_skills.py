import contextlib
import io
import json
import os
import re
import unittest
from unittest import mock

import build_agent as A

UPDATE_SKILL = os.path.join(A.ROOT, "skills", "update-my-agentic-use-case", "SKILL.md")
CHOICE_VALUES = os.path.join(A.ROOT, "skills", "submit-agentic-use-case", "choice-values.md")
PROTECTED = {"sams_status", "sams_name", "sams_submitteremail", "sams_department", "sams_recommendedtool", "sams_alternativetool",
             "sams_finaltool", "sams_creditband", "sams_estimatedmonthlycredits", "sams_creditdrivers", "sams_valuescore",
             "sams_feasibilityscore", "sams_priorityscore", "sams_rubricversion", "sams_reviewedby", "sams_reviewernotes",
             "sams_infoneeded", "sams_decisiondate"}


class AgentSkillTests(unittest.TestCase):
    def test_agent_files_match_skills_source(self):
        generated = {}
        with mock.patch.object(A, "write", lambda rel, content: generated.__setitem__(rel, content.rstrip("\n") + "\n")), \
                mock.patch.object(A.shutil, "copyfile"), contextlib.redirect_stdout(io.StringIO()):
            A.main()
        self.assertIn(os.path.join("behaviors", "update-my-agentic-use-case_Up6d4T", "SKILL.md"), generated)
        for rel, content in generated.items():
            with open(os.path.join(A.AGENT, rel), encoding="utf-8") as f:
                self.assertEqual(f.read(), content, f"{rel} is stale: run python scripts/build_agent.py")

    def test_update_skill_only_changes_safe_intake_columns(self):
        with open(UPDATE_SKILL, encoding="utf-8") as f:
            text = f.read()
        section = text.split("## What can change", 1)[1].split("\n## ", 1)[0]
        allowed = set(re.findall(r"^\|[^|]*\| `(sams_\w+)` \|", section, flags=re.M))
        with open(CHOICE_VALUES, encoding="utf-8") as f:
            known = set(re.findall(r"^\| `(sams_\w+)` \|", f.read(), flags=re.M)) | {"sams_intakeoutcomes"}
        self.assertEqual(len(allowed), 15)
        self.assertLessEqual(allowed, known)
        self.assertFalse(allowed & PROTECTED)
        self.assertFalse({c for c in allowed if c.startswith(("sams_assessment", "sams_decision"))})
        request = next(json.loads(block) for block in re.findall(r"```json\n(.*?)```", text, flags=re.S) if '"changes"' in block)
        self.assertLessEqual(set(request["changes"]), allowed)


if __name__ == "__main__":
    unittest.main()
