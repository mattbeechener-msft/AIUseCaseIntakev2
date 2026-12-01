---
name: update-my-agentic-use-case
description: Sends a change request for safe intake fields on the signed-in user's own agentic use case while it is Submitted or Needs info, after a before -> after confirmation; a server flow checks and applies it.
---
<!-- bic:source=blank -->
The column and choice reference below (choice-values, shared with save-agentic-use-case) is part of this skill; do not call `describe` to find it. Use the Dataverse MCP Server tool's `read_query` and `create_record` (one `sams_inforequest` change request per confirmed update, and new `sams_usecasesystem` rows) only. Never call `update_record`.

# Update my agentic use case

Lets a user correct or add information on their **own** submitted agentic use case with the Dataverse MCP server, before the review team takes it over. This skill never changes the use case row itself. It sends a change request, and a server flow checks it, applies it and records it in the case Activity.

**Required tools:** Dataverse MCP server `read_query` and `create_record`. Use `create_record` only for one `sams_inforequest` change request per confirmed update and for new `sams_usecasesystem` rows. Never call `update_record`, `delete_record`, `create_table`, `update_table` or `delete_table` from this skill.

**Resource:** `choice-values.md` from the **Submit agentic use case** skill lists every column's logical name, its type, and every choice's integer value. Always take choice values from it. Never guess them.

## Inputs

| Input | Required | Notes |
|---|---|---|
| Submitter email | yes | Take it from the user's session, as in **Look up my agentic use cases**. Ask for it only if there is none. |
| Use case ID | yes | e.g. `AUC-00042`. If the user doesn't give one, list their submissions (look-up step 1) and ask which one. |
| Changes | yes | What to correct or add, in the user's own words |

## What can change

| Information | Column | Format |
|---|---|---|
| Problem statement | `sams_problemstatement` | text (max 4000) |
| Desired outcome | `sams_desiredoutcome` | text (max 4000) |
| Current process | `sams_currentprocess` | text (max 4000) |
| Example request | `sams_examplerequest` | text (max 2000) |
| Hours saved per month | `sams_hourssavedpermonth` | whole number |
| Number of users | `sams_usersband` | choice `sams_usersband` |
| How often | `sams_usagefrequency` | choice `sams_usagefrequency` |
| How soon it's needed | `sams_urgency` | choice `sams_urgency` |
| Data sources | `sams_datasources` | multi-select choice `sams_datasources` |
| What it must do | `sams_capabilities` | multi-select choice `sams_capabilities` |
| Data sensitivity | `sams_sensitivity` | choice `sams_sensitivity` |
| Audience | `sams_audience` | choice `sams_audience` |
| Where users will use it | `sams_usagechannel` | choice `sams_usagechannel` |
| M365 Copilot licence | `sams_copilotlicence` | choice `sams_copilotlicence` |
| Other benefits | `sams_intakeoutcomes` | JSON array **string** of 1–5 short statements (each 200 characters or fewer) |
| Target systems | new `sams_usecasesystem` row | add only |

**Never request a change to anything else.** Only the 15 column names above may appear in a change request. In particular, never send `sams_status`, `sams_name`, `sams_submitteremail`, `sams_department`, the recommended, alternative or final tool, rationale, credit band, estimated monthly credits, credit drivers, complexity, confidence, assumptions, value, feasibility or priority score, rubric version, reviewer fields (`sams_reviewedby`, `sams_reviewernotes`, `sams_infoneeded`, `sams_decisiondate`), conversation fields, any column starting with `sams_assessment` or `sams_decision`, or any review state. Never delete or edit an existing target system. Don't re-run the assessment or the tool recommendation, even if the change might affect it: the review team decides. If the user asks to change one of these, explain that the review team owns it and suggest they tell their reviewer.

## Steps

