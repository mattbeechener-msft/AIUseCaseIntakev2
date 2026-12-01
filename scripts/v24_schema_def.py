"""2.4 review redesign: additive cost lines, shared notes, information requests and case activity.

See docs/V2.4-REVIEW-REDESIGN-PLAN.md section 3. Nothing here removes or converts an existing column.
"""

B = 726410000
# Value and feasibility scores are 1-5; a score at or above the cut-off counts as high (agreed 2 Nov 2026).
QUADRANT_CUTOFF = 3


def options(*labels):
    return [(B + i, label) for i, label in enumerate(labels)]


def table(schema, display, plural, description, columns):
    return {"schema": schema, "display": display, "plural": plural, "description": description, "ownership": "UserOwned", "columns": columns}


CHOICES = {
    "sams_costlinekind": ("Finance Cost Line Kind", options("Licensing", "Implementation")),
    "sams_inforequeststatus": ("Information Request Status", options("Awaiting response", "Answered", "Withdrawn")),
    "sams_valuequadrant": ("Value Quadrant", options("High ROI", "Strategic", "Tactical", "Low value")),
    "sams_caseeventkind": ("Case Activity Kind", options(
        "Submitted", "Credit forecast", "Stage completed", "Note", "Information requested",
        "Response received", "Finance override", "Connector decision", "Final decision", "Reminder sent",
        "Scores updated", "Post-go-live review",
    )),
}
EVENT_KINDS = ["submitted", "forecast", "stage", "note", "request", "response", "override", "connector", "decision", "reminder", "scores", "actuals"]

# Options renamed after installation; deploy_v2_schema updates the label from schema_def.py in place (the value stays).
# Microsoft renamed the GitHub Copilot harness to the Microsoft Copilot harness (Oct 2026).
RELABELED = [("sams_agentictool", B + 4)]

EXISTING_COLUMNS = {
    "sams_usecase": [
        ("ConnectorSummary", "Connectors (summary)", "string", {"max": 2000}),
        ("ForecastRoiPercent", "Forecast First-year ROI Percent", "decimal", {"min": -1000000, "max": 1000000, "precision": 1}),
        ("OpenInfoRequests", "Open Information Requests", "int", {"max": 1000}),
        ("ValueQuadrant", "Value Quadrant", "choice", {"set": "sams_valuequadrant"}),
        ("ForecastAnnualBenefit", "Forecast Annual Economic Benefit", "decimal", {"min": 0, "max": 10000000000, "precision": 0}),
        # Value that is not redeployable time: cash savings alone, so lists can sort and filter hard-dollar returns.
        ("ForecastCashRoiPercent", "Forecast First-year Cash ROI Percent", "decimal", {"min": -1000000, "max": 1000000, "precision": 1}),
        ("ForecastCashAnnualBenefit", "Forecast Annual Cash Benefit", "decimal", {"min": 0, "max": 10000000000, "precision": 0}),
        # Finance's benefit focus, mirrored from the estimate so every list shows the value type (the legacy case copy stays untouched).
        ("ForecastBenefitFocus", "Forecast Benefit Focus", "choice", {"set": "sams_benefitfocus"}),
        # Usable hours the business case uses (Finance's adjusted figure, else Solutioning's), mirrored for lists and Insights.
        ("ForecastHoursPerMonth", "Forecast Usable Hours per Month", "int", {"max": 1000000}),
        # Why Solutioning last changed the value or feasibility score by hand (shown in Activity).
        ("ScoreReason", "Score Change Reason", "memo", {"max": 2000}),
    ],
    "sams_financeestimate": [
        ("CreditPricePer1000", "Case Price per 1,000 Credits", "money", {"precision": 4}),
        ("ContingencyPercent", "Implementation Contingency Percent", "decimal", {"max": 1000}),
        # Finance's adjusted usable hours for the business case; blank uses Solutioning's estimate on the case.
        ("HoursOverride", "Finance Usable Hours per Month", "int", {"max": 1000000}),
        ("HoursOverrideReason", "Finance Hours Change Reason", "memo", {"max": 2000}),
        # Finance's single post-go-live review: a typical month's figures, annualized against the forecast. Recorded once
        # (and updated if the figures change); the monthly sams_roiactual rows recorded before it are kept as history.
        ("ActualHoursPerMonth", "Post-go-live Usable Hours per Month", "decimal", {"max": 1000000, "precision": 1}),
        ("ActualCashPerMonth", "Post-go-live Cash Benefit per Month", "money", {}),
        ("ActualLicensingPerMonth", "Post-go-live Licensing Cost per Month", "money", {}),
        ("ActualConsumptionPerMonth", "Post-go-live Consumption Cost per Month", "money", {}),
        ("ActualOtherPerMonth", "Post-go-live Other Running Cost per Month", "money", {}),
        ("ActualHourlyCost", "Post-go-live Employee Cost per Hour", "money", {}),
        ("ActualsEvidence", "Post-go-live Review Evidence", "memo", {"max": 4000}),
        ("ActualsReviewedOn", "Post-go-live Review Recorded On", "datetime", {}),
    ],
    "sams_connectorassessment": [
        ("CaseDecisionNotes", "Connector Decision Notes", "memo", {"max": 4000}),
    ],
}

