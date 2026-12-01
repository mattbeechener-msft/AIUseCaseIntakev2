# Deployment guide

> [!IMPORTANT]
> This is a community sample. It is not a Microsoft product, and it is not supported or maintained by
> Microsoft. See the notice in the [README](../README.md).

This guide adds detail to the README's *Getting started*. It covers a clean install, what to expect,
upgrading an existing environment from source, and troubleshooting.

## Clean install

### Before you start

| Check | Where |
| --- | --- |
| You're a System Administrator in the target environment | Power Platform admin center › Manage › Environments › your environment › Users |
| **Power Apps code apps** are on | Power Platform admin center › your environment › Settings › Product › Features › *Power Apps code apps* |
| Copilot Studio can use the **Microsoft Copilot harness**, and you have Copilot Credits | Power Platform admin center › Billing and Copilot Studio settings |
| Your data policies allow Dataverse, Office 365 Users, Office 365 Outlook and Microsoft Teams together | Power Platform admin center › Security › Data and privacy › Data policies |

### Import

Use the managed package for test and production, and the unmanaged package only in a development
environment you'll customize.

- **Import wizard** (recommended): make.powerapps.com › Solutions › Import solution ›
  `AgenticUseCaseIntakeV2_managed.zip`. The wizard asks for a connection for each connection reference.
- **Command line**: `.\scripts\deploy.ps1 -EnvironmentUrl https://<env>.crm.dynamics.com [-SettingsFile
  .\packages\deploymentSettings.json]`.

A clean import takes about 10 to 15 minutes. One warning is expected when the connections aren't set
yet: *Use Case Studio - Notification Dispatcher* can't start until the Outlook and Teams connection
references have connections.

### Connection references

| Logical name | Connector | Used by |
| --- | --- | --- |
| `sams_AgenticUseCaseIntake.cr.shared_commondataserviceforapps.…` | Microsoft Dataverse | The agent's **Dataverse MCP Server** tool |
| `sams_agenticusecaseintake.cr.shared_office365users.profile` | Office 365 Users | The agent's **Get my profile (V2)** tool |
| `sams_dataversegovernancev2` | Microsoft Dataverse | The review, setup and coordination flows |
| `sams_outlookworkspacesv2` | Office 365 Outlook | Decision emails and email alerts |
| `sams_teamsworkspacesv2` | Microsoft Teams | Teams alerts to the review teams |

The agent's tools run as the person chatting, so each user signs in to them on first use. In
production, use a service account for the flow connections, so emails and alerts don't depend on one
person's account.

### After importing

Follow steps 3 to 11 of *Getting started* in the [README](../README.md). The First-run Setup flow does the heavy lifting.
It creates the five owner teams, binds their security roles and column security profiles, assigns the
review teams in Configuration, and adds default rates and a starter catalog of 55 common connectors. In
that catalog, Office 365 Outlook is *Approved - No Review Required*, Microsoft Dataverse is *Approved -
Review Required*, and the rest are *Not Approved* until Security decides. Setup only creates what is
missing, so it's safe to run again.

**Test mode** is on after setup: every email and Teams alert goes to the person who ran setup. Switch it
off in **Configuration** when you're ready for requesters to receive decisions.

## What each flow does

| Flow | Runs when | Purpose |
| --- | --- | --- |
| Guided Intake Enrollment | A use case is submitted | Starts the review stages and records the agent's forecast in the case history |
| Guided Assessment Coordinator | A case or one of its reviews changes | Opens and closes stages, keeps ROI and status up to date, and alerts the next team |
| Validate Guided Review | A team completes its review | Checks the checklist is complete before the stage closes |
| Validate Connector Plan | Solutioning adds, removes or changes a connector | Checks each connector against the catalog and its policy |
| Apply Connector Case Decision | Security decides a connector for one case | Records the decision and reopens what depends on it |
| Connector Policy Changes | Security changes a catalog policy | Re-checks the open cases that use the connector |
| Delivery Status Changes | A case moves to In build or Live | Validates the change and records it |
| Requester Updates | The agent files a change for a submitter | Checks the change and applies the fields a submitter may change |
| Platform Input Changes, Target System Changes, Financial Proposal Changes, Finance Default Changes | Case details, target systems, a financial proposal or the finance defaults change | Update the forecast and reopen the reviews the change affects |
| Review Reminders, Actuals Reminders | On a schedule | Remind teams about waiting reviews, and Finance once when a case's post-go-live review is due |
| Notification Dispatcher | A notification is queued | Sends emails and Teams alerts, honouring test mode |
| First-run Setup | Organization settings are created | Creates the owner teams and the default data |
| Assessment Coordinator, Validate Domain Review, New Assessment Enrollment, Security Review v2 flows | Reviews started under the earlier process | Kept so that upgraded environments can finish those reviews. *New Assessment Enrollment* is off |