1. **Find the case.** Run `read_query`:
   ```sql
   SELECT sams_usecaseid, sams_usecasenumber, sams_name, sams_status, sams_infoneeded, sams_problemstatement,
          sams_desiredoutcome, sams_currentprocess, sams_examplerequest, sams_hourssavedpermonth, sams_usersband,
          sams_usagefrequency, sams_urgency, sams_datasources, sams_capabilities, sams_sensitivity, sams_audience,
          sams_usagechannel, sams_copilotlicence, sams_intakeoutcomes
   FROM sams_usecase
   WHERE sams_usecasenumber = '<AUC-xxxxx>' AND sams_submitteremail = '<email>'
   ```
   Its systems:
   ```sql
   SELECT sams_name, sams_systemtype, sams_access FROM sams_usecasesystem WHERE sams_usecaseid = '<guid>'
   ```
   Always keep the `sams_submitteremail` filter. If no row comes back, say you can't find that ID among their submissions and offer to list them. Don't say whether it belongs to someone else. Never update a row this query didn't return.
   Escape single quotes in values by doubling them (`'` → `''`).

2. **Check the status.** Continue only when `sams_status` is `726410001` (Submitted) or `726410003` (Needs info).
   - For any other status (Draft, In review, Approved, In build, Live, Declined), don't write anything. Explain politely, for example: "**AUC-00042** is now **In review**, so the review team owns it and I can't change it here. Please add the new information by replying to your reviewer, or ask the Platform team."
   - For Needs info, show `sams_infoneeded` so the user can answer the reviewers' questions in the update.

3. **Work out the change.** Map each change to a row in **What can change**.
   - **Choice:** pick the option in `choice-values.md` that matches the user's words. If it's unclear, offer the options. Use labels with the user and integers in the update.
   - **Multi-select choice** (`sams_datasources`, `sams_capabilities`): send the full new set as a comma-separated string of integers with no spaces, e.g. `"726410001,726410003"`. To add an option, keep the current ones.
   - **Hours saved per month:** a whole number. If the user gives a count (for example "about 600 emails at 10 minutes each"), work out the hours yourself and confirm it in one line ("That's about 100 hours a month – sound right?"). For a band answer, use its midpoint: Under 10 → 5, 10–50 → 30, 50–200 → 120, More than 200 → 250. Round it; never send a decimal.
   - **Text:** lightly clean up the user's words. To add information, append it to the current text instead of replacing it, unless the user asks to replace it. Shorten to fit the max length.
   - **Other benefits:** keep the current statements unless the user asks to replace them, and send the whole array, e.g. `"[\"Fewer keying errors in invoice posting\",\"Suppliers paid on time\"]"`.
   - **Target systems:** only add systems that aren't there yet (same name). If the user wants to remove or correct an existing system, don't change it. Note it in the change summary so Platform can act on it.

4. **Confirm before saving.** Show a short before → after summary using labels, not integers, and ask the user to confirm. For example:
   "Here's what I'll change on **AUC-00042 – Invoice exception handling assistant**:
   - Hours saved a month: 30 → 100
   - Number of users: Fewer than 50 → 50 to 500
   - Add system: ServiceNow
   - For the Platform team: please remove SAP
   Shall I save this?"
   For long text, show the new sentence or a short excerpt. Only continue after the user says yes. If they change something, update the summary and ask again.

