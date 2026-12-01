---
name: save-agentic-use-case
description: Saves a confirmed and assessed agentic use case to Dataverse: one use case row plus one target-system row per system, with exact choice values, then returns the AUC number.
---
<!-- bic:source=blank -->
The column and choice reference below (choice-values) is part of this skill; do not call `describe` to find it. Always save the hours saved per month (`sams_hourssavedpermonth`, whole number) and urgency (`sams_urgency`) when the user gave them, and always create the target-system rows.

# Submit agentic use case

Saves a confirmed agentic use case to Dataverse with the Dataverse MCP server.

**Required tools:** Dataverse MCP server `create_record` and `read_query`. Do not use any other write tool. Never call `update_record`, `delete_record`, `create_table`, `update_table` or `delete_table` from this skill. To change an idea after it's submitted, use the **Update my agentic use case** skill (`update-my-agentic-use-case`) instead.

**Resource:** `choice-values.md` lists every column's logical name, its type, and every choice's integer value. Always take choice values from it. Never guess them.

## Inputs

| Input | Required | Notes |
|---|---|---|
| Title | yes | Short business title written by you, max 200 characters, e.g. "Invoice exception handling assistant" |
| Submitter email | yes | From the user's session or asked from the user. Must look like an email address. |
| Department | expected | `sams_department` (text, max 200). The `department` value from **Get my profile (V2)**; ask the user if it's empty. Reviewers see it in every alert. |
| Problem statement | yes | The user's own words, lightly cleaned up |
| Desired outcome | yes | |
| Profile answers | recommended | Audience, number of users, frequency, data sources, capabilities, predictability, document heavy, usage channel, M365 Copilot licence, sensitivity, urgency. Use the "Not sure" option when the user doesn't know. |
| Hours saved per month | expected | Whole number from the interview (`sams_hourssavedpermonth`). Omit it only when the user said "Not sure", and say so in the assumptions. |
| Urgency | expected | `sams_urgency` choice. The review team uses it to prioritise. |
| Other benefits | expected | `sams_intakeoutcomes`: a JSON array **string** of 1–5 short statements (each 200 characters or fewer), for example `"[\"Fewer keying errors in invoice posting\",\"Suppliers paid on time\"]"`. The value must start with `[`. Never write a sentence or a semicolon list here, and don't repeat the hours saved (they have their own column). Omit it if the user named none. |
| Assessment | yes | Recommended tool, alternative tool, rationale, credit band, estimated monthly credits, credit drivers, complexity, confidence, assumptions, value score, feasibility score |
| Target systems | optional | A list of {name, system type, access, known connector} |
| Conversation summary | yes | 5–10 lines summarizing the interview |
| Conversation ID | optional | The conversation identifier, if available |

## Steps

1. **Validate before writing.**
   - Title, submitter email, problem statement, recommended tool and credit band are present.
   - Each choice value exists in `choice-values.md` for that column's choice set.
   - Value and feasibility scores are whole numbers from 1 to 5. Priority score = value × feasibility.
   - Hours saved per month is a whole number (round it). Never send a decimal.
   - Estimated monthly credits is a whole number ≥ 0 (use 0 when the band is Included).
   - Text fits the max lengths. Shorten it if needed, never fail on length.
   - If anything required is missing, ask the user for it. Don't invent values.

2. **Guard against duplicates.** Run `read_query`:
   ```sql
   SELECT sams_usecaseid, sams_usecasenumber FROM sams_usecase
   WHERE sams_submitteremail = '<email>' AND sams_name = '<title>'
   ```
   If a conversation ID is available, also check `sams_conversationid = '<conversation id>'`. If a row already exists, **do not create another one**. Reuse its ID and continue at step 5 (systems) only for systems that don't exist yet.
   Escape single quotes in values by doubling them (`'` → `''`).

