"""Security review and connector governance schema (Metrolinx-style four-class DLP model).

Consumed by create_security_schema.py. Uses the same conventions as schema_def.py:
prefix "sams" and choice option values starting at 726410000.
"""

from schema_def import PREFIX, V, opts

CHOICES = {
    "sams_registrystatus": ("Registry Status", opts(
        "Approved", "Proposed", "Unclassified", "Blocked", "Retired")),
    "sams_connectortype": ("Connector Type", opts(
        "Microsoft productivity / fixed workload", "Microsoft business platform",
        "Enterprise database / ERP / line-of-business", "HTTP / Webhook / Custom / Generic",
        "Third-party SaaS", "Unknown")),
    "sams_endpointscope": ("Endpoint Scope", opts(
        "Fixed Microsoft tenant/workload", "Fixed Microsoft business platform", "Customer-hosted endpoint",
        "Arbitrary URL / any endpoint", "Fixed third-party SaaS", "Unknown")),
    "sams_endpointflexibility": ("Endpoint Flexibility", opts(
        "Fixed destination / no maker choice", "Limited to approved organizational endpoint",
        "Maker selectable tenant endpoint", "Maker selectable external endpoint", "Arbitrary URL/host", "Unknown")),
    "sams_datamovement": ("Data Movement Capability", opts(
        "Read only", "Write only", "Read + Write", "Trigger + Read/Write", "Delete/Admin/Execute capable", "Unknown")),
    "sams_connectortier": ("Connector Tier", opts("Standard", "Premium", "Custom", "Unknown")),
    "sams_controlstate": ("Control State", opts(
        "Yes", "No", "N/A", "Unknown", "Not evidenced - requires admin validation")),
    "sams_scenariotype": ("Connector Scenario Type", opts(
        "New Connector", "Move Higher to Lower", "Move Lower to Higher", "No DLP Movement or Control Change")),
    "sams_placementassessment": ("Requested Placement Assessment", opts(
        "Recommended at minimum floor", "Eligible inherited higher placement", "Not recommended below minimum floor",
        "Requires governance classification", "Requires Governance and Security review")),
    "sams_ruleconditiontype": ("Rule Condition Type", opts(
        "Connector floor at or above class", "Connector not approved in registry", "Specific connector",
        "Connector type", "Externally facing audience", "Data sensitivity", "Write access to system",
        "Low AI confidence")),
    "sams_ruleaction": ("Rule Action", opts(
        "Require security review", "Flag for platform review", "Block", "Allow without review")),
    "sams_securityreviewstatus": ("Security Review Status", opts(
        "Not required", "Triage", "Connector assessment", "Guardrails", "Decision", "Approved",
        "Approved with conditions", "Rejected", "Monitor")),
    "sams_securitydecision": ("Security Decision", opts(
        "Approved", "Approved with conditions", "Rejected", "Needs more information")),
    "sams_assessmentsource": ("Assessment Source", opts(
        "Connector registry", "AI vetting agent", "Reviewer override")),
}

SEC_REVIEW_STATUS = {label: V + i for i, (_, label) in enumerate(CHOICES["sams_securityreviewstatus"][1])}

GOVERNANCECLASS = {
    "schema": "sams_GovernanceClass",
    "display": "Governance Class",
    "plural": "Governance Classes",
    "description": "A DLP governance class. Higher ranks inherit every connector approved in lower ranks.",
    "primary": ("Name", "Class Name", 200),
    "columns": [
        ("Code", "Code", "string", {"max": 20}),
        ("Rank", "Rank", "int", {"min": 1, "max": 100}),
        ("DlpPolicyName", "DLP Policy Name", "string", {"max": 200}),
        ("Description", "Description", "memo", {"max": 4000}),
        ("ConnectorCriteria", "Connector Criteria", "memo", {"max": 10000}),
        ("Color", "Colour", "string", {"max": 20}),
    ],
}

