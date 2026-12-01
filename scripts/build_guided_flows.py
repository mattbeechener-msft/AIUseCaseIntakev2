"""Guided protocol 3 on canonical v2 rows; legacy cycles remain partitioned."""

import argparse
import copy
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

import build_domain_flows as D
from build_v2_flows import B, CONNECTION, REFERENCE, append, connector, definition, get, initialize, loop, set_variable, update
from guided_schema_def import PROTOCOL

FLOWS = {
    "guided-enroll": "Use Case Studio - Guided Intake Enrollment",
    "guided-coordinate": "Use Case Studio - Guided Assessment Coordinator",
    "guided-plan": "Use Case Studio - Validate Connector Plan",
    "guided-connector-decision": "Use Case Studio - Apply Connector Case Decision",
    "guided-domain": "Use Case Studio - Validate Guided Review",
    "guided-catalog": "Use Case Studio - Connector Policy Changes",
    "guided-delivery": "Use Case Studio - Delivery Status Changes",
    "guided-requester-update": "Use Case Studio - Requester Updates",
    "guided-setup": "Use Case Studio - First-run Setup",
}
CASE = "body('Get_case')"
PLAN = "body('Get_plan')"
ROW = "body('Get_review')"
CATALOG = "body('Get_catalog')"
REQUEST = "body('Parse_decision')"
PLAN_FIELDS = [
    "sams_connectorassessmentid", "_sams_usecaseid_assessment_value", "_sams_connectorid_assessment_value",
    "sams_planprotocol", "sams_plancycle", "sams_plantarget", "sams_planrationale", "sams_planincluded", "sams_planchangereason",
    "sams_planinputrevision", "sams_planappliedrevision", "sams_authoritativecase", "sams_authoritativecycle", "sams_authoritativeconnector",
    "sams_appliedincluded", "sams_appliedtarget", "sams_appliedrationale", "sams_appliedchangereason",
    "sams_casedecision", "sams_casedecisioncycle", "sams_casepolicyversion", "sams_casedecisionconditions", "sams_caseacknowledgedcriteria",
]
CATALOG_FIELDS = ["sams_connectorid", "sams_name", "sams_apiname", "sams_approvalpolicy", "sams_approvalrequirements", "sams_catalogaliases", "sams_illustrativeonly", "versionnumber"]
REVIEW_FIELDS = ["sams_domainreviewid", "_sams_usecaseid_value", "sams_domain", "sams_cycle", "sams_authoritativecase", "sams_authoritativecycle", "sams_authoritativedomain", "sams_reviewprotocol", "sams_reviewbasis", "sams_requestedbasis", "sams_reviewstate", "sams_reviewdecision", "sams_appliedstate", "sams_applieddecision", "sams_inputrevision", "sams_appliedrevision", "sams_connectorappliedrevision", "sams_notes", "sams_appliednotes", "sams_conditions", "sams_appliedconditions", "sams_requesterresponse", "sams_appliedrequesterresponse", "sams_securitycontrols", "sams_appliedsecuritycontrols", "sams_reviewedby", "sams_reviewedon", *[f"sams_{prefix}step{i}" for prefix in ["", "applied"] for i in range(1, 5)]]


def base(table, message, filtering=None, guard=None):
    result = definition(table, message, filtering)
    result["contentVersion"] = "2.3.0.0"
    if guard:
        result["triggers"]["When_input_changes"]["conditions"] = [{"expression": "@" + guard}]
    return result


def parsed(content, schema):
    # Official ParseJson shape: inputs.content / inputs.schema / runAfter.
    return {"type": "ParseJson", "inputs": {"content": content, "schema": schema}, "runAfter": {}}


TEXT_LIST = {"type": "array", "items": {"type": "string"}, "maxItems": 100}
DECISION_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["planId", "useCaseId", "cycle", "catalogRevision", "revision", "outcome", "notes", "conditions"],
    "properties": {
        **{name: {"type": "string", "minLength": 36, "maxLength": 36} for name in ["planId", "useCaseId", "cycle", "revision"]},
        "catalogRevision": {"type": "string", "minLength": 1, "maxLength": 80},
        "outcome": {"type": "string", "enum": ["approved", "conditional", "declined"]},
        "notes": {"type": "string", "minLength": 1, "maxLength": 4000},
        "conditions": {"type": "string", "maxLength": 4000},
        "acknowledgedRequirements": TEXT_LIST,
    },
}


def row_binding(row, case):
    return f"and(equals({row}?['sams_authoritativecase'],{row}?['_sams_usecaseid_value']),equals({row}?['sams_authoritativecycle'],{row}?['sams_cycle']),equals({row}?['sams_authoritativedomain'],{row}?['sams_domain']),equals({row}?['sams_authoritativecase'],{case}?['sams_usecaseid']),equals({row}?['sams_authoritativecycle'],{case}?['sams_assessmentcycle']),equals({row}?['sams_reviewprotocol'],3))"


def active_case(case=CASE):
    # A decided case accepts stage work again only while an update is pending (a review or the decision was reopened).
    return f"and(equals({case}?['sams_assessmentjourneyversion'],3),not(empty({case}?['sams_assessmentcycle'])),or(empty({case}?['sams_decisionrecordedon']),not(equals({case}?['sams_decisionreviewstate'],{B+4}))))"


def isolated_policy(case=CASE, catalog=CATALOG):
    return f"or(not(equals({catalog}?['sams_illustrativeonly'],true)),equals({case}?['sams_illustrativeonly'],true))"


def review_list(case, cycle, domain=None, fields=None):
    where = f"sams_authoritativecase eq '@{{{case}}}' and sams_authoritativecycle eq '@{{{cycle}}}'"
    if domain is not None:
        where += f" and sams_authoritativedomain eq {domain}"
    return D.listed("sams_domainreviews", fields or REVIEW_FIELDS, where)


def reject_plan(message):
    return update("sams_connectorassessments", "@triggerBody()?['sams_connectorassessmentid']", {"sams_planprocessedrevision": "@triggerBody()?['sams_planinputrevision']", "sams_planprocessingmessage": message})


def plan():
    result = base("sams_connectorassessment", 4, "sams_planinputrevision", "equals(triggerBody()?['sams_planprotocol'],3)")
    valid = (
        f"and({active_case()},equals({PLAN}?['sams_planprotocol'],3),"
        f"equals({PLAN}?['sams_plancycle'],{CASE}?['sams_assessmentcycle']),"
        f"not(equals({CASE}?['sams_platformreviewstate'],{B+4})),not(equals(body('Get_actor')?['isdisabled'],true)),"
        f"equals({CATALOG}?['sams_connectorid'],{PLAN}?['_sams_connectorid_assessment_value']),{isolated_policy()},"
        f"not(empty(trim(coalesce({PLAN}?['sams_plantarget'],'')))),not(empty(trim(coalesce({PLAN}?['sams_planrationale'],'')))),"
        f"or(equals({PLAN}?['sams_planincluded'],true),not(empty(trim(coalesce({PLAN}?['sams_planchangereason'],''))))),"
        f"or(empty({PLAN}?['sams_authoritativecase']),and(equals({PLAN}?['sams_authoritativecase'],{CASE}?['sams_usecaseid']),equals({PLAN}?['sams_authoritativecycle'],{CASE}?['sams_assessmentcycle']),equals({PLAN}?['sams_authoritativeconnector'],{CATALOG}?['sams_connectorid']))),"
        f"equals(length(body('Find_platform_review')?['value']),1),or(not(equals({PLAN}?['sams_planincluded'],true)),empty(body('Duplicate_included_plans'))))"
    )
    work = {
        "Get_case": get("sams_usecases", f"@{PLAN}?['_sams_usecaseid_assessment_value']"),
        "Get_catalog": get("sams_connectors", f"@{PLAN}?['_sams_connectorid_assessment_value']"),
        "Get_actor": get("systemusers", "@triggerBody()?['_modifiedby_value']", select="internalemailaddress,domainname,isdisabled"),
        "Find_platform_review": review_list(f"{CASE}?['sams_usecaseid']", f"{CASE}?['sams_assessmentcycle']", B),
        "List_same_connector": D.listed("sams_connectorassessments", PLAN_FIELDS, f"_sams_usecaseid_assessment_value eq @{{{CASE}?['sams_usecaseid']}} and sams_plancycle eq '@{{{CASE}?['sams_assessmentcycle']}}' and _sams_connectorid_assessment_value eq @{{{CATALOG}?['sams_connectorid']}}"),
        "Duplicate_included_plans": D.query("@body('List_same_connector')?['value']", f"and(not(equals(item()?['sams_connectorassessmentid'],{PLAN}?['sams_connectorassessmentid'])),equals(item()?['sams_planincluded'],true),equals(toLower(trim(coalesce(item()?['sams_plantarget'],''))),toLower(trim(coalesce({PLAN}?['sams_plantarget'],'')))))"),
        "Validate_plan": D.truth(valid, {
            "Record_validated_plan": update("sams_connectorassessments", f"@{PLAN}?['sams_connectorassessmentid']", {
                "sams_authoritativecase": f"@{CASE}?['sams_usecaseid']", "sams_authoritativecycle": f"@{CASE}?['sams_assessmentcycle']",
                "sams_authoritativeconnector": f"@{CATALOG}?['sams_connectorid']", "sams_appliedincluded": f"@equals({PLAN}?['sams_planincluded'],true)",
                "sams_appliedtarget": f"@trim({PLAN}?['sams_plantarget'])", "sams_appliedrationale": f"@trim({PLAN}?['sams_planrationale'])",
                "sams_appliedchangereason": f"@coalesce({PLAN}?['sams_planchangereason'],'')",
                "sams_planorigin": f"@if(empty({PLAN}?['sams_planorigin']),'platform',{PLAN}?['sams_planorigin'])",
                "sams_planappliedrevision": f"@{PLAN}?['sams_planinputrevision']", "sams_planprocessedrevision": f"@{PLAN}?['sams_planinputrevision']",
                "sams_planprocessingmessage": "Connector scope validated. Case approval, where required, remains separate.",
                "sams_casedecision": None, "sams_casedecisioncycle": None, "sams_casepolicyversion": None,
                "sams_casedecisionconditions": None, "sams_caseacknowledgedcriteria": None,
            }),
            # Solutioning changes its own connector scope while its stage is open. The change is confirmed in the background,
            # often after the reviewer has moved on with Save & continue, so the Systems & connectors tick stays; the hand-off
            # tick and draft outcome are confirmed again. The review basis is kept so the next save is not rejected as stale.
            "Invalidate_scope_acknowledgment": update("sams_domainreviews", "@first(body('Find_platform_review')?['value'])?['sams_domainreviewid']", {
                "sams_step4": False, "sams_appliedstep4": False,
                "sams_applieddecision": None, "sams_reviewdecision": None, "sams_processingmessage": "Connector scope changed. Check the overall recommendation again before completing.",
            }),
            "Recalculate_case": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_assessmentrefreshrevision": "@guid()"}),
        }, {"Reject_plan": reject_plan("Not applied. Check the active cycle, Solutioning stage, immutable case/catalog binding, scope, duplicates and illustrative restrictions.")}),
    }
    result["actions"] = D.chain({
        "Get_plan": get("sams_connectorassessments", "@triggerBody()?['sams_connectorassessmentid']"),
        "Current_plan_revision": D.truth(f"and(not(empty({PLAN}?['sams_planinputrevision'])),equals({PLAN}?['sams_planinputrevision'],triggerBody()?['sams_planinputrevision']),not(equals({PLAN}?['sams_planinputrevision'],{PLAN}?['sams_planappliedrevision'])))", {"Process_plan": D.scope(work)}),
    })
    result["actions"]["Plan_failed"] = reject_plan("@concat('Plan processing failed. Inspect run ',workflow()?['run']?['name'],'. No inclusion was inferred.')")
    result["actions"]["Plan_failed"]["runAfter"] = {"Current_plan_revision": ["Failed", "TimedOut"]}
    return result


