"""Small domain/workflow extensions; no second initiative or costing engine."""

B = 726410000
JOURNEY_VERSION = 2
DECISION_EMAIL_SUBJECT = "Decision on your idea {useCaseNumber}: {decision}"
DECISION_EMAIL_BODY = "{greeting}\n\nThank you for submitting your idea {useCaseNumber}: {useCaseTitle}.\n\nDecision: {decision}\n\nWhat happens next\n{nextSteps}\n\nQuestions? Ask the Agentic Use Case Intake agent in Teams: \"What's the status of {useCaseNumber}?\""


def options(*labels):
    return [(B + i, label) for i, label in enumerate(labels)]


CHOICES = {
    "sams_assessmentdomain": ("Assessment Domain", options("Platform", "Finance", "Decision", "Security")),
    "sams_domainreviewstate": ("Domain Review State", options("Not started", "Ready", "In progress", "Needs information", "Completed", "Not pursued", "Needs reassessment")),
    "sams_domainreviewdecision": ("Domain Review Decision", options("Accepted", "Accepted with conditions", "Declined", "Not applicable")),
    "sams_overallassessmentstate": ("Overall Assessment State", options("Not started", "Platform review", "Domain reviews", "Needs information", "Completed", "Blocked", "Decision")),
    "sams_notificationdomain": ("Notification Domain", options("Platform", "Security", "Finance", "Submitter")),
    "sams_notificationchannel": ("Notification Channel", options("Teams", "Email")),
    "sams_notificationstate": ("Notification Delivery State", options("Pending", "Sending", "Sent", "Failed", "Unknown", "Skipped")),
    "sams_teamsdestination": ("Teams Destination", options("Individuals", "Channel", "Existing group chat")),
}


def table(schema, display, plural, description, ownership, columns):
    return {"schema": schema, "display": display, "plural": plural, "description": description, "ownership": ownership, "columns": columns}


PRODUCT_COLUMNS = [
    ("Code", "Configuration Code", "string", {"max": 40, "required": True}),
    ("Revision", "Configuration Revision", "int", {"min": 1}),
    ("SecurityEnabled", "Enable Security Review", "bool", {}),
    ("FinanceEnabled", "Enable Finance Review", "bool", {}),
    ("AppUrl", "Code App Base URL", "string", {"max": 1000}),
    ("TestOnly", "Use Designated Notification Recipient", "bool", {}),
    ("TestRecipient", "Designated Recipient Email", "email", {}),
    ("CompletionEmailEnabled", "Email Requester after Final Decision", "bool", {}),
    ("EmailSubject", "Decision Email Subject", "string", {"max": 250}),
    ("EmailBody", "Decision Email Template", "memo", {"max": 4000}),
]
for domain in ["Platform", "Security", "Finance"]:
    PRODUCT_COLUMNS += [
        (f"{domain}TeamsEnabled", f"{domain} Teams Notifications Enabled", "bool", {}),
        (f"{domain}Recipients", f"{domain} Individual Recipients", "string", {"max": 2000}),
        (f"{domain}Destination", f"{domain} Teams Destination", "choice", {"set": "sams_teamsdestination"}),
        (f"{domain}TeamsTeam", f"{domain} Teams Team ID", "string", {"max": 200}),
        (f"{domain}TeamsChannel", f"{domain} Teams Channel ID", "string", {"max": 300}),
        (f"{domain}TeamsChat", f"{domain} Existing Group Chat ID", "string", {"max": 300}),
    ]

FINANCE_COLUMNS = [
    ("CashSavedPerMonth", "Monthly Cashable Benefit", "money", {}),
    ("HourlyCostOverride", "Employee Cost per Hour Override", "money", {}),
    ("MonthlyLicensingCost", "Monthly Licensing Cost Override", "money", {}),
    ("ConsumptionCostOverride", "Monthly Consumption Cost Override", "money", {}),
    ("ConsumptionReviewed", "Consumption Forecast Reviewed", "bool", {}),
    ("ProjectCostForecast", "Forecast One-time Project Cost", "money", {}),
    ("ProjectCostActual", "Actual One-time Project Cost", "money", {}),
    ("ProjectCostActualMonth", "Month Actual Project Cost Incurred", "date", {}),
    ("OtherMonthlyCost", "Other Monthly Operating Cost", "money", {}),
    ("BenefitFocus", "Primary Benefit Focus", "choice", {"set": "sams_benefitfocus"}),
    ("CostTemplate", "Cost Template", "choice", {"set": "sams_costtemplate"}),
    ("GoLiveMonth", "Go-live Month", "date", {}),
]