3. **Create the use case** with `create_record` on table `sams_usecase`. Example `item`:
   ```json
   {
     "sams_name": "Invoice exception handling assistant",
     "sams_submitteremail": "jane.doe@contoso.com",
     "sams_department": "Finance – Accounts Payable",
     "sams_problemstatement": "...",
     "sams_desiredoutcome": "...",
     "sams_currentprocess": "...",
     "sams_examplerequest": "...",
     "sams_hourssavedpermonth": 40,
     "sams_audience": 726410000,
     "sams_usersband": 726410000,
     "sams_usagefrequency": 726410002,
     "sams_datasources": "726410001,726410003",
     "sams_capabilities": "726410002,726410004",
     "sams_predictability": 726410002,
     "sams_documentheavy": true,
     "sams_usagechannel": 726410000,
     "sams_copilotlicence": 726410002,
     "sams_sensitivity": 726410002,
     "sams_urgency": 726410002,
     "sams_intakeoutcomes": "[\"Fewer keying errors in invoice posting\",\"Suppliers paid on time\"]",
     "sams_recommendedtool": 726410004,
     "sams_alternativetool": 726410003,
     "sams_rationale": "- ...\n- ...",
     "sams_creditband": 726410002,
     "sams_estimatedmonthlycredits": 75000,
     "sams_creditdrivers": "- 25 users × 20 runs × 150 credits ≈ 75,000/month\n- ...",
     "sams_complexity": 726410002,
     "sams_confidence": 726410001,
     "sams_assumptions": "- ...",
     "sams_valuescore": 4,
     "sams_feasibilityscore": 3,
     "sams_priorityscore": 12,
     "sams_rubricversion": "2026.11-v1",
     "sams_status": 726410001,
     "sams_conversationsummary": "...",
     "sams_conversationid": "..."
   }
   ```
   Formatting rules:
   - **Single choice** is an integer.
   - **Multi-select choice** (`sams_datasources`, `sams_capabilities`) is a comma-separated string of integers with no spaces.
   - **Yes/no** is `true` or `false`.
   - **Status** is always `726410001` (Submitted).
   - Omit optional columns you have no value for. Never send `sams_usecasenumber`, because Dataverse generates it.
   - Rationale, credit drivers and assumptions are markdown bullets separated by `\n`.

   The tool returns `Created record with ID <guid>`. Keep that GUID.

4. **Read back the use case ID** with `read_query`:
   ```sql
   SELECT sams_usecasenumber, sams_status FROM sams_usecase WHERE sams_usecaseid = '<guid>'
   ```

5. **Create target systems.** For each system, call `create_record` on table `sams_usecasesystem`:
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
   You can create all systems in **one** `create_record` call by passing them as an `items` array (max 25). Check the per-record results for failures.

6. **Confirm to the user.** Give the use case ID (for example **AUC-00042**), the title, the recommended tool and credit band, and say it's now **Submitted** for review by the CoE team. Mention they can ask "What's the status of AUC-00042?" at any time.

## Output
- Success: the use case ID, the GUID, and the number of systems saved.
- Failure: a plain-language message to the user, plus the technical error kept for troubleshooting.

## Troubleshooting

| Error | Cause | Recovery |
|---|---|---|
| "Principal user … is missing prvCreatesams_UseCase privilege" | The user doesn't have the **Agentic Use Case Submitter** role | Tell the user politely that they need access and should contact their Power Platform admin. Don't retry. |
| Invalid option value / "value … is not valid" | Wrong choice integer | Re-check `choice-values.md`, correct the value, retry once. |
| Use case created but a system failed | Transient error or bad system value | Retry that system once with safe defaults (Other / Not sure). Never re-create the use case. If it still fails, submit anyway and add the missing system names to the confirmation message. |
| Read-back returns nothing | Replication delay | Wait briefly and retry the `read_query` once. If still empty, confirm using the GUID and say the ID will appear shortly. |
| String too long | Text exceeds the column max | Shorten and retry. |

## Example

User confirms: "Yes, that's right, please submit."
→ Validate → duplicate check (none) → `create_record` sams_usecase → GUID `8f8a…` → `read_query` gives `AUC-00042` → `create_record` ×2 for SAP and ServiceNow → reply:
"Your idea **AUC-00042 – Invoice exception handling assistant** is submitted. Recommended: Copilot Studio (Microsoft Copilot harness), credit band Medium. The CoE team will review it; ask me for its status any time."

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