def connector_decision():
    result = base("sams_domainreview", 3, "sams_connectordecisionrevision", "equals(triggerBody()?['sams_reviewprotocol'],3)")
    owner = f"if(equals({CASE}?['sams_assessmentsecurityrequired'],true),{B+3},{B})"
    ready = f"if(equals({CASE}?['sams_assessmentsecurityrequired'],true),and(equals({CASE}?['sams_platformreviewstate'],{B+4}),not(equals({CASE}?['sams_securitycheckliststate'],{B+4}))),not(equals({CASE}?['sams_platformreviewstate'],{B+4})))"
    allowed_policy = D.member(CATALOG + "?['sams_approvalpolicy']", [B + 1, B + 2])
    valid = (
        f"and({active_case()},{row_binding(ROW,CASE)},equals({ROW}?['sams_authoritativedomain'],{owner}),{ready},"
        f"equals({REQUEST}?['revision'],{ROW}?['sams_connectordecisionrevision']),equals({REQUEST}?['useCaseId'],{CASE}?['sams_usecaseid']),equals({REQUEST}?['cycle'],{CASE}?['sams_assessmentcycle']),"
        f"equals({PLAN}?['sams_planprotocol'],3),equals({PLAN}?['sams_authoritativecase'],{CASE}?['sams_usecaseid']),equals({PLAN}?['_sams_usecaseid_assessment_value'],{CASE}?['sams_usecaseid']),"
        f"equals({PLAN}?['sams_authoritativecycle'],{CASE}?['sams_assessmentcycle']),equals({PLAN}?['sams_planappliedrevision'],{PLAN}?['sams_planinputrevision']),equals({PLAN}?['sams_appliedincluded'],true),"
        f"equals({PLAN}?['sams_authoritativeconnector'],{CATALOG}?['sams_connectorid']),equals({PLAN}?['_sams_connectorid_assessment_value'],{CATALOG}?['sams_connectorid']),"
        f"{allowed_policy},{isolated_policy()},equals({REQUEST}?['catalogRevision'],string({CATALOG}?['versionnumber'])),"
        f"not(equals(body('Get_actor')?['isdisabled'],true)),not(empty(trim({REQUEST}?['notes']))),"
        f"or(not(equals({REQUEST}?['outcome'],'approved')),empty(body('Outstanding_criteria'))),"
        f"or(not(equals({REQUEST}?['outcome'],'conditional')),not(empty(trim({REQUEST}?['conditions'])))),lessOrEquals(length(outputs('Public_connector_conditions')),8000))"
    )
    work = {
        "Get_case": get("sams_usecases", f"@{ROW}?['sams_authoritativecase']"),
        "Parse_decision": parsed(f"@{ROW}?['sams_connectordecisionrequest']", DECISION_SCHEMA),
        "Get_plan": get("sams_connectorassessments", f"@{REQUEST}?['planId']"),
        "Get_catalog": get("sams_connectors", f"@{PLAN}?['sams_authoritativeconnector']"),
        "Get_actor": get("systemusers", "@triggerBody()?['_modifiedby_value']", select="internalemailaddress,domainname,isdisabled"),
        "Parse_criteria": parsed(f"@if(empty({CATALOG}?['sams_approvalrequirements']),'[]',{CATALOG}?['sams_approvalrequirements'])", TEXT_LIST),
        "Outstanding_criteria": D.query("@body('Parse_criteria')", f"not(contains(coalesce({REQUEST}?['acknowledgedRequirements'],json('[]')),item()))"),
        "Public_connector_conditions": D.compose(f"@concat(trim({REQUEST}?['conditions']),if(and(equals({REQUEST}?['outcome'],'conditional'),not(empty(body('Outstanding_criteria')))),concat(decodeUriComponent('%0A%0A'),'Required before connector use:',decodeUriComponent('%0A'),'- ',join(body('Outstanding_criteria'),decodeUriComponent('%0A- '))),''))"),
        "Validate_connector_decision": D.truth(valid, {
            "Record_connector_outcome": update("sams_connectorassessments", f"@{PLAN}?['sams_connectorassessmentid']", {
                "sams_casedecision": f"@if(equals({REQUEST}?['outcome'],'approved'),{B},if(equals({REQUEST}?['outcome'],'conditional'),{B+1},{B+2}))",
                "sams_casedecisioncycle": f"@{CASE}?['sams_assessmentcycle']", "sams_casepolicyversion": f"@string({CATALOG}?['versionnumber'])",
                "sams_casedecisionconditions": "@outputs('Public_connector_conditions')",
                "sams_caseacknowledgedcriteria": f"@string(coalesce({REQUEST}?['acknowledgedRequirements'],json('[]')))",
                "sams_casedecisionreviewer": "@coalesce(body('Get_actor')?['internalemailaddress'],body('Get_actor')?['domainname'])",
                "sams_casedecisionon": "@utcNow()", "sams_casedecisionrevision": f"@{ROW}?['sams_connectordecisionrevision']",
            }),
            "Record_connector_receipt": update("sams_domainreviews", f"@{ROW}?['sams_domainreviewid']", {
                "sams_connectorappliedrevision": f"@{ROW}?['sams_connectordecisionrevision']", "sams_connectorprocessedrevision": f"@{ROW}?['sams_connectordecisionrevision']",
                "sams_connectorprocessingmessage": "Connector outcome validated for this case. Organization catalog policy was not changed.",
            }),
            "Refresh_connector_case": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_assessmentrefreshrevision": "@guid()"}),
            # Each connector decision appears in the case Activity (key matches migrate_v24's backfill); informational only.
            "Record_connector_activity": D.create("sams_caseevents", {
                "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / connector')",
                "sams_eventkey": f"@concat({PLAN}?['sams_connectorassessmentid'],':connector:',{ROW}?['sams_connectordecisionrevision'])",
                "sams_kind": B + 7,
                "sams_title": f"@concat({CATALOG}?['sams_name'],': ',if(equals({REQUEST}?['outcome'],'approved'),'approved',if(equals({REQUEST}?['outcome'],'conditional'),'approved with conditions','declined')))",
                "sams_detail": f"@take(concat(trim(coalesce({REQUEST}?['notes'],'')),if(empty(trim(coalesce(outputs('Public_connector_conditions'),''))),'',concat(decodeUriComponent('%0A'),'Conditions: ',outputs('Public_connector_conditions')))),4000)",
                "sams_team": "@" + owner, "sams_occurredon": "@utcNow()", "sams_sourceid": f"@{PLAN}?['sams_connectorassessmentid']",
                "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
            }),
            "Connector_activity_handled": {**D.compose("Activity timeline write attempted."), "runAfter": {"Record_connector_activity": ["Succeeded", "Failed", "Skipped", "TimedOut"]}},
        }, {"Reject_connector_decision": update("sams_domainreviews", f"@{ROW}?['sams_domainreviewid']", {"sams_connectorprocessedrevision": f"@{ROW}?['sams_connectordecisionrevision']", "sams_connectorprocessingmessage": "Not applied. Verify the owning team/cycle, active stage, current catalog version, included plan, criteria and conditions. Always-blocked connectors cannot be overridden."})}),
    }
    result["actions"] = D.chain({
        "Get_review": get("sams_domainreviews", "@triggerBody()?['sams_domainreviewid']"),
        "Current_connector_revision": D.truth(f"and(not(empty({ROW}?['sams_connectordecisionrevision'])),equals({ROW}?['sams_connectordecisionrevision'],triggerBody()?['sams_connectordecisionrevision']),not(equals({ROW}?['sams_connectordecisionrevision'],{ROW}?['sams_connectorappliedrevision'])))", {"Process_connector_decision": D.scope(work)}),
    })
    result["actions"]["Connector_request_failed"] = update("sams_domainreviews", "@triggerBody()?['sams_domainreviewid']", {"sams_connectorprocessedrevision": "@triggerBody()?['sams_connectordecisionrevision']", "sams_connectorprocessingmessage": "@concat('Connector processing failed. Inspect run ',workflow()?['run']?['name'],'. No approval was inferred.')"})
    result["actions"]["Connector_request_failed"]["runAfter"] = {"Current_connector_revision": ["Failed", "TimedOut"]}
    return result


def gate_variables(after=None):
    actions = {}
    previous = after
    for name in ["PlanErrors", "PlanBlocks", "PlanConditions", "PlanScopeInputs", "PlanPolicyInputs", "PlanConnectorNames"]:
        key = "Initialize_" + name
        actions[key] = initialize(name, "array", [], previous)
        previous = key
    return actions


def plan_gate(case=CASE, cycle=None):
    cycle = cycle or case + "?['sams_assessmentcycle']"
    item = "items('Evaluate_current_plans')"
    policy = "outputs('Plan_policy')"
    valid_binding = (
        f"and(equals({item}?['sams_authoritativecase'],{case}?['sams_usecaseid']),"
        f"equals({item}?['_sams_usecaseid_assessment_value'],{case}?['sams_usecaseid']),"
        f"equals({item}?['sams_authoritativecycle'],{cycle}),equals({item}?['sams_plancycle'],{cycle}),"
        f"equals({item}?['sams_authoritativeconnector'],{item}?['_sams_connectorid_assessment_value']),"
        f"not(empty({item}?['sams_planinputrevision'])),equals({item}?['sams_planinputrevision'],{item}?['sams_planappliedrevision']))"
    )
    valid_outcome = D.member(item + "?['sams_casedecision']", [B, B + 1, B + 2])
    allowed_policy = D.member(policy + "?['sams_approvalpolicy']", [B, B + 1, B + 2])
    # A case decision stays current while it still satisfies the connector's current policy, so loosening a policy (or
    # editing its description) never asks Security to decide again; tightening it (new criteria, review now required,
    # always blocked) makes the decision insufficient and reopens the review.
    current_decision = f"and(equals({item}?['sams_casedecisioncycle'],{cycle}),{valid_outcome})"
    approved_criteria = f"or(not(equals({item}?['sams_casedecision'],{B})),empty(body('Unacknowledged_plan_criteria')))"
    conditional_criteria = f"or(not(equals({item}?['sams_casedecision'],{B+1})),and(not(empty(trim(coalesce({item}?['sams_casedecisionconditions'],'')))),empty(body('Uncarried_plan_criteria'))))"
    policy_valid = f"and({valid_binding},{allowed_policy},{isolated_policy(case,policy)},or(equals({policy}?['sams_approvalpolicy'],{B}),and({current_decision},not(equals({item}?['sams_casedecision'],{B+2})),{approved_criteria},{conditional_criteria})))"
    per_plan = D.chain({
        "Find_plan_policy": D.query("@body('List_gate_catalog')?['value']", f"equals(item()?['sams_connectorid'],{item}?['_sams_connectorid_assessment_value'])"),
        "Plan_policy": D.compose("@if(empty(body('Find_plan_policy')),json('{}'),first(body('Find_plan_policy')))"),
        "Parse_plan_criteria": parsed(f"@if(empty({policy}?['sams_approvalrequirements']),'[]',{policy}?['sams_approvalrequirements'])", TEXT_LIST),
        "Parse_acknowledged_criteria": parsed(f"@if(empty({item}?['sams_caseacknowledgedcriteria']),'[]',{item}?['sams_caseacknowledgedcriteria'])", TEXT_LIST),
        "Unacknowledged_plan_criteria": D.query("@body('Parse_plan_criteria')", "not(contains(body('Parse_acknowledged_criteria'),item()))"),
        "Uncarried_plan_criteria": D.query("@body('Unacknowledged_plan_criteria')", f"not(contains(coalesce({item}?['sams_casedecisionconditions'],''),item()))"),
        "Record_scope_fingerprint": append("PlanScopeInputs", {"id": f"@{item}?['sams_connectorassessmentid']", "connector": f"@{item}?['sams_authoritativeconnector']", "included": f"@{item}?['sams_appliedincluded']", "target": f"@{item}?['sams_appliedtarget']", "scope": f"@{item}?['sams_appliedrationale']"}),
        "Record_policy_fingerprint": append("PlanPolicyInputs", {"id": f"@{item}?['sams_connectorassessmentid']", "included": f"@{item}?['sams_appliedincluded']", "satisfied": f"@{policy_valid}"}),
        # Catalog names of the connectors in scope feed the case's Connectors column (kept current by the coordinator).
        "Record_connector_name": D.truth(f"and(equals({item}?['sams_appliedincluded'],true),not(empty({policy}?['sams_name'])))", {"Append_connector_name": append("PlanConnectorNames", f"@{policy}?['sams_name']")}),
        "Require_validated_binding": D.truth(f"not({valid_binding})", {
            "Record_pending_plan": append("PlanErrors", f"@concat(coalesce({item}?['sams_plantarget'],'Connector'),' has unvalidated or changed scope. ')"),
            "Block_unvalidated_plan": append("PlanBlocks", "The proposed connector scope has not been validated."),
        }),
        "Check_included_policy": D.truth(f"equals({item}?['sams_appliedincluded'],true)", {
            "Record_hard_policy_blocks": D.truth(f"or(not({allowed_policy}),not({isolated_policy(case,policy)}),and({current_decision},equals({item}?['sams_casedecision'],{B+2})))", {
                "Append_hard_block": append("PlanBlocks", f"@concat({policy}?['sams_name'],' is blocked, declined or outside the case scope.')"),
            }),
            "Validate_selected_connector": D.truth(policy_valid, {
                "Collect_required_connector_conditions": D.truth(f"and(not(equals({policy}?['sams_approvalpolicy'],{B})),equals({item}?['sams_casedecision'],{B+1}))", {"Append_connector_conditions": append("PlanConditions", f"@concat({policy}?['sams_name'],': ',{item}?['sams_casedecisionconditions'])")}),
            }, {"Record_connector_blocker": append("PlanErrors", f"@concat({policy}?['sams_name'],' is blocked, declined, pending current case review, has unmet criteria, or is outside its allowed scope. ')")}),
        }),
    })
    return D.chain({
        "List_gate_catalog": D.listed("sams_connectors", CATALOG_FIELDS),
        "Require_full_gate_catalog": D.truth("not(empty(body('List_gate_catalog')?['@odata.nextLink']))", {
            "Record_incomplete_catalog": append("PlanErrors", "The current catalog list is incomplete."),
            "Block_incomplete_catalog": append("PlanBlocks", "The current catalog list is incomplete."),
        }),
        "List_current_plans": D.listed("sams_connectorassessments", PLAN_FIELDS, f"sams_planprotocol eq 3 and (sams_plancycle eq '@{{{cycle}}}' or sams_authoritativecycle eq '@{{{cycle}}}') and (_sams_usecaseid_assessment_value eq @{{{case}?['sams_usecaseid']}} or sams_authoritativecase eq '@{{{case}?['sams_usecaseid']}}')", "sams_connectorassessmentid asc"),
        "Reject_partial_plan_list": D.truth("not(empty(body('List_current_plans')?['@odata.nextLink']))", {
            "Record_incomplete_plan_list": append("PlanErrors", "The connector plan list is incomplete. No approval can be inferred."),
            "Block_incomplete_plan_list": append("PlanBlocks", "The connector plan list is incomplete."),
        }),
        "Evaluate_current_plans": loop("@body('List_current_plans')?['value']", per_plan),
    })


EVENT_STAGE, EVENT_DECISION = B + 2, B + 8  # sams_caseeventkind: Stage completed, Final decision


def team_label(owner):
    return f"if(equals({owner},{B}),'Solutioning',if(equals({owner},{B+1}),'Finance','Security'))"


def stage_label(outcome):
    return f"if(equals({outcome},{B}),'Accepted',if(equals({outcome},{B+1}),'Accepted with conditions',if(equals({outcome},{B+2}),'Declined','Not applicable')))"


def final_label(outcome):
    return f"if(equals({outcome},{B}),'Approved',if(equals({outcome},{B+1}),'Approved with conditions','Declined'))"


def bullet(expression):
    """A non-empty text block on its own line, so the requester email has no stray blank lines."""
    return f"if(empty(trim(coalesce({expression},''))),'',concat(decodeUriComponent('%0A'),'- ',trim({expression})))"


GENERIC_REJECTION = "Not applied. Reload changed inputs; confirm the active owning stage, all four steps, accountable evidence, current connector decisions/criteria and controls. Approval cannot override blocks, declines or required conditions; a recorded decision needs reassessment."


def rejection_reason(state, outcome, owner, done, decline, prior_decline, prior_conditions):
    """The first specific reason a review was not applied, so the reviewer knows what to fix; the generic text is last."""
    quoted = lambda text: "'" + text.replace("'", "''") + "'"
    listed = lambda name, gap: f"join(variables('{name}'),'{gap}')"
    open_case = f"and({done},not({decline}))"
    checks = [
        (f"equals({state},{B+6})", quoted("Not applied. Only a completed review can be reopened, and the reason is required.")),
        (f"and(not(equals({state},{B+2})),empty(trim(coalesce({ROW}?['sams_notes'],''))))", quoted("Not applied. Add your review notes (with Needs information, your question for the requester).")),
        (f"and({done},not(equals({D.checklist_count(ROW, False)},4)))", quoted("Not applied. Complete every step before completing the review.")),
        (f"and({done},equals({outcome},null))", quoted("Not applied. Choose an outcome before completing the review.")),
        (f"and({done},equals({outcome},{B+1}),empty(trim(coalesce({ROW}?['sams_conditions'],''))))", quoted("Not applied. Approved with conditions needs the conditions.")),
        (f"and({open_case},equals({owner},{B}),not(empty(variables('PlanBlocks'))))", f"concat('Not applied. ',{listed('PlanBlocks', ' ')},' Remove or replace it on Systems & connectors, or decline the case.')"),
        (f"and({open_case},equals({owner},{B}),not(equals({CASE}?['sams_assessmentsecurityrequired'],true)),not(empty(variables('PlanErrors'))))", f"concat('Not applied. ',{listed('PlanErrors', '')},'Security is Off, so Solutioning decides each highlighted connector on Systems & connectors.')"),
        (f"and({open_case},equals({owner},{B+3}),empty(trim(outputs('Validated_controls'))))", quoted("Not applied. Record the required security controls, then complete the review again.")),
        (f"and({open_case},equals({owner},{B+3}),not(empty(variables('PlanErrors'))))", f"concat('Not applied. ',{listed('PlanErrors', '')},'Decide each highlighted connector, then complete the review again.')"),
        (f"and({open_case},equals({owner},{B+3}),not(empty(variables('PlanConditions'))),not(equals({outcome},{B+1})))", quoted("Not applied. A connector was approved with conditions, so choose Approved with conditions.")),
        (f"and({open_case},equals({owner},{B+2}),{prior_decline})", quoted("Not applied. A required review declined this case, so the final decision must be Declined.")),
        (f"and({open_case},equals({owner},{B+2}),{prior_conditions},not(equals({outcome},{B+1})))", quoted("Not applied. The reviews set conditions, so choose Approved with conditions.")),
        (f"and({done},equals({owner},{B+2}),empty(trim(coalesce({ROW}?['sams_requesterresponse'],''))))", quoted("Not applied. Add the message to the requester before recording the decision.")),
    ]
    expression = quoted(GENERIC_REJECTION)
    for test, message in reversed(checks):
        expression = f"if({test},{message},{expression})"
    return expression


