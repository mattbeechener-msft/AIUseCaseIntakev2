# Roles and access

Access follows two things: the **owner team** a reviewer belongs to, and the **Agentic Use Case
Submitter** role for everyone who submits ideas. First-run Setup creates the five owner teams with their
security roles and column security profiles. You only add people to them.

| Owner team (Dataverse name) | Shown in the app as | Security role | Column security profiles |
| --- | --- | --- | --- |
| Use Case Studio Platform Owners | **Solutioning** | Use Case Studio Platform Team | Platform Detail Editor, Platform Connector Plan Editor, Shared Status Reader |
| Use Case Studio Security Owners | **Security** | Use Case Studio Security Team | Connector Policy Editor, Legacy Security Detail Editor, Shared Status Reader |
| Use Case Studio Finance Owners | **Finance** | Use Case Studio Finance Team | Legacy Finance Reader, Shared Status Reader |
| Use Case Studio Executive Owners | **Executive** | Use Case Studio Executive Reader | Legacy Finance Reader, Shared Status Reader |
| Use Case Studio Administration Owners | **Administration** | Use Case Studio Product Admin | All six profiles |

Give submitters the *Agentic Use Case Submitter* role together with *Basic User*. They create and read
their own ideas, and ask for changes through the agent. A flow checks each change before applying it,
so submitters never edit a case directly.

The solution also contains *Agentic Use Case Admin / Reviewer / Security Reviewer* and *v2 Admin / v2
Reviewer*. These are broad roles from earlier versions, kept so upgrades don't silently change anyone's
access. Don't assign them in a new install.

## What each team sees and can change

| Capability | Solutioning | Security | Finance | Executive | Administration |
| --- | --- | --- | --- | --- | --- |
| Submit an idea | Yes | Yes | Yes | Yes | Yes |
| My reviews | Yes | Yes | Yes | No | Yes |
| All use cases, with Export to Excel | Yes | Yes | Yes | Yes | Yes |
| Insights: portfolio and value × feasibility matrix | Yes | Yes | Yes | Yes | Yes |
| Insights: Value & ROI | No | No | Yes | Yes | Yes |
| Insights: Security | No | Yes | No | No | Yes |
| Connector catalog | Propose connectors | Set policies, Excel upload | No | No | Yes |
| Configuration | No | No | Finance defaults only | No | Yes |
| Solutioning steps and the final decision | Yes | No | No | No | Yes |
| Change the value and feasibility scores, with a reason (Solutioning step 4 and the final decision) | Yes | No | No | No | Yes |
| Security steps and connector decisions | No | Yes | No | No | Yes |
| Finance steps, benefits, costs and actuals | No | No | Yes | Read only | Yes |
| Use a Finance hours-saved figure in the business case, with a reason (Solutioning's estimate is kept) | No | No | Yes | No | Yes |
| Finance amounts on the Value pane | ROI % only | ROI % only | Yes | Yes (read) | Yes |
| Move an approved case to In build or Live | Yes | No | No | No | Yes |
| Reopen a completed review, with a reason | Own review and the decision | Own review | Own review | No | Yes |
| Ask the requester (Needs information) | Yes | Yes | Yes | No | Yes |
| Add notes | Yes | Yes | Yes | No | Yes |
| Read the case Activity | Yes | Yes | Yes | Yes | Yes |
| Edit or delete an Activity entry | No | No | No | No | Yes |

**Submitters** update their own idea, or answer a reviewer's question, through the intake agent while
the case is *Submitted* or *Needs information*. Questions and the final decision reach them by email.

## Things to know

- **Dataverse is the boundary, not the app.** The app hides what someone can't do, but the roles and
  column security profiles are what actually protect the data.
- **Test as real users.** System Administrators bypass roles and column security, so an administrator's
  view tells you nothing about a reviewer's. Test with one account per team and a Submitter-only account
  before sharing widely.
- **"View as"** in the case workspace changes which team's work is in focus. It never widens what you can
  do.
- **Activity is append-only.** Flows write most entries. Solutioning's credit forecast and score changes,
  and Finance's hours adjustments, are recorded by the app as the reviewer saves them, so they appear at
  once under that reviewer's name. That's why the Solutioning and Finance roles can create Activity
  entries. No team role can edit or delete one.
- **One team per person is simplest.** Someone in two teams gets both teams' permissions.
