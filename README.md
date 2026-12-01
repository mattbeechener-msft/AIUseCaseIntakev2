# Agentic Use Case Intake v2

> [!CAUTION]
> **Disclaimer**
>
> This accelerator is provided **"as is"**, without warranty of any kind. It is a personal sample,
> **not an official Microsoft product**, and is not supported by Microsoft Support.
>
> **Neither Microsoft nor the authors are responsible** for how this tool is used or for any impact it
> has on your environment, including but not limited to:
>
> - **Data**: records created by the intake agent, the apps and the automation, and anything the agent
>   does through the Dataverse MCP server with the signed-in user's permissions
> - **Copilot Credit consumption**: the intake agent runs on the Copilot Studio **Microsoft Copilot
>   harness** (formerly the GitHub Copilot harness), which consumes Copilot Credits
> - **Database capacity**: Dataverse storage used by use cases, reviews, value tracking and history
> - **Recommendations**: tool recommendations, value and ROI estimates and credit bands are **indicative
>   planning estimates, not quotes, business cases, licensing advice or commitments**
>
> Review and test it in a non-production environment before any wider use, and set a credit cap on the
> agent. There is **no guarantee of updates, bug fixes or ongoing maintenance.**

Version 2 of the [Agentic Use Case Intake](https://github.com/salimmtl/agentic-use-case-intake)
accelerator by Salim. Version 1 collects and triages ideas for AI agents. Version 2 keeps that intake and
adds what happens next: **guided reviews by the Solutioning, Security and Finance teams**, a connector
catalog with per-case connector decisions, a business case with ROI, a final decision with an email to
the requester, and **value tracking once the agent is live**.

Anyone can describe an idea for an AI agent to a conversational intake assistant in plain language. The
assistant recommends the Microsoft tool best suited to build it, estimates its value and a Copilot Credit
band, and saves it to Microsoft Dataverse. The review teams then work each case in the **Agentic Use Case
Studio v2** code app until it is approved, approved with conditions, or declined.

![A case in Agentic Use Case Studio v2: the stage bar, the Solutioning checklist and the case details](screenshots/case-solutioning.png)

---

## What it does

1. **Describe**: a submitter, usually not technical, chats with the **Agentic Use Case Intake** agent in
   Teams or Microsoft 365 Copilot. They describe the idea in their own words and answer a few questions
   about the problem, who it helps and how often. Questions stay in business terms, leaving technical
   detail to the Solutioning team, and "Not sure" is always fine.
2. **Assess**: the agent plays back a summary and recommends one of seven options (Microsoft 365
   Copilot, Copilot Cowork, Agent Builder, Copilot Studio on the Standard or Microsoft Copilot harness,
   Microsoft Foundry, or *no agent needed (Power Automate)*). It estimates the value and the Copilot
   Credit band, and lists the systems the agent would connect to.
3. **Submit**: once the user confirms, the agent saves the case through the **Dataverse MCP server** and
   replies with an ID such as `AUC-01042`. The submitter can later ask for its status, or ask the agent to
   update the idea or answer a reviewer's question.
4. **Review**: a case moves through three guided stages, each a short checklist owned by one team:
   - **Solutioning** confirms the scope, the recommended tool and credits, the connectors, and the hours
     saved. It can also change the agent's **value and feasibility scores** (1 to 5, with a reason), which
     set the case's priority and its place on the value × feasibility matrix.
   - **Security** classifies the connectors and data access and records conditions.
   - **Finance** confirms costs and monetary benefits, and approves, declines, edits or adds the
     qualitative benefits. Finance can keep Solutioning's **hours saved per month** or use its own figure,
     with a reason, for the business case and ROI.

   Security and Finance work in parallel once Solutioning has confirmed the plan. Solutioning then
   records the **final decision**, and can adjust the scores again at that point. The requester gets an
   email with the outcome and next steps.
5. **Deliver and track value**: approved cases move to *In build* and *Live*, and Solutioning records the
   go-live month. Finance records the actual project cost and, a set number of months after go-live (3 by
   default), one post-go-live review of a typical month's real figures. The portfolio shows forecast
   against realized value.

```
Submitted → In review → Approved / Approved with conditions → In build → Live
              ↘ Needs information (any team asks the requester)      ↘ Declined
```

Every change is recorded in the case **Activity** history, including Finance's hours adjustments and
manual score changes with their reasons. A team can reopen its own completed review with a reason, and a
decided case shows *Update pending* until the changed reviews are complete.

## A quick tour

Screenshots are from a test environment with sample data.

**All use cases.** Every case you can see, with sorting, filters, column choice and Export to Excel
(the export keeps the filter and order on screen).

![The All use cases list](screenshots/all-use-cases.png)

**Finance review.** Finance confirms the time and cash benefits, keeping Solutioning's hours or using its
own figure with a reason, then approves, declines, edits or adds the qualitative benefits that sit outside
the ROI.

![The Finance review Benefits step with a Finance hours adjustment](screenshots/finance-benefits.png)

**Connector catalog.** Security sets one policy per connector. Solutioning picks from the catalog for
each case, and Security decides case by case where the policy asks for a review.

![The connector catalog](screenshots/connector-catalog.png)

To set the catalog up in bulk, download it to Excel with every Microsoft-published connector, set the
policies, and upload it. Nothing changes until you confirm the summary.

![The summary shown after uploading the catalog workbook](screenshots/catalog-excel-upload.png)

**Insights.** The portfolio at a glance, and Value & ROI with forecast and realized value.

![Insights: portfolio overview](screenshots/insights-portfolio.png)

![Insights: Value & ROI for one department](screenshots/value-roi.png)

**Configuration.** Turn the Security and Finance reviews on or off, assign the owner teams and choose
who gets notified.

![Configuration: review process](screenshots/configuration.png)

## What's in the box

| Piece | Description |
| --- | --- |
| **Dataverse** | Use cases and target systems from v1, plus tables for domain reviews, the connector catalog, connector assessments, business outcomes, finance estimates and cost lines, post-go-live actuals, information requests, notifications, case activity and notes, and configuration |
| **Security model** | Five owner teams with roles and column security profiles (created for you by First-run Setup) and the *Agentic Use Case Submitter* role. See [docs/ROLES-AND-ACCESS.md](docs/ROLES-AND-ACCESS.md) |
| **Copilot Studio agent** | *Agentic Use Case Intake* on the Microsoft Copilot harness with Entra ID sign-in. Five skills (interview, assessment, save, look up, update my idea), a plain-language glossary as knowledge, and two tools: **Dataverse MCP Server** and Office 365 Users **Get my profile (V2)** |
| **Code app** | *Agentic Use Case Studio v2* (React + TypeScript), **included in the solution**: My reviews, All use cases with Export to Excel, the case workspace, Insights (portfolio, Value & ROI, Security), the connector catalog with an Excel round trip, Configuration and First-run Setup |
| **Model-driven app** | *Agentic Use Case Hub*, the back office: forms, views, charts and a dashboard |
| **Cloud flows** | 22 flows: enrolment, the review coordinator and validators, connector plan and policy changes, delivery status, requester updates, reminders, notifications and First-run Setup |
| **Environment variables** | `sams_IntakeAgentUrl`, `sams_ToolGuideUrl`, `sams_CreditsGuideUrl` |
| **Connection references** | Dataverse (agent tool), Dataverse (flows), Office 365 Users, Office 365 Outlook and Microsoft Teams |

## Repository layout

```
packages/           Managed and unmanaged solution zips + deployment settings template
solution/           Unpacked Dataverse solution source (tables, apps, flows, agent, roles)
code-app/           React + TypeScript + Vite source for Agentic Use Case Studio v2
agent/              Copilot Studio agent source (Microsoft Copilot harness YAML)
skills/             Source of the agent's save, look-up and update skills (SKILL.md + resources)
rubric/             Source of truth for the tool-selection, value and credit rubrics, interview and glossary
evals/              Single-turn test set for the Copilot Studio Evaluate tab + end-to-end personas
scripts/            Python scripts that build the flows, agent and schema, deploy.ps1, and their tests
docs/               Deployment guide, and roles and access
screenshots/        Screenshots used in this README
```

## Getting started

### Prerequisites

- A Power Platform environment with Dataverse, and the System Administrator role to import
- **Power Apps code apps** turned on for the environment (Power Platform admin center › your environment
  › Settings › Features)
- **Copilot Studio** with capacity for agents on the **Microsoft Copilot harness** (usage-based Copilot Credits)
- The **Dataverse MCP server** allowed for Copilot Studio (on by default)
- [Power Platform CLI](https://aka.ms/pac/install) if you import from the command line

You don't need version 1. `AgenticUseCaseIntakeV2` is standalone: it carries every table, flow, role, the
agent and the app it uses, including the use case tables it shares with v1. It installs into an
environment with or without v1.

### Import the solution

Grab the zips from the [latest release](../../releases/latest) or [`packages/`](packages). The simplest
way is the import wizard: in [make.powerapps.com](https://make.powerapps.com) › **Solutions** › **Import
solution**, choose `AgenticUseCaseIntakeV2_managed.zip`, and create or pick a connection for each of the
five connection references when asked. A clean import takes about **10 to 15 minutes**.

From the command line:

```powershell
pac auth create --name target --environment https://<your-env>.crm.dynamics.com/
.\scripts\deploy.ps1 -EnvironmentUrl https://<your-env>.crm.dynamics.com
```

To bind the connection references during a command-line import, copy
`packages/deploymentSettings.example.json` to `packages/deploymentSettings.json`, fill in your connection
IDs, and add `-SettingsFile .\packages\deploymentSettings.json`. Use `-Unmanaged` (and the unmanaged zip)
for a development environment.

**The code app and the agent are part of the solution.** There's nothing to build. Their source is here
for reference and customization.

### After importing

1. **Run First-run Setup.** Open *Agentic Use Case Studio v2* › **Configuration** and select **Set up with
   recommended defaults**. In about two minutes it:
   - creates the five owner teams (*Use Case Studio Platform / Security / Finance / Executive /
     Administration Owners*) with their roles and column access,
   - assigns the Solutioning, Security and Finance teams to their stages,
   - adds default rates and a starter connector catalog,
   - turns on **test mode**, so every email and Teams alert goes to you until you switch it off.

   The checklist on the Configuration page shows what's left.
2. **Add people.** In the Power Platform admin center (your environment › Settings › Users + permissions
   › Teams), add reviewers to the owner teams: the *Platform Owners* team is the **Solutioning** team.
   Give everyone who submits ideas the *Agentic Use Case Submitter* role together with *Basic User*.
3. **Connect, publish and share the agent.**
   1. Open **Agentic Use Case Intake** in Copilot Studio.
   2. Check that both tools (*Dataverse MCP Server*, *Get my profile (V2)*) have a connection.
   3. **Publish** it, then add it to **Teams and Microsoft 365 Copilot** under *Channels*.
   4. Select **Share** and add your submitters, a security group, or everyone in your organization.
      People who aren't included can't open the agent from its link.
4. **Link the app to the agent.** Copy the agent's Teams or Microsoft 365 Copilot link and paste it into
   **Configuration › Intake agent link**, so *Submit an idea* opens the agent.
5. **Turn on notifications.** Once the Outlook and Teams connection references have connections, turn on
   the *Use Case Studio - Notification Dispatcher* flow. The other flows are on after import, except
   *New Assessment Enrollment*, an earlier version that stays off on purpose.
6. **Share the apps.** Share *Agentic Use Case Studio v2* and *Agentic Use Case Hub* with submitters and
   reviewers.
7. **Set a credit cap.** In the Power Platform admin center, allocate and cap Copilot Credits for the
   agent. It's listed under the **Microsoft Copilot** harness.
8. **Go live.** When you're happy, turn off test mode in Configuration so emails reach requesters.

More detail, including upgrades and troubleshooting, is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

### Load your connector catalog

Security owns the catalog of connectors and their policy: *Approved - No Review Required*, *Approved -
Review Required*, *Not Approved* or *Always blocked*. To set it up in bulk, open **Connector catalog** ›
**Download Excel**. The workbook lists your catalog together with every Microsoft-published connector, with
a Policy dropdown. Set the policies, save, then **Upload Excel**. You see what will be added, updated and
skipped before anything changes.

## Using it

**As a submitter**
- **Start**: open *Agentic Use Case Intake* in Teams or Microsoft 365 Copilot (or select *Submit an idea*
  in the Studio app) and say *"I have an idea for an agent"*.
- **Confirm**: check the summary and the recommendation, then say *yes* to submit.
- **Follow up**: ask *"What's the status of AUC-01042?"*, *"Change the hours on AUC-01042"*, or answer a
  reviewer's question. The decision arrives by email.

**As a reviewer** (Solutioning, Security or Finance)
- **My reviews** lists the cases waiting for your team. Open one to see its stage bar and your checklist.
- Work through the steps, select **Save & continue**, and complete your review. Ask the requester
  (**Needs information**) from any step.
- Solutioning records the final decision once the reviews are complete, and moves approved cases to *In
  build* and *Live*.

**As an executive**: *Insights* shows the portfolio, the value × feasibility matrix and Value & ROI.
*All use cases* exports the filtered list to Excel.

## Customizing

| To change | Edit | Then |
| --- | --- | --- |
| Tool selection, value or credit rules, interview questions, glossary | `rubric/*.md` | `python scripts/build_agent.py`, then `python scripts/push_agent.py --bot <agent id> --environment <org url>`, which pushes and publishes the agent |
| How use cases are saved, looked up or updated | `skills/*/SKILL.md` | as for the rubrics |
| Review checklists, routing and automation | `scripts/build_guided_flows.py`, `build_domain_flows.py` | `python scripts/deploy_guided_flows.py update ...` (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)) |
| The Studio app | `code-app/src` | see [`code-app/README.md`](code-app/README.md) |
| Review modes, teams, notifications, email text, finance defaults | Studio app › **Configuration** | nothing to deploy |

## Testing

- **Unit tests**: `python -m unittest discover -s scripts -p "test_*.py"` and, in `code-app/`, `npm test`.
  GitHub Actions runs both, plus lint and type checks, on every push.
- **Evaluate tab**: import [`evals/intake-agent-single-turn.csv`](evals/intake-agent-single-turn.csv) in
  Copilot Studio → agent → **Evaluate** → *New evaluation* → *Single response*.
- **End to end**: run the personas in [`evals/intake-agent-personas.md`](evals/intake-agent-personas.md),
  then review each case as each team. Include runs as a **Submitter-only** user and as members of each
  owner team, because System Administrators bypass roles and column security.

## Notes and limitations

- **This harness charges for every turn.** Agents on the Microsoft Copilot harness consume Copilot Credits
  for build, test, evaluation and every conversation. Cap the agent.
- **Security relies on Dataverse.** The agent calls Dataverse **as the signed-in user** through an
  allowed list of MCP tools, so the *Submitter* role is the real boundary: submitters create and read
  their own ideas, and request changes that a flow checks and applies. In the app, teams and column
  security decide what each reviewer sees and edits.
- **Some names still say "Platform".** The app calls the first stage *Solutioning*, but the Dataverse
  team (*Use Case Studio Platform Owners*), role and some flow names keep the original "Platform" name so
  upgrades don't break.
- **Connector catalog decisions don't change your DLP policies.** The catalog records your organization's
  decisions for the review process only.
- **Amounts use one reporting currency**, set in Configuration and defaulting to the environment's base
  currency.
- **Recommendations, value and ROI are indicative.** Teams confirm them during review, and the case
  history records who changed what.

## License

[MIT](LICENSE). Provided as is: see the [disclaimer](#agentic-use-case-intake-v2) at the top of this page.
Version 1 is © the Agentic Use Case Intake contributors, also under the MIT license.