def condition_text(item):
    """A condition line without a leading bullet the author typed ('- ', '* ' or '•'), so every line is bulleted once."""
    text = f"trim({item})"
    return f"trim(if(or(startsWith({text},'- '),startsWith({text},'* ')),substring({text},2),if(startsWith({text},decodeUriComponent('%E2%80%A2')),substring({text},1),{text})))"


def domain():
    result = base("sams_domainreview", 3, "sams_inputrevision", "equals(triggerBody()?['sams_reviewprotocol'],3)")
    state = ROW + "?['sams_reviewstate']"
    outcome = ROW + "?['sams_reviewdecision']"
    owner = ROW + "?['sams_authoritativedomain']"
    done = f"equals({state},{B+4})"
    accepted_decision = D.member(CASE + "?['sams_platformreviewdecision']", [B, B + 1])
    accepted_platform = f"and(equals({CASE}?['sams_platformreviewstate'],{B+4}),equals({CASE}?['sams_platformchecklistcount'],4),{accepted_decision})"
    ready = f"or(equals({owner},{B}),and(equals({owner},{B+1}),equals({CASE}?['sams_assessmentfinancerequired'],true),{accepted_platform}),and(equals({owner},{B+3}),equals({CASE}?['sams_assessmentsecurityrequired'],true),{accepted_platform}),and(equals({owner},{B+2}),{D.parent_reviews_resolved(CASE)}))"
    decline = f"equals({outcome},{B+2})"
    security_scope = f"or(not(and({done},equals({owner},{B+3}))),and({D.member(outcome,[B,B+1,B+2])},or({decline},and(empty(variables('PlanErrors')),not(empty(trim(outputs('Validated_controls')))),equals(length(body('Find_security_case')?['value']),1),or(empty(variables('PlanConditions')),equals({outcome},{B+1}))))))"
    platform_scope = f"or(not(and({done},equals({owner},{B}),not({decline}))),and(empty(variables('PlanBlocks')),or(equals({CASE}?['sams_assessmentsecurityrequired'],true),empty(variables('PlanErrors')))))"
    prior_decline = f"or(equals({CASE}?['sams_platformreviewdecision'],{B+2}),and(equals({CASE}?['sams_assessmentfinancerequired'],true),equals({CASE}?['sams_financereviewdecision'],{B+2})),and(equals({CASE}?['sams_assessmentsecurityrequired'],true),equals({CASE}?['sams_securitystatus'],{B+7})))"
    prior_conditions = f"or(equals({CASE}?['sams_platformreviewdecision'],{B+1}),and(equals({CASE}?['sams_assessmentfinancerequired'],true),equals({CASE}?['sams_financereviewdecision'],{B+1})),and(equals({CASE}?['sams_assessmentsecurityrequired'],true),equals({CASE}?['sams_securitystatus'],{B+6})),not(empty(variables('PlanConditions'))))"
    final_scope = f"or(not(and({done},equals({owner},{B+2}))),and({D.member(outcome,[B,B+1,B+2])},not(empty(trim(coalesce({ROW}?['sams_requesterresponse'],'')))),lessOrEquals(length(outputs('Public_final_response')),16000),or({decline},and(not({prior_decline}),empty(variables('PlanErrors')),or(not({prior_conditions}),equals({outcome},{B+1}))))))"
    valid = (
        f"and({active_case()},{row_binding(ROW,CASE)},not(equals({ROW}?['sams_appliedstate'],{B+4})),"
        f"not(empty({ROW}?['sams_reviewbasis'])),equals({ROW}?['sams_requestedbasis'],{ROW}?['sams_reviewbasis']),"
        f"{D.member(owner,[B,B+1,B+2,B+3])},{D.member(state,[B+2,B+3,B+4])},{ready},not(equals(body('Get_actor')?['isdisabled'],true)),"
        f"or(equals({state},{B+2}),not(empty(trim(coalesce({ROW}?['sams_notes'],''))))),"
        f"or(not({done}),equals({D.checklist_count(ROW,False)},4)),"
        f"or(not({done}),{D.member(outcome,[B,B+1,B+2,B+3])}),"
        f"not(and({done},{D.member(owner,[B,B+2,B+3])},equals({outcome},{B+3}))),"
        f"or(not(and({done},equals({outcome},{B+1}))),not(empty(trim(coalesce({ROW}?['sams_conditions'],''))))),"
        f"{platform_scope},{security_scope},{final_scope})"
    )
    completion_key = f"concat({ROW}?['sams_domainreviewid'],if(equals({owner},{B+2}),':decision',':stage'))"
    updated = "not(empty(body('Find_earlier_completion')?['value']))"
    # Deciders often copy a team's condition into the decision; the requester email lists each condition line once.
    condition_lines = lambda text: f"@split(replace(coalesce({text},''),decodeUriComponent('%0D'),''),decodeUriComponent('%0A'))"
    apply = {
        "Record_validated_review": update("sams_domainreviews", f"@{ROW}?['sams_domainreviewid']", {
            "sams_appliedrevision": f"@{ROW}?['sams_inputrevision']", "sams_processedrevision": f"@{ROW}?['sams_inputrevision']",
            "sams_appliedstate": "@" + state, "sams_applieddecision": f"@if({done},{outcome},null)",
            "sams_appliednotes": f"@if(equals({state},{B+2}),coalesce({ROW}?['sams_appliednotes'],''),{ROW}?['sams_notes'])",
            "sams_appliedconditions": f"@if({done},{ROW}?['sams_conditions'],{ROW}?['sams_appliedconditions'])",
            "sams_appliedsecuritycontrols": "@outputs('Validated_controls')",
            "sams_appliedrequesterresponse": f"@if(and({done},equals({owner},{B+2})),outputs('Public_final_response'),{ROW}?['sams_appliedrequesterresponse'])",
            **{f"sams_appliedstep{i}": f"@equals({ROW}?['sams_step{i}'],true)" for i in range(1, 5)},
            "sams_reviewedby": "@coalesce(body('Get_actor')?['internalemailaddress'],body('Get_actor')?['domainname'])",
            "sams_reviewedon": f"@if({done},utcNow(),null)", "sams_processingmessage": "Checklist and review validated against the current case and connector policy.",
        }),
        "Record_combined_security_outcome": D.truth(f"and({done},equals({owner},{B+3}))", {
            "Apply_security_case": update("sams_securityreviews", "@first(body('Find_security_case')?['value'])?['sams_securityreviewid']", {
                "sams_status": f"@if({decline},{B+7},if(equals({outcome},{B+1}),{B+6},{B+5}))",
                "sams_decision": "@" + outcome, "sams_guardrails": "@outputs('Validated_controls')",
                "sams_conditions": f"@{ROW}?['sams_conditions']", "sams_summary": f"@{ROW}?['sams_notes']",
                "sams_reviewer": "@coalesce(body('Get_actor')?['internalemailaddress'],body('Get_actor')?['domainname'])",
                "sams_decisiondate": "@utcNow()", "sams_blocked": f"@not(empty(variables('PlanBlocks')))",
            }),
            "Apply_security_summary": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_securitystatus": f"@if({decline},{B+7},if(equals({outcome},{B+1}),{B+6},{B+5}))"}),
        }),
        "Refresh_case_review": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_assessmentrefreshrevision": "@guid()"}),
        # v2.4: completed stages and final decisions appear in the case Activity timeline.
        # The event key matches migrate_v24.py, so a backfilled stage is never written twice. Completing a reopened review
        # (or re-recording a decision) adds an 'updated' entry of its own, so every change stays on the timeline.
        "Record_case_activity": D.truth(done, {
            "Find_earlier_completion": D.listed("sams_caseevents", ["sams_caseeventid"], f"sams_eventkey eq '@{{{completion_key}}}'", top=1),
            "Write_case_event": D.create("sams_caseevents", {
                "sams_name": f"@if(equals({owner},{B+2}),if({updated},'Final decision updated','Final decision'),concat({team_label(owner)},if({updated},' review updated',' review complete')))",
                "sams_eventkey": f"@concat({completion_key},if({updated},concat(':update:',{ROW}?['sams_inputrevision']),''))",
                "sams_kind": f"@if(equals({owner},{B+2}),{EVENT_DECISION},{EVENT_STAGE})",
                "sams_title": f"@if(equals({owner},{B+2}),concat(if({updated},'Final decision updated: ','Final decision: '),{final_label(outcome)}),concat({team_label(owner)},if({updated},' review updated',' review complete')))",
                "sams_detail": f"@if(equals({owner},{B+2}),'',{stage_label(outcome)})",
                "sams_team": f"@if(equals({owner},{B+2}),{B},{owner})",
                "sams_occurredon": "@utcNow()", "sams_sourceid": f"@{ROW}?['sams_domainreviewid']",
                "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
            }),
        }),
        # Activity is informational: a failed timeline write never reports the applied review as failed.
        "Case_activity_handled": {**D.compose("Activity timeline write attempted."), "runAfter": {"Record_case_activity": ["Succeeded", "Failed", "Skipped", "TimedOut"]}},
    }
    # Reopen: the owning team asks to change its own completed review (Platform may also reopen a recorded decision).
    # The previous outcome stays on the case, so a decided case keeps its status with an update pending; only the reopened
    # review and the final decision need confirming again.
    reopen = f"equals({state},{B+6})"
    actor = "coalesce(body('Get_actor')?['internalemailaddress'],body('Get_actor')?['domainname'])"
    reopen_valid = (
        f"and(equals({CASE}?['sams_assessmentjourneyversion'],3),not(empty({CASE}?['sams_assessmentcycle'])),{row_binding(ROW,CASE)},"
        f"equals({ROW}?['sams_appliedstate'],{B+4}),{D.member(owner,[B,B+1,B+2,B+3])},"
        f"not(empty({ROW}?['sams_reviewbasis'])),equals({ROW}?['sams_requestedbasis'],{ROW}?['sams_reviewbasis']),"
        f"not(equals(body('Get_actor')?['isdisabled'],true)),not(empty(trim(coalesce({ROW}?['sams_notes'],'')))),"
        f"or(not(equals({owner},{B+2})),not(empty({CASE}?['sams_decisionrecordedon']))))"
    )
    pending = f"not(empty({CASE}?['sams_decisionrecordedon']))"
    reopen_apply = {
        "Reopen_review": update("sams_domainreviews", f"@{ROW}?['sams_domainreviewid']", {
            "sams_appliedrevision": f"@{ROW}?['sams_inputrevision']", "sams_processedrevision": f"@{ROW}?['sams_inputrevision']",
            "sams_reviewstate": B + 6, "sams_appliedstate": B + 6,
            # The reason travels in the processing message and Activity; the reviewer's notes are restored for editing.
            "sams_notes": f"@coalesce({ROW}?['sams_appliednotes'],'')",
            "sams_reviewbasis": "@guid()",
            "sams_reviewedon": f"@if(equals({owner},{B+2}),{ROW}?['sams_reviewedon'],null)",
            "sams_processingmessage": f"@concat('Reopened by ',{actor},' on ',formatDateTime(utcNow(),'d MMM yyyy'),': ',trim({ROW}?['sams_notes']))",
        }),
        "Mark_case_update_pending": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {
            "sams_platformreviewstate": f"@if(equals({owner},{B}),{B+6},{CASE}?['sams_platformreviewstate'])",
            "sams_financereviewstate": f"@if(equals({owner},{B+1}),{B+6},{CASE}?['sams_financereviewstate'])",
            "sams_securitycheckliststate": f"@if(equals({owner},{B+3}),{B+6},{CASE}?['sams_securitycheckliststate'])",
            "sams_decisionreviewstate": f"@if({pending},{B+6},{CASE}?['sams_decisionreviewstate'])",
            "sams_assessmentrefreshrevision": "@guid()",
        }),
        "Record_reopen_activity": D.create("sams_caseevents", {
            "sams_name": f"@concat(if(equals({owner},{B+2}),'Final decision',concat({team_label(owner)},' review')),' reopened')",
            "sams_eventkey": f"@concat({ROW}?['sams_domainreviewid'],':reopen:',{ROW}?['sams_inputrevision'])",
            "sams_kind": B + 3,
            "sams_title": f"@concat(if(equals({owner},{B+2}),'Final decision',concat({team_label(owner)},' review')),' reopened for an update')",
            "sams_detail": f"@trim({ROW}?['sams_notes'])",
            "sams_team": f"@if(equals({owner},{B+2}),{B},{owner})",
            "sams_occurredon": "@utcNow()", "sams_sourceid": f"@{ROW}?['sams_domainreviewid']",
            "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
        }),
        "Reopen_activity_handled": {**D.compose("Activity timeline write attempted."), "runAfter": {"Record_reopen_activity": ["Succeeded", "Failed", "Skipped", "TimedOut"]}},
    }
    work = {
        "Get_case": get("sams_usecases", f"@{ROW}?['sams_authoritativecase']"),
        "Get_actor": get("systemusers", "@triggerBody()?['_modifiedby_value']", select="internalemailaddress,domainname,isdisabled"),
        "Check_plan_on_completion": D.truth(done, plan_gate()),
        "Find_security_case": D.listed("sams_securityreviews", ["sams_securityreviewid"], f"_sams_usecaseid_review_value eq @{{{CASE}?['sams_usecaseid']}}", "createdon desc", top=1),
        "Validated_controls": D.compose(f"@if(empty(trim(coalesce({ROW}?['sams_securitycontrols'],''))),coalesce({ROW}?['sams_appliedsecuritycontrols'],''),trim({ROW}?['sams_securitycontrols']))"),
        "Decision_condition_items": D.select(condition_lines(f"{ROW}?['sams_conditions']"), "@" + condition_text("item()")),
        "Decision_condition_bullets": D.query("@body('Decision_condition_items')", "not(empty(item()))"),
        "Decision_condition_lines": D.select("@body('Decision_condition_bullets')", "@toLower(item())"),
        "Team_condition_lines": D.select(condition_lines(f"{CASE}?['sams_publicreviewconditions']"), "@" + condition_text("item()")),
        "New_team_conditions": D.query("@body('Team_condition_lines')", "and(not(empty(item())),not(contains(body('Decision_condition_lines'),toLower(item()))))"),
        # Connector conditions can span lines; their extra lines are indented under the connector's bullet.
        "Plan_condition_lines": D.select("@variables('PlanConditions')", "@replace(replace(trim(item()),decodeUriComponent('%0D'),''),decodeUriComponent('%0A'),concat(decodeUriComponent('%0A'),'  '))"),
        "All_conditions": D.compose("@union(body('Decision_condition_bullets'),body('New_team_conditions'),body('Plan_condition_lines'))"),
        "Public_final_response": D.compose(f"@concat(trim(coalesce({ROW}?['sams_requesterresponse'],'')),if(and(equals({outcome},{B+1}),not(empty(outputs('All_conditions')))),concat(decodeUriComponent('%0A%0A'),'Conditions to meet before you build:',decodeUriComponent('%0A'),'- ',join(outputs('All_conditions'),concat(decodeUriComponent('%0A'),'- '))),''))"),
        "Validate_guided_review": D.truth(f"and(not({reopen}),{valid})", apply, {
            "Reopen_or_reject": D.truth(f"and({reopen},{reopen_valid})", reopen_apply, {
                "Rejection_reason": D.compose("@" + rejection_reason(state, outcome, owner, done, decline, prior_decline, prior_conditions)),
                "Reject_guided_review": update("sams_domainreviews", f"@{ROW}?['sams_domainreviewid']", {"sams_processedrevision": f"@{ROW}?['sams_inputrevision']", "sams_processingmessage": "@outputs('Rejection_reason')"}),
            }),
        }),
    }
    result["actions"] = {"Get_review": get("sams_domainreviews", "@triggerBody()?['sams_domainreviewid']"), **gate_variables("Get_review")}
    result["actions"]["Current_review_revision"] = D.truth(f"and(not(empty({ROW}?['sams_inputrevision'])),equals({ROW}?['sams_inputrevision'],triggerBody()?['sams_inputrevision']),not(equals({ROW}?['sams_inputrevision'],{ROW}?['sams_appliedrevision'])))", {"Process_review": D.scope(work)})
    result["actions"]["Current_review_revision"]["runAfter"] = {"Initialize_PlanPolicyInputs": ["Succeeded"]}
    result["actions"]["Guided_review_failed"] = update("sams_domainreviews", "@triggerBody()?['sams_domainreviewid']", {"sams_processedrevision": "@triggerBody()?['sams_inputrevision']", "sams_processingmessage": "@concat('Guided review processing failed. Inspect run ',workflow()?['run']?['name'],'. No approval was inferred.')"})
    result["actions"]["Guided_review_failed"]["runAfter"] = {"Current_review_revision": ["Failed", "TimedOut"]}
    return result


