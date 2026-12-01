"""Generate portable solution-aware security flows from one small source."""

import argparse
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5
from schema_def import CHOICES as BASE_CHOICES
from security_schema_def import CHOICES as SECURITY_CHOICES

B = 726410000
CONNECTION = "shared_commondataserviceforapps"
REFERENCE = "sams_dataversegovernancev2"
API = f"/providers/Microsoft.PowerApps/apis/{CONNECTION}"
FLOWS = {
    "triage": "Security Review v2 - Assessment Triage",
    "rescan": "Security Review v2 - Initiative Rescan",
    "decision": "Security Review v2 - Human Decision",
}


def connector(operation, parameters, after=None):
    return {
        "type": "OpenApiConnection",
        "inputs": {
            "host": {"apiId": API, "connectionName": CONNECTION, "connectionReferenceName": CONNECTION, "operationId": operation},
            "parameters": parameters,
            "authentication": "@parameters('$authentication')",
            **({"retryPolicy": {"type": "none"}} if operation == "CreateRecord" else {}),
        },
        "runAfter": {after: ["Succeeded"]} if after else {},
    }


def get(table, record_id, after=None, select=None):
    parameters = {"entityName": table, "recordId": record_id}
    if select:
        parameters["$select"] = select
    return connector("GetItem", parameters, after)


def update(table, record_id, fields, after=None):
    return connector("UpdateOnlyRecord", {"entityName": table, "recordId": record_id, **{f"item/{name}": value for name, value in fields.items()}}, after)


def initialize(name, kind, value, after=None):
    return {"type": "InitializeVariable", "inputs": {"variables": [{"name": name, "type": kind, "value": value}]}, "runAfter": {after: ["Succeeded"]} if after else {}}


def set_variable(name, value, after=None):
    return {"type": "SetVariable", "inputs": {"name": name, "value": value}, "runAfter": {after: ["Succeeded"]} if after else {}}


def append(name, value, after=None):
    return {"type": "AppendToArrayVariable", "inputs": {"name": name, "value": value}, "runAfter": {after: ["Succeeded"]} if after else {}}


def condition(expression, actions, otherwise=None, after=None):
    return {"type": "If", "expression": expression, "actions": actions, "else": {"actions": otherwise or {}}, "runAfter": {after: ["Succeeded"]} if after else {}}


def loop(expression, actions, after=None):
    return {"type": "Foreach", "foreach": expression, "actions": actions, "runtimeConfiguration": {"concurrency": {"repetitions": 1}}, "runAfter": {after: ["Succeeded"]} if after else {}}


def quoted(value):
    return "'" + value.replace("'", "''") + "'"


def normalized_choice(value):
    return f"toLower(trim(coalesce({value},'')))"


def choice_match(value, configured, options):
    normalized = normalized_choice(configured)
    matches = [
        f"and(equals(string({value}),{quoted(str(number))}),contains(createArray({quoted(str(number))},{quoted(label.lower())}),{normalized}))"
        for number, label in options
    ]
    return "or(" + ",".join(matches) + ")"


def known_choice(configured, options):
    aliases = [alias for number, label in options for alias in [str(number), label.lower()]]
    return f"contains(createArray({','.join(quoted(alias) for alias in aliases)}),{normalized_choice(configured)})"


def definition(table, message, filtering=None):
    subscription = {"entityname": table, "scope": 4, "message": message}
    if filtering:
        subscription["filteringattributes"] = filtering
    return {
        "$schema": "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#",
        "contentVersion": "2.0.0.0",
        "parameters": {"$authentication": {"type": "SecureObject", "defaultValue": {}}, "$connections": {"type": "Object", "defaultValue": {}}},
        "triggers": {"When_input_changes": {
            "type": "OpenApiConnectionWebhook",
            "inputs": {"host": {"apiId": API, "connectionName": CONNECTION, "connectionReferenceName": CONNECTION, "operationId": "SubscribeWebhookTrigger"}, "parameters": {"subscriptionRequest": subscription}, "authentication": "@parameters('$authentication')"},
            "runtimeConfiguration": {"concurrency": {"runs": 1}},
        }},
        "actions": {},
        "outputs": {},
    }