TABLES = [
    table("sams_ProductConfiguration", "Product Configuration", "Product Configurations", "Organization product modes and notification routing, separate from finance assumptions.", "OrganizationOwned", PRODUCT_COLUMNS),
    table("sams_FinanceEstimate", "Initiative Financial Estimate", "Initiative Financial Estimates", "One finance-owned estimate per existing use case. Existing formulas and initiative identity are retained.", "UserOwned", FINANCE_COLUMNS + [
        ("AuthoritativeCase", "Immutable Financial Use Case", "string", {"max": 40}),
    ]),
    table("sams_DomainReview", "Domain Review", "Domain Reviews", "Team-owned stage checklist and review for one cycle. Security clearance retains its existing authoritative review.", "UserOwned", [
        ("Domain", "Assessment Domain", "choice", {"set": "sams_assessmentdomain", "required": True}),
        ("Cycle", "Assessment Cycle", "string", {"max": 40, "required": True}),
        ("AuthoritativeCase", "Immutable Review Use Case", "string", {"max": 40}),
        ("AuthoritativeCycle", "Immutable Review Cycle", "string", {"max": 40}),
        ("AuthoritativeDomain", "Immutable Review Domain", "choice", {"set": "sams_assessmentdomain"}),
        ("ReviewState", "Review State", "choice", {"set": "sams_domainreviewstate"}),
        ("ReviewDecision", "Decision", "choice", {"set": "sams_domainreviewdecision"}),
        ("Notes", "Accountable Review Notes", "memo", {"max": 4000}),
        ("Conditions", "Decision Conditions", "memo", {"max": 4000}),
        ("ReviewedBy", "Recorded Reviewer", "email", {}),
        ("ReviewedOn", "Reviewed On", "datetime", {}),
        ("InputRevision", "Review Input Revision", "string", {"max": 80}),
        ("AppliedRevision", "Last Validated Review Revision", "string", {"max": 80}),
        ("ProcessedRevision", "Last Processed Review Revision", "string", {"max": 80}),
        ("AppliedState", "Authoritative Domain State", "choice", {"set": "sams_domainreviewstate"}),
        ("AppliedDecision", "Authoritative Domain Decision", "choice", {"set": "sams_domainreviewdecision"}),
        ("AppliedNotes", "Last Validated Review Evidence", "memo", {"max": 4000}),
        ("AppliedConditions", "Last Validated Decision Conditions", "memo", {"max": 4000}),
        ("RequesterResponse", "Requester-facing Decision and Next Steps", "memo", {"max": 2000}),
        ("AppliedRequesterResponse", "Validated Requester Response", "memo", {"max": 16000, "widen": True}),
        *[(f"Step{i}", f"Stage Checklist Item {i}", "bool", {}) for i in range(1, 5)],
        *[(f"AppliedStep{i}", f"Validated Checklist Item {i}", "bool", {}) for i in range(1, 5)],
        ("ProcessingMessage", "Workflow Processing Result", "memo", {"max": 4000}),
    ]),
    table("sams_NotificationDelivery", "Notification Delivery", "Notification Deliveries", "Deduplicated message intent and confirmed/uncertain delivery outcome. Not an approval engine.", "UserOwned", [
        ("EventKey", "Unique Delivery Event Key", "string", {"max": 450, "required": True}),
        ("Cycle", "Assessment Cycle", "string", {"max": 40}),
        ("Domain", "Notification Domain", "choice", {"set": "sams_notificationdomain"}),
        ("Event", "Event", "string", {"max": 80}),
        ("Channel", "Channel", "choice", {"set": "sams_notificationchannel"}),
        ("Recipient", "Actual Recipient", "email", {}),
        ("Destination", "Teams Destination", "choice", {"set": "sams_teamsdestination"}),
        ("Team", "Teams Team ID", "string", {"max": 200}),
        ("ChannelId", "Teams Channel ID", "string", {"max": 300}),
        ("Chat", "Existing Group Chat ID", "string", {"max": 300}),
        ("Subject", "Email Subject", "string", {"max": 250}),
        ("Message", "Message Body", "memo", {"max": 24000, "widen": True}),
        ("DeliveryState", "Delivery State", "choice", {"set": "sams_notificationstate"}),
        ("IsTest", "Designated-recipient Delivery", "bool", {}),
        ("ProviderResult", "Provider Result", "memo", {"max": 4000}),
        ("Error", "Delivery Error", "memo", {"max": 4000}),
        ("DeliveredOn", "Delivered On", "datetime", {}),
    ]),
]