CONNECTOR = {
    "schema": "sams_Connector",
    "display": "Connector",
    "plural": "Connectors",
    "description": "Connector Registry entry: approved governance classification and minimum DLP floor.",
    "primary": ("Name", "Connector Name", 200),
    "columns": [
        ("ApiName", "Connector API Name", "string", {"max": 200}),
        ("Publisher", "Publisher", "string", {"max": 200}),
        ("Tier", "Tier", "choice", {"set": "sams_connectortier"}),
        ("IsCustom", "Custom Connector", "bool", {}),
        ("ConnectorType", "Connector Type", "choice", {"set": "sams_connectortype"}),
        ("EndpointScope", "Endpoint Scope", "choice", {"set": "sams_endpointscope"}),
        ("EndpointFlexibility", "Endpoint Flexibility", "choice", {"set": "sams_endpointflexibility"}),
        ("DataMovement", "Data Movement Capability", "choice", {"set": "sams_datamovement"}),
        ("AuthenticationModel", "Authentication Model", "string", {"max": 200}),
        ("EndpointFilteringAvailable", "Endpoint Filtering Available", "choice", {"set": "sams_controlstate"}),
        ("ActionControlAvailable", "Action Control Available", "choice", {"set": "sams_controlstate"}),
        ("RegistryStatus", "Registry Status", "choice", {"set": "sams_registrystatus", "default": V + 2}),
        ("ApprovedBy", "Approved By", "email", {}),
        ("ApprovedOn", "Approved On", "date", {}),
        ("Rationale", "Classification Rationale", "memo", {"max": 4000}),
        ("Source", "Source", "string", {"max": 50}),
        ("LastSyncedOn", "Last Synced On", "date", {}),
    ],
}

GOVERNANCERULE = {
    "schema": "sams_GovernanceRule",
    "display": "Governance Rule",
    "plural": "Governance Rules",
    "description": "Rule that decides whether a use case is auto-routed to security review.",
    "primary": ("Name", "Rule Name", 200),
    "columns": [
        ("Active", "Active", "bool", {}),
        ("Priority", "Priority", "int", {"min": 1, "max": 1000}),
        ("ConditionType", "Condition Type", "choice", {"set": "sams_ruleconditiontype"}),
        ("ConditionValue", "Condition Value", "string", {"max": 400}),
        ("RuleAction", "Action", "choice", {"set": "sams_ruleaction"}),
        ("Reason", "Reason Shown to Reviewers", "memo", {"max": 2000}),
        ("RuleText", "Rule Text for AI Context", "memo", {"max": 4000}),
    ],
}

SECURITYREVIEW = {
    "schema": "sams_SecurityReview",
    "display": "Security Review",
    "plural": "Security Reviews",
    "description": "Security and connector review for an agentic use case.",
    "primary": ("Name", "Title", 200),
    "columns": [
        ("ReviewNumber", "Review ID", "autonumber", {"format": "SR-{SEQNUM:5}"}),
        ("Status", "Status", "choice", {"set": "sams_securityreviewstatus", "default": SEC_REVIEW_STATUS["Triage"]}),
        ("RequiresReview", "Requires Security Review", "bool", {}),
        ("Blocked", "Blocked by Rule", "bool", {}),
        ("TriggeredRules", "Triggered Rules", "memo", {"max": 10000}),
        ("Summary", "Triage Summary", "memo", {"max": 10000}),
        ("Guardrails", "Guardrails", "memo", {"max": 10000}),
        ("Conditions", "Approval Conditions", "memo", {"max": 4000}),
        ("Decision", "Decision", "choice", {"set": "sams_securitydecision"}),
        ("Reviewer", "Reviewer", "email", {}),
        ("DecisionDate", "Decision Date", "date", {}),
        ("DueDate", "Due Date", "date", {}),
        ("TriagedOn", "Triaged On", "date", {}),
    ],
}

CONNECTORASSESSMENT = {
    "schema": "sams_ConnectorAssessment",
    "display": "Connector Assessment",
    "plural": "Connector Assessments",
    "description": "Per-connector governance assessment for a use case (registry or AI vetting agent).",
    "primary": ("Name", "Title", 200),
    "columns": [
        ("Source", "Assessment Source", "choice", {"set": "sams_assessmentsource"}),
        ("ScenarioType", "Scenario Type", "choice", {"set": "sams_scenariotype"}),
        ("RequestReason", "Request Reason", "memo", {"max": 2000}),
        ("ConnectorType", "Connector Type", "choice", {"set": "sams_connectortype"}),
        ("EndpointScope", "Endpoint Scope", "choice", {"set": "sams_endpointscope"}),
        ("EndpointFlexibility", "Endpoint Flexibility", "choice", {"set": "sams_endpointflexibility"}),
        ("DataMovement", "Data Movement Capability", "choice", {"set": "sams_datamovement"}),
        ("AuthenticationModel", "Authentication Model", "string", {"max": 200}),
        ("AdminGovernanceAuditability", "Admin Governance and Auditability", "memo", {"max": 2000}),
        ("EndpointFilteringAvailable", "Endpoint Filtering Available", "choice", {"set": "sams_controlstate"}),
        ("EndpointFilteringImplemented", "Endpoint Filtering Implemented", "choice", {"set": "sams_controlstate"}),
        ("ActionControlAvailable", "Action Control Available", "choice", {"set": "sams_controlstate"}),
        ("ActionControlImplemented", "Action Control Implemented", "choice", {"set": "sams_controlstate"}),
        ("AIGovernanceClass", "AI Governance Class", "string", {"max": 50}),
        ("InheritedPlacements", "Inherited Eligible Placements", "memo", {"max": 2000}),
        ("PlacementAssessment", "Requested Placement Assessment", "choice", {"set": "sams_placementassessment"}),
        ("FinalRecommendation", "Final AI Recommendation", "memo", {"max": 4000}),
        ("BusinessUserAction", "Business User Action", "memo", {"max": 2000}),
        ("AIConfidence", "AI Confidence", "choice", {"set": "sams_level"}),
        ("FieldsRequiringValidation", "Fields Requiring Validation", "memo", {"max": 4000}),
        ("EvidenceSourceNotes", "Evidence Source Notes", "memo", {"max": 4000}),
        ("RequiresReview", "Requires Security Review", "bool", {}),
        ("TriggeredRules", "Triggered Rules", "memo", {"max": 4000}),
        ("ReviewerDecision", "Reviewer Decision", "choice", {"set": "sams_securitydecision"}),
        ("ReviewerNotes", "Reviewer Notes", "memo", {"max": 4000}),
    ],
}