def sequential(actions):
    previous = None
    for name, action in actions.items():
        action["runAfter"] = {previous: ["Succeeded"]} if previous else {}
        previous = name
    return actions


def insert_before(actions, name, inserted):
    result = {}
    for key, value in actions.items():
        if key == name:
            result.update(inserted)
        result[key] = value
    return result


def insert_after(actions, name, inserted):
    result = {}
    for key, value in actions.items():
        result[key] = value
        if key == name:
            result.update(inserted)
    return result


def normalized(value):
    result = f"toLower(trim(coalesce({value},'')))"
    for character in ["(", ")", "-", "_", "/", ",", ":"]:
        result = f"replace({result},{D.quoted(character)},' ')"
    return f"trim(replace(replace({result},'  ',' '),'  ',' '))"


def intake_plans():
    target = "items('Prepare_target_connector_plans')"
    norm_target = normalized(target + "?['sams_name']")
    norm_name = normalized("item()?['sams_name']")
    aliases = "json(toLower(if(empty(item()?['sams_catalogaliases']),'[]',item()?['sams_catalogaliases'])))"
    match = (
        f"and(or(not(equals(item()?['sams_illustrativeonly'],true)),equals({CASE}?['sams_illustrativeonly'],true)),"
        f"or(contains(concat(' ',{norm_target},' '),concat(' ',{norm_name},' ')),contains({aliases},{norm_target}),"
        f"not(empty(intersection(split({norm_target},' '),{aliases}))),"
        f"and(equals({target}?['sams_systemtype'],{B+2}),equals(item()?['sams_apiname'],'shared_saperp')),"
        f"and(equals({target}?['sams_systemtype'],{B+1}),equals(item()?['sams_apiname'],'shared_commondataserviceforapps')),"
        f"and(equals({target}?['sams_systemtype'],{B+7}),contains({norm_target},'power apps'),equals(item()?['sams_apiname'],'shared_commondataserviceforapps'))))"
    )
    new_plan = {
        "sams_name": f"@concat(substring({target}?['sams_name'],0,min(length({target}?['sams_name']),160)),' / connector plan')",
        "sams_plankey": "@outputs('Intake_plan_key')", "sams_planprotocol": 3, "sams_plancycle": "@variables('Cycle')",
        "sams_plantarget": f"@{target}?['sams_name']", "sams_planrationale": f"@concat('Suggested for the submitted system ',{target}?['sams_name'],'. Solutioning must confirm the integration, access and scope.')",
        "sams_planincluded": True, "sams_planinputrevision": "@outputs('Initial_plan_revision')",
        "sams_authoritativecase": f"@{CASE}?['sams_usecaseid']", "sams_authoritativecycle": "@variables('Cycle')", "sams_authoritativeconnector": "@variables('MatchedConnector')",
        "sams_appliedincluded": True, "sams_appliedtarget": f"@{target}?['sams_name']",
        "sams_appliedrationale": f"@concat('Suggested for the submitted system ',{target}?['sams_name'],'. Solutioning must confirm the integration, access and scope.')",
        "sams_planappliedrevision": "@outputs('Initial_plan_revision')", "sams_planprocessedrevision": "@outputs('Initial_plan_revision')",
        "sams_planprocessingmessage": "Intake connector suggestion prepared. No connector or case approval was granted.", "sams_planorigin": "intake",
        "sams_UseCaseId_Assessment@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
        "sams_ConnectorId_Assessment@odata.bind": "@concat('/sams_connectors(',variables('MatchedConnector'),')')",
    }
    target_work = D.chain({
        "Intake_plan_key": D.compose(f"@concat({CASE}?['sams_usecaseid'],'|',variables('Cycle'),'|',{target}?['sams_usecasesystemid'])"),
        "Find_intake_plan": D.listed("sams_connectorassessments", ["sams_connectorassessmentid"], "sams_plankey eq '@{outputs('Intake_plan_key')}'"),
        "Prepare_missing_intake_plan": D.truth(f"and(empty(body('Find_intake_plan')?['value']),or(variables('NewCycle'),empty({CASE}?['sams_decisionrecordedon'])))", {
            "Clear_connector_match": set_variable("MatchedConnector", ""),
            "Matching_catalog_entries": D.query("@body('List_intake_catalog')?['value']", match),
            "Choose_documented_connector": D.truth("not(empty(body('Matching_catalog_entries')))", {
                "Use_catalog_match": set_variable("MatchedConnector", "@first(body('Matching_catalog_entries'))?['sams_connectorid']"),
            }, {
                "Target_catalog_key": D.compose(f"@concat(if(equals({CASE}?['sams_illustrativeonly'],true),'illustrative|','operational|'),{norm_target})"),
                "Find_custom_proposal": D.listed("sams_connectors", ["sams_connectorid"], "sams_catalogtargetkey eq '@{replace(outputs('Target_catalog_key'),decodeUriComponent('%27'),decodeUriComponent('%27%27'))}'"),
                "Reuse_or_create_custom_proposal": D.truth("not(empty(body('Find_custom_proposal')?['value']))", {
                    "Reuse_target_proposal": set_variable("MatchedConnector", "@first(body('Find_custom_proposal')?['value'])?['sams_connectorid']"),
                }, {
                    "Create_custom_proposal": D.create("sams_connectors", {
                        "sams_name": f"@concat(substring({target}?['sams_name'],0,min(length({target}?['sams_name']),170)),' - custom connector')",
                        "sams_apiname": "@concat('custom_',replace(guid(),'-',''))", "sams_iscustom": True,
                        "sams_approvalpolicy": B + 2, "sams_catalogreviewpending": True, "sams_registrystatus": B + 2, "sams_humanverified": False,
                        "sams_catalogdescription": f"@concat('Proposed integration with ',{target}?['sams_name'],' for ',{CASE}?['sams_name'],'. A documented catalog match was not found. Confirm API, authentication, operations and data scope.')",
                        "sams_catalogaliases": f"@string(createArray({norm_target}))", "sams_approvalrequirements": "[]", "sams_catalogtargetkey": "@outputs('Target_catalog_key')",
                        "sams_illustrativeonly": f"@equals({CASE}?['sams_illustrativeonly'],true)",
                    }),
                    "Use_created_proposal": set_variable("MatchedConnector", "@body('Create_custom_proposal')?['sams_connectorid']"),
                }),
            }),
            "Initial_plan_revision": D.compose("@guid()"),
            "Create_intake_plan": D.create("sams_connectorassessments", new_plan),
        }),
    })
    return D.chain({
        "List_intake_catalog": D.listed("sams_connectors", CATALOG_FIELDS, order="sams_name asc"),
        "Require_full_intake_catalog": D.checked_list("List_intake_catalog", for_case=True),
        "Prepare_target_connector_plans": loop("@body('List_target_inputs')?['value']", target_work),
    })


def intake_activity():
    """Activity starts with the submission and the intake agent's credit forecast (keys match migrate_v24's backfill).
    Activity is informational: a failed write never fails enrollment."""
    case_id = f"{CASE}?['sams_usecaseid']"
    bind = f"@concat('/sams_usecases(',{case_id},')')"
    credits = f"{CASE}?['sams_estimatedmonthlycredits']"
    return {
        "Record_intake_activity": D.scope(D.chain({
            "Write_submitted_event": D.create("sams_caseevents", {
                "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / submitted')",
                "sams_eventkey": f"@concat({case_id},':submitted')", "sams_kind": B, "sams_title": "Submitted through the intake agent",
                "sams_detail": f"@coalesce({CASE}?['sams_submitteremail'],'')", "sams_occurredon": f"@coalesce({CASE}?['createdon'],utcNow())",
                "sams_sourceid": "@" + case_id, "sams_UseCaseId@odata.bind": bind,
            }),
            "Record_agent_forecast": {**D.truth(f"not(equals({credits},null))", {
                "Write_forecast_event": D.create("sams_caseevents", {
                    "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / forecast')",
                    "sams_eventkey": f"@concat({case_id},':forecast')", "sams_kind": B + 1,
                    "sams_title": f"@concat('Intake agent forecast ',formatNumber({credits},'#,##0'),' credits / month')",
                    "sams_detail": f"@take(coalesce({CASE}?['sams_creditdrivers'],''),4000)", "sams_occurredon": f"@coalesce({CASE}?['createdon'],utcNow())",
                    "sams_sourceid": "@" + case_id, "sams_UseCaseId@odata.bind": bind,
                }),
            }), "runAfter": {"Write_submitted_event": ["Succeeded", "Failed"]}},
        })),
        "Intake_activity_handled": {**D.compose("Activity timeline write attempted."), "runAfter": {"Record_intake_activity": ["Succeeded", "Failed", "Skipped", "TimedOut"]}},
    }


def enrollment():
    result = base("sams_usecase", 1)
    result["actions"] = D.chain({
        "Get_case": get("sams_usecases", "@triggerBody()?['sams_usecaseid']"),
        **D.load_configuration(for_case=True),
        **D.ensure_financial_estimate(f"{CASE}?['sams_usecaseid']", "GuidedEnroll"),
        "Request_guided_cycle": D.truth(f"empty({CASE}?['sams_assessmentcycle'])", {
            "Start_initial_guided_request": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {
                "sams_requestedjourneyversion": 3, "sams_assessmentrequestedon": f"@if(empty({CASE}?['sams_assessmentrequestedon']),{CASE}?['sams_usecaseid'],{CASE}?['sams_assessmentrequestedon'])",
                "sams_assessmentstate": B + 1, "sams_platformreviewstate": B + 1,
            }),
        }),
        **intake_activity(),
    })
    return result


def catalog_changed():
    result = base("sams_connector", 3, "sams_approvalpolicy,sams_approvalrequirements,sams_catalogaliases,sams_name,sams_catalogdescription,sams_documentationurl,sams_catalogreviewpending,sams_illustrativeonly")
    result["actions"] = D.chain({
        "Find_affected_plans": D.listed("sams_connectorassessments", ["sams_authoritativecase"], "sams_planprotocol eq 3 and sams_authoritativeconnector eq '@{triggerBody()?['sams_connectorid']}'"),
        "Require_full_affected_list": D.checked_list("Find_affected_plans"),
        "Signal_affected_cases": loop("@union(body('Find_affected_plans')?['value'],body('Find_affected_plans')?['value'])", {
            "Recheck_catalog_version": update("sams_usecases", "@items('Signal_affected_cases')?['sams_authoritativecase']", {"sams_assessmentrefreshrevision": "@guid()"}),
        }),
    })
    return result


SNAPSHOT_VERSION = 2


def changed(group):
    # Snapshots from an earlier fingerprint version are adopted as the new baseline on the first run after an upgrade,
    # so changing what is fingerprinted never reopens reviews on its own.
    return f"and(not(variables('NewCycle')),equals(outputs('Previous_input_snapshot')?['v'],{SNAPSHOT_VERSION}),not(equals(outputs('Previous_input_snapshot')?['{group}'],outputs('Current_input_snapshot')?['{group}'])))"


def count_selected(row, changed_steps):
    parts = [f"if({flag},0,if(equals({row}?['sams_appliedstep{i}'],true),1,0))" for i, flag in enumerate(changed_steps, 1)]
    value = "0"
    for part in parts:
        value = f"add({value},{part})"
    return value


def reset_selected(row, flags):
    return {f"sams_{prefix}step{i}": f"@if({flag},false,equals({row}?['sams_appliedstep{i}'],true))" for i, flag in enumerate(flags, 1) for prefix in ["", "applied"]}


def prepare_outcomes():
    item = "items('Prepare_intake_outcomes')"
    label = f"take(trim({item}),200)"
    stored = f"trim(coalesce({CASE}?['sams_intakeoutcomes'],''))"
    desired = f"string(if(empty(trim(coalesce({CASE}?['sams_desiredoutcome'],''))),json('[]'),createArray(substring(trim({CASE}?['sams_desiredoutcome']),0,min(200,length(trim({CASE}?['sams_desiredoutcome'])))))))"
    return D.chain({
        # The agent saves a JSON list, but prose is accepted too: it is split into statements on semicolons and line breaks.
        "Intake_outcome_lines": D.select(f"@split(replace(replace({stored},decodeUriComponent('%0D'),''),decodeUriComponent('%0A'),';'),';')", "@take(trim(item()),200)"),
        "Intake_outcome_statements": D.query("@body('Intake_outcome_lines')", "not(empty(item()))"),
        "Parse_intake_outcomes": parsed(f"@if(empty({stored}),{desired},if(startsWith({stored},'['),{stored},string(body('Intake_outcome_statements'))))", {"type": "array", "items": {"type": "string"}}),
        "Prepare_intake_outcomes": loop("@take(body('Parse_intake_outcomes'),40)", D.chain({
            "Intake_outcome_key": D.compose(f"@concat({CASE}?['sams_usecaseid'],'|intake|',toLower({label}))"),
            "Find_intake_outcome": D.listed("sams_businessoutcomes", ["sams_businessoutcomeid"], "sams_sourcekey eq '@{replace(outputs('Intake_outcome_key'),decodeUriComponent('%27'),decodeUriComponent('%27%27'))}'"),
            "Create_missing_intake_outcome": D.truth(f"and(not(empty({label})),empty(body('Find_intake_outcome')?['value']))", {
                "Create_source_outcome": D.create("sams_businessoutcomes", {
                    "sams_name": "@" + label, "sams_sourcekey": "@outputs('Intake_outcome_key')", "sams_origin": "intake",
                    "sams_baselinetarget": "Agree the baseline, target and measurement with Finance during the pilot.",
                    "sams_latestresult": "Expected outcome from intake; not yet measured or monetized.",
                    "sams_ownerevidence": "Source: the submitted desired outcome/conversation. Finance owner and evidence remain to be confirmed; avoid double-counting hours.",
                    "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
                    "ownerid@odata.bind": "@concat('/teams(',outputs('Configuration')?['_sams_financeteamid_value'],')')",
                }),
            }),
        })),
    })