USECASE_COLUMNS = [
    ("AssessmentCycle", "Current Assessment Cycle", "string", {"max": 40}),
    ("AssessmentConfigRevision", "Assessment Configuration Revision", "int", {}),
    ("AssessmentJourneyVersion", "Assessment Journey Version", "int", {}),
    ("AssessmentSecurityRequired", "Security Required for Current Assessment", "bool", {}),
    ("AssessmentFinanceRequired", "Finance Required for Current Assessment", "bool", {}),
    ("AssessmentState", "Overall Assessment State", "choice", {"set": "sams_overallassessmentstate", "default": B + 1}),
    ("PlatformReviewState", "Platform Review State", "choice", {"set": "sams_domainreviewstate", "default": B + 1}),
    ("PlatformReviewDecision", "Platform Assessment Decision", "choice", {"set": "sams_domainreviewdecision"}),
    ("FinanceReviewState", "Finance Review State", "choice", {"set": "sams_domainreviewstate"}),
    ("FinanceReviewDecision", "Finance Assessment Decision", "choice", {"set": "sams_domainreviewdecision"}),
    ("SecurityChecklistState", "Security Checklist State", "choice", {"set": "sams_domainreviewstate"}),
    ("DecisionReviewState", "Final Decision Stage", "choice", {"set": "sams_domainreviewstate"}),
    ("FinalDecision", "Platform Final Decision", "choice", {"set": "sams_domainreviewdecision"}),
    ("DecisionSummary", "Requester-facing Decision and Next Steps", "memo", {"max": 16000, "widen": True}),
    ("DecisionRecordedOn", "Final Decision Recorded On", "datetime", {}),
    ("DecisionRecordedBy", "Final Decision Recorded By", "email", {}),
    *[(f"{domain}ChecklistCount", f"{domain} Completed Checklist Items", "int", {"max": 4}) for domain in ["Platform", "Security", "Finance", "Decision"]],
    ("AssessmentRequestedOn", "Start or Reopen Assessment Request", "string", {"max": 80}),
    ("AssessmentRefreshRevision", "Assessment Recalculation Signal", "string", {"max": 80}),
    ("AssessmentMaterialRevision", "Material Platform Input Revision", "string", {"max": 80}),
    ("AssessmentCompletedOn", "Assessment Completed On", "datetime", {}),
    ("AssessmentInputSnapshot", "Material Input Snapshot", "memo", {"max": 1000000}),
    ("AssessmentError", "Assessment Processing Error", "memo", {"max": 4000}),
]

CASCADE = {"Assign": "NoCascade", "Delete": "Restrict", "Merge": "NoCascade", "Reparent": "NoCascade", "Share": "NoCascade", "Unshare": "NoCascade", "RollupView": "NoCascade"}
RELATIONSHIPS = [
    ("sams_UseCase_FinanceEstimate", "sams_usecase", "sams_financeestimate", "sams_UseCaseId", "Use Case"),
    ("sams_UseCase_DomainReview", "sams_usecase", "sams_domainreview", "sams_UseCaseId", "Use Case"),
    ("sams_UseCase_NotificationDelivery", "sams_usecase", "sams_notificationdelivery", "sams_UseCaseId", "Use Case"),
]
for domain in ["Platform", "Security", "Finance"]:
    RELATIONSHIPS.append((f"sams_Team_ProductConfiguration_{domain}", "team", "sams_productconfiguration", f"sams_{domain}TeamId", f"{domain} Owner Team"))

KEYS = [
    ("sams_productconfiguration", "sams_ProductConfiguration_Code", ["sams_code"]),
    ("sams_financeestimate", "sams_FinanceEstimate_UseCase", ["sams_usecaseid"]),
    ("sams_domainreview", "sams_DomainReview_CaseDomainCycle", ["sams_usecaseid", "sams_domain", "sams_cycle"]),
    ("sams_notificationdelivery", "sams_NotificationDelivery_Event", ["sams_eventkey"]),
]