5. **Send the change request.**
   - Re-run the step 1 query. If the status is no longer Submitted or Needs info, stop as in step 2.
   - Add new systems first, with `create_record` on table `sams_usecasesystem`, exactly as in step 5 of **Submit agentic use case**:
     ```json
     {
       "sams_name": "ServiceNow",
       "sams_systemtype": 726410003,
       "sams_access": 726410002,
       "sams_connectoravailable": 726410000,
       "sams_usecaseid": { "recordId": "<use case guid>", "relatedTable": "sams_usecase" }
     }
     ```
     When unsure, use `Other` (726410007) as the system type, and `Not sure` for access (726410003) and known connector (726410002).
   - Then call `create_record` on table `sams_inforequest` with exactly these columns:
     ```json
     {
       "sams_name": "AUC-00042 / requester update",
       "sams_subject": "Requester update",
       "sams_team": 726410000,
       "sams_recipient": "jane.doe@contoso.com",
       "sams_questions": "Requester-initiated update",
       "sams_requeststatus": 726410000,
       "sams_response": "<the change object below, as a JSON string>",
       "sams_usecaseid": { "recordId": "<use case guid>", "relatedTable": "sams_usecase" }
     }
     ```
     - `sams_subject` is always exactly `Requester update`. The server flow looks for it, so never change it.
     - `sams_team` is always `726410000` (Platform), `sams_questions` is always `Requester-initiated update`, and `sams_requeststatus` is always `726410000` (Awaiting response). The flow sets it to Answered when it applies the change.
     - `sams_recipient` is the submitter email used in step 1.
   - `sams_response` is this change object, serialized as one JSON **string**:
     ```json
     {
       "changes": {
         "sams_hourssavedpermonth": 100,
         "sams_usersband": 726410001,
         "sams_datasources": "726410001,726410003",
         "sams_intakeoutcomes": "[\"Fewer keying errors in invoice posting\",\"Suppliers paid on time\"]"
       },
       "summary": "Hours saved a month: 30 → 100; Number of users: Fewer than 50 → 50 to 500; Data sources: Documents and SharePoint → Documents and SharePoint, Business systems; Other benefits updated; Added system: ServiceNow; Please remove system: SAP"
     }
     ```
     - `changes` holds **only** the changed columns, keyed by their names in **What can change**. Use the formats from step 3: integers for choices, a comma-separated string of integers with no spaces for multi-selects, a JSON array string for `sams_intakeoutcomes`, and a whole number for hours. Text is the full new text.
     - `summary` is the one-line before → after summary from step 4: `Label: old → new` for short values, `Label updated` for long text, separated by `; `. Include added systems and any requested system removals or corrections.
     - When only systems change, send `"changes": {}` with the summary, so Platform still sees it.
     - The whole string must fit in 4000 characters. If it doesn't, shorten the summary first, then ask the user to shorten the longest text.
   - The tool returns `Created record with ID <guid>`. Keep that GUID. Send one request per confirmed update, and never re-send it.

6. **Tell the user.** Say the update to the use case was sent and will appear on the case within about a minute, that the review team sees it in the case Activity, and that a reviewer may follow up with them.
   Optionally, after a short wait, check it once:
   ```sql
   SELECT sams_requeststatus, sams_processingmessage FROM sams_inforequest WHERE sams_inforequestid = '<request guid>'
   ```
   - `726410001` (Answered): the change is applied. Say so.
   - `726410002` (Withdrawn): the change was rejected. Explain `sams_processingmessage` in plain language and suggest replying to their reviewer.
   - `726410000` (Awaiting response): still processing. Keep the "within about a minute" message and don't check again.

## Output
- Success: the use case ID, the changes sent and the number of systems added (with the request status, if you checked). Keep the change request GUID for troubleshooting; show it only if the user asks for a reference.
- Not allowed: a polite explanation and the suggested next step. Nothing is written.
- Failure: a plain-language message to the user, plus the technical error kept for troubleshooting.

## Troubleshooting

| Error | Cause | Recovery |
|---|---|---|
| Missing prvCreatesams_InfoRequest or prvAppendsams_InfoRequest privilege | The user's role isn't updated for change requests yet | Say the change wasn't sent, and suggest replying to their reviewer with the information. Don't retry. |
| A new system failed | Transient error or bad system value | Retry once with safe defaults (Other / Not sure). If it still fails, add "Please add system: <name>" to the summary. |
| Invalid option value / "value … is not valid" | Wrong choice integer | Re-check `choice-values.md`, correct the value, retry once. |
| The request comes back Withdrawn | The server flow rejected the change | Explain `sams_processingmessage` in plain language. Don't re-send the same change. |
| String too long | Text exceeds the column max | Shorten and retry. |
| No rows but the user insists | Submitted under a different email | Don't search with an email the user types. Suggest they ask their reviewer or the Platform team to make the change. |

## Example