TABLES = [
    table("sams_FinanceCostLine", "Finance Cost Line", "Finance Cost Lines", "Finance-owned licensing and implementation line items. Estimate totals are flow-maintained roll-ups of these lines.", [
        ("Kind", "Cost Line Kind", "choice", {"set": "sams_costlinekind", "required": True}),
        ("Quantity", "Quantity", "decimal", {"max": 1000000000, "precision": 2}),
        ("UnitCost", "Unit Cost", "money", {"precision": 2}),
        ("SortOrder", "Sort Order", "int", {"max": 10000}),
        ("AuthoritativeCase", "Immutable Cost Line Use Case", "string", {"max": 40}),
    ]),
    table("sams_CaseNote", "Case Note", "Case Notes", "Shared review notes, grouped by the authoring team. Private working notes remain on the domain review.", [
        ("Team", "Team", "choice", {"set": "sams_assessmentdomain", "required": True}),
        ("Text", "Note", "memo", {"max": 4000, "required": True}),
    ]),
    table("sams_InfoRequest", "Information Request", "Information Requests", "A reviewer question to the requester. Email delivery reuses the designated-recipient notification safeguards.", [
        ("Team", "Asking Team", "choice", {"set": "sams_assessmentdomain", "required": True}),
        ("Recipient", "Requester Email", "email", {"required": True}),
        ("Subject", "Subject", "string", {"max": 250, "required": True}),
        ("Questions", "Questions", "memo", {"max": 4000, "required": True}),
        ("DueDate", "Reply Needed By", "date", {}),
        ("RequestStatus", "Request Status", "choice", {"set": "sams_inforequeststatus", "default": B}),
        ("Response", "Requester Response", "memo", {"max": 4000}),
        ("SentOn", "Sent On", "datetime", {}),
        ("AnsweredOn", "Answered On", "datetime", {}),
        ("ReminderRevision", "Reminder Request Revision", "string", {"max": 80}),
        ("ReminderCount", "Reminders Sent", "int", {"max": 100}),
        ("ProcessingMessage", "Workflow Processing Result", "memo", {"max": 4000}),
    ]),
    table("sams_CaseEvent", "Case Activity", "Case Activity", "Append-only timeline written by flows and reviewer actions; never contains Finance-only amounts.", [
        ("EventKey", "Unique Event Key", "string", {"max": 450, "required": True}),
        ("Kind", "Activity Kind", "choice", {"set": "sams_caseeventkind", "required": True}),
        ("Title", "Title", "string", {"max": 300, "required": True}),
        ("Detail", "Detail", "memo", {"max": 4000}),
        ("Team", "Team", "choice", {"set": "sams_assessmentdomain"}),
        ("OccurredOn", "Occurred On", "datetime", {"required": True}),
        ("SourceId", "Source Record", "string", {"max": 80}),
    ]),
]

RELATIONSHIPS = [
    ("sams_UseCase_FinanceCostLine", "sams_usecase", "sams_financecostline", "sams_UseCaseId", "Use Case"),
    ("sams_FinanceEstimate_CostLine", "sams_financeestimate", "sams_financecostline", "sams_FinanceEstimateId", "Financial Estimate"),
    ("sams_UseCase_CaseNote", "sams_usecase", "sams_casenote", "sams_UseCaseId", "Use Case"),
    ("sams_UseCase_InfoRequest", "sams_usecase", "sams_inforequest", "sams_UseCaseId", "Use Case"),
    ("sams_UseCase_CaseEvent", "sams_usecase", "sams_caseevent", "sams_UseCaseId", "Use Case"),
]

KEYS = [
    ("sams_caseevent", "sams_CaseEvent_EventKey", ["sams_eventkey"]),
]

# Flow-maintained outputs that reviewers must not edit directly.
PROTECTED_OUTPUTS = {
    "sams_usecase": ["sams_connectorsummary", "sams_forecastroipercent", "sams_openinforequests", "sams_valuequadrant", "sams_forecastannualbenefit", "sams_forecastcashroipercent", "sams_forecastcashannualbenefit", "sams_forecastbenefitfocus", "sams_forecasthourspermonth"],
    "sams_connectorassessment": ["sams_casedecisionnotes"],
    "sams_financecostline": ["sams_authoritativecase"],
    "sams_inforequest": ["sams_senton", "sams_remindercount", "sams_processingmessage"],
}
