# Technical overview

This page is for the people who install, customize or maintain Agentic Use Case Intake v2. The
[README](../README.md) describes the solution for business readers, and the
[deployment guide](DEPLOYMENT.md) covers installation, upgrades and troubleshooting.

> [!IMPORTANT]
> This is a community sample. It is not a Microsoft product, and it is not supported or maintained by
> Microsoft. See the notice in the [README](../README.md).

## What the solution contains

Everything ships in one Dataverse solution, `AgenticUseCaseIntakeV2` (version 2.5.0.0). It doesn't
need version 1: it carries every table, flow, role, the agent and the app it uses, including the use
case tables it shares with v1, and installs into an environment with or without v1.

| Piece | Description |
| --- | --- |
| **Dataverse** | Use cases and target systems from v1, plus tables for domain reviews, the connector catalog, connector assessments, business outcomes, finance estimates and cost lines, post-go-live actuals, information requests, notifications, case activity and notes, and configuration |
| **Security model** | Five owner teams with roles and column security profiles (created by First-run Setup) and the *Agentic Use Case Submitter* role. See [Roles and access](ROLES-AND-ACCESS.md) |
| **Copilot Studio agent** | *Agentic Use Case Intake* on the Microsoft Copilot harness with Entra ID sign-in. Five skills (interview, assessment, save, look up, update my idea), a plain-language glossary as knowledge, and two tools: **Dataverse MCP Server** and Office 365 Users **Get my profile (V2)** |
| **Code app** | *Agentic Use Case Studio v2* (React and TypeScript), included in the solution: My reviews, All use cases with Export to Excel, the case workspace, Insights (portfolio, Value & ROI, Security), the connector catalog with an Excel round trip, Configuration and First-run Setup |
| **Model-driven app** | *Agentic Use Case Hub*, the back office: forms, views, charts and a dashboard |
| **Cloud flows** | 22 flows: enrolment, the review coordinator and validators, connector plan and policy changes, delivery status, requester updates, reminders, notifications and First-run Setup. See [the deployment guide](DEPLOYMENT.md#what-each-flow-does) |
| **Environment variables** | `sams_IntakeAgentUrl`, `sams_ToolGuideUrl`, `sams_CreditsGuideUrl` |
| **Connection references** | Dataverse (agent tool), Dataverse (flows), Office 365 Users, Office 365 Outlook and Microsoft Teams |

The code app and the agent are part of the solution, so there's nothing to build to install it. Their
source is in this repository for reference and customization.

## Repository layout

```
packages/           Managed and unmanaged solution zips, and a deployment settings template
solution/           Unpacked Dataverse solution source (tables, apps, flows, agent, roles)
code-app/           React + TypeScript + Vite source for Agentic Use Case Studio v2
agent/              Copilot Studio agent source (Microsoft Copilot harness YAML)
skills/             Source of the agent's save, look-up and update skills (SKILL.md and resources)
rubric/             Source of truth for the tool-selection, value and credit rubrics, interview and glossary
evals/              Single-turn test set for the Copilot Studio Evaluate tab, and end-to-end personas
scripts/            Python scripts that build the flows, agent and schema, deploy.ps1, and their tests
docs/               This overview, the deployment guide, and roles and access
screenshots/        Screenshots used in the README
```

## Command-line installation

```powershell
pac auth create --name target --environment https://<your-env>.crm.dynamics.com/
.\scripts\deploy.ps1 -EnvironmentUrl https://<your-env>.crm.dynamics.com
```

To bind the connection references during the import, copy `packages/deploymentSettings.example.json`
to `packages/deploymentSettings.json`, fill in your connection IDs, and add
`-SettingsFile .\packages\deploymentSettings.json`. Use `-Unmanaged` with the unmanaged zip for a
development environment. Requires the [Power Platform CLI](https://aka.ms/pac/install).

## Customizing

| To change | Edit | Then |
| --- | --- | --- |
| Tool selection, value or credit rules, interview questions, glossary | `rubric/*.md` | `python scripts/build_agent.py`, then `python scripts/push_agent.py --bot <agent id> --environment <org url>`, which pushes and publishes the agent. `push_agent.py` doesn't update the glossary knowledge file; replace it in Copilot Studio, then publish |
| How use cases are saved, looked up or updated | `skills/*/SKILL.md` | as for the rubrics |
| Review checklists, routing and automation | `scripts/build_guided_flows.py`, `build_domain_flows.py` | `python scripts/deploy_guided_flows.py update ...` (see the [deployment guide](DEPLOYMENT.md)) |
| Tables, columns and choices | `scripts/*schema_def.py` | `python scripts/deploy_v2_schema.py ... --apply` |
| The Studio app | `code-app/src` | see [`code-app/README.md`](../code-app/README.md) |
| Review modes, teams, notifications, email text, finance defaults | Studio app › **Configuration** | nothing to deploy |

## Testing

- **Unit tests**: `python -m unittest discover -s scripts -p "test_*.py"` and, in `code-app/`,
  `npm test`. GitHub Actions runs both, plus lint, type checks and a build, on every push.
- **Evaluate tab**: import [`evals/intake-agent-single-turn.csv`](../evals/intake-agent-single-turn.csv)
  in Copilot Studio › agent › **Evaluate** › *New evaluation* › *Single response*.
- **End to end**: run the personas in [`evals/intake-agent-personas.md`](../evals/intake-agent-personas.md),
  then review each case as each team. Include runs as a **Submitter-only** user and as members of each
  owner team, because System Administrators bypass roles and column security.

## Technical notes

- **The harness charges for every turn.** Agents on the Microsoft Copilot harness consume Copilot
  Credits for build, test, evaluation and every conversation. Cap the agent.
- **Security relies on Dataverse.** The agent calls Dataverse as the signed-in user through an allowed
  list of MCP tools, so the *Submitter* role is the real boundary: submitters create and read their own
  ideas, and request changes that a flow checks and applies. In the app, owner teams and column
  security decide what each reviewer sees and edits.
- **Some names still say "Platform".** The app calls the first stage *Solutioning*, but the Dataverse
  team (*Use Case Studio Platform Owners*), role and some flow names keep the original name so upgrades
  don't break.
- **Connector catalog decisions don't change your data loss prevention (DLP) policies.** The catalog
  records your organization's decisions for the review process only.
- **Amounts use one reporting currency**, set in Configuration and defaulting to the environment's base
  currency.