EXPAND = "sams_ConnectorId_Assessment($select=sams_name,sams_registrystatus,sams_humanverified,sams_illustrativeonly,sams_connectortype,_sams_minimumfloorid_value;$expand=sams_MinimumFloorId($select=sams_rank,sams_code)),sams_RequestedClassId($select=sams_rank,sams_code)"
ASSESSMENT_FIELDS = "sams_connectorassessmentid,_sams_connectorid_assessment_value,_sams_requestedclassid_value,sams_aiconfidence,sams_inputrevision"


def triage():
    result = definition("sams_connectorassessment", 4, "sams_inputrevision,sams_name,sams_aiconfidence,sams_requestreason,sams_scenariotype")
    result["triggers"]["When_input_changes"]["conditions"] = [{"expression": "@not(equals(triggerBody()?['sams_planprotocol'],3))"}]
    result["contentVersion"] = "2.0.0.1"
    actions = result["actions"]
    previous = None
    for name, kind, value in [
        ("Reasons", "array", []), ("RowReasons", "array", []), ("Blocked", "boolean", False),
        ("RowBlocked", "boolean", False), ("ReviewId", "string", ""), ("HighestRank", "integer", 0), ("HighestClassId", "string", ""),
    ]:
        key = f"Initialize_{name}"; actions[key] = initialize(name, kind, value, previous); previous = key
    work = {
        "Get_triggering_assessment": get("sams_connectorassessments", "@triggerBody()?['sams_connectorassessmentid']"),
        "Get_use_case": get("sams_usecases", "@body('Get_triggering_assessment')?['_sams_usecaseid_assessment_value']", "Get_triggering_assessment"),
        "List_assessments": connector("ListRecords", {"entityName": "sams_connectorassessments", "$filter": "_sams_usecaseid_assessment_value eq @{body('Get_use_case')?['sams_usecaseid']}", "$select": ASSESSMENT_FIELDS, "$expand": EXPAND}, "Get_use_case"),
        "List_rules": connector("ListRecords", {"entityName": "sams_governancerules", "$filter": "sams_active eq true", "$orderby": "sams_priority asc", "$expand": "sams_ClassThresholdId($select=sams_rank)"}, "List_assessments"),
        "List_write_systems": connector("ListRecords", {"entityName": "sams_usecasesystems", "$filter": f"_sams_usecaseid_value eq @{{body('Get_use_case')?['sams_usecaseid']}} and (sams_access eq {B + 1} or sams_access eq {B + 2})", "$select": "sams_usecasesystemid"}, "List_rules"),
        "List_existing_reviews": connector("ListRecords", {"entityName": "sams_securityreviews", "$filter": "_sams_usecaseid_review_value eq @{body('Get_use_case')?['sams_usecaseid']}", "$select": "sams_securityreviewid", "$orderby": "createdon desc", "$top": 1}, "List_write_systems"),
        "Choose_review": condition({"greater": ["@length(body('List_existing_reviews')?['value'])", 0]}, {
            "Reuse_review": set_variable("ReviewId", "@first(body('List_existing_reviews')?['value'])?['sams_securityreviewid']"),
        }, {
            "Create_review": connector("CreateRecord", {"entityName": "sams_securityreviews", "item/sams_name": "@concat('Security review: ',body('Get_use_case')?['sams_name'])", "item/sams_status": B + 1, "item/sams_requiresreview": True, "item/sams_UseCaseId_Review@odata.bind": "@concat('/sams_usecases(',body('Get_use_case')?['sams_usecaseid'],')')"}),
            "New_review_id": set_variable("ReviewId", "@body('Create_review')?['sams_securityreviewid']", "Create_review"),
        }, "List_existing_reviews"),
    }
    row = "items('Evaluate_assessments')"
    con = row + "?['sams_ConnectorId_Assessment']"
    floor = con + "?['sams_MinimumFloorId']?['sams_rank']"
    requested = row + "?['sams_RequestedClassId']?['sams_rank']"
    row_actions = {
        "Reset_row_reasons": set_variable("RowReasons", []),
        "Reset_row_block": set_variable("RowBlocked", False, "Reset_row_reasons"),
        "Require_customer_verification": condition({"or": [
            {"not": {"equals": [f"@{con}?['sams_humanverified']", True]}},
            {"not": {"equals": [f"@{con}?['sams_registrystatus']", B]}},
        ]}, {"Reason_unverified": append("RowReasons", "Connector is not approved and human-verified for this customer.")}, after="Reset_row_block"),
        "Require_known_classes": condition({"or": [{"equals": [f"@{floor}", None]}, {"equals": [f"@{requested}", None]}]}, {
            "Reason_unknown_class": append("RowReasons", "Minimum connector floor or requested class is unknown; governance classification is required."),
        }, after="Require_customer_verification"),
        "Enforce_minimum_floor": condition({"or": [
            {"less": [f"@int(coalesce({requested},0))", f"@int(coalesce({floor},0))"]},
            {"equals": [f"@{con}?['sams_registrystatus']", B + 3]},
            {"equals": [f"@{con}?['sams_registrystatus']", B + 4]},
        ]}, {
            "Reason_blocked": append("RowReasons", "Blocked/retired connector or requested placement below its minimum class floor."),
            "Set_row_blocked": set_variable("RowBlocked", True, "Reason_blocked"),
            "Set_case_blocked": set_variable("Blocked", True, "Set_row_blocked"),
        }, after="Require_known_classes"),
        "Track_highest_floor": condition({"greater": [f"@int(coalesce({floor},0))", "@variables('HighestRank')"]}, {
            "Set_highest_rank": set_variable("HighestRank", f"@int({floor})"),
            "Set_highest_class": set_variable("HighestClassId", f"@{con}?['_sams_minimumfloorid_value']", "Set_highest_rank"),
        }, after="Enforce_minimum_floor"),
    }
    rule = "items('Evaluate_rules')"
    configured = rule + "?['sams_conditionvalue']"
    sensitivity_options = BASE_CHOICES["sams_sensitivity"][1]
    connector_options = SECURITY_CHOICES["sams_connectortype"][1]
    connector_comparison = choice_match(con + "?['sams_connectortype']", configured, connector_options)
    sensitivity_comparison = choice_match("body('Get_use_case')?['sams_sensitivity']", configured, sensitivity_options)
    matching = [
        f"and(equals({rule}?['sams_conditiontype'],{B}),greaterOrEquals(int(coalesce({floor},0)),int(coalesce({rule}?['sams_ClassThresholdId']?['sams_rank'],999))))",
        f"and(equals({rule}?['sams_conditiontype'],{B+1}),or(not(equals({con}?['sams_registrystatus'],{B})),not(equals({con}?['sams_humanverified'],true))))",
        f"and(equals({rule}?['sams_conditiontype'],{B+2}),equals({rule}?['_sams_connectorid_rule_value'],{row}?['_sams_connectorid_assessment_value']))",
        f"and(equals({rule}?['sams_conditiontype'],{B+3}),{connector_comparison})",
        f"and(equals({rule}?['sams_conditiontype'],{B+4}),or(equals(body('Get_use_case')?['sams_audience'],{B+1}),equals(body('Get_use_case')?['sams_audience'],{B+2})))",
        f"and(equals({rule}?['sams_conditiontype'],{B+5}),or({sensitivity_comparison},equals(body('Get_use_case')?['sams_sensitivity'],null),and(empty({rule}?['sams_conditionvalue']),greater(int(coalesce(body('Get_use_case')?['sams_sensitivity'],0)),{B}))))",
        f"and(equals({rule}?['sams_conditiontype'],{B+6}),greater(length(body('List_write_systems')?['value']),0))",
        f"and(equals({rule}?['sams_conditiontype'],{B+7}),or(equals({row}?['sams_aiconfidence'],null),equals({row}?['sams_aiconfidence'],{B})))",
    ]
    row_actions["Evaluate_rules"] = loop("@body('List_rules')?['value']", {
        "Require_valid_rule_configuration": condition({"or": [
            {"equals": [f"@{rule}?['sams_conditiontype']", None]},
            {"less": [f"@int(coalesce({rule}?['sams_conditiontype'],0))", B]},
            {"greater": [f"@int(coalesce({rule}?['sams_conditiontype'],0))", B + 7]},
            {"and": [{"equals": [f"@{rule}?['sams_conditiontype']", B]}, {"equals": [f"@{rule}?['sams_ClassThresholdId']?['sams_rank']", None]}]},
            {"equals": [f"@and(equals({rule}?['sams_conditiontype'],{B+3}),not({known_choice(configured, connector_options)}))", True]},
            {"equals": [f"@and(equals({rule}?['sams_conditiontype'],{B+5}),not(empty({configured})),not({known_choice(configured, sensitivity_options)}))", True]},
        ]}, {"Reason_invalid_rule": append("RowReasons", "An active governance rule has missing/unsupported configuration; administrator review required.")}),
        "If_rule_matches": condition({"equals": ["@or(" + ",".join(matching) + ")", True]}, {
            "If_action_requires_attention": condition({"not": {"equals": [f"@{rule}?['sams_ruleaction']", B + 3]}}, {
                "Append_rule_reason": append("RowReasons", f"@coalesce({rule}?['sams_reason'],{rule}?['sams_name'],'Governance rule requires review.')"),
                "If_action_blocks": condition({"equals": [f"@{rule}?['sams_ruleaction']", B + 2]}, {
                    "Block_row_from_rule": set_variable("RowBlocked", True),
                    "Block_case_from_rule": set_variable("Blocked", True, "Block_row_from_rule"),
                }, after="Append_rule_reason"),
            }),
        }, after="Require_valid_rule_configuration"),
    }, "Track_highest_floor")
    row_actions["Collect_case_reasons"] = condition({"greater": ["@length(variables('RowReasons'))", 0]}, {
        "Append_assessment_reasons": append("Reasons", f"@concat(coalesce({con}?['sams_name'],'Unknown connector'),': ',join(variables('RowReasons'),'; '))"),
    }, after="Evaluate_rules")
    row_actions["Write_assessment_result"] = update("sams_connectorassessments", f"@{row}?['sams_connectorassessmentid']", {
        "sams_requiresreview": "@greater(length(variables('RowReasons')),0)",
        "sams_triggeredrules": "@join(variables('RowReasons'),'; ')",
        "sams_triageerror": None,
        "sams_placementassessment": f"@if(variables('RowBlocked'),{B+2},if(greater(length(variables('RowReasons')),0),{B+4},{B}))",
        "sams_SecurityReviewId@odata.bind": "@concat('/sams_securityreviews(',variables('ReviewId'),')')",
    }, "Collect_case_reasons")
    work["Evaluate_assessments"] = loop("@body('List_assessments')?['value']", row_actions, "Choose_review")
    work["Write_review_result"] = update("sams_securityreviews", "@variables('ReviewId')", {
        "sams_status": f"@if(greater(length(variables('Reasons')),0),{B+1},{B})",
        "sams_requiresreview": "@greater(length(variables('Reasons')),0)", "sams_blocked": "@variables('Blocked')",
        "sams_triggeredrules": "@join(variables('Reasons'),' | ')", "sams_summary": "@if(greater(length(variables('Reasons')),0),'Human security review required. Resolve classification and placement before approval.','All current connector placements passed configured triage. This is not a DLP policy change.')",
        "sams_triagedon": "@utcNow()",
    }, "Evaluate_assessments")
    work["Stamp_use_case"] = update("sams_usecases", "@body('Get_use_case')?['sams_usecaseid']", {
        "sams_securitystatus": f"@if(greater(length(variables('Reasons')),0),{B+1},{B})",
    }, "Write_review_result")
    actions["Triage"] = {"type": "Scope", "actions": work, "runAfter": {previous: ["Succeeded"]}}
    failure = update("sams_connectorassessments", "@triggerBody()?['sams_connectorassessmentid']", {
        "sams_requiresreview": True, "sams_triageerror": "@concat('Triage failed. Review flow run ',workflow()?['run']?['name'],'. No clearance is implied.')",
    })
    actions["Report_failure"] = {"type": "Scope", "actions": {"Write_failure": failure, "Fail_run": {"type": "Terminate", "inputs": {"runStatus": "Failed", "runError": {"code": "TriageFailed", "message": "See triage scope and assessment error marker."}}, "runAfter": {"Write_failure": ["Succeeded", "Failed", "TimedOut"]}}}, "runAfter": {"Triage": ["Failed", "TimedOut"]}}
    return result


