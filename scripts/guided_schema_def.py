"""Additive guided-review protocol on the existing v2 canonical tables."""

B = 726410000
PROTOCOL = 3

CHOICES = {
    "sams_connectorapproval": ("Connector Approval Policy", [
        (B, "Approved - No Review Required"),
        (B + 1, "Approved - Review Required"),
        (B + 2, "Not Approved"),
        (B + 3, "Always blocked"),
    ]),
    "sams_connectorcasedecision": ("Connector Case Decision", [
        (B, "Approved"), (B + 1, "Approved with conditions"), (B + 2, "Declined"),
    ]),
}

EXISTING_COLUMNS = {
    "sams_connector": [
        ("ApprovalPolicy", "Connector Approval Policy", "choice", {"set": "sams_connectorapproval", "default": B + 2}),
        ("CatalogDescription", "Connector Description and Scope", "memo", {"max": 4000}),
        ("CatalogAliases", "Target System Aliases JSON", "memo", {"max": 16000}),
        ("CatalogTargetKey", "Unique Intake Target Identity", "string", {"max": 450}),
        ("ApprovalRequirements", "Approval Criteria JSON", "memo", {"max": 16000}),
        ("CatalogReviewPending", "Catalog Decision Pending", "bool", {"default": True}),
        ("IllustrativeOnly", "Restricted Illustrative Connector", "bool", {}),
    ],
    "sams_usecase": [
        ("RequestedJourneyVersion", "Requested Assessment Protocol", "int", {"min": 2, "max": 3}),
        ("IllustrativeOnly", "Restricted Illustrative Case", "bool", {}),
        ("PublicReviewConditions", "Required Review Conditions", "memo", {"max": 16000}),
        ("IntakeOutcomes", "Suggested Business Outcomes JSON", "memo", {"max": 16000}),
    ],
    "sams_financeestimate": [
        ("UsePlatformCredits", "Use Platform Credit Forecast", "bool", {"default": True}),
        ("CreditsMonthlyOverride", "Finance Monthly Credit Override", "decimal", {"max": 1000000000, "precision": 4}),
        ("CreditOverrideReason", "Credit Override Reason", "memo", {"max": 4000}),
    ],
    "sams_domainreview": [
        ("ReviewProtocol", "Authoritative Review Protocol", "int", {"min": 2, "max": 3}),
        ("ReviewBasis", "Current Review Input Basis", "string", {"max": 80}),
        ("RequestedBasis", "Reviewed Input Basis", "string", {"max": 80}),
        ("ConnectorDecisionRequest", "Connector Case Decision Request JSON", "memo", {"max": 16000}),
        ("ConnectorDecisionRevision", "Connector Decision Input Revision", "string", {"max": 80}),
        ("ConnectorAppliedRevision", "Applied Connector Decision Revision", "string", {"max": 80}),
        ("ConnectorProcessedRevision", "Processed Connector Decision Revision", "string", {"max": 80}),
        ("ConnectorProcessingMessage", "Connector Decision Processing Result", "memo", {"max": 4000}),
        ("SecurityControls", "Security Controls and Monitoring", "memo", {"max": 10000}),
        ("AppliedSecurityControls", "Validated Security Controls", "memo", {"max": 10000}),
    ],
    "sams_connectorassessment": [
        ("PlanKey", "Unique Connector Plan Identity", "string", {"max": 450}),
        ("PlanProtocol", "Connector Plan Protocol", "int", {"min": 2, "max": 3}),
        ("PlanCycle", "Requested Plan Cycle", "string", {"max": 40}),
        ("PlanTarget", "Target System", "string", {"max": 200}),
        ("PlanRationale", "Why this Connector is Needed", "memo", {"max": 2000}),
        ("PlanIncluded", "Include in Proposed Solution", "bool", {"default": True}),
        ("PlanChangeReason", "Reason for Scope Change", "memo", {"max": 2000}),
        ("PlanInputRevision", "Connector Plan Input Revision", "string", {"max": 80}),
        ("PlanAppliedRevision", "Validated Plan Revision", "string", {"max": 80}),
        ("PlanProcessedRevision", "Processed Plan Revision", "string", {"max": 80}),
        ("PlanProcessingMessage", "Connector Plan Processing Result", "memo", {"max": 4000}),
        ("AuthoritativeCase", "Validated Plan Use Case", "string", {"max": 40}),
        ("AuthoritativeCycle", "Validated Plan Cycle", "string", {"max": 40}),
        ("AuthoritativeConnector", "Validated Connector", "string", {"max": 40}),
        ("AppliedIncluded", "Validated Connector Inclusion", "bool", {}),
        ("AppliedTarget", "Validated Target System", "string", {"max": 200}),
        ("AppliedRationale", "Validated Connector Scope", "memo", {"max": 2000}),
        ("AppliedChangeReason", "Validated Scope Change Reason", "memo", {"max": 2000}),
        ("PlanOrigin", "Validated Plan Source", "string", {"max": 40}),
        ("CaseDecision", "Validated Connector Case Decision", "choice", {"set": "sams_connectorcasedecision"}),
        ("CaseDecisionCycle", "Connector Decision Cycle", "string", {"max": 40}),
        ("CasePolicyVersion", "Catalog Row Version at Review", "string", {"max": 80}),
        ("CaseDecisionConditions", "Required Connector Conditions", "memo", {"max": 8000}),
        ("CaseAcknowledgedCriteria", "Acknowledged Criteria JSON", "memo", {"max": 16000}),
        ("CaseDecisionReviewer", "Connector Decision Reviewer", "email", {}),
        ("CaseDecisionOn", "Connector Decision Recorded On", "datetime", {}),
        ("CaseDecisionRevision", "Applied Connector Request Revision", "string", {"max": 80}),
    ],
    "sams_businessoutcome": [
        ("SourceKey", "Unique Intake Outcome Identity", "string", {"max": 450}),
        ("Origin", "Business Outcome Source", "string", {"max": 40}),
        # Finance's decision on a qualitative benefit: approved (the default once Finance saves Benefits) or declined.
        ("FinanceStatus", "Finance Benefit Decision", "string", {"max": 40}),
    ],
}