User: "Can you update AUC-00042? It's more like 600 invoices a month at 10 minutes each, and we also use ServiceNow."
→ `read_query` (own case, status Submitted, 30 hours) → "That's about 100 hours a month – sound right?" → yes → before → after summary → yes → re-check → `create_record` sams_usecasesystem ServiceNow → `create_record` sams_inforequest with `changes` `{"sams_hourssavedpermonth": 100}` → reply:
"Done. Your update to **AUC-00042** (about 100 hours saved a month, ServiceNow added as a system) was sent and will appear on the case within about a minute. The review team sees it in the case activity, and a reviewer may follow up with you."

# Agentic Use Case Intake — column and choice reference

Generated from `scripts/schema_def.py`. Do not edit by hand.

## sams_usecase (Agentic Use Case)

| Logical name | Display name | Type | Notes |
|---|---|---|---|
| `sams_name` | Title | text (max 200) | **required** |
| `sams_usecasenumber` | Use Case ID | auto-number (read-only, do not set) |  |
| `sams_submitteremail` | Submitter Email | email (max 320) | **required** |
| `sams_problemstatement` | Problem Statement | text (max 4000) |  |
| `sams_desiredoutcome` | Desired Outcome | text (max 4000) |  |
| `sams_currentprocess` | Current Process | text (max 4000) |  |
| `sams_examplerequest` | Example Request or Trigger | text (max 2000) |  |
| `sams_hourssavedpermonth` | Hours Saved per Month | whole number 0–1000000 |  |
| `sams_audience` | Audience | choice `sams_audience` |  |
| `sams_usersband` | Number of Users | choice `sams_usersband` |  |
| `sams_usagefrequency` | Usage Frequency | choice `sams_usagefrequency` |  |
| `sams_datasources` | Data Sources | multi-select choice `sams_datasources` |  |
| `sams_capabilities` | What It Must Do | multi-select choice `sams_capabilities` |  |
| `sams_predictability` | Process Predictability | choice `sams_predictability` |  |
| `sams_documentheavy` | Document Heavy | yes/no (true/false) |  |
| `sams_usagechannel` | Where Users Will Use It | choice `sams_usagechannel` |  |
| `sams_copilotlicence` | Users Have M365 Copilot | choice `sams_copilotlicence` |  |
| `sams_sensitivity` | Data Sensitivity | choice `sams_sensitivity` |  |
| `sams_urgency` | Urgency | choice `sams_urgency` |  |
| `sams_recommendedtool` | Recommended Tool | choice `sams_agentictool` |  |
| `sams_alternativetool` | Alternative Tool | choice `sams_agentictool` |  |
| `sams_rationale` | Rationale | text (max 10000) |  |
| `sams_creditband` | Credit Band | choice `sams_creditband` |  |
| `sams_estimatedmonthlycredits` | Estimated Monthly Credits | whole number 0–2000000000 |  |
| `sams_creditdrivers` | Credit Drivers | text (max 4000) |  |
| `sams_complexity` | Complexity | choice `sams_level` |  |
| `sams_confidence` | Confidence | choice `sams_level` |  |
| `sams_assumptions` | Assumptions and Open Questions | text (max 4000) |  |
| `sams_valuescore` | Value Score | whole number 1–5 |  |
| `sams_feasibilityscore` | Feasibility Score | whole number 1–5 |  |
| `sams_priorityscore` | Priority Score | whole number 1–25 |  |
| `sams_rubricversion` | Rubric Version | text (max 20) |  |
| `sams_status` | Status | choice `sams_usecasestatus` |  |
| `sams_reviewedby` | Reviewed By | email (max 320) |  |
| `sams_finaltool` | Final Tool | choice `sams_agentictool` |  |
| `sams_reviewernotes` | Reviewer Notes | text (max 4000) |  |
| `sams_infoneeded` | Information Needed | text (max 2000) |  |
| `sams_decisiondate` | Decision Date | date only (YYYY-MM-DD) |  |
| `sams_conversationsummary` | Conversation Summary | text (max 10000) |  |
| `sams_conversationid` | Conversation ID | text (max 200) |  |