def rescan():
    result = definition("sams_usecase", 3, "sams_audience,sams_sensitivity,sams_triagerequestedon")
    result["triggers"]["When_input_changes"]["conditions"] = [{"expression": "@not(equals(triggerBody()?['sams_assessmentjourneyversion'],3))"}]
    result["actions"] = {
        "List_assessments": connector("ListRecords", {"entityName": "sams_connectorassessments", "$filter": "_sams_usecaseid_assessment_value eq @{triggerBody()?['sams_usecaseid']}", "$select": "sams_connectorassessmentid"}),
        "Request_retriage": loop("@body('List_assessments')?['value']", {
            "Revise_input": update("sams_connectorassessments", "@items('Request_retriage')?['sams_connectorassessmentid']", {"sams_inputrevision": "@guid()"}),
        }, "List_assessments"),
    }
    return result


def invalid_placement_expression(row="item()"):
    con = row + "?['sams_ConnectorId_Assessment']"
    return (
        f"@or(equals({con}?['sams_illustrativeonly'],true),or(not(equals({con}?['sams_humanverified'],true)),not(equals({con}?['sams_registrystatus'],{B})),"
        f"equals({con}?['sams_MinimumFloorId']?['sams_rank'],null),equals({row}?['sams_RequestedClassId']?['sams_rank'],null),"
        f"less(int(coalesce({row}?['sams_RequestedClassId']?['sams_rank'],0)),int(coalesce({con}?['sams_MinimumFloorId']?['sams_rank'],0))),not(empty({row}?['sams_triageerror']))))"
    )


