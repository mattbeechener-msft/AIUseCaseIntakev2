# Agentic Use Case Intake v2

**Collect ideas for AI agents, review them with the right teams, and track the value they deliver.**

> [!IMPORTANT]
> **This is not a Microsoft product, and it is not supported or maintained by Microsoft.**
>
> Agentic Use Case Intake v2 is a community sample, shared as open source under the
> [MIT License](LICENSE). It is not an official Microsoft product or service. It is not covered by any
> Microsoft support agreement, service level or warranty, and Microsoft does not maintain or update it.
> Please don't contact Microsoft Support about this solution.
>
> It is provided **as is**. If you choose to use it, your organization is responsible for:
>
> - **Testing and review**: try it in a test environment first, and review it against your own security,
>   privacy and compliance requirements before wider use.
> - **Your data**: the records it creates, and the actions the intake assistant takes using the
>   signed-in person's permissions.
> - **Costs**: the intake assistant uses Copilot Credits for every conversation, and the solution uses
>   Dataverse storage. Set a credit limit for the assistant.
> - **Decisions**: tool recommendations, value and return-on-investment (ROI) estimates and credit
>   estimates are planning guides only. They are not quotes, licensing advice or commitments.
>
> There is no commitment to fix issues, release updates or provide new versions.

![A use case in Agentic Use Case Studio v2: the review stages, the Solutioning checklist and the case details](screenshots/case-solutioning.png)

## What it is

Most organizations have more ideas for AI agents than they can build. Ideas arrive in emails, chats
and meetings, and it's hard to tell which are worth pursuing, which are safe, and whether the ones that
were built delivered what was promised.

Agentic Use Case Intake v2 gives that process a single home:

- **Employees** describe an idea in a short conversation with an intake assistant in Microsoft Teams or
  Microsoft 365 Copilot. No forms and no technical knowledge needed.
- **The assistant** suggests which Microsoft tool fits the idea best, estimates the time it could save
  and its likely running cost, and saves it as a use case.
- **Review teams** (Solutioning, Security and Finance) each work through a short, guided checklist in
  one shared app, and the requester receives the outcome by email.
- **Leaders** see the whole portfolio: what's proposed, what's approved, what's live, and the value
  forecast and delivered.

Everything runs in your own Microsoft Power Platform environment. Use cases, reviews and history are
stored in Microsoft Dataverse, the database behind Power Platform, in that environment.

### Version 2 builds on version 1