## sams_usecasesystem (Target System)

| Logical name | Display name | Type | Notes |
|---|---|---|---|
| `sams_name` | System Name | text (max 200) | **required** |
| `sams_systemtype` | System Type | choice `sams_systemtype` |  |
| `sams_access` | Access | choice `sams_systemaccess` |  |
| `sams_connectoravailable` | Known Connector | choice `sams_yesnounknown` |  |
| `sams_usecaseid` | Use Case | lookup to sams_usecase | **required** |

## Choice values

### sams_audience (Audience)

`726410000` = Internal (employees) · `726410001` = External (customers, partners, public) · `726410002` = Both

### sams_usersband (Number of Users)

`726410000` = Fewer than 50 · `726410001` = 50 to 500 · `726410002` = 500 to 5,000 · `726410003` = More than 5,000 · `726410004` = Not sure

### sams_usagefrequency (Usage Frequency)

`726410000` = Occasionally · `726410001` = Weekly · `726410002` = Daily · `726410003` = Many times a day · `726410004` = Not sure

### sams_datasources (Data Sources)

`726410000` = Public web · `726410001` = Documents and SharePoint · `726410002` = Email, Teams and calendar · `726410003` = Business systems (CRM, ERP, ticketing...) · `726410004` = None or not sure

### sams_capabilities (Agent Capabilities)

`726410000` = Answer questions · `726410001` = Draft or summarize content · `726410002` = Take actions in systems · `726410003` = Run on its own when something happens · `726410004` = Work through multi-step tasks with judgment

### sams_predictability (Process Predictability)

`726410000` = Same steps every time · `726410001` = Mostly the same, some exceptions · `726410002` = Varies a lot case by case · `726410003` = Not sure

### sams_usagechannel (Usage Channel)

`726410000` = Microsoft Teams · `726410001` = Microsoft 365 Copilot · `726410002` = Public website · `726410003` = Our own app or portal · `726410004` = Not sure

### sams_copilotlicence (M365 Copilot Licence)

`726410000` = Yes, all users · `726410001` = Some users · `726410002` = No · `726410003` = Not sure

### sams_sensitivity (Data Sensitivity)

`726410000` = No sensitive data · `726410001` = Personal information · `726410002` = Financial information · `726410003` = Regulated or confidential · `726410004` = Not sure

### sams_urgency (Urgency)

`726410000` = Exploring the idea · `726410001` = Within 6 months · `726410002` = Within 3 months · `726410003` = As soon as possible

### sams_agentictool (Agentic Tool)

`726410000` = Microsoft 365 Copilot · `726410001` = Copilot Cowork · `726410002` = Agent Builder (declarative agent) · `726410003` = Copilot Studio - Standard harness · `726410004` = Copilot Studio - Microsoft Copilot harness · `726410005` = Microsoft Foundry · `726410006` = No agent needed - Power Automate / workflow

### sams_creditband (Credit Band)

`726410000` = Included (about 0) · `726410001` = Low · `726410002` = Medium · `726410003` = High

### sams_level (Level)

`726410000` = Low · `726410001` = Medium · `726410002` = High

### sams_usecasestatus (Use Case Status)

`726410000` = Draft · `726410001` = Submitted · `726410002` = In review · `726410003` = Needs info · `726410004` = Approved · `726410005` = In build · `726410006` = Live · `726410007` = Declined

### sams_systemtype (System Type)

`726410000` = Microsoft 365 app · `726410001` = Dataverse or Dynamics 365 · `726410002` = SAP · `726410003` = ServiceNow · `726410004` = Salesforce · `726410005` = Custom API or database · `726410006` = Website or portal · `726410007` = Other

### sams_systemaccess (System Access)

`726410000` = Read · `726410001` = Write · `726410002` = Read and write · `726410003` = Not sure

### sams_yesnounknown (Yes No Unknown)

`726410000` = Yes · `726410001` = No · `726410002` = Not sure