TABLES = [GOVERNANCECLASS, CONNECTOR, GOVERNANCERULE, SECURITYREVIEW, CONNECTORASSESSMENT]

CASCADE_PARENT = {"Assign": "Cascade", "Delete": "Cascade", "Merge": "NoCascade", "Reparent": "Cascade",
                  "Share": "Cascade", "Unshare": "Cascade", "RollupView": "NoCascade"}
REFERENCE = {"Assign": "NoCascade", "Delete": "RemoveLink", "Merge": "NoCascade", "Reparent": "NoCascade",
             "Share": "NoCascade", "Unshare": "NoCascade", "RollupView": "NoCascade"}

# (relationship schema, referenced table, referencing table, lookup schema, lookup display, cascade)
RELATIONSHIPS = [
    ("sams_GovClass_Connector_MinimumFloor", "sams_governanceclass", "sams_connector",
     "sams_MinimumFloorId", "Minimum DLP Floor", REFERENCE),
    ("sams_GovClass_Rule_Threshold", "sams_governanceclass", "sams_governancerule",
     "sams_ClassThresholdId", "Class Threshold", REFERENCE),
    ("sams_Connector_Rule", "sams_connector", "sams_governancerule",
     "sams_ConnectorId_Rule", "Connector", REFERENCE),
    ("sams_UseCase_SecurityReview", "sams_usecase", "sams_securityreview",
     "sams_UseCaseId_Review", "Use Case", CASCADE_PARENT),
    ("sams_GovClass_Review_RequiredClass", "sams_governanceclass", "sams_securityreview",
     "sams_RequiredClassId", "Minimum Environment Class", REFERENCE),
    ("sams_UseCase_ConnectorAssessment", "sams_usecase", "sams_connectorassessment",
     "sams_UseCaseId_Assessment", "Use Case", CASCADE_PARENT),
    ("sams_SecurityReview_ConnectorAssessment", "sams_securityreview", "sams_connectorassessment",
     "sams_SecurityReviewId", "Security Review", REFERENCE),
    ("sams_UseCaseSystem_ConnectorAssessment", "sams_usecasesystem", "sams_connectorassessment",
     "sams_UseCaseSystemId", "Target System", REFERENCE),
    ("sams_Connector_ConnectorAssessment", "sams_connector", "sams_connectorassessment",
     "sams_ConnectorId_Assessment", "Connector", REFERENCE),
    ("sams_GovClass_Assessment_Floor", "sams_governanceclass", "sams_connectorassessment",
     "sams_RecommendedFloorId", "Recommended DLP Floor", REFERENCE),
    ("sams_GovClass_Assessment_Requested", "sams_governanceclass", "sams_connectorassessment",
     "sams_RequestedClassId", "Requested DLP Class", REFERENCE),
    ("sams_Connector_UseCaseSystem", "sams_connector", "sams_usecasesystem",
     "sams_ConnectorId_System", "Connector", REFERENCE),
]

ADDITIONAL_USECASE_COLUMNS = [
    ("SecurityStatus", "Security Review Status", "choice", {"set": "sams_securityreviewstatus"}),
    ("TriageRequestedOn", "Security Triage Requested On", "string", {"max": 40}),
]