def coordinator():
    result = D.coordinator(journey_version=3)
    result["contentVersion"] = "2.3.0.0"
    result["triggers"]["When_input_changes"]["conditions"] = [{"expression": "@or(equals(triggerBody()?['sams_requestedjourneyversion'],3),equals(triggerBody()?['sams_assessmentjourneyversion'],3))"}]
    work = result["actions"]["Enrolled_or_requested"]["actions"]["Coordinate_cycle"]["actions"]
    work["Snapshot_security_mode"] = set_variable("SecurityRequired", f"@if(variables('NewCycle'),if(equals({CASE}?['sams_illustrativeonly'],true),equals({CASE}?['sams_assessmentsecurityrequired'],true),equals(outputs('Configuration')?['sams_securityenabled'],true)),equals({CASE}?['sams_assessmentsecurityrequired'],true))")
    work["Snapshot_finance_mode"] = set_variable("FinanceRequired", f"@if(variables('NewCycle'),if(equals({CASE}?['sams_illustrativeonly'],true),equals({CASE}?['sams_assessmentfinancerequired'],true),equals(outputs('Configuration')?['sams_financeenabled'],true)),equals({CASE}?['sams_assessmentfinancerequired'],true))")
    extra_finance = ["sams_useplatformcredits", "sams_creditsmonthlyoverride", "sams_creditoverridereason", "sams_hoursoverride", "sams_hoursoverridereason"]
    work["List_financial_estimate"]["inputs"]["parameters"]["$select"] += "," + ",".join(extra_finance)
    work["List_target_inputs"]["inputs"]["parameters"]["$select"] += ",sams_usecasesystemid"
    old_snapshot = f"json(if(empty({CASE}?['sams_assessmentinputsnapshot']),'{{}}',{CASE}?['sams_assessmentinputsnapshot']))"
    needs_targets = f"or(variables('NewCycle'),not(equals({old_snapshot}?['platformScope'],string(body('Target_inputs')))))"
    goals = f"if(empty({CASE}?['sams_intakeoutcomes']),coalesce({CASE}?['sams_desiredoutcome'],''),{CASE}?['sams_intakeoutcomes'])"
    needs_outcomes = f"or(variables('NewCycle'),not(equals({old_snapshot}?['outcomes'],{goals})))"
    work = insert_after(work, "Target_inputs", {
        "Prepare_changed_intake_scope": D.truth(needs_targets, intake_plans()),
        **plan_gate(cycle="variables('Cycle')"),
        "Prepare_changed_intake_outcomes": D.truth(needs_outcomes, prepare_outcomes()),
    })
    work["Platform_inputs"]["inputs"]["plans"] = "@variables('PlanScopeInputs')"
    work["Security_inputs"]["inputs"]["plans"] = "@variables('PlanPolicyInputs')"
    estimate = "outputs('Financial_estimate')"
    defaults = "outputs('Finance_defaults')"
    quantity = f"if(equals({estimate}?['sams_useplatformcredits'],false),{estimate}?['sams_creditsmonthlyoverride'],{CASE}?['sams_estimatedmonthlycredits'])"
    license_default = f"if(or(equals({estimate}?['sams_costtemplate'],{B+1}),and(equals({estimate}?['sams_costtemplate'],null),equals(coalesce({CASE}?['sams_finaltool'],{CASE}?['sams_recommendedtool']),{B+6}))),{defaults}?['sams_workflowlicensingcost'],{defaults}?['sams_agentlicensingcost'])"
    # Finance's adjusted usable hours win in the business case; Solutioning's estimate on the case is kept unchanged.
    # Without an adjustment this is the case value, so fingerprints of existing cases do not change.
    usable_hours = f"coalesce({estimate}?['sams_hoursoverride'],{CASE}?['sams_hourssavedpermonth'])"
    hours = {"hours": "@" + usable_hours, "hourly": f"@coalesce({estimate}?['sams_hourlycostoverride'],{defaults}?['sams_hourlycost'])", "cash": f"@{estimate}?['sams_cashsavedpermonth']", "focus": f"@{estimate}?['sams_benefitfocus']"}
    costs = {"licensing": f"@coalesce({estimate}?['sams_monthlylicensingcost'],{license_default})", "credits": "@" + quantity, "source": f"@{estimate}?['sams_useplatformcredits']", "overrideReason": f"@{estimate}?['sams_creditoverridereason']", "manualConsumption": f"@{estimate}?['sams_consumptioncostoverride']", "creditPrice": f"@if(equals({estimate}?['sams_consumptioncostoverride'],null),{defaults}?['sams_creditcostper1000'],null)", "other": f"@{estimate}?['sams_othermonthlycost']", "reviewed": f"@{estimate}?['sams_consumptionreviewed']", "currency": f"@{estimate}?['_transactioncurrencyid_value']"}
    project = {"investment": f"@{estimate}?['sams_projectcostforecast']"}
    work["Financial_inputs"] = D.compose({"hours": hours, "costs": costs, "project": project})
    context_fields = [field for field in D.PLATFORM_FIELDS if field not in {"sams_hourssavedpermonth", "sams_estimatedmonthlycredits", "sams_recommendedtool", "sams_finaltool"}]
    platform_context = ["@" + CASE + f"?['{name}']" for name in context_fields]
    platform_tools = ["@" + CASE + f"?['{name}']" for name in ["sams_recommendedtool", "sams_finaltool", "sams_estimatedmonthlycredits", "sams_rationale"]]
    platform_benefit = ["@" + CASE + f"?['{name}']" for name in ["sams_hourssavedpermonth", "sams_assumptions"]]
    work["Current_input_snapshot"] = D.compose({
        "v": SNAPSHOT_VERSION,
        "platform": "@string(outputs('Platform_inputs'))", "security": "@string(outputs('Security_inputs'))", "finance": "@string(outputs('Financial_inputs'))",
        "platformContext": "@string(createArray(" + ",".join(value[1:] for value in platform_context) + "))",
        "platformScope": "@string(outputs('Platform_inputs')?['systems'])", "platformPlans": "@string(variables('PlanScopeInputs'))",
        "platformTools": "@string(createArray(" + ",".join(value[1:] for value in platform_tools) + "))",
        "platformBenefit": "@string(createArray(" + ",".join(value[1:] for value in platform_benefit) + "))",
        # Finance fingerprints hold this case's inputs only. Organization defaults (hourly cost, licensing, credit price)
        # still feed the forecast ROI every run, but changing them never reopens a completed review or a decision.
        "financeHours": "@string(outputs('Finance_change_inputs')?['hours'])",
        "financeCosts": "@string(outputs('Finance_change_inputs')?['costs'])",
        "financeProject": "@string(outputs('Financial_inputs')?['project'])",
        "securityPlans": "@string(variables('PlanPolicyInputs'))",
        "outcomes": "@" + goals,
        # Read only to log Activity (never to reopen a review), so adding them did not need a new fingerprint version.
        "financeHoursOverride": f"@if(equals({estimate}?['sams_hoursoverride'],null),'',string({estimate}?['sams_hoursoverride']))",
        "scores": f"@string(createArray({CASE}?['sams_valuescore'],{CASE}?['sams_feasibilityscore']))",
    })
    tool = f"coalesce({CASE}?['sams_finaltool'],{CASE}?['sams_recommendedtool'])"
    work = insert_before(work, "Current_input_snapshot", {"Finance_change_inputs": D.compose({
        "hours": {"hours": "@" + usable_hours, "hourlyOverride": f"@{estimate}?['sams_hourlycostoverride']", "cash": f"@{estimate}?['sams_cashsavedpermonth']", "focus": f"@{estimate}?['sams_benefitfocus']"},
        "costs": {"licensingOverride": f"@{estimate}?['sams_monthlylicensingcost']", "template": f"@{estimate}?['sams_costtemplate']", "tool": "@" + tool,
                  "credits": "@" + quantity, "source": f"@{estimate}?['sams_useplatformcredits']", "overrideReason": f"@{estimate}?['sams_creditoverridereason']",
                  "manualConsumption": f"@{estimate}?['sams_consumptioncostoverride']", "other": f"@{estimate}?['sams_othermonthlycost']",
                  "reviewed": f"@{estimate}?['sams_consumptionreviewed']", "currency": f"@{estimate}?['_transactioncurrencyid_value']"},
    })})
    work["List_cycle_reviews"]["inputs"]["parameters"]["$select"] = ",".join(REVIEW_FIELDS)
    # A stage counts as completed only for a run that started after the completion was validated. A run that read its
    # inputs earlier would otherwise pair a stale snapshot with the fresh completion and reopen it; the validation
    # always signals a later run, which observes the completion with current inputs.
    for compose_name, rows, summary_field in [("Platform_review", "Platform_reviews", "sams_platformreviewstate"), ("Finance_review", "Finance_reviews", "sams_financereviewstate"), ("Security_review", "Security_checklists", "sams_securitycheckliststate")]:
        row = f"first(body('{rows}'))"
        validated_after_start = f"greaterOrEquals(ticks(coalesce({row}?['sams_reviewedon'],'1900-01-01T00:00:00Z')),ticks(outputs('Run_started')))"
        work[compose_name] = D.compose(f"@if(and(equals({row}?['sams_appliedstate'],{B+4}),{validated_after_start}),setProperty({row},'sams_appliedstate',coalesce({CASE}?['{summary_field}'],{B+2})),{row})")
    # Input changes only reopen a stage that an earlier run already recorded as completed. Changes made while a stage is
    # open (usually by the owning team on its own page) never reset its ticks, draft outcome or basis: the owner confirms
    # all four steps again on Complete, and the first run that observes the completion adopts its inputs as the baseline.
    reopenable = {
        domain: f"and(equals({row}?['sams_appliedstate'],{B+4}),equals({CASE}?['{summary_field}'],{B+4}))"
        for domain, row, summary_field in [("platform", D.PLATFORM, "sams_platformreviewstate"), ("finance", D.FINANCE, "sams_financereviewstate"), ("security", D.SECURITY, "sams_securitycheckliststate")]
    }
    flags = {
        "Platform_context_changed": f"and({changed('platformContext')},{reopenable['platform']})",
        "Platform_scope_changed": f"and(or({changed('platformScope')},{changed('platformPlans')}),{reopenable['platform']})",
        "Platform_tools_changed": f"and({changed('platformTools')},{reopenable['platform']})",
        "Platform_benefit_changed": f"and({changed('platformBenefit')},{reopenable['platform']})",
        "Finance_hours_changed": f"and({changed('financeHours')},{reopenable['finance']})",
        "Finance_costs_changed": f"and({changed('financeCosts')},{reopenable['finance']})",
        "Finance_project_changed": f"and({changed('financeProject')},{reopenable['finance']})",
    }
    work = insert_before(work, "Platform_inputs_changed", {name: D.compose("@" + value) for name, value in flags.items()})
    work["Security_inputs_changed"] = D.compose(f"@and({changed('security')},{reopenable['security']})")
    pflags = ["outputs('Platform_context_changed')", "outputs('Platform_scope_changed')", "outputs('Platform_tools_changed')", "outputs('Platform_inputs_changed')"]
    fflags = ["outputs('Finance_hours_changed')", "outputs('Finance_costs_changed')", "outputs('Finance_project_changed')", "outputs('Finance_inputs_changed')"]
    work["Platform_inputs_changed"] = D.compose("@or(outputs('Platform_context_changed'),outputs('Platform_scope_changed'),outputs('Platform_tools_changed'),outputs('Platform_benefit_changed'))")
    work["Finance_inputs_changed"] = D.compose("@or(outputs('Finance_hours_changed'),outputs('Finance_costs_changed'),outputs('Finance_project_changed'))")

    def reason(parts, intro="Reopened because "):
        listed_parts = "concat(" + ",".join(f"if({flag},'{text}, ','')" for flag, text in parts) + ")"
        return listed_parts, f"@if(empty(outputs('{{name}}')),'',concat('{intro}',substring(outputs('{{name}}'),0,sub(length(outputs('{{name}}')),2)),' changed. Check the affected steps and complete this review again.'))"

    platform_parts, platform_reason = reason([
        ("outputs('Platform_context_changed')", "the request details"), ("outputs('Platform_scope_changed')", "the target systems or connector scope"),
        ("outputs('Platform_tools_changed')", "the recommended tool or credit forecast"), ("outputs('Platform_benefit_changed')", "the hours saved or assumptions"),
    ])
    finance_parts, finance_reason = reason([
        ("outputs('Finance_hours_changed')", "the hours saved, employee cost or cash benefit"),
        ("outputs('Finance_costs_changed')", "the running costs, tool or credit forecast"),
        ("outputs('Finance_project_changed')", "the project investment"),
    ])
    work = insert_before(work, "Platform_count", {
        # One basis per reopened review, shared by its reset and its 'needs your review again' alert (one alert per reopen).
        "Platform_new_basis": D.compose("@guid()"), "Finance_new_basis": D.compose("@guid()"), "Security_new_basis": D.compose("@guid()"),
        "Platform_reopen_parts": D.compose("@" + platform_parts), "Platform_reopen_reason": D.compose(platform_reason.replace("{name}", "Platform_reopen_parts")),
        "Finance_reopen_parts": D.compose("@" + finance_parts), "Finance_reopen_reason": D.compose(finance_reason.replace("{name}", "Finance_reopen_parts")),
        "Security_reopen_reason": D.compose(f"@if({changed('securityPlans')},'Reopened because a connector policy changed and a connector decision no longer meets it. Decide the highlighted connectors and complete this review again.','Reopened because the audience, data, channel, tool or target systems changed. Check the affected steps and complete this review again.')"),
    })
    work["Platform_count"] = D.compose("@" + count_selected(D.PLATFORM, pflags))
    work["Finance_count"] = D.compose(f"@if(or(not(variables('FinanceRequired')),outputs('Platform_declined')),0,{count_selected(D.FINANCE,fflags)})")
    work["Platform_state"] = D.compose(f"@if(and(outputs('Platform_inputs_changed'),equals({D.PLATFORM}?['sams_appliedstate'],{B+4})),{B+6},coalesce({D.PLATFORM}?['sams_appliedstate'],{B+1}))")
    for prefix, row, enabled, changed_name, state_name in [
        ("Finance", D.FINANCE, "FinanceRequired", "Finance_inputs_changed", "Finance_state"),
        ("Security", D.SECURITY, "SecurityRequired", "Security_inputs_changed", "Security_checklist_state"),
    ]:
        work[state_name] = D.compose(f"@if(or(not(variables('{enabled}')),outputs('Platform_declined')),{B+5},if(and(outputs('{changed_name}'),equals({row}?['sams_appliedstate'],{B+4})),{B+6},if(and(outputs('Platform_accepted'),equals(coalesce({row}?['sams_appliedstate'],{B}),{B})),{B+1},coalesce({row}?['sams_appliedstate'],{B}))))")
    reset_p = work["Invalidate_platform_decision"]["actions"]["Reset_platform_request_and_output"]["inputs"]["parameters"]
    reset_f = work["Update_finance_readiness"]["actions"]["Record_finance_readiness"]["inputs"]["parameters"]
    reset_s = work["Update_security_checklist_readiness"]["actions"]["Record_security_checklist_readiness"]["inputs"]["parameters"]
    for row, params, change_name, prefix in [(D.PLATFORM, reset_p, "Platform_inputs_changed", "Platform"), (D.FINANCE, reset_f, "Finance_inputs_changed", "Finance")]:
        selected = pflags if prefix == "Platform" else fflags
        params.update({f"item/{name}": value for name, value in reset_selected(row, selected).items()})
        params["item/sams_reviewbasis"] = f"@if(outputs('{change_name}'),outputs('{prefix}_new_basis'),{row}?['sams_reviewbasis'])"
        params["item/sams_processingmessage"] = f"@if(outputs('{change_name}'),outputs('{prefix}_reopen_reason'),{D.quoted(params['item/sams_processingmessage'])})"
    reset_s["item/sams_reviewbasis"] = f"@if(outputs('Security_inputs_changed'),outputs('Security_new_basis'),{D.SECURITY}?['sams_reviewbasis'])"
    reset_s["item/sams_processingmessage"] = f"@if(outputs('Security_inputs_changed'),outputs('Security_reopen_reason'),{D.quoted(reset_s['item/sams_processingmessage'])})"
    # Update pending: once every reopened review is confirmed again, a decision that needed reassessment becomes Ready, so
    # the platform team re-records it (the previous decision stays on the case until then).
    decision_applied = f"coalesce({D.DECISION}?['sams_appliedstate'],{B})"
    work["Decision_state"] = D.compose(
        f"@if(or(outputs('Any_material_change'),not(outputs('Reviews_resolved'))),if(not(empty({D.DECISION}?['sams_reviewedon'])),{B+6},if(outputs('Reviews_resolved'),{B+1},{B})),"
        f"if({D.member(decision_applied, [B, B + 6])},{B+1},{decision_applied}))"
    )
    work.pop("Request_security_triage_when_ready")
    work["Initialize_new_cycle"]["actions"]["Record_cycle_requirements"]["inputs"]["parameters"]["item/sams_requestedjourneyversion"] = 3
    work = insert_before(work, "Reviews_resolved", {
        "Ensure_security_handoff": D.truth("and(variables('SecurityRequired'),outputs('Platform_accepted'))", {
            "Find_guided_security_case": D.listed("sams_securityreviews", ["sams_securityreviewid"], f"_sams_usecaseid_review_value eq @{{{CASE}?['sams_usecaseid']}}", "createdon desc", top=1),
            "Create_security_case_if_missing": D.truth("empty(body('Find_guided_security_case')?['value'])", {
                "Create_guided_security_case": D.create("sams_securityreviews", {
                    "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],{CASE}?['sams_usecaseid']),' / Security review')",
                    "sams_UseCaseId_Review@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
                    "sams_status": B + 2, "sams_requiresreview": True, "sams_blocked": "@not(empty(variables('PlanBlocks')))",
                    "sams_summary": "Review the submitted systems, connector plan, information handling and controls in the guided checklist.",
                }),
                "Initialize_security_status": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_securitystatus": B + 2}),
            }),
        }),
    })
    work["Update_decision_readiness"]["actions"]["Record_decision_readiness"]["inputs"]["parameters"]["item/sams_reviewbasis"] = f"@if(outputs('Any_material_change'),guid(),{D.DECISION}?['sams_reviewbasis'])"
    work["Update_decision_readiness"]["actions"]["Record_decision_readiness"]["inputs"]["parameters"]["item/sams_processingmessage"] = (
        f"@if(empty({D.DECISION}?['sams_reviewedon']),'Complete the applicable reviews before the solutioning team records the final decision.',"
        "'Update pending. The recorded decision stays in place; re-record it once the reopened reviews are complete.')"
    )
    work = insert_before(work, "Write_authoritative_summary", {
        "Public_review_conditions": D.compose(f"@concat(if(equals(outputs('Platform_state'),{B+4}),coalesce({D.PLATFORM}?['sams_appliedconditions'],''),''),decodeUriComponent('%0A'),if(and(variables('FinanceRequired'),equals(outputs('Finance_state'),{B+4})),coalesce({D.FINANCE}?['sams_appliedconditions'],''),''),decodeUriComponent('%0A'),if(and(variables('SecurityRequired'),equals(outputs('Security_checklist_state'),{B+4})),coalesce({D.SECURITY}?['sams_appliedconditions'],''),''))"),
    })
    # v2.4: keep the list/Insights summaries current (mirrors migrate_v24.forecast_roi and quadrant_for).
    fin = "outputs('Financial_inputs')"
    h, c, p = f"{fin}?['hours']", f"{fin}?['costs']", f"{fin}?['project']"
    consumption = f"if(equals({c}?['manualConsumption'],null),if(or(equals({c}?['credits'],null),equals({c}?['creditPrice'],null)),null,div(mul(float({c}?['credits']),float({c}?['creditPrice'])),1000)),float({c}?['manualConsumption']))"
    work = insert_before(work, "Write_authoritative_summary", {
        "Forecast_consumption": D.compose("@" + consumption),
        "Forecast_benefit": D.compose(f"@add(mul(mul(float(coalesce({h}?['hours'],0)),12),float(coalesce({h}?['hourly'],0))),mul(float(coalesce({h}?['cash'],0)),12))"),
        "Forecast_cost": D.compose(f"@add(float(coalesce({p}?['investment'],0)),mul(add(add(float(coalesce({c}?['licensing'],0)),float(coalesce(outputs('Forecast_consumption'),0))),float(coalesce({c}?['other'],0))),12))"),
        "Forecast_complete": D.compose(
            f"@and(not(equals({h}?['hours'],null)),not(equals({h}?['hourly'],null)),not(equals({h}?['cash'],null)),not(equals({c}?['licensing'],null)),"
            f"not(equals(outputs('Forecast_consumption'),null)),not(equals({c}?['other'],null)),not(equals({p}?['investment'],null)),"
            f"or(empty({c}?['currency']),empty(outputs('Finance_defaults')?['_transactioncurrencyid_value']),equals({c}?['currency'],outputs('Finance_defaults')?['_transactioncurrencyid_value'])),"
            "greater(outputs('Forecast_cost'),0))"),
        "Forecast_roi": D.compose("@if(outputs('Forecast_complete'),float(formatNumber(div(mul(sub(outputs('Forecast_benefit'),outputs('Forecast_cost')),100),if(greater(outputs('Forecast_cost'),0),outputs('Forecast_cost'),1)),'0.0','en-US')),null)"),
        # Economic benefit needs only hours and the hourly cost (cash benefit adds to it when Finance enters one), so it
        # shows long before costs are known. ROI waits for the full cost picture.
        "Forecast_annual_benefit": D.compose(
            f"@if(and(not(equals({h}?['hours'],null)),not(equals({h}?['hourly'],null)),"
            f"or(empty({c}?['currency']),empty(outputs('Finance_defaults')?['_transactioncurrencyid_value']),equals({c}?['currency'],outputs('Finance_defaults')?['_transactioncurrencyid_value']))),"
            "float(formatNumber(outputs('Forecast_benefit'),'0','en-US')),null)"),
        # Cash-only view (value that is not redeployable time): needs the cash benefit and the full cost picture, not hours.
        "Forecast_cash_benefit": D.compose(f"@mul(float(coalesce({h}?['cash'],0)),12)"),
        "Forecast_cash_complete": D.compose(
            f"@and(not(equals({h}?['cash'],null)),greater(float(coalesce({h}?['cash'],0)),0),not(equals({c}?['licensing'],null)),"
            f"not(equals(outputs('Forecast_consumption'),null)),not(equals({c}?['other'],null)),not(equals({p}?['investment'],null)),"
            f"or(empty({c}?['currency']),empty(outputs('Finance_defaults')?['_transactioncurrencyid_value']),equals({c}?['currency'],outputs('Finance_defaults')?['_transactioncurrencyid_value'])),"
            "greater(outputs('Forecast_cost'),0))"),
        "Forecast_cash_roi": D.compose("@if(outputs('Forecast_cash_complete'),float(formatNumber(div(mul(sub(outputs('Forecast_cash_benefit'),outputs('Forecast_cost')),100),if(greater(outputs('Forecast_cost'),0),outputs('Forecast_cost'),1)),'0.0','en-US')),null)"),
        "Forecast_cash_annual_benefit": D.compose(
            f"@if(and(not(equals({h}?['cash'],null)),"
            f"or(empty({c}?['currency']),empty(outputs('Finance_defaults')?['_transactioncurrencyid_value']),equals({c}?['currency'],outputs('Finance_defaults')?['_transactioncurrencyid_value']))),"
            "float(formatNumber(outputs('Forecast_cash_benefit'),'0','en-US')),null)"),
    })
    value, feasible = f"{CASE}?['sams_valuescore']", f"{CASE}?['sams_feasibilityscore']"
    # Needs information: the asking team's review notes are the question. They are shown to the requester on the case
    # (Information needed, read by the intake agent) and emailed to them, and cleared once no review is waiting.
    asks = [(D.PLATFORM, "Platform", "true"), (D.SECURITY, "Security", "variables('SecurityRequired')"), (D.FINANCE, "Finance", "variables('FinanceRequired')")]
    asking = lambda row, required: f"and({required},equals({row}?['sams_appliedstate'],{B+3}),not(empty(trim(coalesce({row}?['sams_appliednotes'],'')))))"
    nl = "decodeUriComponent('%0A')"
    work = insert_before(work, "Write_authoritative_summary", {
        "Info_needed_parts": D.compose("@createArray(" + ",".join(f"if({asking(row, required)},concat('{label}: ',trim({row}?['sams_appliednotes'])),'')" for row, label, required in asks) + ")"),
        "Info_needed_lines": D.query("@outputs('Info_needed_parts')", "not(empty(item()))"),
        "Info_needed_text": D.compose(f"@if(empty(body('Info_needed_lines')),null,take(join(body('Info_needed_lines'),concat({nl},{nl})),2000))"),
        "Info_needed_key": D.compose("@concat(" + ",'|',".join(f"if({asking(row, required)},{row}?['sams_appliedrevision'],'')" for row, label, required in asks) + ")"),
    })
    # Platform's change to the intake agent's credit forecast is logged in Activity (once per change, never on a new cycle).
    previous_tools = "outputs('Previous_input_snapshot')?['platformTools']"
    previous_credits = f"if(empty({previous_tools}),null,json({previous_tools})[2])"
    credits_now = f"{CASE}?['sams_estimatedmonthlycredits']"
    shown = lambda value: f"if(equals({value},null),'unknown',formatNumber({value},'#,##0'))"
    revised = f"and(not(variables('NewCycle')),equals(outputs('Previous_input_snapshot')?['v'],{SNAPSHOT_VERSION}),not(empty({previous_tools})),not(equals(string({previous_credits}),string({credits_now}))))"
    work = insert_before(work, "Write_authoritative_summary", {
        "Record_forecast_activity": D.scope({
            "Forecast_revised": D.truth(revised, {
                "Write_forecast_revision": D.create("sams_caseevents", {
                    "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / forecast')",
                    "sams_eventkey": f"@concat({CASE}?['sams_usecaseid'],':forecast:',string({previous_credits}),'>',string({credits_now}),':',formatDateTime(utcNow(),'yyyyMMddHH'))",
                    "sams_kind": B + 1, "sams_team": B,
                    "sams_title": f"@concat('Solutioning revised the credit forecast to ',{shown(credits_now)},' credits / month')",
                    "sams_detail": f"@take(concat('Was ',{shown(previous_credits)},' credits / month. ',trim(coalesce({CASE}?['sams_rationale'],''))),4000)",
                    "sams_occurredon": "@utcNow()", "sams_sourceid": f"@{CASE}?['sams_usecaseid']",
                    "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
                }),
            }),
        }),
    })
    previous_snapshot, current_snapshot = "outputs('Previous_input_snapshot')", "outputs('Current_input_snapshot')"

    def revised_since(key, missing=None):
        # A key absent from a snapshot written before it existed logs nothing, unless its value before the upgrade is
        # known (missing): no Finance hours adjustment could exist then, so the first one after the upgrade is logged.
        before = f"{previous_snapshot}?['{key}']" if missing is None else f"coalesce({previous_snapshot}?['{key}'],'{missing}')"
        known = "" if missing is not None else f"not(equals({previous_snapshot}?['{key}'],null)),"
        return f"and(not(variables('NewCycle')),equals({previous_snapshot}?['v'],{SNAPSHOT_VERSION}),{known}not(equals({before},{current_snapshot}?['{key}'])))"

    def stamp(kind):
        return f"concat({CASE}?['sams_usecaseid'],':{kind}:',coalesce({previous_snapshot}?['{kind}'],''),'>',{current_snapshot}?['{kind}'],':',formatDateTime(utcNow(),'yyyyMMddHH'))"

    case_link = {"sams_occurredon": "@utcNow()", "sams_sourceid": f"@{CASE}?['sams_usecaseid']", "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')"}
    adjusted = f"{current_snapshot}?['financeHoursOverride']"
    estimate_hours = f"{CASE}?['sams_hourssavedpermonth']"
    score_text = lambda scores: f"concat('value ',if(equals(json({scores})[0],null),'not set',string(json({scores})[0])),' and feasibility ',if(equals(json({scores})[1],null),'not set',string(json({scores})[1])))"
    scores_now, scores_before = f"{current_snapshot}?['scores']", f"{previous_snapshot}?['scores']"
    work = insert_before(work, "Write_authoritative_summary", {
        "Record_value_activity": D.scope({
            "Finance_hours_revised": D.truth(revised_since("financeHoursOverride", missing=""), {
                "Write_finance_hours_revision": D.create("sams_caseevents", {
                    "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / hours')",
                    "sams_eventkey": f"@{stamp('financeHoursOverride')}", "sams_kind": B + 6, "sams_team": B + 1,
                    "sams_title": f"@if(empty({adjusted}),'Finance removed its hours adjustment; the business case uses the Solutioning estimate',concat('Finance adjusted the usable hours to ',{adjusted},' / month'))",
                    "sams_detail": f"@take(concat('Solutioning estimate: ',{shown(estimate_hours)},' hours / month. ',trim(coalesce({estimate}?['sams_hoursoverridereason'],''))),4000)",
                    **case_link,
                }),
            }),
            "Scores_revised": D.truth(revised_since("scores"), {
                "Write_score_revision": D.create("sams_caseevents", {
                    "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / scores')",
                    "sams_eventkey": f"@{stamp('scores')}", "sams_kind": B + 10, "sams_team": B,
                    "sams_title": f"@concat('Solutioning set the scores to ',{score_text(scores_now)})",
                    "sams_detail": f"@take(concat('Was ',{score_text(scores_before)},'. ',trim(coalesce({CASE}?['sams_scorereason'],''))),4000)",
                    **case_link,
                }),
            }),
        }),
    })
    scored = f"and(not(equals({value},null)),not(equals({feasible},null)),{D.member(value, [1, 2, 3, 4, 5])},{D.member(feasible, [1, 2, 3, 4, 5])})"
    summary = work["Write_authoritative_summary"]["inputs"]["parameters"]
    summary["item/sams_forecastroipercent"] = "@outputs('Forecast_roi')"
    summary["item/sams_forecastannualbenefit"] = "@outputs('Forecast_annual_benefit')"
    summary["item/sams_forecastcashroipercent"] = "@outputs('Forecast_cash_roi')"
    summary["item/sams_forecastcashannualbenefit"] = "@outputs('Forecast_cash_annual_benefit')"
    # Finance's benefit focus is mirrored on the case so every list can show the value type without reading the estimate.
    summary["item/sams_forecastbenefitfocus"] = f"@{h}?['focus']"
    summary["item/sams_forecasthourspermonth"] = f"@{h}?['hours']"
    summary["item/sams_valuequadrant"] = (
        f"@if({scored},if(greaterOrEquals({value},3),if(greaterOrEquals({feasible},3),{B},{B+1}),if(greaterOrEquals({feasible},3),{B+2},{B+3})),null)"
    )
    summary["item/sams_publicreviewconditions"] = "@outputs('Public_review_conditions')"
    summary["item/sams_infoneeded"] = "@outputs('Info_needed_text')"
    names = "variables('PlanConnectorNames')"
    summary["item/sams_connectorsummary"] = f"@if(empty({names}),{CASE}?['sams_connectorsummary'],take(join(union({names},{names}),', '),2000))"
    # v2.4: keep the lifecycle Status in step with the review. In build / Live are delivery-owned and never overwritten.
    # A decided case that is being updated (some reviews reopened in the same assessment) keeps Approved / Declined until
    # the decision is re-recorded; only a deliberate Reassess (a new assessment) returns it to In review.
    current = f"coalesce({CASE}?['sams_status'],{B+1})"
    overall = "outputs('Overall_state')"
    recorded = f"and(equals({overall},{B+4}),not(empty({D.DECISION}?['sams_reviewedon'])))"
    prior_decision = f"not(empty({D.DECISION}?['sams_reviewedon']))"
    summary["item/sams_status"] = (
        f"@if({D.member(current, [B + 5, B + 6])},{current},"
        f"if({recorded},if(equals({D.DECISION}?['sams_applieddecision'],{B+2}),{B+7},{B+4}),"
        f"if(and({prior_decision},{D.member(current, [B + 4, B + 7])}),{current},"
        f"if(equals({overall},{B+3}),{B+3},if({D.member(overall, [B + 2, B + 6])},{B+2},if({D.member(current, [B + 3, B + 4, B + 7])},{B+2},{current}))))))"
    )
    # The case page shows an update in progress instead of an error.
    summary["item/sams_assessmenterror"] = None
    reordered = {}
    for key, action in work.items():
        if key in {"Finance_count", "Security_count"}:
            continue
        reordered[key] = action
        if key == "Platform_declined":
            reordered["Finance_count"] = work["Finance_count"]
            reordered["Security_count"] = work["Security_count"]
    result["actions"]["Enrolled_or_requested"]["actions"]["Coordinate_cycle"]["actions"] = sequential(reordered)
    # Intake outcomes are informational: a failure preparing them never blocks enrollment or the review.
    reordered_after = result["actions"]["Enrolled_or_requested"]["actions"]["Coordinate_cycle"]["actions"]
    successor = next(name for name, action in reordered_after.items() if "Prepare_changed_intake_outcomes" in (action.get("runAfter") or {}))
    reordered_after[successor]["runAfter"] = {"Prepare_changed_intake_outcomes": ["Succeeded", "Failed", "TimedOut"]}
    # The forecast, hours and score Activity entries are informational too: the summary is written whether or not they were recorded.
    informational = ["Succeeded", "Failed", "TimedOut", "Skipped"]
    reordered_after["Record_value_activity"]["runAfter"] = {"Record_forecast_activity": informational}
    reordered_after["Write_authoritative_summary"]["runAfter"] = {"Record_value_activity": informational}
    events = result["actions"]["Queue_notifications"]["actions"]["Queue_current_events"]["actions"]
    reopened = {}
    for prefix, domain, number, state_name, required, change_name, review_row in [
        ("platform", "platform", B, "Platform_state", "true", "Platform_inputs_changed", D.PLATFORM),
        ("security", "security", B + 1, "Security_checklist_state", "variables('SecurityRequired')", "Security_inputs_changed", D.SECURITY),
        ("finance", "finance", B + 2, "Finance_state", "variables('FinanceRequired')", "Finance_inputs_changed", D.FINANCE),
    ]:
        stage = prefix.title()
        title, todo = D.REVIEW_ALERTS[prefix]
        reopened[f"Notify_{prefix}_reopened"] = D.team_alert(
            f"{prefix}_again", domain, number, f"and({required},equals(outputs('{state_name}'),{B+6}))", "domain-reopened", title, todo,
            instance=f"if(outputs('{change_name}'),outputs('{stage}_new_basis'),{review_row}?['sams_reviewbasis'])",
            heading="Needs your review again",
            lead=f"if(outputs('{change_name}'),outputs('{stage}_reopen_reason'),{review_row}?['sams_processingmessage'])",
        )
    reopened["Notify_decision_update"] = D.team_alert(
        "decision_update", "platform", B, f"and(outputs('Reviews_resolved'),equals(outputs('Decision_state'),{B+1}),not(empty({D.DECISION}?['sams_reviewedon'])))",
        "decision-update-ready", "Final decision", "The reopened reviews are confirmed again. Re-record the final decision; the requester receives an Updated decision email.",
        instance=f"{D.DECISION}?['sams_reviewedon']", heading="Update needed",
    )
    # The requester is told what is needed (once per question) and how to answer: through the intake agent.
    number, name = f"coalesce({CASE}?['sams_usecasenumber'],'')", f"coalesce({CASE}?['sams_name'],'')"
    reopened["Notify_requester_info_needed"] = D.truth(
        f"and(not(empty(outputs('Info_needed_text'))),equals({D.CONFIG}?['sams_completionemailenabled'],true),not(empty({CASE}?['sams_submitteremail'])))",
        D.queue_event(
            "info_needed", "info-needed", B + 3, B + 1,
            f"if(equals({D.CONFIG}?['sams_testonly'],true),{D.CONFIG}?['sams_testrecipient'],{CASE}?['sams_submitteremail'])", str(B),
            f"concat(if(equals({D.CONFIG}?['sams_testonly'],true),'Delivery preview - ',''),'More information needed: ',{number},' ',{name})",
            f"concat('Hello ',outputs('Requester_name'),',',{nl},{nl},'The review team needs more information about your idea ',{number},' · ',{name},'. It is paused until they have it.',{nl},{nl},outputs('Info_needed_text'),{nl},{nl},"
            f"'To answer, tell the Agentic Use Case Intake agent in Teams, for example \"Update ',{number},': ...\". You can also ask it \"What do the reviewers need for ',{number},'?\"')",
            instance="outputs('Info_needed_key')",
        ),
    )
    ordered = {}
    for name, action in events.items():
        if name == "Notify_submitter_after_decision":
            ordered.update(reopened)
        ordered[name] = action
    for action in ordered.values():
        action["runAfter"] = {}
    events = D.chain(ordered)
    result["actions"]["Queue_notifications"]["actions"]["Queue_current_events"]["actions"] = events
    # Each recorded decision is its own email: re-recording after an update sends an 'Updated:' email in the same cycle.
    email = events["Notify_submitter_after_decision"]["actions"]
    decided_on = f"{D.DECISION}?['sams_reviewedon']"
    email["completion_event_key"]["inputs"] = email["completion_event_key"]["inputs"][:-1] + f",'|',coalesce(string({decided_on}),''))"
    email["Earlier_decision_emails"]["inputs"]["parameters"]["$filter"] = (
        f"_sams_usecaseid_value eq @{{{CASE}?['sams_usecaseid']}} and sams_event eq 'final-decision' and sams_deliverystate eq {B+2} "
        f"and not contains(sams_eventkey,'@{{coalesce(string({decided_on}),'')}}')"
    )
    # A recorded decision is emailed once, whatever its key format: an email created after the decision time (including
    # one queued before the decision time joined the key) already covers it, so the first run after an upgrade stays quiet.
    queue = email.pop("completion_queue_once")
    email["Decision_already_emailed"] = {**D.listed("sams_notificationdeliveries", ["sams_notificationdeliveryid"], (
        f"_sams_usecaseid_value eq @{{{CASE}?['sams_usecaseid']}} and sams_event eq 'final-decision' "
        f"and createdon ge @{{{decided_on}}}"
    ), top=1), "runAfter": {"completion_existing_delivery": ["Succeeded"]}}
    queue["expression"]["equals"][0] = f"@and({queue['expression']['equals'][0][1:]},equals(length(body('Decision_already_emailed')?['value']),0))"
    queue["runAfter"] = {"Decision_already_emailed": ["Succeeded"]}
    email["completion_queue_once"] = queue
    top = result["actions"]
    previous = "Initialize_coordination"
    for name, action in gate_variables(previous).items():
        top[name] = action
        previous = name
    top["Initialize_MatchedConnector"] = initialize("MatchedConnector", "string", "", previous)
    top["Enrolled_or_requested"]["runAfter"] = {"Initialize_MatchedConnector": ["Succeeded"]}
    # Runs are serialized (trigger concurrency 1). A queued run whose trigger image predates a newer change signal skips
    # its work: the run for the newer signal recalculates everything, so a burst of saves costs one full run, not one each.
    signals = ["sams_assessmentrefreshrevision", "sams_assessmentmaterialrevision", "sams_assessmentrequestedon"]
    current = "and(" + ",".join(f"equals(coalesce(triggerBody()?['{name}'],''),coalesce({CASE}?['{name}'],''))" for name in signals) + ")"
    for name in ["Enrolled_or_requested", "Queue_notifications"]:
        test = top[name]["expression"]["equals"]
        test[0] = f"@and({test[0][1:]},{current})"
    top["Get_case"]["runAfter"] = {"Run_started": ["Succeeded"]}
    result["actions"] = {"Run_started": D.compose("@utcNow()"), **top}
    return result