## Upgrading an existing environment

Import the newer managed package over the old one (*Upgrade*). Your configuration, teams, catalog and
cases are kept. Version 1 isn't needed for a clean install or an upgrade: the v2 solution carries
everything it uses.

After upgrading from a build earlier than 2.5.0, run the data migration once so existing cases show the
hours Finance uses in the business case. It's a dry run unless you add `--apply`, and it reports every row
it would change:

```powershell
python .\scripts\migrate_v24.py --environment https://<env>.crm.dynamics.com --tenant <tenant-id> `
  --expected-org-id <organization-id> --report .\evidence\migrate.json --steps summary
```

Monthly actuals recorded before 2.5.0 are kept as history. Finance now records one post-go-live review per
case instead (Configuration › Finance defaults sets how many months after go-live it's due). Until that
review is recorded, realized value uses the average of the case's validated months, and the review form
starts from that average.

To apply changes you've made to the source instead:

```powershell
# Tables and columns (dry run unless you add --apply). Works with or without version 1 in the environment.
python .\scripts\deploy_v2_schema.py --environment https://<env>.crm.dynamics.com --tenant <tenant-id> `
  --expected-org-id <organization-id>
# Roles and column security (dry run unless you add --apply; backs up any column it changes)
python .\scripts\configure_guided_security.py --environment https://<env>.crm.dynamics.com --tenant <tenant-id> `
  --expected-org-id <organization-id> --output .\evidence
# Flows: pick the kinds you changed. The script backs up each flow before updating it.
python .\scripts\deploy_guided_flows.py update --environment https://<env>.crm.dynamics.com --tenant <tenant-id> `
  --environment-id <environment-id> --expected-org-id <organization-id> --output .\evidence --kinds guided-plan
# The Studio app (see code-app/README.md)
pa app push --solution-id <AgenticUseCaseIntakeV2 solution id>
# The agent
python .\scripts\build_agent.py
python .\scripts\push_agent.py --bot <agent id> --environment https://<env>.crm.dynamics.com
# New packages. Checks every flow, role, agent skill and the app bundle before writing the zips.
python .\scripts\package_v2.py --environment https://<env>.crm.dynamics.com --tenant <tenant-id> `
  --expected-org-id <organization-id> --output .\release
```

The scripts that change an environment check its organization ID first, so a script pointed at the
wrong environment stops before changing anything. They sign in with the Azure CLI (`az login --tenant
<tenant-id>`).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| The import wizard times out loading connections | Reload the page and import again, or import from the command line and set the connections afterwards in the solution's *Connection references* |
| *Agentic Use Case Studio v2* doesn't open | Check that Power Apps code apps are on for the environment, and that the app is shared with the user |
| A user can't open the agent | Share the agent in Copilot Studio (**Share**) with the user or their security group, and check it's published to Teams and Microsoft 365 Copilot |
| Submitters can't update an idea through the agent | Check they have the *Agentic Use Case Submitter* role. It includes Create and Read on *Information Request*, which the update needs |
| Configuration still shows *Review teams* as not done | First-run Setup takes about two minutes. Check the *First-run Setup* flow's run history |
| No emails or Teams alerts | Turn on *Notification Dispatcher* after setting the Outlook and Teams connections. While test mode is on, everything goes to the test recipient |
| A reviewer can see a page but can't edit it | Add them to the right owner team. What they can do follows their team's role and column security profiles |