Version 2 expands on [Agentic Use Case Intake](https://github.com/salimmtl/agentic-use-case-intake)
(version 1). It **includes all of version 1's capabilities**: the conversational intake assistant, the
assessment and recommendation for each idea, and the use case records. It then adds the guided
Solutioning, Security and Finance reviews, the final decision, delivery tracking and value reporting.

Version 2 is a complete, standalone solution. **You don't need to install version 1 first.** It can be
installed in an environment with or without version 1.

## Who it's for

| Who | What they do |
| --- | --- |
| **Requesters** (anyone with an idea) | Describe the idea to the intake assistant, check its summary and submit. Later, ask for the status, update the idea or answer a reviewer's question |
| **Solutioning team** | Confirm the scope, the recommended tool, the systems the agent would use and the expected time saved. Record the final decision and track delivery |
| **Security team** | Decide which connections to other systems (such as SharePoint or SAP) are allowed, for the organization and for each use case |
| **Finance team** | Confirm costs and benefits, approve the business benefits, and record one review of the real figures after go-live |
| **Leaders** | Follow the portfolio, priorities and value in the Insights dashboards, and export lists to Excel |
| **Administrator** | Installs and configures the solution, and adds people to the review teams |

## How it works

1. **Describe the idea.** The requester chats with the intake assistant in their own words. It asks a
   few business questions: the problem, who it helps, how often, and how the work is done today.
   "Not sure" is always an acceptable answer.
2. **Get a recommendation.** The assistant plays back a summary and recommends one of seven options:
   Microsoft 365 Copilot, Copilot Cowork, Agent Builder, Copilot Studio (Standard harness or Microsoft
   Copilot harness), Microsoft Foundry, or no agent at all when a simple automated workflow will do. It
   also estimates the time saved and the expected Copilot Credit usage.
3. **Submit.** When the requester confirms, the idea is saved with a reference such as `AUC-01042`.
4. **Review.** The case moves through short, guided reviews:
   - **Solutioning** checks the problem, the systems involved, the tool and cost forecast, and the
     expected benefit. It can adjust the value and feasibility scores, with a reason, which set the
     case's priority.
   - **Security** and **Finance** then review in parallel. Your organization can switch either review
     off.
   - Any team can **ask the requester a question**. The case pauses until they answer through the
     assistant.
5. **Decide.** Solutioning records the final decision (approved, approved with conditions, or
   declined), and the requester receives an email with the outcome and next steps.
6. **Deliver and measure.** Approved cases move to *In build* and then *Live*. A few months after go-live
   (three by default), Finance records one review of what a typical month looks like in practice, so
   leaders can compare the value forecast with the value delivered.

A case's status moves from **Submitted** to **In review**, and then to **Approved**, **Approved with
conditions** or **Declined**. Approved cases then move to **In build** and **Live**. While a team waits
for an answer from the requester, the case shows **Needs information**.

Every change is recorded in each case's **Activity** history, with who made it and, where a reason is
required, why.

## A quick tour

The screenshots come from a test environment with sample data.

**All use cases.** Every case you have access to, with search, filters, sorting and Export to Excel.

![The All use cases list](screenshots/all-use-cases.png)

**Finance review.** Finance confirms the time and cash benefits. It can keep the Solutioning team's
estimate of hours saved or use its own figure with a reason, and approves, edits or adds the
business benefits that sit outside the financial return.

![The Finance review Benefits step with a Finance hours adjustment](screenshots/finance-benefits.png)

**Connector catalog.** A connector is a link between an agent and another system, such as SharePoint,
Outlook or SAP. The Security team sets one policy for each connector, and decides case by case where
the policy asks for a review.

![The connector catalog](screenshots/connector-catalog.png)

The catalog can be set up in bulk in Excel. Nothing changes until you confirm the summary.

![The summary shown after uploading the catalog workbook](screenshots/catalog-excel-upload.png)

**Insights.** The portfolio at a glance, and Value & ROI comparing forecast with realized value.

![Insights: portfolio overview](screenshots/insights-portfolio.png)

![Insights: Value & ROI for one department](screenshots/value-roi.png)

**Configuration.** Choose which reviews your organization requires, which teams own them, and who is
notified.

![Configuration: review process](screenshots/configuration.png)

## What you need

- **A Microsoft Power Platform environment with Dataverse.** Start with a test environment.
- **An administrator** for that environment, to install and configure the solution. The import takes
  10 to 15 minutes, and First-run Setup then prepares the review teams and defaults in about two
  minutes.
- **Microsoft Copilot Studio**, with Copilot Credits for the intake assistant.
- **Microsoft Teams or Microsoft 365 Copilot**, where requesters chat with the assistant, and
  **Outlook** for decision emails.
- **Licences** for the people who use the apps, in line with your organization's Power Platform
  licensing. Check with whoever manages your Microsoft licences.

You don't need version 1. Version 2 includes its capabilities, so there's no separate prerequisite
install.

## Costs to plan for

- **Copilot Credits.** The intake assistant uses Copilot Credits for every conversation, and also while
  it's being built, tested and evaluated. Set a credit limit for it in the Power Platform admin center.
- **Dataverse storage.** Use cases, reviews and history use database capacity in your environment.
- **The agents you build.** The cost estimates the assistant gives for each idea are rough planning
  bands to help prioritize. They are not quotes.

## Getting started

These steps are for your Power Platform administrator. The
[deployment guide](docs/DEPLOYMENT.md) has the full detail, including command-line installation,
upgrades and troubleshooting.

1. **Download the solution.** Get `AgenticUseCaseIntakeV2_managed.zip` from the
   [latest release](../../releases/latest) (or the [`packages`](packages) folder).
2. **Import it.** In [Power Apps](https://make.powerapps.com) › **Solutions** › **Import solution**,
   choose the file and create or select a connection for each of the five connections it asks for
   (Dataverse twice, Office 365 Users, Office 365 Outlook and Microsoft Teams). Import takes 10 to 15
   minutes.
3. **Run First-run Setup.** Open **Agentic Use Case Studio v2** › **Configuration** › **Set up with
   recommended defaults**. In about two minutes it creates the review teams with the right access, adds
   default rates and a starter connector catalog, and turns on **test mode**, so every email and Teams
   alert goes only to you while you try it out.
4. **Add people.** Add reviewers to their teams. In Power Platform the Solutioning team is called
   *Use Case Studio Platform Owners*. Give everyone who submits ideas the *Agentic Use Case Submitter*
   role, together with *Basic User*. [Roles and access](docs/ROLES-AND-ACCESS.md) explains what each
   team can see and do.
5. **Publish and share the intake assistant.** In Copilot Studio, open *Agentic Use Case Intake*, check
   that its two tools are connected, publish it to Teams and Microsoft 365 Copilot, and share it with
   the people who will submit ideas.
6. **Link the app to the assistant.** Paste the assistant's Teams or Microsoft 365 Copilot link into
   **Configuration › Intake agent link**, so *Submit an idea* in the app opens it.
7. **Turn on notifications.** Turn on the *Use Case Studio - Notification Dispatcher* flow once its
   Outlook and Teams connections are set.
8. **Share the apps** *Agentic Use Case Studio v2* and *Agentic Use Case Hub* with requesters and
   reviewers.
9. **Set a credit limit** for the assistant in the Power Platform admin center.
10. **Try it end to end**, using ordinary accounts as well as your own. Administrators can see
    everything, so they don't show what a requester or a reviewer sees.
11. **Go live.** Turn off test mode in Configuration, so emails reach requesters.

## Good to know

- **Estimates are a starting point.** The assistant's tool recommendation, value and credit estimates
  are confirmed or changed by the review teams, and the case history shows who changed what and why.
- **The connector catalog supports your review process only.** It records your organization's decisions
  about connectors, but it doesn't change the data policies that control which connectors people can
  use in Power Platform.
- **One reporting currency.** Amounts use a single currency, which defaults to your environment's base
  currency.
- **Some technical names differ from the app.** The app calls the first review *Solutioning*, while some
  team, role and flow names in Power Platform still say *Platform*.
- **The assistant acts as the person using it.** It reads and saves use cases with the signed-in
  person's permissions, so requesters see only their own ideas. When they ask for a change, an
  automated check confirms it before it's applied.

## Support and feedback

This solution is **not supported by Microsoft**, and there is no service level or guaranteed response.
You're welcome to report problems or suggest improvements through
[GitHub Issues](../../issues). Responses are on a best-effort basis and may not happen. See
[SUPPORT.md](SUPPORT.md).

For questions about Microsoft products themselves (Power Platform, Copilot Studio, Dataverse), use
your usual Microsoft support channels. They can't help with this sample.

## For technical teams

- [Technical overview](docs/TECHNICAL-OVERVIEW.md): what the solution contains, the repository layout,
  how to customize it and how to test it
- [Deployment guide](docs/DEPLOYMENT.md): installation, upgrades, what each flow does and troubleshooting
- [Roles and access](docs/ROLES-AND-ACCESS.md): the teams, security roles and what each can see and do
- [Studio app](code-app/README.md): building and publishing the app from source

## Acknowledgements

Version 2 builds on [Agentic Use Case Intake](https://github.com/salimmtl/agentic-use-case-intake) by
Salim, which provided the original intake assistant, assessment rubrics and data model.

## Trademarks

This project may contain trademarks or logos for projects, products or services. Authorized use of
Microsoft trademarks or logos is subject to and must follow
[Microsoft's Trademark & Brand Guidelines](https://www.microsoft.com/legal/intellectualproperty/trademarks/usage/general).
Use of Microsoft trademarks or logos in modified versions of this project must not cause confusion or
imply Microsoft sponsorship. Any use of third-party trademarks or logos is subject to those third
parties' policies.

## License

Released under the [MIT License](LICENSE). The software is provided "as is", without warranty of any
kind; see the notice at the top of this page.
