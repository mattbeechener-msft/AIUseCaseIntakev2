"""Additive v2 schema. Existing initiative and governance contracts stay intact."""

from schema_def import opts

SOLUTION = "AgenticUseCaseIntakeV2"
BASE_SOLUTION = "AgenticUseCaseIntake"
VERSION = "2.5.0.0"

CHOICES = {
    "sams_benefitfocus": (
        "Primary Benefit Focus",
        opts("Time and cost savings", "Other outcomes", "Mixed value"),
    ),
    "sams_costtemplate": (
        "Cost Template",
        opts("Agent initiative", "Workflow / automation"),
    ),
    "sams_decisionrequeststatus": (
        "Security Decision Request Status",
        opts("Pending", "Applied", "Rejected", "Failed"),
    ),
}

USECASE_COLUMNS = [
    ("PortfolioCohort", "Portfolio Cohort", "string", {"max": 80}),
    ("Department", "Department", "string", {"max": 200}),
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
    {
        "schema": "sams_RoiConfiguration",
        "display": "ROI Configuration",
        "plural": "ROI Configurations",
        "description": "Small finance-maintained organization assumptions; not product prices.",
        "ownership": "OrganizationOwned",
        "columns": [
            ("Code", "Configuration Code", "string", {"max": 40, "required": True}),
            ("ReportingCurrency", "Reporting Currency ISO Code", "string", {"max": 3, "required": True}),
            ("HourlyCost", "Weighted Loaded Employee Cost per Hour", "money", {}),
            ("AgentLicensingCost", "Agent Initiative Monthly Licensing Default", "money", {}),
            ("WorkflowLicensingCost", "Workflow Monthly Licensing Default", "money", {}),
            ("CreditCostPer1000", "Customer Cost per 1,000 Copilot Credits", "money", {"precision": 4}),
            ("WorkingWeeks", "Effective Working Weeks per Year", "decimal", {"max": 52}),
            ("ConservativeReduction", "Conservative Time Reduction Percent", "decimal", {"max": 100}),
            ("AmbitiousIncrease", "Ambitious Time Increase Percent", "decimal", {"max": 100}),
            ("FinanceReviewed", "Assumptions Reviewed by Finance", "bool", {}),
            # Months after go-live when Finance's single post-go-live review is due (blank means 3).
            ("ActualsReviewMonths", "Post-go-live Review After (Months)", "int", {"min": 1, "max": 24}),
        ],
    },
    {
        "schema": "sams_RoiActual",
        "display": "Initiative Monthly Actual",
        "plural": "Initiative Monthly Actuals",
        "description": "One initiative's observed savings and costs for one completed month.",
        "ownership": "UserOwned",
        "columns": [
            ("Period", "Completed Reporting Month", "date", {"required": True}),
            ("HoursSaved", "Observed Redeployable Staff Hours", "decimal", {}),
            ("CashSaved", "Observed Cashable Benefit", "money", {}),
            ("LicensingCost", "Actual Licensing Cost", "money", {}),
            ("ConsumptionCost", "Validated Consumption Cost", "money", {}),
            ("OtherCost", "Other Operating Cost", "money", {}),
            ("HourlyCost", "Historical Employee Cost per Hour", "money", {}),
            ("Validated", "Period Evidence Validated", "bool", {}),
            ("Evidence", "Evidence and Validation Notes", "memo", {"max": 4000}),
        ],
    },
    {
        "schema": "sams_BusinessOutcome",
        "display": "Business Outcome",
        "plural": "Business Outcomes",
        "description": "Nonmonetized outcome target, observation and accountable evidence owner.",
        "ownership": "UserOwned",
        "columns": [
            ("BaselineTarget", "Baseline and Target", "memo", {"max": 2000, "required": True}),
            ("LatestResult", "Latest Observation", "memo", {"max": 2000}),
            ("OwnerEvidence", "Accountable Owner and Evidence", "memo", {"max": 4000, "required": True}),
        ],
    },
    {
        "schema": "sams_SecurityDecisionRequest",
        "display": "Security Decision Request",
        "plural": "Security Decision Requests",
        "description": "Human request to advance or decide an existing security review.",
        "ownership": "UserOwned",
        "columns": [
            ("RequestedStage", "Requested Review Stage", "choice", {"set": "sams_securityreviewstatus"}),
            ("Decision", "Requested Decision", "choice", {"set": "sams_securitydecision"}),
            ("Guardrails", "Proposed Guardrails", "memo", {"max": 10000}),
            ("Conditions", "Proposed Approval Conditions", "memo", {"max": 4000}),
            ("Notes", "Decision Evidence and Notes", "memo", {"max": 4000, "required": True}),
            ("ProcessingStatus", "Processing Status", "choice", {"set": "sams_decisionrequeststatus", "default": 726410000}),
            ("AssessmentCycle", "Requested Assessment Cycle", "string", {"max": 40}),
            ("ProcessingMessage", "Processing Result", "memo", {"max": 4000}),
            ("ProcessedOn", "Processed On", "datetime", {}),
        ],
    },
]

EXISTING_COLUMNS = {
    "sams_usecase": USECASE_COLUMNS,
    "sams_connectorassessment": [
        ("InputRevision", "Triage Input Revision", "string", {"max": 80}),
        ("TriageError", "Latest Triage Failure", "memo", {"max": 4000}),
    ],
    "sams_connector": [
        ("HumanVerified", "Classification Verified by Customer Governance", "bool", {}),
        ("DocumentationUrl", "Connector Documentation URL", "string", {"max": 1000}),
    ],
}