def delivery():
    """In build / Live belong to delivery after an approval. Live records the go-live month on the financial estimate, where
    monthly actuals are measured from. A status change without an approved final decision (for example from a back-end
    form) is reverted and explained."""
    result = base("sams_usecase", 3, "sams_status,sams_golivemonth")
    status = f"{CASE}?['sams_status']"
    approved = f"and(not(empty({CASE}?['sams_decisionrecordedon'])),{D.member(CASE + '?[' + chr(39) + 'sams_finaldecision' + chr(39) + ']', [B, B + 1])})"
    estimate = "first(body('Find_delivery_estimate')?['value'])"
    # The month already on the estimate wins over "this month": a later run for an unchanged Live case (the coordinator
    # rewrites the status) must not move the go-live month, and with it the months actuals are due from.
    recorded = f"coalesce({CASE}?['sams_golivemonth'],{estimate}?['sams_golivemonth'])"
    month = f"if(empty({recorded}),formatDateTime(startOfMonth(utcNow()),'yyyy-MM-dd'),substring(string({recorded}),0,10))"
    # Activity records the status this run was triggered for, so a quick In build -> Live keeps both entries.
    trigger_status = "triggerBody()?['sams_status']"
    event_status = f"if({D.member(trigger_status, [B + 5, B + 6])},{trigger_status},{status})"
    label = f"if(equals({event_status},{B+6}),concat('Went live (',formatDateTime(outputs('Delivery_go_live'),'MMM yyyy'),')'),'Moved to In build')"
    key = f"concat({CASE}?['sams_usecaseid'],':delivery:',string({event_status}),':',if(equals({event_status},{B+6}),outputs('Delivery_go_live'),''))"
    accepted = D.chain({
        "Find_delivery_estimate": D.listed("sams_financeestimates", ["sams_financeestimateid", "sams_golivemonth"], f"sams_authoritativecase eq '@{{{CASE}?['sams_usecaseid']}}'", top=1),
        "Delivery_go_live": D.compose("@" + month),
        # Logic Apps evaluates every and() argument, so the comparison must be safe on an estimate with no go-live month yet.
        "Copy_go_live_for_actuals": D.truth(f"and(equals({status},{B+6}),not(empty({estimate})),not(startsWith(string(coalesce({estimate}?['sams_golivemonth'],'')),outputs('Delivery_go_live'))))", {
            "Record_go_live_month": update("sams_financeestimates", f"@{estimate}?['sams_financeestimateid']", {"sams_golivemonth": "@outputs('Delivery_go_live')"}),
        }),
        "Delivery_event_key": D.compose("@" + key),
        "Existing_delivery_event": D.listed("sams_caseevents", ["sams_caseeventid"], "sams_eventkey eq '@{outputs('Delivery_event_key')}'", top=1),
        "Record_delivery_once": D.truth("empty(body('Existing_delivery_event')?['value'])", {
            "Write_delivery_event": D.create("sams_caseevents", {
                "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / delivery')",
                "sams_eventkey": "@outputs('Delivery_event_key')", "sams_kind": B + 3, "sams_title": "@" + label,
                "sams_detail": f"@if(equals({event_status},{B+6}),'Monthly actuals are now due from Finance.','')", "sams_team": B,
                "sams_occurredon": "@utcNow()", "sams_sourceid": f"@{CASE}?['sams_usecaseid']",
                "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
            }),
        }),
    })
    rejected = {
        "Revert_unapproved_delivery_status": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {
            "sams_status": f"@if(and(not(empty({CASE}?['sams_decisionrecordedon'])),equals({CASE}?['sams_finaldecision'],{B+2})),{B+7},if({D.member(CASE + '?[' + chr(39) + 'sams_platformreviewstate' + chr(39) + ']', [B + 2, B + 3, B + 4, B + 6])},{B+2},{B+1}))",
            "sams_assessmenterror": "Status can only move to In build or Live after the final decision approves the case. The change was reverted.",
            "sams_assessmentrefreshrevision": "@guid()",
        }),
        # The error banner clears on the next coordinator run; the Activity entry keeps the explanation on the case.
        "Record_revert_activity": D.create("sams_caseevents", {
            "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / delivery reverted')",
            "sams_eventkey": f"@concat({CASE}?['sams_usecaseid'],':delivery-revert:',coalesce(triggerBody()?['modifiedon'],utcNow()))",
            "sams_kind": B + 3,
            "sams_title": f"@concat('Status change to ',if(equals({trigger_status},{B+6}),'Live','In build'),' reverted')",
            "sams_detail": "Delivery can only start after the final decision approves the case. Solutioning moves an approved case to In build or Live from the Delivery panel on the case page.",
            "sams_team": B, "sams_occurredon": "@utcNow()", "sams_sourceid": f"@{CASE}?['sams_usecaseid']",
            "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
        }),
        "Revert_activity_handled": {**D.compose("Activity timeline write attempted."), "runAfter": {"Record_revert_activity": ["Succeeded", "Failed", "Skipped", "TimedOut"]}},
    }
    result["actions"] = D.chain({
        "Get_case": get("sams_usecases", "@triggerBody()?['sams_usecaseid']"),
        "Delivery_status_changed": D.truth(D.member(status, [B + 5, B + 6]), {"Approved_for_delivery": D.truth(approved, accepted, rejected)}),
    })
    return result