def decision():
    result = definition("sams_securitydecisionrequest", 1)
    result["triggers"]["When_input_changes"]["conditions"] = []
    result["contentVersion"] = "2.2.0.0"
    actions = result["actions"]
    actions["Get_request"] = get("sams_securitydecisionrequests", "@triggerBody()?['sams_securitydecisionrequestid']")
    work = {
        "Get_review": get("sams_securityreviews", "@body('Get_request')?['_sams_securityreviewid_value']"),
        "Get_current_case": get("sams_usecases", "@body('Get_review')?['_sams_usecaseid_review_value']", "Get_review", "sams_assessmentcycle,sams_assessmentjourneyversion,sams_assessmentsecurityrequired,sams_platformreviewstate,sams_platformreviewdecision,sams_platformchecklistcount,sams_securitycheckliststate,sams_securitychecklistcount,sams_decisionrecordedon"),
        "Get_requester": get("systemusers", "@body('Get_request')?['_createdby_value']", "Get_current_case", "internalemailaddress,domainname,isdisabled"),
        "List_assessments_for_decision": connector("ListRecords", {"entityName": "sams_connectorassessments", "$filter": "_sams_usecaseid_assessment_value eq @{body('Get_review')?['_sams_usecaseid_review_value']}", "$select": ASSESSMENT_FIELDS + ",sams_triageerror", "$expand": EXPAND}, "Get_requester"),
    }
    work["Invalid_placements"] = {"type": "Query", "inputs": {"from": "@body('List_assessments_for_decision')?['value']", "where": invalid_placement_expression()}, "runAfter": {"List_assessments_for_decision": ["Succeeded"]}}
    stage = "body('Get_request')?['sams_requestedstage']"
    approving = f"or(equals({stage},{B+5}),equals({stage},{B+6}),equals({stage},{B+8}))"
    cycle_invalid = f"and(not(empty(body('Get_current_case')?['sams_assessmentcycle'])),or(not(equals(body('Get_request')?['sams_assessmentcycle'],body('Get_current_case')?['sams_assessmentcycle'])),not(equals(body('Get_current_case')?['sams_assessmentsecurityrequired'],true)),not(equals(body('Get_current_case')?['sams_platformreviewstate'],{B+4})),not(contains(createArray({B},{B+1}),body('Get_current_case')?['sams_platformreviewdecision']))))"
    checklist_invalid = f"and(not(empty(body('Get_current_case')?['sams_assessmentcycle'])),or(not(equals(body('Get_current_case')?['sams_assessmentjourneyversion'],2)),not(empty(body('Get_current_case')?['sams_decisionrecordedon'])),not(equals(body('Get_current_case')?['sams_platformchecklistcount'],4)),and(contains(createArray({B+5},{B+6},{B+7},{B+8}),{stage}),or(not(equals(body('Get_current_case')?['sams_securitycheckliststate'],{B+4})),not(equals(body('Get_current_case')?['sams_securitychecklistcount'],4))))))"
    invalid_request = f"or({cycle_invalid},{checklist_invalid},empty(body('Get_request')?['sams_notes']),equals(body('Get_requester')?['isdisabled'],true),not(contains(createArray({','.join(str(B+i) for i in range(1,9))}),{stage})),and({approving},or(equals(body('Get_review')?['sams_blocked'],true),equals(length(body('List_assessments_for_decision')?['value']),0),greater(length(body('Invalid_placements')),0),empty(body('Get_request')?['sams_guardrails']),and(equals({stage},{B+6}),empty(body('Get_request')?['sams_conditions'])))))"
    work["Validate_human_request"] = condition({"equals": ["@" + invalid_request, True]}, {
        "Reject_request": update("sams_securitydecisionrequests", "@body('Get_request')?['sams_securitydecisionrequestid']", {"sams_processingstatus": B + 2, "sams_processingmessage": "Not applied. Verify current assessment cycle, platform prerequisite, enabled security review, allowed stage, requester, evidence, guardrails, registry approval and all current minimum-floor placements.", "sams_processedon": "@utcNow()"}),
    }, {
        "Apply_review": update("sams_securityreviews", "@body('Get_review')?['sams_securityreviewid']", {
            "sams_status": "@" + stage, "sams_guardrails": "@body('Get_request')?['sams_guardrails']", "sams_conditions": "@body('Get_request')?['sams_conditions']",
            "sams_decision": f"@if(equals({stage},{B+5}),{B},if(equals({stage},{B+6}),{B+1},if(equals({stage},{B+7}),{B+2},null)))",
            "sams_reviewer": "@coalesce(body('Get_requester')?['internalemailaddress'],body('Get_requester')?['domainname'])",
            "sams_decisiondate": f"@if(or(equals({stage},{B+5}),equals({stage},{B+6}),equals({stage},{B+7})),utcNow('yyyy-MM-dd'),null)",
        }),
        "Stamp_decision_on_use_case": update("sams_usecases", "@body('Get_review')?['_sams_usecaseid_review_value']", {"sams_securitystatus": "@" + stage}, "Apply_review"),
        "Confirm_applied": update("sams_securitydecisionrequests", "@body('Get_request')?['sams_securitydecisionrequestid']", {"sams_processingstatus": B + 1, "sams_processingmessage": "@concat('Applied by the security workflow; requester ',body('Get_request')?['_createdby_value'],'. Verify the authoritative review state.')", "sams_processedon": "@utcNow()"}, "Stamp_decision_on_use_case"),
    }, "Invalid_placements")
    actions["Process_decision"] = {"type": "Scope", "actions": work, "runAfter": {"Get_request": ["Succeeded"]}}
    actions["Decision_failed"] = update("sams_securitydecisionrequests", "@triggerBody()?['sams_securitydecisionrequestid']", {
        "sams_processingstatus": B + 3, "sams_processingmessage": "@concat('Processing failed; inspect run ',workflow()?['run']?['name'],'. Do not infer approval.')", "sams_processedon": "@utcNow()",
    })
    actions["Decision_failed"]["runAfter"] = {"Process_decision": ["Failed", "TimedOut"]}
    actions["Fail_decision_run"] = {"type": "Terminate", "inputs": {"runStatus": "Failed", "runError": {"code": "DecisionFailed", "message": "Decision request processing failed; inspect the request and flow run."}}, "runAfter": {"Decision_failed": ["Succeeded", "Failed", "TimedOut"]}}
    return result


def payload(kind):
    return {
        "workflowid": str(uuid5(NAMESPACE_URL, f"urn:agentic-use-case-intake:v2:{kind}")),
        "name": FLOWS[kind],
        "category": 5,
        "type": 1,
        "primaryentity": "none",
        "clientdata": {
            "schemaVersion": "1.0.0.0",
            "properties": {
                "connectionReferences": {CONNECTION: {"runtimeSource": "embedded", "connection": {"connectionReferenceLogicalName": REFERENCE}, "api": {"name": CONNECTION}}},
                "definition": {"triage": triage, "rescan": rescan, "decision": decision}[kind](),
            },
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for kind in FLOWS:
        path = args.output / f"security-{kind}.json"
        path.write_text(json.dumps(payload(kind), indent=2), encoding="utf-8")
        print(f"Generated {path.name}")


if __name__ == "__main__":
    main()