RESTRICT_DELETE = {
    "Assign": "NoCascade",
    "Delete": "Restrict",
    "Merge": "NoCascade",
    "Reparent": "NoCascade",
    "Share": "NoCascade",
    "Unshare": "NoCascade",
    "RollupView": "NoCascade",
}

RELATIONSHIPS = [
    ("sams_UseCase_RoiActual", "sams_usecase", "sams_roiactual", "sams_UseCaseId", "Use Case"),
    ("sams_UseCase_BusinessOutcome", "sams_usecase", "sams_businessoutcome", "sams_UseCaseId", "Use Case"),
    (
        "sams_SecurityReview_DecisionRequest",
        "sams_securityreview",
        "sams_securitydecisionrequest",
        "sams_SecurityReviewId",
        "Security Review",
    ),
]

KEYS = [
    ("sams_roiconfiguration", "sams_RoiConfiguration_Code", ["sams_code"]),
    ("sams_roiactual", "sams_RoiActual_UseCasePeriod", ["sams_usecaseid", "sams_period"]),
]


def label(text):
    return {"LocalizedLabels": [{"Label": text, "LanguageCode": 1033}]}


def required(value):
    return {"Value": "ApplicationRequired" if value else "None"}


def column_body(column, choice_ids):
    suffix, display, kind, options = column
    body = {
        "SchemaName": f"sams_{suffix}",
        "DisplayName": label(display),
        "RequiredLevel": required(options.get("required", False)),
    }
    if kind in ("string", "email", "memo"):
        body["@odata.type"] = f"Microsoft.Dynamics.CRM.{'Memo' if kind == 'memo' else 'String'}AttributeMetadata"
        body["MaxLength"] = options.get("max", 320 if kind == "email" else 200 if kind == "string" else 4000)
        if kind != "memo":
            body["FormatName"] = {"Value": "Email" if kind == "email" else "Text"}
        else:
            body["Format"] = "TextArea"
    elif kind in ("money", "decimal"):
        body["@odata.type"] = f"Microsoft.Dynamics.CRM.{'Money' if kind == 'money' else 'Decimal'}AttributeMetadata"
        body.update(MinValue=options.get("min", 0), MaxValue=options.get("max", 1000000 if kind == "decimal" else 1000000000000), Precision=options.get("precision", 2))
        if kind == "money":
            body["PrecisionSource"] = 0
    elif kind == "bool":
        body.update({
            "@odata.type": "Microsoft.Dynamics.CRM.BooleanAttributeMetadata",
            "DefaultValue": options.get("default", False),
            "OptionSet": {
                "TrueOption": {"Value": 1, "Label": label("Yes")},
                "FalseOption": {"Value": 0, "Label": label("No")},
            },
        })
    elif kind == "int":
        body.update({"@odata.type": "Microsoft.Dynamics.CRM.IntegerAttributeMetadata", "MinValue": options.get("min", 0), "MaxValue": options.get("max", 2147483647), "Format": "None"})
    elif kind in ("date", "datetime"):
        body.update({
            "@odata.type": "Microsoft.Dynamics.CRM.DateTimeAttributeMetadata",
            "Format": "DateOnly" if kind == "date" else "DateAndTime",
            "DateTimeBehavior": {"Value": "DateOnly" if kind == "date" else "UserLocal"},
        })
    elif kind == "choice":
        body.update({
            "@odata.type": "Microsoft.Dynamics.CRM.PicklistAttributeMetadata",
            "GlobalOptionSet@odata.bind": f"/GlobalOptionSetDefinitions({choice_ids[options['set']]})",
        })
        if "default" in options:
            body["DefaultFormValue"] = options["default"]
    else:
        raise ValueError(f"Unsupported v2 column type: {kind}")
    return body


from domain_schema_def import CHOICES as DOMAIN_CHOICES, TABLES as DOMAIN_TABLES, USECASE_COLUMNS as DOMAIN_USECASE_COLUMNS, RELATIONSHIPS as DOMAIN_RELATIONSHIPS, KEYS as DOMAIN_KEYS

CHOICES.update(DOMAIN_CHOICES)
TABLES.extend(DOMAIN_TABLES)
EXISTING_COLUMNS["sams_usecase"].extend(DOMAIN_USECASE_COLUMNS)
RELATIONSHIPS.extend(DOMAIN_RELATIONSHIPS)
KEYS.extend(DOMAIN_KEYS)

from guided_schema_def import CHOICES as GUIDED_CHOICES, EXISTING_COLUMNS as GUIDED_COLUMNS, KEYS as GUIDED_KEYS

CHOICES.update(GUIDED_CHOICES)
for _table, _columns in GUIDED_COLUMNS.items():
    EXISTING_COLUMNS.setdefault(_table, []).extend(_columns)
KEYS.extend(GUIDED_KEYS)

from v24_schema_def import CHOICES as V24_CHOICES, EXISTING_COLUMNS as V24_COLUMNS, KEYS as V24_KEYS, RELABELED, RELATIONSHIPS as V24_RELATIONSHIPS, TABLES as V24_TABLES

CHOICES.update(V24_CHOICES)
TABLES.extend(V24_TABLES)
for _table, _columns in V24_COLUMNS.items():
    EXISTING_COLUMNS.setdefault(_table, []).extend(_columns)
RELATIONSHIPS.extend(V24_RELATIONSHIPS)
KEYS.extend(V24_KEYS)
