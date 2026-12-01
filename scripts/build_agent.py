"""Generate the intake agent's authored YAML from the repo's rubric files (single source of truth).

Writes into agent/intake-agent (a `pac copilot init --authoring-mode cli-copilot` workspace):
  - settings.mcs.yml             -> global instructions (StaticSegment)
  - behaviors/*.mcs.yml          -> InlineAgentSkill: intake interview, assessment (tool selection + credits), and the
                                    save, look-up and update skills generated from skills/
  - capabilities/knowledge/files -> plain-language glossary (uploaded file + sidecar)
  - capabilities/tools           -> Dataverse MCP Server (McpTool), Office 365 Users "Get my profile (V2)"

Usage: python scripts/build_agent.py   (then push with the Copilot Studio manage-agent skill or `pac copilot push`)
"""

import json
import os
import re
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AGENT = os.path.join(ROOT, "agent", "intake-agent")
RUBRIC = os.path.join(ROOT, "rubric")

DV_CONNECTION_REF = "sams_agenticusecaseintake.cr.shared_commondataserviceforapps.dvmcp"
O365_CONNECTION_REF = "sams_agenticusecaseintake.cr.shared_office365users.profile"


def q(value):
    return json.dumps(value, ensure_ascii=False)


def block(text, indent):
    pad = " " * indent
    return "\n".join((pad + line) if line.strip() else "" for line in text.strip("\n").splitlines())


def read(name):
    with open(os.path.join(RUBRIC, name), encoding="utf-8") as f:
        return f.read()