REQUESTER_TEXT = {"sams_problemstatement": 4000, "sams_desiredoutcome": 4000, "sams_currentprocess": 4000, "sams_examplerequest": 2000, "sams_datasources": 400, "sams_capabilities": 400, "sams_intakeoutcomes": 2000}
REQUESTER_CHOICES = ["sams_usersband", "sams_usagefrequency", "sams_urgency", "sams_sensitivity", "sams_audience", "sams_usagechannel", "sams_copilotlicence"]
REQUESTER_FIELDS = [*REQUESTER_TEXT, "sams_hourssavedpermonth", *REQUESTER_CHOICES]
REQUESTER_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["changes"],
    "properties": {
        "changes": {"type": "object", "additionalProperties": False, "properties": {
            **{name: {"type": "string", "maxLength": limit} for name, limit in REQUESTER_TEXT.items()},
            "sams_hourssavedpermonth": {"type": "integer", "minimum": 0, "maximum": 100000},
            **{name: {"type": "integer", "minimum": B, "maximum": B + 20} for name in REQUESTER_CHOICES},
        }},
        "summary": {"type": "string", "maxLength": 2000},
    },
}


def answer_alerts(request):
    """Teams alert to each team whose review is waiting in Needs information, once per requester update."""
    configuration = D.load_configuration()
    configuration.pop("Require_one_configuration")
    email = f"coalesce({CASE}?['sams_submitteremail'],'')"
    domains = "body('Asking_domains')"
    actions = {
        **configuration,
        "Set_answer_cycle": set_variable("Cycle", f"@coalesce({CASE}?['sams_assessmentcycle'],'')"),
        "Asking_reviews": D.listed("sams_domainreviews", ["sams_authoritativedomain"], f"sams_authoritativecase eq '@{{{CASE}?['sams_usecaseid']}}' and sams_authoritativecycle eq '@{{variables('Cycle')}}' and sams_appliedstate eq {B+3}"),
        "Asking_domains": D.select("@body('Asking_reviews')?['value']", "@item()?['sams_authoritativedomain']"),
        "Find_requester": D.listed("systemusers", ["fullname", "internalemailaddress"], f"internalemailaddress eq '@{{replace({email},'''','''''')}}' and isdisabled eq false", top=1),
        "Requester_name": D.compose(f"@coalesce(first(body('Find_requester')?['value'])?['fullname'],{CASE}?['sams_submitteremail'])"),
    }
    for prefix, domain, number, ready in [
        ("Platform_answer", "platform", B, f"or(contains({domains},{B}),contains({domains},{B+2}))"),
        ("Security_answer", "security", B + 1, f"contains({domains},{B+3})"),
        ("Finance_answer", "finance", B + 2, f"contains({domains},{B+1})"),
    ]:
        actions[f"Alert_{prefix}"] = D.team_alert(
            prefix, domain, number, ready, "info-answered", "Requester answered",
            "Check the change in the case Activity, then resume your review (Save draft or Save & continue).",
            instance=f"{request}?['sams_inforequestid']", heading="Update", lead=f"body('Parse_requester_changes')?['summary']",
        )
    return actions