KEYS = [
    ("sams_connector", "sams_Connector_CatalogTargetKey", ["sams_catalogtargetkey"]),
    ("sams_connectorassessment", "sams_ConnectorAssessment_PlanKey", ["sams_plankey"]),
    ("sams_businessoutcome", "sams_BusinessOutcome_SourceKey", ["sams_sourcekey"]),
]

# Identity/key inputs remain separate from protected authoritative bindings.
PROTECTED_OUTPUTS = {
    "sams_usecase": ["sams_illustrativeonly", "sams_publicreviewconditions"],
    "sams_domainreview": ["sams_reviewprotocol", "sams_reviewbasis", "sams_connectorappliedrevision", "sams_connectorprocessedrevision", "sams_connectorprocessingmessage", "sams_appliedsecuritycontrols"],
    "sams_connectorassessment": [
        "sams_planappliedrevision", "sams_planprocessedrevision", "sams_planprocessingmessage",
        "sams_authoritativecase", "sams_authoritativecycle", "sams_authoritativeconnector",
        "sams_appliedincluded", "sams_appliedtarget", "sams_appliedrationale", "sams_appliedchangereason",
        "sams_planorigin", "sams_casedecision", "sams_casedecisioncycle", "sams_casepolicyversion",
        "sams_casedecisionconditions", "sams_caseacknowledgedcriteria", "sams_casedecisionreviewer",
        "sams_casedecisionon", "sams_casedecisionrevision",
    ],
    "sams_connector": ["sams_illustrativeonly"],
}
CATALOG_POLICY = {"sams_connector": ["sams_approvalpolicy", "sams_approvalrequirements", "sams_catalogreviewpending", "sams_catalogaliases"]}
PLATFORM_PLAN = {"sams_connectorassessment": ["sams_planprotocol", "sams_plancycle", "sams_plantarget", "sams_planrationale", "sams_planincluded", "sams_planchangereason", "sams_planinputrevision"]}