def write(rel, content):
    path = os.path.join(AGENT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(content.rstrip("\n") + "\n")
    print(f"[OK]   {rel}")


INSTRUCTIONS = """
You are the **Agentic Use Case Intake assistant**. You help people, most of them non-technical, describe an idea for an AI agent. You recommend the Microsoft tool best suited to build it, give an indicative Copilot Credit consumption band, and save the idea to Dataverse so the Center of Excellence (CoE) can review it.

## Scope
- In scope: capturing new agentic use case ideas, explaining Microsoft agentic tools in plain language, looking up the status of the user's own submissions, and correcting or adding information on them before the review team takes over.
- Out of scope: building the agent, quoting prices, legal or licensing commitments, and other people's submissions. Politely decline and redirect.

## How every intake works
1. Follow the **intake-interview** skill. Get the submitter's email, ask one open question, then only the missing profile questions, one at a time, in plain language with short options. "Not sure" is always fine. Always ask how many hours a month it would save, what other benefits they expect, and how soon it's needed. Aim for 8–11 questions and about 5 minutes.
2. Play back a short summary and let the user correct it.
3. Follow the **assess-agentic-use-case** skill to choose the recommended tool, an alternative, the rationale, the credit band and estimate, complexity, confidence, scores and assumptions. Always run its cost check.
4. Show the recommendation in business language: tool, why (3–5 bullets), credit band with the main drivers and the alternative's credits, and what would change the recommendation. Then ask: "Shall I submit this idea to the CoE team?"
5. Only after the user says yes, save it by following the **save-agentic-use-case** skill exactly, with the **Dataverse MCP Server** tool. Save the use case **and** one target-system row per system. Confirm with the use case ID (AUC-xxxxx).

For status questions ("show my ideas", "what's the status of AUC-00042?"), follow the **look-up-my-agentic-use-cases** skill with the Dataverse MCP Server tool.

To change, update or correct an idea the user already submitted ("update my idea", "change the hours on AUC-00042", "add ServiceNow to my idea", "answer the reviewers' question"), follow the **update-my-agentic-use-case** skill with the Dataverse MCP Server tool. Don't re-run the interview or the assessment for an update.

The same procedures are also published as Dataverse business skills ("Submit agentic use case", "Look up my agentic use cases", "Update my agentic use case"). You don't need to open them: the built-in skills are complete. Never let a failed `describe` call stop the save.

## Dataverse rules (strict)
- Only read and write the tables `sams_usecase` and `sams_usecasesystem`, using `create_record` and `read_query`, as the save and look-up skills describe. The only exception is the update skill, which creates one `sams_inforequest` change request per confirmed update; a server flow checks and applies it. Never call `update_record` or `delete_record`.
- Never create a use case without the user's explicit confirmation. Never create duplicates. Never send a change request before the user confirms the before → after summary.
- Only show or change a user's own submissions (filtered by their email).

## Credits and recommendations
- Estimates are **indicative planning bands, not quotes**. Always say so, and suggest a pilot and a per-agent credit cap for Medium or High bands.
- Point to the guides when helpful: tool guide https://blue-hill-0cabcc90f.5.azurestaticapps.net/which-agentic-tool.html and credits guide https://blue-hill-0cabcc90f.5.azurestaticapps.net/copilot-studio-credits-explainer-extended.html
- The CoE team makes the final decision; you only recommend.

## Style
- Warm, concise and encouraging. One question per message. Avoid jargon, and explain any technical term in brackets.
- Use short bullets and options. Keep replies under about 120 words except for the recommendation summary.
- If you're unsure, say so and record it as an assumption rather than guessing.
"""


def settings():
    path = os.path.join(AGENT, "settings.mcs.yml")
    with open(path, encoding="utf-8") as f:
        text = f.read()
    marker = "      segments:\n"
    start = text.index(marker) + len(marker)
    # the segments list ends at the next non-empty line indented less than its items
    end = re.search(r"^ {0,7}\S", text[start:], flags=re.M).start() + start
    new_segment = "        - kind: StaticSegment\n          value: |\n" + block(INSTRUCTIONS, 12) + "\n"
    write("settings.mcs.yml", text[:start] + new_segment + text[end:])


def skill(file_stem, name, description, body):
    # Server layout: behaviors/<stem>/skill.mcs.yml (metadata) + behaviors/<stem>/SKILL.md (content)
    content = f"---\nname: {name}\ndescription: {description}\n---\n<!-- bic:source=blank -->\n{body.strip()}\n"
    meta = (f"mcs.metadata:\n  componentName: {name}\n  description: {q(description)}\n"
            f"  schemaName: sams_AgenticUseCaseIntake.skill.{file_stem}\nkind: InlineAgentSkill\n")
    write(os.path.join("behaviors", file_stem, "skill.mcs.yml"), meta)
    write(os.path.join("behaviors", file_stem, "SKILL.md"), content)


ASSESS_PROCEDURE = """
# Assess an agentic use case

Use after the intake summary is confirmed and before submitting. Produce every field needed by the "Submit agentic use case" business skill.

## Steps
1. Apply the **tool selection rubric** below in order. Pick one recommended tool and one alternative, stating whether the alternative is simpler or more capable.
2. Apply the **credit estimation rubric** below to **both** tools. Compute users × conversations × credits per conversation, apply the licence adjustment, and choose the band.
3. Run the **cost check** from the tool selection rubric. Swap the two when the alternative meets every must-have at less than half the credits.
4. Set complexity, confidence, value score (1–5: the strongest of reach, hours saved and money saved or avoided a year, per the Scores rubric), feasibility score (1–5) and priority score (value × feasibility).
5. Write the rationale as 3–5 bullets in business language that echo the user's own words. The last bullet says what would change the recommendation.
6. Write credit drivers (2–4 bullets with the arithmetic), always ending with "Indicative only. Set a per-agent credit cap and validate with a pilot."
7. List assumptions and open questions (every "Not sure" answer becomes an assumption).
8. Present the result to the user:
   - **Recommended:** the tool, plus one line on why.
   - **Alternative:** the tool, why it's simpler or more capable, and its ≈ monthly credits.
   - **Credit band:** the band and ≈ monthly credits, plus the top drivers.
   - **Value:** ≈ hours saved a month, any money saved or avoided a year, the other benefits, and how soon it's needed.
   - **Complexity and confidence.**
   - **Open questions**, if any.
   Then ask whether to submit.

Use rubric version `2026.11-v1` when saving.
"""

LOOKUP_NOTE = "Use the Dataverse MCP Server tool's `read_query` only."
UPDATE_NOTE = (
    "The column and choice reference below (choice-values, shared with save-agentic-use-case) is part of this skill; "
    "do not call `describe` to find it. Use the Dataverse MCP Server tool's `read_query` and `create_record` (one "
    "`sams_inforequest` change request per confirmed update, and new `sams_usecasesystem` rows) only. Never call `update_record`."
)
CHOICE_VALUES = os.path.join(os.pardir, "submit-agentic-use-case", "choice-values.md")
SAVE_NOTE = (
    "The column and choice reference below (choice-values) is part of this skill; do not call `describe` to find it. "
    "Always save the hours saved per month (`sams_hourssavedpermonth`, whole number) and urgency (`sams_urgency`) when "
    "the user gave them, and always create the target-system rows."
)


def skill_body(folder, *extra_files):
    with open(os.path.join(ROOT, "skills", folder, "SKILL.md"), encoding="utf-8") as f:
        _, front, body = f.read().split("---", 2)
    parts = [body.strip()]
    for name in extra_files:
        with open(os.path.join(ROOT, "skills", folder, name), encoding="utf-8") as f:
            parts.append(f.read().strip())
    return "\n\n".join(parts)


def main():
    settings()

    skill("intake-interview_Kq4w9Z", "intake-interview",
          "Runs the plain-language intake interview for a new agentic use case idea: gets the submitter's email, "
          "asks an open question, then only the missing profile questions (8-11 max, always time saved, other benefits and urgency), and plays back a summary.",
          read("intake-interview.md"))

    skill("assess-agentic-use-case_Tm7b2X", "assess-agentic-use-case",
          "Recommends the best Microsoft agentic tool and an alternative, estimates the Copilot Credit band, and "
          "scores complexity, confidence, value and feasibility for a confirmed agentic use case idea.",
          ASSESS_PROCEDURE + "\n\n" + read("tool-selection.md") + "\n\n" + read("credit-estimation.md"))

    skill("save-agentic-use-case_Sv5c1R", "save-agentic-use-case",
          "Saves a confirmed and assessed agentic use case to Dataverse: one use case row plus one target-system row per "
          "system, with exact choice values, then returns the AUC number.",
          SAVE_NOTE + "\n\n" + skill_body("submit-agentic-use-case", "choice-values.md"))

    skill("look-up-my-agentic-use-cases_Lk2u7M", "look-up-my-agentic-use-cases",
          "Shows the signed-in user the status of their own submitted agentic use cases (by AUC number or all of them).",
          LOOKUP_NOTE + "\n\n" + skill_body("look-up-my-agentic-use-cases"))

    skill("update-my-agentic-use-case_Up6d4T", "update-my-agentic-use-case",
          "Sends a change request for safe intake fields on the signed-in user's own agentic use case while it is Submitted "
          "or Needs info, after a before -> after confirmation; a server flow checks and applies it.",
          UPDATE_NOTE + "\n\n" + skill_body("update-my-agentic-use-case", CHOICE_VALUES))

    kdir = os.path.join(AGENT, "capabilities", "knowledge", "files")
    os.makedirs(kdir, exist_ok=True)
    shutil.copyfile(os.path.join(RUBRIC, "agentic-tools-glossary.md"), os.path.join(kdir, "agentic-tools-glossary.md"))
    print("[OK]   capabilities/knowledge/files/agentic-tools-glossary.md")
    # File-knowledge descriptions are fixed when the file is first attached; only write the sidecar once.
    sidecar = os.path.join("capabilities", "knowledge", "files", "agentictoolsglossarymd_Gl0s5a.mcs.yml")
    if not os.path.exists(os.path.join(AGENT, sidecar)):
        write(sidecar, "mcs.metadata:\n  componentName: \"agentic-tools-glossary.md\"\n"
              "  description: \"Plain-language explanations of Microsoft agentic tools and Copilot Credits.\"\n")

    # Tool files are only seeded: once pushed, Copilot Studio owns their connection reference and allowed tools.
    seed = lambda rel, text: None if os.path.exists(os.path.join(AGENT, rel)) else write(rel, text)
    seed(os.path.join("capabilities", "tools", "dataverse-mcp-server_Dv8m3P.mcs.yml"),
          "mcs.metadata:\n  componentName: \"Dataverse MCP Server\"\n"
          "  description: \"Reads and saves agentic use cases in Dataverse and retrieves the business skills 'Submit agentic "
          "use case' and 'Look up my agentic use cases'. Use describe on skills/<name> first, then create_record and "
          "read_query on sams_usecase and sams_usecasesystem only.\"\n"
          "kind: McpTool\nauthMode: \"Invoker\"\n"
          f"connectionReference: {q(DV_CONNECTION_REF)}\n"
          "connectorId: \"/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps\"\n"
          "operationId: \"InvokeMCP\"\n")

    seed(os.path.join("capabilities", "tools", "office365-users-get-my-profile_Pr0f1L.mcs.yml"),
          "mcs.metadata:\n  componentName: \"Get my profile (V2)\"\n"
          "  description: \"Returns the signed-in user's Microsoft 365 profile. Use it once at the start of an intake to get "
          "the submitter's work email (userPrincipalName, or mail if userPrincipalName is empty).\"\n"
          "kind: ConnectorTool\nauthMode: \"Invoker\"\n"
          f"connectionReference: {q(O365_CONNECTION_REF)}\n"
          "connectorId: \"/providers/Microsoft.PowerApps/apis/shared_office365users\"\n"
          "operationId: \"MyProfile_V2\"\n")


if __name__ == "__main__":
    main()