def requester_update():
    """Requesters change their own idea through the intake agent by filing a 'Requester update' request. Only the submitter,
    only while the idea is Submitted or Needs info, and only the safe intake fields are applied; everything else is refused."""
    result = base("sams_inforequest", 1, None, "equals(triggerBody()?['sams_subject'],'Requester update')")
    request = "body('Get_update_request')"
    changes = "body('Parse_requester_changes')?['changes']"
    owner = "toLower(trim(coalesce(body('Get_requester')?['internalemailaddress'],'')))"
    valid = f"and(not(empty({owner})),equals({owner},toLower(trim(coalesce({CASE}?['sams_submitteremail'],'')))),{D.member(CASE + '?[' + chr(39) + 'sams_status' + chr(39) + ']', [B + 1, B + 3])})"
    close = lambda status, message: update("sams_inforequests", f"@{request}?['sams_inforequestid']", {"sams_requeststatus": status, "sams_answeredon": "@utcNow()", "sams_processingmessage": message})
    work = {
        "Get_case": get("sams_usecases", f"@{request}?['_sams_usecaseid_value']"),
        "Get_requester": get("systemusers", "@triggerBody()?['_createdby_value']", select="internalemailaddress,isdisabled"),
        "Parse_requester_changes": parsed(f"@{request}?['sams_response']", REQUESTER_SCHEMA),
        "Apply_when_allowed": D.truth(valid, {
            # A request that only adds or removes target systems has no field changes; its summary still reaches Platform.
            "Apply_field_changes": D.truth(f"not(empty({changes}))", {
                "Apply_requester_changes": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {
                    name: f"@if(contains({changes},'{name}'),{changes}?['{name}'],{CASE}?['{name}'])" for name in REQUESTER_FIELDS
                }),
            }),
            "Record_requester_update": D.create("sams_caseevents", {
                "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / requester update')",
                "sams_eventkey": f"@concat({request}?['sams_inforequestid'],':requester-update')",
                "sams_kind": B + 5, "sams_team": B, "sams_title": "Requester updated the idea",
                "sams_detail": f"@coalesce(body('Parse_requester_changes')?['summary'],'')",
                "sams_occurredon": "@utcNow()", "sams_sourceid": f"@{request}?['sams_inforequestid']",
                "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
            }),
            "Mark_update_applied": close(B + 1, "Applied to the use case. The review team sees the change in the case activity."),
            # The team that asked (a review in Needs information) is told the requester answered; informational only.
            "Alert_asking_team": D.scope(answer_alerts(request)),
            "Asking_team_alert_handled": {**D.compose("Answer alert attempted."), "runAfter": {"Alert_asking_team": ["Succeeded", "Failed", "Skipped", "TimedOut"]}},
        }, {"Refuse_update": close(B + 2, "Not applied. Only the requester can update their own idea, and only while it is Submitted or Needs info.")}),
    }
    result["actions"] = D.chain({
        "Initialize_Cycle": initialize("Cycle", "String", ""),
        "Get_update_request": get("sams_inforequests", "@triggerBody()?['sams_inforequestid']"),
        "Process_update": D.scope(work),
    })
    result["actions"]["Update_failed"] = close(B + 2, "@concat('Not applied. The change could not be validated or saved; inspect run ',workflow()?['run']?['name'],'.')")
    result["actions"]["Update_failed"]["runAfter"] = {"Process_update": ["Failed", "TimedOut"]}
    return result


# First-run setup: the owner teams, their roles and column access, Finance defaults in the organization currency and a
# starter connector catalog. Same result as the configure_* scripts, so a customer only imports the solution and selects
# "Set up with recommended defaults" in Configuration. Every step creates only what is missing, so it can safely re-run.
SETUP_TEAMS = [
    ("Platform", "Use Case Studio Platform Team", ["Shared Status Reader", "Platform Detail Editor", "Platform Connector Plan Editor"]),
    ("Security", "Use Case Studio Security Team", ["Shared Status Reader", "Connector Policy Editor", "Legacy Security Detail Editor"]),
    ("Finance", "Use Case Studio Finance Team", ["Shared Status Reader", "Legacy Finance Reader"]),
    ("Executive", "Use Case Studio Executive Reader", ["Shared Status Reader", "Legacy Finance Reader"]),
    ("Administration", "Use Case Studio Product Admin", ["Shared Status Reader", "Platform Detail Editor", "Legacy Finance Reader", "Connector Policy Editor", "Platform Connector Plan Editor", "Legacy Security Detail Editor"]),
]
STARTER_CATALOG = Path(__file__).with_name("starter_catalog.json")
# Planning price per 1,000 Copilot Credits by currency; same values as configure_v2.py and the app.
CREDIT_PRICES = {"USD": 10, "CAD": 13.8}


def relate(entity, record, relationship, target):
    return connector("AssociateEntities", {"entityName": entity, "recordId": record, "associationEntityRelationship": relationship, "item/@odata.id": target})


def tolerated(name, action):
    # Relating rows that are already related fails; that is the desired end state, so the run carries on.
    return {name: action, f"{name}_handled": {**D.compose("Related now or already related."), "runAfter": {name: ["Succeeded", "Failed"]}}}


def setup():
    result = base("sams_productconfiguration", 1, guard="and(equals(triggerBody()?['sams_code'],'default'),empty(triggerBody()?['_sams_platformteamid_value']))")
    team = "items('Ensure_owner_teams')"
    owner_teams = [{"name": f"Use Case Studio {name} Owners", "role": role, "profiles": [f"Use Case Studio {profile}" for profile in profiles]} for name, role, profiles in SETUP_TEAMS]
    target = lambda table, row: f"@concat(variables('ApiBase'),'{table}(',{row},')')"
    team_work = D.chain({
        "Find_team": D.listed("teams", ["teamid"], f"name eq '@{{{team}?['name']}}' and teamtype eq 0"),
        "Team_exists": D.truth("not(empty(body('Find_team')?['value']))", {
            "Use_existing_team": set_variable("TeamId", "@first(body('Find_team')?['value'])?['teamid']"),
        }, {
            "Create_team": D.create("teams", {
                "name": f"@{team}?['name']", "teamtype": 0,
                "businessunitid@odata.bind": "@concat('/businessunits(',variables('RootUnit'),')')",
                "description": "Use Case Studio owner team, created by first-run setup. Add the people who work this review; the team carries the role and column access.",
            }),
            "Use_created_team": set_variable("TeamId", "@body('Create_team')?['teamid']"),
        }),
        "Find_role": D.listed("roles", ["roleid"], f"name eq '@{{{team}?['role']}}' and _businessunitid_value eq @{{variables('RootUnit')}}"),
        **tolerated("Grant_role", relate("teams", "@variables('TeamId')", "teamroles_association", target("roles", "first(body('Find_role')?['value'])?['roleid']"))),
        "Grant_column_access": loop(f"@{team}?['profiles']", D.chain({
            "Find_profile": D.listed("fieldsecurityprofiles", ["fieldsecurityprofileid"], "name eq '@{items('Grant_column_access')}'"),
            **tolerated("Grant_profile", relate("teams", "@variables('TeamId')", "teamprofiles_association", target("fieldsecurityprofiles", "first(body('Find_profile')?['value'])?['fieldsecurityprofileid']"))),
        })),
    })
    connector_row = "items('Add_starter_connectors')"
    currency = "outputs('Base_currency')?['isocurrencycode']"
    price = "null"
    for code, value in CREDIT_PRICES.items():
        price = f"if(equals({currency},'{code}'),{value},{price})"
    owner = lambda name: f"@concat('/teams(',first(body('Find_{name.lower()}_owners')?['value'])?['teamid'],')')"
    result["actions"] = D.chain({
        "Initialize_TeamId": initialize("TeamId", "String", ""),
        "Initialize_RootUnit": initialize("RootUnit", "String", ""),
        "Initialize_ApiBase": initialize("ApiBase", "String", ""),
        "Set_up": D.scope({
            "List_root_unit": D.listed("businessunits", ["businessunitid"], "_parentbusinessunitid_value eq null"),
            "Remember_root_unit": set_variable("RootUnit", "@first(body('List_root_unit')?['value'])?['businessunitid']"),
            # The Web API address of this environment, from the list response, for the related-row references below.
            "Remember_api_base": set_variable("ApiBase", "@first(split(body('List_root_unit')?['@odata.context'],'$metadata'))"),
            "Owner_teams": D.compose(owner_teams),
            "Ensure_owner_teams": loop("@outputs('Owner_teams')", team_work),
            "List_default_teams": D.listed("teams", ["teamid"], "isdefault eq true"),
            "Find_status_profile": D.listed("fieldsecurityprofiles", ["fieldsecurityprofileid"], "name eq 'Use Case Studio Shared Status Reader'"),
            "Share_status_with_everyone": loop("@body('List_default_teams')?['value']", D.chain(tolerated("Grant_status_profile", relate(
                "teams", "@items('Share_status_with_everyone')?['teamid']", "teamprofiles_association",
                target("fieldsecurityprofiles", "first(body('Find_status_profile')?['value'])?['fieldsecurityprofileid']"))))),
            "Find_rates": D.listed("sams_roiconfigurations", ["sams_roiconfigurationid"], "sams_code eq 'default'"),
            "Rates_missing": D.truth("empty(body('Find_rates')?['value'])", {
                "Read_organization": D.listed("organizations", ["_basecurrencyid_value"]),
                "Read_base_currency": D.listed("transactioncurrencies", ["transactioncurrencyid", "isocurrencycode"], "transactioncurrencyid eq @{first(body('Read_organization')?['value'])?['_basecurrencyid_value']}"),
                "Base_currency": D.compose("@first(body('Read_base_currency')?['value'])"),
                "Create_rates": D.create("sams_roiconfigurations", {
                    "sams_name": "Organization ROI defaults", "sams_code": "default", "sams_reportingcurrency": f"@{currency}",
                    "sams_hourlycost": 75, "sams_workingweeks": 46, "sams_conservativereduction": 25, "sams_ambitiousincrease": 25,
                    "sams_financereviewed": False, "sams_creditcostper1000": f"@{price}",
                    "transactioncurrencyid@odata.bind": "@concat('/transactioncurrencies(',outputs('Base_currency')?['transactioncurrencyid'],')')",
                }),
            }),
            "Find_catalog": D.listed("sams_connectors", ["sams_connectorid"], top=1),
            "Catalog_empty": D.truth("empty(body('Find_catalog')?['value'])", {
                "Starter_catalog": D.compose(json.loads(STARTER_CATALOG.read_text(encoding="utf-8"))),
                "Add_starter_connectors": loop("@outputs('Starter_catalog')", {"Add_connector": D.create("sams_connectors", {
                    **{field: f"@{connector_row}?['{field}']" for field in ["sams_name", "sams_apiname", "sams_approvalpolicy", "sams_catalogdescription", "sams_catalogaliases", "sams_approvalrequirements", "sams_documentationurl", "sams_registrystatus", "sams_connectortype"]},
                    "sams_iscustom": False, "sams_catalogreviewpending": False, "sams_illustrativeonly": False, "sams_source": "Starter catalog",
                })}),
            }),
            **{f"Find_{name.lower()}_owners": D.listed("teams", ["teamid"], f"name eq 'Use Case Studio {name} Owners' and teamtype eq 0") for name in ["Platform", "Security", "Finance"]},
            # Last, so the app sees setup as finished only when every step above is done.
            "Assign_review_teams": update("sams_productconfigurations", "@triggerBody()?['sams_productconfigurationid']", {
                f"sams_{name}TeamId@odata.bind": owner(name) for name in ["Platform", "Security", "Finance"]
            }),
        }),
    })
    return result


def build(kind):
    factories = {
        "guided-enroll": enrollment, "guided-coordinate": coordinator,
        "guided-plan": plan, "guided-connector-decision": connector_decision,
        "guided-domain": domain, "guided-catalog": catalog_changed, "guided-delivery": delivery,
        "guided-requester-update": requester_update, "guided-setup": setup,
    }
    return factories[kind]()


def payload(kind):
    name = FLOWS[kind]
    workflow_id = str(uuid5(NAMESPACE_URL, f"urn:use-case-studio:guided-flow:{kind}"))
    return {
        "workflowid": workflow_id,
        "name": name,
        "uniquename": "sams_" + workflow_id.replace("-", ""),
        "category": 5, "type": 1, "primaryentity": "none",
        "clientdata": {"properties": {
            "definition": build(kind),
            "connectionReferences": {CONNECTION: {"runtimeSource": "embedded", "connection": {"connectionReferenceLogicalName": REFERENCE}, "api": {"name": CONNECTION}}},
        }, "schemaVersion": "1.0.0.0"},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for kind in FLOWS:
        (args.output / f"{kind}.json").write_text(json.dumps(payload(kind), indent=2), encoding="utf-8")
    print(f"Generated {len(FLOWS)} guided workflows; no deployment or activation performed.")


if __name__ == "__main__":
    main()
