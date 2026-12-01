"""Generate solution-aware domain coordination and notification workflows."""

import argparse
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from build_v2_flows import B, CONNECTION, REFERENCE, EXPAND, ASSESSMENT_FIELDS, invalid_placement_expression, connector, definition, get, loop, condition, quoted, set_variable, update
from domain_schema_def import JOURNEY_VERSION
from guided_schema_def import PROTOCOL as GUIDED_PROTOCOL

TEAMS = "shared_teams"
OUTLOOK = "shared_office365"
REFERENCES = {CONNECTION: REFERENCE, TEAMS: "sams_teamsworkspacesv2", OUTLOOK: "sams_outlookworkspacesv2"}
FLOWS = {
    "enroll": "Use Case Studio - New Assessment Enrollment",
    "platform-input": "Use Case Studio - Platform Input Changes",
    "target-input": "Use Case Studio - Target System Changes",
    "finance-input": "Use Case Studio - Financial Proposal Changes",
    "finance-defaults": "Use Case Studio - Finance Default Changes",
    "domain-decision": "Use Case Studio - Validate Domain Review",
    "coordinate": "Use Case Studio - Assessment Coordinator",
    "notify": "Use Case Studio - Notification Dispatcher",
    "remind": "Use Case Studio - Review Reminders",
    "actuals-remind": "Use Case Studio - Actuals Reminders",
}
PLATFORM_FIELDS = [
    "sams_problemstatement", "sams_desiredoutcome", "sams_currentprocess", "sams_examplerequest",
    "sams_hourssavedpermonth", "sams_audience", "sams_usersband", "sams_usagefrequency",
    "sams_datasources", "sams_capabilities", "sams_predictability", "sams_documentheavy",
    "sams_usagechannel", "sams_copilotlicence", "sams_sensitivity", "sams_urgency",
    "sams_recommendedtool", "sams_finaltool", "sams_estimatedmonthlycredits",
]
SECURITY_FIELDS = ["sams_audience", "sams_sensitivity", "sams_datasources", "sams_capabilities", "sams_usagechannel", "sams_recommendedtool", "sams_finaltool"]
# Manual score changes recalculate the value quadrant without being Solutioning inputs that reopen a review.
SCORE_FIELDS = ["sams_valuescore", "sams_feasibilityscore"]
PROPOSED_FINANCE_FIELDS = [
    "sams_cashsavedpermonth", "sams_hourlycostoverride", "sams_monthlylicensingcost",
    "sams_consumptioncostoverride", "sams_consumptionreviewed", "sams_projectcostforecast",
    "sams_othermonthlycost", "sams_benefitfocus", "sams_costtemplate", "_transactioncurrencyid_value",
]
RATE_FIELDS = ["sams_hourlycost", "sams_agentlicensingcost", "sams_workflowlicensingcost", "sams_creditcostper1000"]
CASE = "body('Get_case')"
CONFIG = "outputs('Configuration')"
ESTIMATE = "outputs('Financial_estimate')"
RATES = "outputs('Finance_defaults')"
PLATFORM = "outputs('Platform_review')"
FINANCE = "outputs('Finance_review')"
SECURITY = "outputs('Security_review')"
DECISION = "outputs('Decision_review')"
CASE_PLATFORM_DECISION = CASE + "?['sams_platformreviewdecision']"
CASE_SECURITY_STATUS = CASE + "?['sams_securitystatus']"
APPLIED_FINANCE_STATE = FINANCE + "?['sams_appliedstate']"
PLATFORM_DECISION = "outputs('Platform_decision')"
FINANCE_STATE = "outputs('Finance_state')"
TERMINAL_SECURITY = [B, B + 5, B + 6, B + 7, B + 8]
TERMINAL_DOMAIN = [B + 4, B + 5]


def chain(actions):
    previous = None
    for name, action in actions.items():
        if previous and not action.get("runAfter"):
            action["runAfter"] = {previous: ["Succeeded"]}
        previous = name
    return actions


def scope(actions):
    return {"type": "Scope", "actions": chain(actions), "runAfter": {}}


def compose(value):
    return {"type": "Compose", "inputs": value, "runAfter": {}}


def truth(expression, actions, otherwise=None):
    return condition({"equals": ["@" + expression, True]}, chain(actions), chain(otherwise or {}))


def terminate(code, message):
    return {"type": "Terminate", "inputs": {"runStatus": "Failed", "runError": {"code": code, "message": message}}, "runAfter": {}}


def require(expression, code, message, report=None):
    actions = {f"Report_{code}": report} if report else {}
    actions[f"Stop_{code}"] = terminate(code, message)
    return truth(f"not({expression})", actions)


def case_requirement(expression, code, message):
    return require(expression, code, message, update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_assessmentstate": B + 5, "sams_assessmenterror": message}))


def listed(table, select, filter_text=None, order=None, top=None):
    params = {"entityName": table, "$select": ",".join(select)}
    if filter_text:
        params["$filter"] = filter_text
    if order:
        params["$orderby"] = order
    if top is not None:
        params["$top"] = top
    return connector("ListRecords", params)


def create(table, fields):
    return connector("CreateRecord", {"entityName": table, **{f"item/{key}": value for key, value in fields.items()}})


def select(source, fields):
    return {"type": "Select", "inputs": {"from": source, "select": fields}, "runAfter": {}}


def query(source, predicate):
    return {"type": "Query", "inputs": {"from": source, "where": "@" + predicate}, "runAfter": {}}


def member(expression, values):
    return f"contains(createArray({','.join(str(value) for value in values)}),{expression})"


def checked_list(name, for_case=False):
    validator = case_requirement if for_case else require
    return validator(f"empty(body('{name}')?['@odata.nextLink'])", f"Incomplete_{name}", "Connector pagination is incomplete. No assessment clearance was calculated from a partial list.")


def load_configuration(for_case=False, for_delivery=False):
    message = "Exactly one saved product configuration is required. No process modes were guessed."
    report = update("sams_notificationdeliveries", "@triggerBody()?['sams_notificationdeliveryid']", {"sams_deliverystate": B + 3, "sams_error": message}) if for_delivery else None
    return {
        "List_configuration": listed("sams_productconfigurations", [
            "sams_productconfigurationid", "sams_revision", "sams_securityenabled", "sams_financeenabled",
            "_sams_platformteamid_value", "_sams_financeteamid_value", "_sams_securityteamid_value",
            "sams_appurl", "sams_testonly", "sams_testrecipient", "sams_completionemailenabled",
            "sams_emailsubject", "sams_emailbody",
            *[f"sams_{domain}{suffix}" for domain in ["platform", "security", "finance"] for suffix in ["teamsenabled", "recipients", "destination", "teamsteam", "teamschannel", "teamschat"]],
        ], "sams_code eq 'default'"),
        "Require_one_configuration": case_requirement("equals(length(body('List_configuration')?['value']),1)", "ProductConfiguration", message) if for_case else require("equals(length(body('List_configuration')?['value']),1)", "ProductConfiguration", message, report),
        "Configuration": compose("@first(body('List_configuration')?['value'])"),
    }


def ensure_financial_estimate(case_id, prefix):
    name = f"{prefix}_estimates"
    return {
        name: listed("sams_financeestimates", ["sams_financeestimateid", "_sams_usecaseid_value", "sams_authoritativecase"], f"sams_authoritativecase eq '@{{{case_id}}}'"),
        f"{prefix}_require_unique_estimate": case_requirement(f"lessOrEquals(length(body('{name}')?['value']),1)", f"{prefix}DuplicateEstimate", "Conflicting financial identities require administrator repair."),
        f"{prefix}_create_estimate_if_missing": truth(f"equals(length(body('{name}')?['value']),0)", {
            f"{prefix}_create_financial_estimate": create("sams_financeestimates", {
                "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],{case_id}),' / financial estimate')",
                "sams_authoritativecase": "@" + case_id,
                "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{case_id},')')",
                "ownerid@odata.bind": f"@concat('/teams(',{CONFIG}?['_sams_financeteamid_value'],')')",
            }),
        }),
    }


def base(kind, table, message, filtering=None):
    result = definition(table, message, filtering)
    result["contentVersion"] = "2.2.0.0"
    return result


def enrollment():
    result = base("enroll", "sams_usecase", 1)
    result["contentVersion"] = "2.2.1.0"
    result["actions"] = chain({
        "Get_case": get("sams_usecases", "@triggerBody()?['sams_usecaseid']"),
        **load_configuration(for_case=True),
        **ensure_financial_estimate(f"{CASE}?['sams_usecaseid']", "Enroll"),
        "Request_initial_cycle": truth(f"empty({CASE}?['sams_assessmentcycle'])", {
            "Set_initial_request": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {
                "sams_assessmentrequestedon": f"@if(empty({CASE}?['sams_assessmentrequestedon']),{CASE}?['sams_usecaseid'],{CASE}?['sams_assessmentrequestedon'])",
                "sams_assessmentstate": B + 1, "sams_platformreviewstate": B + 1,
            }),
        }),
    })
    return result


def input_change(kind):
    if kind == "platform-input":
        result = base(kind, "sams_usecase", 3, ",".join(PLATFORM_FIELDS + SCORE_FIELDS))
        result["actions"] = chain({
            "Get_case": get("sams_usecases", "@triggerBody()?['sams_usecaseid']"),
            "Recalculate_enrolled_case": truth(f"not(empty({CASE}?['sams_assessmentcycle']))", {
                "Request_recalculation": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_assessmentrefreshrevision": "@guid()"}),
            }),
        })
        return result
    table, entity_id, parent = (
        ("sams_usecasesystem", "sams_usecasesystemid", "_sams_usecaseid_value") if kind == "target-input"
        else ("sams_financeestimate", "sams_financeestimateid", "sams_authoritativecase")
    )
    result = base(kind, table, 4)
    result["actions"] = chain({
        "Get_changed_input": get(table + "s", f"@triggerBody()?['{entity_id}']"),
        "Require_input_parent": require(f"not(empty(body('Get_changed_input')?['{parent}']))", "InputParent", "The input has no authoritative use-case association."),
        "Get_case": get("sams_usecases", f"@body('Get_changed_input')?['{parent}']"),
        "Recalculate_enrolled_case": truth(f"or(not(empty({CASE}?['sams_assessmentcycle'])),equals({CASE}?['sams_requestedjourneyversion'],3))", {
            "Request_recalculation": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {("sams_assessmentmaterialrevision" if kind == "target-input" else "sams_assessmentrefreshrevision"): "@guid()"}),
        }),
    })
    return result


def finance_default_change():
    result = base("finance-defaults", "sams_roiconfiguration", 3, ",".join(RATE_FIELDS))
    result["actions"] = chain({
        "List_enrolled_finance_cases": listed("sams_usecases", ["sams_usecaseid"], "sams_assessmentcycle ne null and sams_assessmentfinancerequired eq true"),
        "Require_complete_case_list": checked_list("List_enrolled_finance_cases"),
        "Refresh_affected_assumptions": loop("@body('List_enrolled_finance_cases')?['value']", {
            "Signal_finance_assumption_check": update("sams_usecases", "@items('Refresh_affected_assumptions')?['sams_usecaseid']", {"sams_assessmentrefreshrevision": "@guid()"}),
        }),
    })
    return result


def checklist_count(row, applied=True):
    result = "0"
    for index in range(1, 5):
        result = f"add({result},if(equals({row}?['sams_{'applied' if applied else ''}step{index}'],true),1,0))"
    return result


def reset_checklist():
    return {f"sams_{prefix}step{index}": False for prefix in ["", "applied"] for index in range(1, 5)}


def parent_reviews_resolved(case):
    platform = f"and(equals({case}?['sams_platformreviewstate'],{B+4}),equals({case}?['sams_platformchecklistcount'],4))"
    security_status = case + "?['sams_securitystatus']"
    security = f"or(not(equals({case}?['sams_assessmentsecurityrequired'],true)),and({member(security_status,TERMINAL_SECURITY)},equals({case}?['sams_securitycheckliststate'],{B+4}),equals({case}?['sams_securitychecklistcount'],4)))"
    finance = f"or(not(equals({case}?['sams_assessmentfinancerequired'],true)),and(equals({case}?['sams_financereviewstate'],{B+4}),equals({case}?['sams_financechecklistcount'],4)))"
    return f"and({platform},or(equals({case}?['sams_platformreviewdecision'],{B+2}),and({security},{finance})))"


def domain_decision():
    result = base("domain-decision", "sams_domainreview", 3, "sams_inputrevision")
    result["contentVersion"] = "2.2.1.0"
    result["triggers"]["When_input_changes"]["conditions"] = [{"expression": "@not(equals(triggerBody()?['sams_reviewprotocol'],3))"}]
    row = "body('Get_domain_review')"
    state = row + "?['sams_reviewstate']"
    decision = row + "?['sams_reviewdecision']"
    domain = row + "?['sams_authoritativedomain']"
    platform_ready = f"and(equals({CASE}?['sams_platformreviewstate'],{B+4}),equals({CASE}?['sams_platformchecklistcount'],4),{member(CASE_PLATFORM_DECISION,[B,B+1])})"
    ready = f"or(equals({domain},{B}),and(equals({domain},{B+1}),equals({CASE}?['sams_assessmentfinancerequired'],true),{platform_ready}),and(equals({domain},{B+3}),equals({CASE}?['sams_assessmentsecurityrequired'],true),{platform_ready}),and(equals({domain},{B+2}),{parent_reviews_resolved(CASE)},empty({row}?['sams_reviewedon'])))"
    done = f"equals({state},{B+4})"
    declined = f"or(equals({CASE}?['sams_platformreviewdecision'],{B+2}),and(equals({CASE}?['sams_assessmentfinancerequired'],true),equals({CASE}?['sams_financereviewdecision'],{B+2})),and(equals({CASE}?['sams_assessmentsecurityrequired'],true),equals({CASE}?['sams_securitystatus'],{B+7})))"
    conditional = f"or(equals({CASE}?['sams_platformreviewdecision'],{B+1}),and(equals({CASE}?['sams_assessmentfinancerequired'],true),equals({CASE}?['sams_financereviewdecision'],{B+1})),and(equals({CASE}?['sams_assessmentsecurityrequired'],true),equals({CASE}?['sams_securitystatus'],{B+6})))"
    safe_security = f"or(not(equals({CASE}?['sams_assessmentsecurityrequired'],true)),and(equals(outputs('Final_security_review')?['sams_blocked'],false),greater(length(body('List_final_placements')?['value']),0),equals(length(body('Invalid_final_placements')),0),empty(body('List_final_placements')?['@odata.nextLink'])))"
    final_valid = f"or(not(and(equals({domain},{B+2}),{done})),and({member(decision,[B,B+1,B+2])},not(empty(trim(coalesce({row}?['sams_requesterresponse'],'')))),or(equals({decision},{B+2}),and(not({declined}),{safe_security},or(not({conditional}),equals({decision},{B+1}))))))"
    valid = (
        f"and(equals({row}?['sams_authoritativecase'],{row}?['_sams_usecaseid_value']),"
        f"equals({row}?['sams_authoritativecycle'],{row}?['sams_cycle']),equals({domain},{row}?['sams_domain']),"
        f"equals({row}?['sams_authoritativecycle'],{CASE}?['sams_assessmentcycle']),"
        f"equals({CASE}?['sams_assessmentjourneyversion'],{JOURNEY_VERSION}),empty({CASE}?['sams_decisionrecordedon']),"
        f"{member(domain,[B,B+1,B+2,B+3])},{member(state,[B+2,B+3,B+4])},"
        f"or(equals({state},{B+2}),not(empty(trim(coalesce({row}?['sams_notes'],''))))),"
        f"not(equals(body('Get_requester')?['isdisabled'],true)),{ready},"
        f"or(not({done}),and(equals({checklist_count(row,False)},4),or(equals({domain},{B+3}),{member(decision,list(range(B,B+4)))}))),"
        f"not(and(equals({domain},{B}),{done},equals({decision},{B+3}))),"
        f"or(not(and({done},equals({decision},{B+1}))),not(empty(trim(coalesce({row}?['sams_conditions'],''))))),{final_valid})"
    )
    work = chain({
        "Get_case": get("sams_usecases", f"@{row}?['sams_authoritativecase']"),
        "Get_requester": get("systemusers", "@triggerBody()?['_modifiedby_value']", select="internalemailaddress,domainname,isdisabled"),
        "List_final_placements": connector("ListRecords", {"entityName": "sams_connectorassessments", "$filter": f"_sams_usecaseid_assessment_value eq @{{{row}?['sams_authoritativecase']}}", "$select": ASSESSMENT_FIELDS + ",sams_triageerror", "$expand": EXPAND}),
        "Invalid_final_placements": query("@body('List_final_placements')?['value']", invalid_placement_expression().removeprefix("@")),
        "List_final_security_reviews": listed("sams_securityreviews", ["sams_blocked"], f"_sams_usecaseid_review_value eq @{{{row}?['sams_authoritativecase']}}", "createdon desc", top=1),
        "Final_security_review": compose("@if(empty(body('List_final_security_reviews')?['value']),json('{}'),first(body('List_final_security_reviews')?['value']))"),
        "Validate_domain_request": truth(valid, {
            "Record_validated_revision": update("sams_domainreviews", f"@{row}?['sams_domainreviewid']", {
                "sams_appliedrevision": f"@{row}?['sams_inputrevision']",
                "sams_processedrevision": f"@{row}?['sams_inputrevision']",
                "sams_appliedstate": "@" + state,
                "sams_applieddecision": f"@if(and({done},not(equals({domain},{B+3}))),{decision},null)",
                "sams_appliednotes": f"@if(equals({state},{B+2}),coalesce({row}?['sams_appliednotes'],''),{row}?['sams_notes'])",
                "sams_appliedconditions": f"@if({done},{row}?['sams_conditions'],{row}?['sams_appliedconditions'])",
                "sams_appliedrequesterresponse": f"@if(and(equals({domain},{B+2}),{done}),{row}?['sams_requesterresponse'],{row}?['sams_appliedrequesterresponse'])",
                **{f"sams_appliedstep{index}": f"@equals({row}?['sams_step{index}'],true)" for index in range(1, 5)},
                "sams_reviewedby": "@coalesce(body('Get_requester')?['internalemailaddress'],body('Get_requester')?['domainname'])", "sams_reviewedon": f"@if({done},utcNow(),null)",
                "sams_processingmessage": "Checklist progress and review saved.",
            }),
            "Recalculate_shared_stages": update("sams_usecases", f"@{row}?['sams_authoritativecase']", {"sams_assessmentrefreshrevision": "@guid()"}),
        }, {
            "Reject_domain_request": update("sams_domainreviews", f"@{row}?['sams_domainreviewid']", {"sams_processedrevision": f"@{row}?['sams_inputrevision']", "sams_processingmessage": "Not applied. Check the current assessment, stage prerequisites, all required checklist items, review notes and conditions. Final approval cannot override a declined review or invalid security placement. A recorded final decision requires a new assessment before changes."}),
        }),
    })
    result["actions"] = {
        "Get_domain_review": get("sams_domainreviews", "@triggerBody()?['sams_domainreviewid']"),
        "Current_unapplied_revision": truth(f"and(not(empty({row}?['sams_inputrevision'])),equals({row}?['sams_inputrevision'],triggerBody()?['sams_inputrevision']),not(equals({row}?['sams_inputrevision'],{row}?['sams_appliedrevision'])))", {"Validate_revision": scope(work)}, {"Already_applied_or_superseded": compose("No decision applied: this trigger revision was already validated or superseded.")}),
    }
    result["actions"]["Current_unapplied_revision"]["runAfter"] = {"Get_domain_review": ["Succeeded"]}
    result["actions"]["Domain_request_failed"] = update("sams_domainreviews", "@triggerBody()?['sams_domainreviewid']", {"sams_processedrevision": "@triggerBody()?['sams_inputrevision']", "sams_processingmessage": "@concat('Domain processing failed. Inspect run ',workflow()?['run']?['name'],'. No approval was inferred.')"})
    result["actions"]["Domain_request_failed"]["runAfter"] = {"Current_unapplied_revision": ["Failed", "TimedOut"]}
    result["actions"]["Fail_domain_run"] = terminate("DomainProcessingFailed", "The domain request was not confirmed; inspect its processing message and failed scope.")
    result["actions"]["Fail_domain_run"]["runAfter"] = {"Domain_request_failed": ["Succeeded", "Failed", "TimedOut"]}
    return result


def guid_validation(expression):
    stripped = f"toLower({expression})"
    for character in "0123456789abcdef-":
        stripped = f"replace({stripped},{quoted(character)},'')"
    positions = ",".join(f"equals(substring({expression},{offset},1),'-')" for offset in [8, 13, 18, 23])
    return f"and(empty({stripped}),{positions})"


def ensure_domain_review(domain, number, journey_version=JOURNEY_VERSION):
    case_id = f"{CASE}?['sams_usecaseid']"
    initial = B + 1 if domain == "platform" else B
    return {
        f"Find_new_{domain}_review": listed("sams_domainreviews", ["sams_domainreviewid"], f"sams_authoritativecase eq '@{{{case_id}}}' and sams_authoritativecycle eq '@{{variables('Cycle')}}' and sams_authoritativedomain eq {number}"),
        f"Create_new_{domain}_review_if_missing": truth(f"equals(length(body('Find_new_{domain}_review')?['value']),0)", {
            f"Create_{domain}_review": create("sams_domainreviews", {
                "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],{case_id}),' / {domain} / ',substring(variables('Cycle'),0,8))",
                "sams_domain": number, "sams_cycle": "@variables('Cycle')",
                "sams_authoritativecase": "@" + case_id, "sams_authoritativecycle": "@variables('Cycle')", "sams_authoritativedomain": number,
                "sams_reviewprotocol": journey_version,
                **({"sams_reviewbasis": "@guid()"} if journey_version == 3 else {}),
                "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{case_id},')')",
                "ownerid@odata.bind": f"@concat('/teams(',{CONFIG}?['_sams_{'platform' if domain == 'decision' else domain}teamid_value'],')')",
                "sams_reviewstate": initial, "sams_appliedstate": initial,
                "sams_processingmessage": "Solutioning review is ready. Work through the checklist to continue." if domain == "platform" else "Waiting for the required team reviews." if domain == "decision" else "Waiting for platform review.",
            }),
        }),
    }


def security_reset(prefix, after=None):
    actions = {
        f"{prefix}_security_reviews": listed("sams_securityreviews", ["sams_securityreviewid"], f"_sams_usecaseid_review_value eq @{{{CASE}?['sams_usecaseid']}}", "createdon desc", top=1),
        f"{prefix}_reset_current_security": loop(f"@body('{prefix}_security_reviews')?['value']", {
            f"{prefix}_reset_review": update("sams_securityreviews", f"@items('{prefix}_reset_current_security')?['sams_securityreviewid']", {
                "sams_status": B + 1, "sams_decision": None, "sams_reviewer": None, "sams_decisiondate": None,
                "sams_summary": "Current inputs or assessment cycle changed. Prior human requests remain in history; no prior approval is carried over.",
            }),
        }),
        f"{prefix}_reset_security_summary_if_changed": truth(f"not(equals({CASE}?['sams_securitystatus'],{B+1}))", {
            f"{prefix}_reset_security_summary": update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_securitystatus": B + 1}),
        }),
    }
    return chain(actions)


def coordinator(journey_version=JOURNEY_VERSION):
    result = base("coordinate", "sams_usecase", 3, "sams_assessmentrequestedon,sams_assessmentrefreshrevision,sams_assessmentmaterialrevision,sams_securitystatus")
    result["contentVersion"] = "2.2.1.0"
    if journey_version == 2:
        result["triggers"]["When_input_changes"]["conditions"] = [{"expression": "@and(not(equals(triggerBody()?['sams_assessmentjourneyversion'],3)),not(equals(triggerBody()?['sams_requestedjourneyversion'],3)))"}]
    case_id = f"{CASE}?['sams_usecaseid']"
    new_request = f"and(not(empty({CASE}?['sams_assessmentrequestedon'])),not(equals({CASE}?['sams_assessmentrequestedon'],{CASE}?['sams_assessmentcycle'])))"
    work = {
        **load_configuration(for_case=True),
        "Require_domain_teams": case_requirement(f"and(not(empty({CONFIG}?['_sams_platformteamid_value'])),not(empty({CONFIG}?['_sams_financeteamid_value'])),not(empty({CONFIG}?['_sams_securityteamid_value'])))", "DomainTeams", "Configure the domain owner teams before starting assessments."),
        "Choose_cycle": set_variable("Cycle", f"@if(variables('NewCycle'),{CASE}?['sams_assessmentrequestedon'],{CASE}?['sams_assessmentcycle'])"),
        "Require_cycle_length": case_requirement("equals(length(variables('Cycle')),36)", "CycleLength", "Assessment request must be a valid GUID."),
        "Require_cycle_guid": case_requirement(guid_validation("variables('Cycle')"), "CycleGuid", "Assessment request must be a valid GUID."),
        "Snapshot_security_mode": set_variable("SecurityRequired", f"@if(variables('NewCycle'),equals({CONFIG}?['sams_securityenabled'],true),equals({CASE}?['sams_assessmentsecurityrequired'],true))"),
        "Snapshot_finance_mode": set_variable("FinanceRequired", f"@if(variables('NewCycle'),equals({CONFIG}?['sams_financeenabled'],true),equals({CASE}?['sams_assessmentfinancerequired'],true))"),
        **ensure_financial_estimate(case_id, "Coordinate"),
        "List_financial_estimate": listed("sams_financeestimates", ["sams_financeestimateid", "_sams_usecaseid_value", "sams_authoritativecase", *PROPOSED_FINANCE_FIELDS], f"sams_authoritativecase eq '@{{{case_id}}}'"),
        "Require_bound_estimate": case_requirement(f"and(equals(length(body('List_financial_estimate')?['value']),1),equals(first(body('List_financial_estimate')?['value'])?['_sams_usecaseid_value'],{case_id}))", "EstimateBinding", "The financial estimate's immutable initiative binding does not match its lookup."),
        "Financial_estimate": compose("@first(body('List_financial_estimate')?['value'])"),
        "List_finance_defaults": listed("sams_roiconfigurations", [*RATE_FIELDS, "_transactioncurrencyid_value"], "sams_code eq 'default'"),
        "Require_unique_finance_defaults": case_requirement("lessOrEquals(length(body('List_finance_defaults')?['value']),1)", "FinanceDefaults", "Duplicate financial defaults require administrator repair."),
        "Finance_defaults": compose("@if(empty(body('List_finance_defaults')?['value']),json('{}'),first(body('List_finance_defaults')?['value']))"),
        "List_target_inputs": listed("sams_usecasesystems", ["sams_name", "sams_systemtype", "sams_access", "sams_connectoravailable"], f"_sams_usecaseid_value eq @{{{case_id}}}", "sams_usecasesystemid asc"),
        "Require_complete_target_list": checked_list("List_target_inputs", for_case=True),
        "Target_inputs": select("@body('List_target_inputs')?['value']", {name: f"@item()?['{name}']" for name in ["sams_name", "sams_systemtype", "sams_access", "sams_connectoravailable"]}),
        "Platform_inputs": compose({"case": ["@" + CASE + f"?['{name}']" for name in PLATFORM_FIELDS], "systems": "@body('Target_inputs')"}),
        "Security_inputs": compose({"case": ["@" + CASE + f"?['{name}']" for name in SECURITY_FIELDS], "systems": "@body('Target_inputs')"}),
        "Financial_inputs": compose({
            "proposal": ["@" + ESTIMATE + f"?['{name}']" for name in PROPOSED_FINANCE_FIELDS],
            "hours": "@" + CASE + "?['sams_hourssavedpermonth']", "credits": "@" + CASE + "?['sams_estimatedmonthlycredits']",
            "tool": f"@coalesce({CASE}?['sams_finaltool'],{CASE}?['sams_recommendedtool'])",
            "hourlyDefault": f"@if(equals({ESTIMATE}?['sams_hourlycostoverride'],null),{RATES}?['sams_hourlycost'],null)",
            "licensingDefault": f"@if(equals({ESTIMATE}?['sams_monthlylicensingcost'],null),if(or(equals({ESTIMATE}?['sams_costtemplate'],{B+1}),and(equals({ESTIMATE}?['sams_costtemplate'],null),equals(coalesce({CASE}?['sams_finaltool'],{CASE}?['sams_recommendedtool']),{B+6}))),{RATES}?['sams_workflowlicensingcost'],{RATES}?['sams_agentlicensingcost']),null)",
            "creditPrice": f"@if(and(equals({ESTIMATE}?['sams_consumptioncostoverride'],null),not(equals({CASE}?['sams_estimatedmonthlycredits'],0))),{RATES}?['sams_creditcostper1000'],null)",
            "reportingCurrency": "@" + RATES + "?['_transactioncurrencyid_value']",
        }),
        "Current_input_snapshot": compose({"platform": "@string(outputs('Platform_inputs'))", "security": "@string(outputs('Security_inputs'))", "finance": "@string(outputs('Financial_inputs'))"}),
        "Require_existing_snapshot": case_requirement(f"or(variables('NewCycle'),not(empty({CASE}?['sams_assessmentinputsnapshot'])))", "MissingSnapshot", "The current assessment has no input snapshot. Start an explicit new cycle instead of guessing its approvals."),
        "Previous_input_snapshot": compose(f"@json(if(empty({CASE}?['sams_assessmentinputsnapshot']),'{{}}',{CASE}?['sams_assessmentinputsnapshot']))"),
        "Initialize_new_cycle": truth("variables('NewCycle')", {
            **ensure_domain_review("platform", B, journey_version), **ensure_domain_review("finance", B + 1, journey_version),
            **ensure_domain_review("decision", B + 2, journey_version), **ensure_domain_review("security", B + 3, journey_version),
            "Reset_new_cycle_security": truth(f"and(variables('SecurityRequired'),or(not(empty({CASE}?['sams_assessmentcycle'])),not(equals({CASE}?['sams_assessmentrequestedon'],{CASE}?['sams_usecaseid']))))", security_reset("NewCycle")),
            "Record_cycle_requirements": update("sams_usecases", "@" + case_id, {
                "sams_assessmentcycle": "@variables('Cycle')", "sams_assessmentconfigrevision": f"@{CONFIG}?['sams_revision']",
                "sams_assessmentjourneyversion": journey_version,
                "sams_assessmentsecurityrequired": "@variables('SecurityRequired')", "sams_assessmentfinancerequired": "@variables('FinanceRequired')",
                "sams_assessmentcompletedon": None, "sams_assessmenterror": None,
            }),
        }),
        "List_cycle_reviews": listed("sams_domainreviews", ["sams_domainreviewid", "_sams_usecaseid_value", "sams_domain", "sams_cycle", "sams_authoritativecase", "sams_authoritativecycle", "sams_authoritativedomain", "sams_appliedstate", "sams_applieddecision", "sams_appliedrequesterresponse", "sams_reviewedon", "sams_reviewedby", *[f"sams_appliedstep{i}" for i in range(1, 5)]], f"sams_authoritativecase eq '@{{{case_id}}}' and sams_authoritativecycle eq '@{{variables('Cycle')}}'"),
        "Platform_reviews": query("@body('List_cycle_reviews')?['value']", f"equals(item()?['sams_authoritativedomain'],{B})"),
        "Finance_reviews": query("@body('List_cycle_reviews')?['value']", f"equals(item()?['sams_authoritativedomain'],{B+1})"),
        "Security_checklists": query("@body('List_cycle_reviews')?['value']", f"equals(item()?['sams_authoritativedomain'],{B+3})"),
        "Decision_reviews": query("@body('List_cycle_reviews')?['value']", f"equals(item()?['sams_authoritativedomain'],{B+2})"),
        "Require_both_domain_rows": case_requirement("and(equals(length(body('Platform_reviews')),1),equals(length(body('Finance_reviews')),1),equals(length(body('Security_checklists')),1),equals(length(body('Decision_reviews')),1))", "ReviewIdentity", "Exactly one authoritative row per stage and assessment is required."),
        "Platform_review": compose("@first(body('Platform_reviews'))"), "Finance_review": compose("@first(body('Finance_reviews'))"),
        "Security_review": compose("@first(body('Security_checklists'))"), "Decision_review": compose("@first(body('Decision_reviews'))"),
        "Require_review_integrity": case_requirement(
            "and(" + ",".join(f"and(equals({row}?['_sams_usecaseid_value'],{case_id}),equals({row}?['sams_domain'],{number}),equals({row}?['sams_cycle'],variables('Cycle')))" for row, number in [(PLATFORM, B), (FINANCE, B + 1), (DECISION, B + 2), (SECURITY, B + 3)]) + ")",
            "ReviewIntegrity", "A review no longer matches its protected case/cycle/domain binding. Administrator repair is required."),
    }
    for domain in ["platform", "security", "finance"]:
        work[f"{domain.title()}_inputs_changed"] = compose(f"@and(not(variables('NewCycle')),not(equals(outputs('Previous_input_snapshot')?['{domain}'],outputs('Current_input_snapshot')?['{domain}'])))")
    work.update({
        "Platform_count": compose(f"@if(outputs('Platform_inputs_changed'),0,{checklist_count(PLATFORM)})"),
        "Finance_count": compose(f"@if(or(not(variables('FinanceRequired')),outputs('Finance_inputs_changed')),0,{checklist_count(FINANCE)})"),
        "Security_count": compose(f"@if(or(not(variables('SecurityRequired')),outputs('Security_inputs_changed')),0,{checklist_count(SECURITY)})"),
        "Platform_state": compose(f"@if(outputs('Platform_inputs_changed'),{B+6},coalesce({PLATFORM}?['sams_appliedstate'],{B}))"),
        "Platform_decision": compose(f"@if(equals(outputs('Platform_state'),{B+4}),{PLATFORM}?['sams_applieddecision'],null)"),
        "Platform_accepted": compose(f"@and(equals(outputs('Platform_state'),{B+4}),equals(outputs('Platform_count'),4),{member(PLATFORM_DECISION,[B,B+1])})"),
        "Platform_declined": compose(f"@and(equals(outputs('Platform_state'),{B+4}),equals(outputs('Platform_decision'),{B+2}))"),
        "Finance_state": compose(f"@if(or(not(variables('FinanceRequired')),outputs('Platform_declined')),{B+5},if(outputs('Finance_inputs_changed'),{B+6},if(and(outputs('Platform_accepted'),equals(coalesce({FINANCE}?['sams_appliedstate'],{B}),{B})),{B+1},coalesce({FINANCE}?['sams_appliedstate'],{B}))))"),
        "Security_checklist_state": compose(f"@if(or(not(variables('SecurityRequired')),outputs('Platform_declined')),{B+5},if(outputs('Security_inputs_changed'),{B+6},if(and(outputs('Platform_accepted'),equals(coalesce({SECURITY}?['sams_appliedstate'],{B}),{B})),{B+1},coalesce({SECURITY}?['sams_appliedstate'],{B}))))"),
        "Finance_decision": compose(f"@if(equals(outputs('Finance_state'),{B+4}),{FINANCE}?['sams_applieddecision'],null)"),
        "Invalidate_platform_decision": truth(f"or(outputs('Platform_inputs_changed'),not(equals(outputs('Platform_state'),{PLATFORM}?['sams_appliedstate'])))", {
            "Reset_platform_request_and_output": update("sams_domainreviews", f"@{PLATFORM}?['sams_domainreviewid']", {"sams_reviewstate": "@outputs('Platform_state')", "sams_appliedstate": "@outputs('Platform_state')", "sams_reviewdecision": None, "sams_applieddecision": None, **reset_checklist(), "sams_reviewedby": None, "sams_reviewedon": None, "sams_processingmessage": "The proposal changed. Review the platform checklist again before completing this stage."}),
        }),
        "Update_finance_readiness": truth(f"or(outputs('Finance_inputs_changed'),not(equals(outputs('Finance_state'),{FINANCE}?['sams_appliedstate'])))", {
            "Record_finance_readiness": update("sams_domainreviews", f"@{FINANCE}?['sams_domainreviewid']", {"sams_reviewstate": "@outputs('Finance_state')", "sams_appliedstate": "@outputs('Finance_state')", "sams_reviewdecision": None, "sams_applieddecision": None, **reset_checklist(), "sams_reviewedby": None, "sams_reviewedon": None, "sams_processingmessage": "Stage readiness or financial assumptions changed. Review the finance checklist when this stage is required."}),
        }),
        "Update_security_checklist_readiness": truth(f"or(outputs('Security_inputs_changed'),not(equals(outputs('Security_checklist_state'),{SECURITY}?['sams_appliedstate'])))", {
            "Record_security_checklist_readiness": update("sams_domainreviews", f"@{SECURITY}?['sams_domainreviewid']", {"sams_reviewstate": "@outputs('Security_checklist_state')", "sams_appliedstate": "@outputs('Security_checklist_state')", "sams_reviewdecision": None, "sams_applieddecision": None, **reset_checklist(), "sams_reviewedby": None, "sams_reviewedon": None, "sams_processingmessage": "Stage readiness or security inputs changed. Review the checklist and record the security outcome when required."}),
        }),
        "Invalidate_affected_security": truth("and(variables('SecurityRequired'),outputs('Security_inputs_changed'))", security_reset("Material")),
        "Request_security_triage_when_ready": truth(f"and(variables('SecurityRequired'),outputs('Platform_accepted'),or(not(equals({CASE}?['sams_platformreviewstate'],{B+4})),outputs('Security_inputs_changed')))", {
            "Rescan_current_connector_inputs": update("sams_usecases", "@" + case_id, {"sams_triagerequestedon": "@guid()"}),
        }),
        "Any_material_change": compose("@or(outputs('Platform_inputs_changed'),and(variables('SecurityRequired'),outputs('Security_inputs_changed')),and(variables('FinanceRequired'),outputs('Finance_inputs_changed')))"),
        "Reviews_resolved": compose(f"@and(equals(outputs('Platform_state'),{B+4}),equals(outputs('Platform_count'),4),or(outputs('Platform_declined'),and(outputs('Platform_accepted'),or(not(variables('SecurityRequired')),and(not(outputs('Security_inputs_changed')),{member(CASE_SECURITY_STATUS,TERMINAL_SECURITY)},equals(outputs('Security_checklist_state'),{B+4}),equals(outputs('Security_count'),4))),or(not(variables('FinanceRequired')),and(equals(outputs('Finance_state'),{B+4}),equals(outputs('Finance_count'),4))))))"),
        "Decision_state": compose(f"@if(or(outputs('Any_material_change'),not(outputs('Reviews_resolved'))),if(not(empty({DECISION}?['sams_reviewedon'])),{B+6},if(outputs('Reviews_resolved'),{B+1},{B})),if(equals(coalesce({DECISION}?['sams_appliedstate'],{B}),{B}),{B+1},coalesce({DECISION}?['sams_appliedstate'],{B})))"),
        "Decision_count": compose(f"@if(or(outputs('Any_material_change'),not(outputs('Reviews_resolved'))),0,{checklist_count(DECISION)})"),
        "Update_decision_readiness": truth(f"or(outputs('Any_material_change'),not(equals(outputs('Decision_state'),{DECISION}?['sams_appliedstate'])))", {
            "Record_decision_readiness": update("sams_domainreviews", f"@{DECISION}?['sams_domainreviewid']", {"sams_reviewstate": "@outputs('Decision_state')", "sams_appliedstate": "@outputs('Decision_state')", **reset_checklist(), "sams_processingmessage": "Complete the applicable reviews before the solutioning team records the final decision. If a final decision was already recorded, start a new assessment to change it."}),
        }),
        "Overall_state": compose(f"@if(or(equals(outputs('Platform_state'),{B+3}),equals(outputs('Finance_state'),{B+3}),equals(outputs('Security_checklist_state'),{B+3}),equals(outputs('Decision_state'),{B+3})),{B+3},if(not(equals(outputs('Platform_state'),{B+4})),{B+1},if(not(outputs('Reviews_resolved')),{B+2},if(and(equals(outputs('Decision_state'),{B+4}),equals(outputs('Decision_count'),4)),{B+4},{B+6}))))"),
        "Write_authoritative_summary": update("sams_usecases", "@" + case_id, {
            "sams_platformreviewstate": "@outputs('Platform_state')", "sams_platformreviewdecision": "@outputs('Platform_decision')",
            "sams_financereviewstate": "@outputs('Finance_state')", "sams_financereviewdecision": "@outputs('Finance_decision')",
            "sams_securitycheckliststate": "@outputs('Security_checklist_state')", "sams_decisionreviewstate": "@outputs('Decision_state')",
            "sams_finaldecision": f"@{DECISION}?['sams_applieddecision']", "sams_decisionsummary": f"@{DECISION}?['sams_appliedrequesterresponse']",
            "sams_decisionrecordedon": f"@{DECISION}?['sams_reviewedon']", "sams_decisionrecordedby": f"@{DECISION}?['sams_reviewedby']",
            **{f"sams_{domain}checklistcount": f"@outputs('{domain.title()}_count')" for domain in ["platform", "security", "finance", "decision"]},
            "sams_assessmentstate": "@outputs('Overall_state')", "sams_assessmentinputsnapshot": "@string(outputs('Current_input_snapshot'))",
            "sams_assessmentcompletedon": f"@if(equals(outputs('Overall_state'),{B+4}),{DECISION}?['sams_reviewedon'],null)",
            "sams_assessmenterror": None,
            # Cases still on the earlier review process have no Finance hours adjustment, so lists use Solutioning's hours.
            "sams_forecasthourspermonth": f"@{CASE}?['sams_hourssavedpermonth']",
        }),
    })
    result["actions"] = {
        "Get_case": get("sams_usecases", "@triggerBody()?['sams_usecaseid']"),
        "Initialize_coordination": {"type": "InitializeVariable", "inputs": {"variables": [
            {"name": "Cycle", "type": "string", "value": ""}, {"name": "NewCycle", "type": "boolean", "value": "@" + new_request},
            {"name": "SecurityRequired", "type": "boolean", "value": False}, {"name": "FinanceRequired", "type": "boolean", "value": False},
        ]}, "runAfter": {"Get_case": ["Succeeded"]}},
        "Enrolled_or_requested": truth(f"or(variables('NewCycle'),and(not(empty({CASE}?['sams_assessmentcycle'])),equals({CASE}?['sams_assessmentjourneyversion'],{journey_version})))", {"Coordinate_cycle": scope(work)}),
    }
    result["actions"]["Enrolled_or_requested"]["runAfter"] = {"Initialize_coordination": ["Succeeded"]}
    result["actions"]["Coordination_failed"] = update("sams_usecases", "@triggerBody()?['sams_usecaseid']", {"sams_assessmentstate": B + 5, "sams_assessmenterror": "@concat('Assessment coordination failed. Inspect run ',workflow()?['run']?['name'],'. No completion or approval was inferred.')"})
    result["actions"]["Coordination_failed"]["runAfter"] = {"Enrolled_or_requested": ["Failed", "TimedOut"]}
    result["actions"]["Fail_coordination_run"] = terminate("AssessmentCoordinationFailed", "Assessment stages could not be coordinated; no approval was inferred.")
    result["actions"]["Fail_coordination_run"]["runAfter"] = {"Coordination_failed": ["Succeeded", "Failed", "TimedOut"]}
    result["actions"]["Queue_notifications"] = truth(f"or(variables('NewCycle'),and(not(empty({CASE}?['sams_assessmentcycle'])),equals({CASE}?['sams_assessmentjourneyversion'],{journey_version})))", {"Queue_current_events": scope(queue_cycle_notifications())})
    result["actions"]["Queue_notifications"]["runAfter"] = {"Enrolled_or_requested": ["Succeeded"]}
    result["actions"]["Notification_queue_failed"] = update("sams_usecases", "@triggerBody()?['sams_usecaseid']", {"sams_assessmenterror": "@concat('Assessment state is unchanged, but notification intent creation failed. Inspect run ',workflow()?['run']?['name'],'. Check the delivery log before retrying.')"})
    result["actions"]["Notification_queue_failed"]["runAfter"] = {"Queue_notifications": ["Failed", "TimedOut"]}
    result["actions"]["Fail_notification_queue_run"] = terminate("NotificationQueueFailed", "Assessment state is unchanged; inspect failed notification-intent creation.")
    result["actions"]["Fail_notification_queue_run"]["runAfter"] = {"Notification_queue_failed": ["Succeeded", "Failed", "TimedOut"]}
    return result


def app_link(domain):
    return f"concat({CONFIG}?['sams_appurl'],if(contains(coalesce({CONFIG}?['sams_appurl'],''),'?'),'&','?'),'workspace={domain}&record=',uriComponent({CASE}?['sams_usecaseid']))"


# Reviewer Teams alerts: (title, the one-line next action). Plain language; no IDs or jargon the reviewer must decode.
REVIEW_ALERTS = {
    "platform": ("Solutioning review", "Confirm the problem, systems, recommended tool and credit forecast, then send the case on to the next reviews."),
    "security": ("Security review", "Check the data involved, decide each connector that needs review, and record the controls and your outcome."),
    "finance": ("Finance review", "Confirm the hours, costs and ROI, then record the Finance recommendation."),
    "decision": ("Final decision", "All required reviews are complete. Record the final decision and the message to the requester."),
}


def rendered_template(field):
    expression = f"coalesce({CONFIG}?['{field}'],'')"
    for token, value in [
        ("useCaseNumber", f"coalesce({CASE}?['sams_usecasenumber'],{CASE}?['sams_usecaseid'])"),
        ("useCaseTitle", f"coalesce({CASE}?['sams_name'],'')"),
        ("statusLink", app_link("platform")),
        ("decision", f"if(equals({DECISION}?['sams_applieddecision'],{B}),'Approved',if(equals({DECISION}?['sams_applieddecision'],{B+1}),'Approved with conditions','Declined'))"),
        ("nextSteps", f"coalesce({DECISION}?['sams_appliedrequesterresponse'],'')"),
        ("greeting", "if(or(empty(outputs('Requester_name')),contains(outputs('Requester_name'),'@')),'Hello,',concat('Hello ',first(split(trim(outputs('Requester_name')),' ')),','))"),
    ]:
        expression = f"replace({expression},{quoted('{' + token + '}')},{value})"
    return expression


def queue_event(prefix, event, domain_number, channel, recipient, destination, subject, message, extra=None, instance=None):
    key = f"{prefix}_event_key"
    existing = f"{prefix}_existing_delivery"
    recipient_length_valid = f"lessOrEquals(length(trim(coalesce({recipient},''))),320)"
    # An instance (for example the reopened review's basis) makes an event repeatable within one assessment cycle.
    occurrence = f",'|',coalesce(string({instance}),'')" if instance else ""
    event_key = f"concat({CASE}?['sams_usecaseid'],'|',variables('Cycle'),'|','{event}','|','{domain_number}','|','{channel}','|',if({recipient_length_valid},toLower(trim(coalesce({recipient},''))),'invalid-recipient'){occurrence})"
    escaped_key = f"replace(outputs('{key}'),{quoted(chr(39))},{quoted(chr(39) * 2)})"
    fields = {
        "sams_name": f"@concat(coalesce({CASE}?['sams_usecasenumber'],'Use case'),' / {event}')",
        "sams_eventkey": f"@outputs('{key}')", "sams_cycle": "@variables('Cycle')",
        "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{CASE}?['sams_usecaseid'],')')",
        "sams_event": event, "sams_domain": domain_number, "sams_channel": channel,
        "sams_recipient": f"@if(and({recipient_length_valid},equals({destination},{B})),if(empty(trim(coalesce({recipient},''))),null,toLower(trim({recipient}))),null)",
        "sams_destination": "@" + destination, "sams_subject": "@" + subject, "sams_message": "@" + message,
        "sams_deliverystate": f"@if({recipient_length_valid},{B},{B+3})",
        "sams_error": f"@if({recipient_length_valid},null,'No provider call made. The configured recipient/destination exceeds the supported length; repair routing. No fallback recipient was used.')",
        "sams_istest": f"@equals({CONFIG}?['sams_testonly'],true)",
        **(extra or {}),
    }
    return {
        key: compose("@" + event_key),
        existing: listed("sams_notificationdeliveries", ["sams_notificationdeliveryid", "sams_deliverystate"], f"sams_eventkey eq '@{{{escaped_key}}}'"),
        f"{prefix}_queue_once": truth(f"equals(length(body('{existing}')?['value']),0)", {f"{prefix}_create_delivery_intent": create("sams_notificationdeliveries", fields)}),
    }


def team_alert(prefix, domain, number, ready, event, title, todo, instance=None, heading="Action needed", lead=None):
    """Teams alert to one review team, routed and test-guarded exactly like the stage-ready alerts."""
    destination = f"if(equals({CONFIG}?['sams_testonly'],true),{B},coalesce({CONFIG}?['sams_{domain}destination'],{B}))"
    recipient_source = f"if(equals({destination},{B}),split(replace(coalesce({CONFIG}?['sams_{domain}recipients'],''),',',';'),';'),createArray(if(equals({destination},{B+1}),{CONFIG}?['sams_{domain}teamschannel'],{CONFIG}?['sams_{domain}teamschat'])))"
    recipient = f"items('For_each_{prefix}_recipient')"
    mode_enabled = "true" if domain == "platform" else f"equals({CONFIG}?['sams_{domain}enabled'],true)"
    nl = "decodeUriComponent('%0A')"
    number_text = f"coalesce({CASE}?['sams_usecasenumber'],'')"
    requester = f"if(empty({CASE}?['sams_submitteremail']),'',concat({nl},'Requested by ',outputs('Requester_name'),if(empty({CASE}?['sams_department']),'',concat(' · ',{CASE}?['sams_department']))))"
    credits = f"if(equals({CASE}?['sams_estimatedmonthlycredits'],null),'',concat({nl},'Estimated credits: ',formatNumber({CASE}?['sams_estimatedmonthlycredits'],'#,##0'),' a month'))"
    why = f",if(empty(trim(coalesce({lead},''))),'',concat({nl},{nl},trim({lead})))" if lead else ""
    return truth(f"and({ready},{mode_enabled},equals({CONFIG}?['sams_{domain}teamsenabled'],true))", {
        f"{prefix}_recipients": compose(f"@if(equals({CONFIG}?['sams_testonly'],true),createArray({CONFIG}?['sams_testrecipient']),{recipient_source})"),
        f"For_each_{prefix}_recipient": loop(f"@outputs('{prefix}_recipients')", chain(queue_event(
            prefix, event, number, B, recipient, destination,
            f"concat(if(equals({CONFIG}?['sams_testonly'],true),'Delivery preview - ',''),'{heading}: {title} – ',{number_text})",
            # Reviewer alert: what is waiting, who asked, and the next action. The dispatcher adds the "Open the case" link.
            f"concat('{heading}: {title}',{nl},{number_text},' · ',coalesce({CASE}?['sams_name'],''),{requester},{credits}{why},{nl},{nl},'{todo}')",
            {
                "sams_team": f"@if(equals({destination},{B+1}),{CONFIG}?['sams_{domain}teamsteam'],null)",
                "sams_channelid": f"@if(equals({destination},{B+1}),{CONFIG}?['sams_{domain}teamschannel'],null)",
                "sams_chat": f"@if(equals({destination},{B+2}),{CONFIG}?['sams_{domain}teamschat'],null)",
            },
            instance,
        ))),
    })


def queue_cycle_notifications():
    email = f"coalesce({CASE}?['sams_submitteremail'],'')"
    actions = {
        # Show people by name. Falls back to the email when the requester is not a user in this environment.
        "Find_requester": listed("systemusers", ["fullname", "internalemailaddress"], f"internalemailaddress eq '@{{replace({email},'''','''''')}}' and isdisabled eq false", top=1),
        "Requester_name": compose(f"@coalesce(first(body('Find_requester')?['value'])?['fullname'],{CASE}?['sams_submitteremail'])"),
    }
    for prefix, domain, number, ready, event in [
        ("platform", "platform", B, f"not(equals(outputs('Platform_state'),{B+4}))", "domain-ready"),
        ("security", "security", B + 1, f"and(variables('SecurityRequired'),outputs('Platform_accepted'),or(not({member(CASE_SECURITY_STATUS,TERMINAL_SECURITY)}),not(equals(outputs('Security_checklist_state'),{B+4}))))", "domain-ready"),
        ("finance", "finance", B + 2, f"and(variables('FinanceRequired'),outputs('Platform_accepted'),not({member(FINANCE_STATE,TERMINAL_DOMAIN)}))", "domain-ready"),
        ("decision", "platform", B, f"and(outputs('Reviews_resolved'),not(equals(outputs('Decision_state'),{B+4})),empty({DECISION}?['sams_reviewedon']))", "decision-ready"),
    ]:
        title, todo = REVIEW_ALERTS[prefix]
        actions[f"Notify_{prefix}_when_ready"] = team_alert(prefix, domain, number, ready, event, title, todo)
    completion_to = f"if(equals({CONFIG}?['sams_testonly'],true),{CONFIG}?['sams_testrecipient'],{CASE}?['sams_submitteremail'])"
    actions["Notify_submitter_after_decision"] = truth(f"and(equals(outputs('Overall_state'),{B+4}),equals(outputs('Decision_state'),{B+4}),not(empty({DECISION}?['sams_reviewedon'])),equals({CONFIG}?['sams_completionemailenabled'],true))", {
        "Require_decision_message_template": require(f"and(contains(coalesce({CONFIG}?['sams_emailbody'],''),'{{decision}}'),contains(coalesce({CONFIG}?['sams_emailbody'],''),'{{nextSteps}}'),lessOrEquals(length({rendered_template('sams_emailsubject')}),225),lessOrEquals(length({rendered_template('sams_emailbody')}),8000))", "DecisionMessage", "The final decision is recorded, but the email template must contain the decision and next-steps placeholders and fit message limits.", update("sams_usecases", f"@{CASE}?['sams_usecaseid']", {"sams_assessmenterror": "The final decision is recorded. Update the decision email template to include the outcome and next steps within the message limits, then refresh processing."})),
        # A reassessed case that is decided again says so, rather than reading like a second, unrelated decision.
        "Earlier_decision_emails": listed("sams_notificationdeliveries", ["sams_notificationdeliveryid"], f"_sams_usecaseid_value eq @{{{CASE}?['sams_usecaseid']}} and sams_event eq 'final-decision' and sams_cycle ne '@{{variables('Cycle')}}' and sams_deliverystate eq {B+2}", top=1),
        "Decision_is_update": compose("@not(empty(body('Earlier_decision_emails')?['value']))"),
        **queue_event(
            "completion", "final-decision", B + 3, B + 1, completion_to, str(B),
            f"concat(if(equals({CONFIG}?['sams_testonly'],true),'Delivery preview - ',''),if(outputs('Decision_is_update'),'Updated: ',''),{rendered_template('sams_emailsubject')})",
            f"concat(if(outputs('Decision_is_update'),concat('This updates the decision we sent you earlier for this idea.',decodeUriComponent('%0A'),decodeUriComponent('%0A')),''),{rendered_template('sams_emailbody')})",
        ),
    })
    return chain(actions)


def external(name, operation, parameters):
    return {
        "type": "OpenApiConnection",
        "inputs": {
            "host": {"apiId": f"/providers/Microsoft.PowerApps/apis/{name}", "connectionName": name, "connectionReferenceName": name, "operationId": operation},
            "parameters": parameters, "authentication": "@parameters('$authentication')", "retryPolicy": {"type": "none"},
        }, "runAfter": {},
    }


def html_escaped(expression):
    result = f"string(coalesce({expression},''))"
    for before, after in [("&", "&amp;"), ("<", "&lt;"), (">", "&gt;"), ('"', "&quot;"), ("'", "&#39;")]:
        result = f"replace({result},{quoted(before)},{quoted(after)})"
    return result


def html_message(expression):
    return f"concat('<p>',replace({html_escaped(expression)},decodeUriComponent('%0A'),'<br>'),'</p>')"


def delivery_failure_state(status):
    return B + 3 if 400 <= status < 500 and status != 408 else B + 4


def dispatcher():
    result = base("notify", "sams_notificationdelivery", 1)
    result["contentVersion"] = "2.3.1.0"
    row = "body('Get_delivery')"
    channel_code = row + "?['sams_channel']"
    current = "outputs('Notification_case')"
    current_platform_decision = current + "?['sams_platformreviewdecision']"
    current_security_status = current + "?['sams_securitystatus']"
    current_finance_state = current + "?['sams_financereviewstate']"
    message_expression = row + "?['sams_message']"
    explicit_test = f"and(contains(createArray('test','delivery-check'),{row}?['sams_event']),equals({row}?['sams_istest'],true))"
    test_safe = f"and(equals({CONFIG}?['sams_testonly'],true),equals({row}?['sams_istest'],true),equals({row}?['sams_destination'],{B}),not(empty({CONFIG}?['sams_testrecipient'])),equals(toLower(coalesce({row}?['sams_recipient'],'')),toLower({CONFIG}?['sams_testrecipient'])))"
    supported_protocol = member(current + "?['sams_assessmentjourneyversion']", [JOURNEY_VERSION, GUIDED_PROTOCOL])
    decision_email = f"and(equals({row}?['sams_event'],'final-decision'),equals({row}?['sams_channel'],{B+1}),equals({row}?['sams_domain'],{B+3}),equals({CONFIG}?['sams_completionemailenabled'],true),{supported_protocol},equals({current}?['sams_assessmentstate'],{B+4}),equals({current}?['sams_decisionreviewstate'],{B+4}),not(empty({current}?['sams_decisionrecordedon'])),or(equals({CONFIG}?['sams_testonly'],true),equals(toLower(coalesce({row}?['sams_recipient'],'')),toLower(coalesce({current}?['sams_submitteremail'],'')))))"
    # A question from a review team reaches the requester only while the case is still waiting for their answer.
    info_email = f"and(equals({row}?['sams_event'],'info-needed'),equals({row}?['sams_channel'],{B+1}),equals({row}?['sams_domain'],{B+3}),equals({CONFIG}?['sams_completionemailenabled'],true),{supported_protocol},equals({current}?['sams_status'],{B+3}),or(equals({CONFIG}?['sams_testonly'],true),equals(toLower(coalesce({row}?['sams_recipient'],'')),toLower(coalesce({current}?['sams_submitteremail'],'')))))"
    email_allowed = f"or({decision_email},{info_email})"
    platform_accepted = f"and(equals({current}?['sams_platformreviewstate'],{B+4}),{member(current_platform_decision,[B,B+1])})"
    teams_allowed = "or(" + ",".join(
        f"and(equals({row}?['sams_channel'],{B}),equals({row}?['sams_domain'],{number}),equals({CONFIG}?['sams_{domain}teamsenabled'],true),{mode_enabled},{ready})"
        for domain, number, mode_enabled, ready in [
            ("platform", B, "true", f"or(not(equals({current}?['sams_platformreviewstate'],{B+4})),and(contains(createArray('decision-ready','decision-reminder'),{row}?['sams_event']),not(empty({current}?['sams_assessmentcycle'])),not(equals({current}?['sams_decisionreviewstate'],{B+4})),empty({current}?['sams_decisionrecordedon'])),and(equals({row}?['sams_event'],'decision-update-ready'),not(empty({current}?['sams_decisionrecordedon'])),not(equals({current}?['sams_decisionreviewstate'],{B+4}))),and(equals({row}?['sams_event'],'info-answered'),empty({current}?['sams_decisionrecordedon'])))"),
            ("security", B + 1, f"equals({CONFIG}?['sams_securityenabled'],true)", f"and({platform_accepted},equals({current}?['sams_assessmentsecurityrequired'],true),or(not({member(current_security_status,TERMINAL_SECURITY)}),not(equals({current}?['sams_securitycheckliststate'],{B+4}))))"),
            # The post-go-live review reminder goes to Finance only while the case is Live.
            ("finance", B + 2, f"equals({CONFIG}?['sams_financeenabled'],true)", f"or(and({platform_accepted},equals({current}?['sams_assessmentfinancerequired'],true),not({member(current_finance_state,TERMINAL_DOMAIN)})),and(equals({row}?['sams_event'],'actuals-due'),equals({current}?['sams_status'],{B+6})))"),
        ]
    ) + ")"
    send_allowed = f"and(or(not(equals({CONFIG}?['sams_testonly'],true)),{test_safe}),if({explicit_test},{test_safe},and(equals({row}?['sams_cycle'],{current}?['sams_assessmentcycle']),or({email_allowed},{teams_allowed}))))"
    target_valid = f"or(and(equals({row}?['sams_destination'],{B}),contains(coalesce({row}?['sams_recipient'],''),'@'),not(contains(coalesce({row}?['sams_recipient'],''),';')),not(contains(coalesce({row}?['sams_recipient'],''),','))),and(equals({row}?['sams_channel'],{B}),equals({row}?['sams_destination'],{B+1}),not(empty({row}?['sams_team'])),not(empty({row}?['sams_channelid']))),and(equals({row}?['sams_channel'],{B}),equals({row}?['sams_destination'],{B+2}),not(empty({row}?['sams_chat']))))"
    common = {"poster": "Flow bot", "body/messageBody": "@string(outputs('Teams_card'))"}
    url = f"coalesce({CONFIG}?['sams_appurl'],'')"
    valid_link = f"or(empty({row}?['_sams_usecaseid_value']),and(equals(uriScheme({url}),'https'),or(equals(toLower(uriHost({url})),'apps.powerapps.com'),endsWith(toLower(uriHost({url})),'.powerapps.com'))))"
    workspace = f"if(equals({row}?['sams_domain'],{B+1}),'security',if(equals({row}?['sams_domain'],{B+2}),'finance','platform'))"
    link = f"if(equals({row}?['sams_channel'],{B+1}),{url},concat({url},if(contains({url},'?'),'&','?'),'workspace=',{workspace},'&record=',{row}?['_sams_usecaseid_value'],if(equals({row}?['sams_event'],'actuals-due'),'&pane=actuals','')))"
    # Reviewers open the case on their team's page; the requester's email opens the app home (they may have no reviewer access).
    link_text = f"if(equals({row}?['sams_channel'],{B+1}),'Open Agentic Use Case Studio','Open the case in Agentic Use Case Studio')"
    link_html = f"if(empty({row}?['_sams_usecaseid_value']),'',concat('<p><a href=\"',{html_escaped(link)},'\">',{link_text},'</a></p>'))"
    send = chain({
        "Mark_sending_before_provider": update("sams_notificationdeliveries", f"@{row}?['sams_notificationdeliveryid']", {"sams_deliverystate": B + 1, "sams_error": None}),
        "Send_selected_channel": truth(f"equals({row}?['sams_channel'],{B})", {
            "Choose_teams_destination": truth(f"equals({row}?['sams_destination'],{B+1})", {
                "Send_teams_channel": external(TEAMS, "PostCardToConversation", {**common, "location": "Channel", "body/recipient/groupId": f"@{row}?['sams_team']", "body/recipient/channelId": f"@{row}?['sams_channelid']"}),
            }, {
                "Choose_existing_group_chat": truth(f"equals({row}?['sams_destination'],{B+2})", {
                    "Send_teams_group_chat": external(TEAMS, "PostCardToConversation", {**common, "location": "Group chat", "body/recipient": f"@{row}?['sams_chat']"}),
                }, {
                    "Send_teams_individual": external(TEAMS, "PostCardToConversation", {**common, "location": "Chat with Flow bot", "body/recipient": f"@{row}?['sams_recipient']"}),
                }),
            }),
        }, {
            "Send_completion_email": external(OUTLOOK, "SendEmailV2", {"emailMessage/To": f"@{row}?['sams_recipient']", "emailMessage/Subject": f"@{row}?['sams_subject']", "emailMessage/Body": "@outputs('Safe_message_html')", "emailMessage/Importance": "Normal"}),
        }),
        "Record_provider_acceptance": update("sams_notificationdeliveries", f"@{row}?['sams_notificationdeliveryid']", {
            "sams_deliverystate": B + 2, "sams_deliveredon": "@utcNow()", "sams_error": None,
            "sams_providerresult": "@string(addProperty(addProperty(json('{}'),'runId',workflow()?['run']?['name']),'evidence','Provider action succeeded. This is acceptance, not confirmed recipient reading.'))",
        }),
    })
    processing = {
        **load_configuration(for_delivery=True),
        "Read_associated_case": truth(f"not(empty({row}?['_sams_usecaseid_value']))", {
            "Get_notification_case": get("sams_usecases", f"@{row}?['_sams_usecaseid_value']", select="sams_assessmentcycle,sams_assessmentjourneyversion,sams_assessmentstate,sams_submitteremail,sams_platformreviewstate,sams_platformreviewdecision,sams_financereviewstate,sams_assessmentsecurityrequired,sams_assessmentfinancerequired,sams_securitystatus,sams_securitycheckliststate,sams_decisionreviewstate,sams_decisionrecordedon,sams_status"),
        }),
        "Notification_case": compose(f"@if(empty({row}?['_sams_usecaseid_value']),json('{{}}'),body('Get_notification_case'))"),
        "Safe_message_html": compose(f"@concat({html_message(message_expression)},{link_html})"),
        # Teams: an adaptive card, one text line per message line, the headline bold, and an Open button.
        "Card_text_lines": query(f"@split(coalesce({message_expression},''),decodeUriComponent('%0A'))", "not(empty(trim(item())))"),
        "Card_lines": select("@body('Card_text_lines')", {
            "type": "TextBlock", "text": "@item()", "wrap": True,
            "weight": "@if(or(startsWith(item(),'Action needed'),startsWith(item(),'Reminder')),'Bolder','Default')",
            "size": "@if(or(startsWith(item(),'Action needed'),startsWith(item(),'Reminder')),'Medium','Default')",
            "spacing": "@if(or(startsWith(item(),'Confirm'),startsWith(item(),'Check'),startsWith(item(),'All required'),startsWith(item(),'This has been waiting')),'Medium','Small')",
        }),
        "Teams_card": compose({
            "type": "AdaptiveCard", "$schema": "http://adaptivecards.io/schemas/adaptive-card.json", "version": "1.4",
            "body": f"@if(equals({row}?['sams_istest'],true),union(createArray(json('{{\"type\":\"TextBlock\",\"text\":\"Delivery preview - test routing\",\"isSubtle\":true,\"size\":\"Small\"}}')),body('Card_lines')),body('Card_lines'))",
            "actions": f"@if(empty({row}?['_sams_usecaseid_value']),createArray(),createArray(addProperty(addProperty(addProperty(json('{{}}'),'type','Action.OpenUrl'),'title','Open the case'),'url',{link})))",
        }),
        "Validate_delivery_safety": truth(send_allowed, {
            "Validate_message_and_target": truth(f"and({target_valid},{member(channel_code,[B,B+1])},{valid_link},not(empty(trim(coalesce({row}?['sams_message'],'')))),or(equals({row}?['sams_channel'],{B}),not(empty(trim(coalesce({row}?['sams_subject'],''))))))", {
                "Send_and_record": scope(send),
            }, {
                "Record_invalid_delivery": update("sams_notificationdeliveries", f"@{row}?['sams_notificationdeliveryid']", {"sams_deliverystate": B + 3, "sams_error": "No provider call made. Message, subject, channel or configured recipient/destination is invalid. No fallback recipient was invented."}),
            }),
        }, {
            "Record_safety_skip": update("sams_notificationdeliveries", f"@{row}?['sams_notificationdeliveryid']", {"sams_deliverystate": B + 5, "sams_error": "Not sent. The current delivery audience, enabled notifications or assessment decision no longer authorize this message."}),
        }),
    }
    status = "int(coalesce(outputs('Send_teams_individual')?['statusCode'],outputs('Send_teams_channel')?['statusCode'],outputs('Send_teams_group_chat')?['statusCode'],outputs('Send_completion_email')?['statusCode'],0))"
    result["actions"] = {
        "Get_delivery": get("sams_notificationdeliveries", "@triggerBody()?['sams_notificationdeliveryid']"),
        "Pending_delivery_only": truth(f"equals({row}?['sams_deliverystate'],{B})", {"Process_pending_delivery": scope(processing)}, {"Already_processed_or_uncertain": compose("No provider call made: the intent is not Pending. Inspect Sending/Unknown outcomes rather than replaying them.")}),
    }
    result["actions"]["Pending_delivery_only"]["runAfter"] = {"Get_delivery": ["Succeeded"]}
    result["actions"]["Record_failed_or_unknown"] = update("sams_notificationdeliveries", "@triggerBody()?['sams_notificationdeliveryid']", {
        "sams_deliverystate": f"@if(and(greaterOrEquals({status},400),less({status},500),not(equals({status},408))),{B+3},{B+4})",
        "sams_error": "@concat('Provider or delivery recording failed. Acceptance may be uncertain; inspect flow run ',workflow()?['run']?['name'],'. No automatic resend was attempted.')",
    })
    result["actions"]["Record_failed_or_unknown"]["runAfter"] = {"Pending_delivery_only": ["Failed", "TimedOut"]}
    result["actions"]["Fail_delivery_run"] = terminate("NotificationDeliveryFailed", "Inspect the Failed/Unknown delivery log; no automatic resend was attempted.")
    result["actions"]["Fail_delivery_run"]["runAfter"] = {"Record_failed_or_unknown": ["Succeeded", "Failed", "TimedOut"]}
    return result


REMINDER_DAYS = 3
REMINDER_LIMIT = 3
ACTUALS_TODO = "Open the case and choose Actuals. Record a typical month's usable hours saved, cash benefit and running costs, the actual project cost and the evidence. This is the only actuals update; you can change it later if the figures change."
DEFAULT_REVIEW_MONTHS = 3


def reminders():
    """Weekday mornings: re-alert the same reviewers when a stage they were alerted about is still waiting.

    Reminders reuse the original alert's routing (recipient, channel, test flag), so they obey the same test-mode
    safety, and the dispatcher re-checks that the stage is still waiting before anything is sent.
    """
    result = base("remind", "sams_notificationdelivery", 1)
    result["triggers"] = {"Weekday_morning": {"type": "Recurrence", "recurrence": {
        "frequency": "Week", "interval": 1, "timeZone": "Eastern Standard Time",
        "schedule": {"weekDays": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], "hours": ["9"], "minutes": [0]},
    }, "runtimeConfiguration": {"concurrency": {"runs": 1}}}}
    item = "items('For_each_waiting_alert')"
    case = "body('Get_waiting_case')"
    finance_done = member(case + "?['sams_financereviewstate']", TERMINAL_DOMAIN)
    still_waiting = (
        f"and(equals({case}?['sams_assessmentcycle'],{item}?['sams_cycle']),"
        f"if(equals({item}?['sams_event'],'decision-ready'),and(empty({case}?['sams_decisionrecordedon']),not(equals({case}?['sams_decisionreviewstate'],{B+4}))),"
        f"if(equals({item}?['sams_domain'],{B+1}),not(equals({case}?['sams_securitycheckliststate'],{B+4})),"
        f"if(equals({item}?['sams_domain'],{B+2}),not({finance_done}),"
        f"not(equals({case}?['sams_platformreviewstate'],{B+4}))))))"
    )
    nl = "decodeUriComponent('%0A')"
    def by_stage(field):
        values = {key: quoted(value[field]) for key, value in {k: dict(zip(("title", "todo"), v)) for k, v in REVIEW_ALERTS.items()}.items()}
        return (f"if(equals({item}?['sams_event'],'decision-ready'),{values['decision']},if(equals({item}?['sams_domain'],{B+1}),{values['security']},"
                f"if(equals({item}?['sams_domain'],{B+2}),{values['finance']},{values['platform']})))")
    title, todo = by_stage("title"), by_stage("todo")
    email = f"coalesce({case}?['sams_submitteremail'],'')"
    requester = f"coalesce(first(body('Find_waiting_requester')?['value'])?['fullname'],{case}?['sams_submitteremail'])"
    key = f"concat({item}?['sams_eventkey'],'|reminder|',string(outputs('Reminder_round')))"
    per_alert = chain({
        "Get_waiting_case": get("sams_usecases", f"@{item}?['_sams_usecaseid_value']", select="sams_usecasenumber,sams_name,sams_submitteremail,sams_department,sams_assessmentcycle,sams_platformreviewstate,sams_securitycheckliststate,sams_financereviewstate,sams_decisionreviewstate,sams_decisionrecordedon"),
        "Days_waiting": compose(f"@div(sub(ticks(utcNow()),ticks({item}?['createdon'])),864000000000)"),
        "Reminder_round": compose(f"@div(outputs('Days_waiting'),{REMINDER_DAYS})"),
        "Remind_if_still_waiting": truth(f"and({still_waiting},greaterOrEquals(outputs('Reminder_round'),1),lessOrEquals(outputs('Reminder_round'),{REMINDER_LIMIT}))", {
            "Reminder_key": compose("@" + key),
            "Existing_reminder": listed("sams_notificationdeliveries", ["sams_notificationdeliveryid"], f"sams_eventkey eq '@{{replace(outputs('Reminder_key'),'''','''''')}}'"),
            "Queue_reminder_once": truth("equals(length(body('Existing_reminder')?['value']),0)", {
                "Find_waiting_requester": listed("systemusers", ["fullname"], f"internalemailaddress eq '@{{replace({email},'''','''''')}}' and isdisabled eq false", top=1),
                "Create_reminder": create("sams_notificationdeliveries", {
                    "sams_name": f"@concat(first(split(coalesce({item}?['sams_name'],'Use case'),' / ')),' / reminder')",
                    "sams_eventkey": "@outputs('Reminder_key')", "sams_cycle": f"@{item}?['sams_cycle']",
                    "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{item}?['_sams_usecaseid_value'],')')",
                    "sams_event": f"@if(equals({item}?['sams_event'],'decision-ready'),'decision-reminder','reminder')",
                    "sams_domain": f"@{item}?['sams_domain']", "sams_channel": f"@{item}?['sams_channel']",
                    "sams_recipient": f"@{item}?['sams_recipient']", "sams_destination": f"@{item}?['sams_destination']",
                    "sams_team": f"@{item}?['sams_team']", "sams_channelid": f"@{item}?['sams_channelid']", "sams_chat": f"@{item}?['sams_chat']",
                    "sams_subject": f"@concat(if(equals({item}?['sams_istest'],true),'Delivery preview - ',''),'Reminder: ',{title},' – ',coalesce({case}?['sams_usecasenumber'],''))",
                    "sams_message": (
                        f"@concat('Reminder: ',{title},' has been waiting ',string(outputs('Days_waiting')),' days',{nl},"
                        f"coalesce({case}?['sams_usecasenumber'],''),' · ',coalesce({case}?['sams_name'],''),"
                        f"if(empty({email}),'',concat({nl},'Requested by ',{requester},if(empty({case}?['sams_department']),'',concat(' · ',{case}?['sams_department'])))),"
                        f"{nl},{nl},{todo})"
                    ),
                    "sams_deliverystate": B, "sams_istest": f"@equals({item}?['sams_istest'],true)",
                }),
            }),
        }),
    })
    result["actions"] = chain({
        "List_waiting_alerts": listed("sams_notificationdeliveries", [
            "sams_notificationdeliveryid", "sams_name", "_sams_usecaseid_value", "sams_event", "sams_domain", "sams_channel", "sams_cycle", "sams_eventkey",
            "sams_recipient", "sams_destination", "sams_team", "sams_channelid", "sams_chat", "sams_subject", "sams_message", "sams_istest", "createdon",
        ], f"(sams_event eq 'domain-ready' or sams_event eq 'decision-ready') and sams_channel eq {B} and sams_deliverystate eq {B+2} and createdon le @{{addDays(utcNow(),-{REMINDER_DAYS})}} and createdon ge @{{addDays(utcNow(),-{REMINDER_DAYS * (REMINDER_LIMIT + 1)})}}", "createdon asc", 500),
        "For_each_waiting_alert": loop("@body('List_waiting_alerts')?['value']", per_alert),
    })
    return result


def actuals_reminders():
    """Monthly check: ask Finance once for the post-go-live review of each Live use case that reached go-live + N months
    (Finance defaults, 3 when blank) without one. One reminder per case, go-live month and recipient, never repeated.

    Routing and test-mode safety match the Finance review alerts; the dispatcher only sends while the case is Live.
    """
    result = base("actuals-remind", "sams_notificationdelivery", 1)
    result["triggers"] = {"Monthly_check_in": {"type": "Recurrence", "recurrence": {
        "frequency": "Month", "interval": 1, "startTime": "2026-12-03T09:00:00", "timeZone": "Eastern Standard Time",
    }, "runtimeConfiguration": {"concurrency": {"runs": 1}}}}
    case = "items('For_each_live_case')"
    recipient = "items('For_each_actuals_recipient')"
    estimate = "first(body('Find_live_estimate')?['value'])"
    go_live = f"{estimate}?['sams_golivemonth']"
    # and() evaluates every argument, so a case without a go-live month uses a far-future date instead of failing.
    go_live_date = f"concat(take(string(coalesce({go_live},'2999-12-01')),10),'T00:00:00Z')"
    nl = "decodeUriComponent('%0A')"
    key = f"concat({case}?['sams_usecaseid'],'|actuals-review|',take(string(coalesce({go_live},'')),7),'|',toLower(trim(coalesce({recipient},''))))"
    destination = f"if(equals({CONFIG}?['sams_testonly'],true),{B},coalesce({CONFIG}?['sams_financedestination'],{B}))"
    per_recipient = chain({
        "Actuals_reminder_key": compose("@" + key),
        "Existing_actuals_reminder": listed("sams_notificationdeliveries", ["sams_notificationdeliveryid"], "sams_eventkey eq '@{replace(outputs('Actuals_reminder_key'),'''','''''')}'"),
        "Queue_actuals_reminder_once": truth("equals(length(body('Existing_actuals_reminder')?['value']),0)", {
            "Create_actuals_reminder": create("sams_notificationdeliveries", {
                "sams_name": f"@concat(coalesce({case}?['sams_usecasenumber'],'Use case'),' / post-go-live review due')",
                "sams_eventkey": "@outputs('Actuals_reminder_key')", "sams_cycle": f"@{case}?['sams_assessmentcycle']",
                "sams_UseCaseId@odata.bind": f"@concat('/sams_usecases(',{case}?['sams_usecaseid'],')')",
                "sams_event": "actuals-due", "sams_domain": B + 2, "sams_channel": B,
                "sams_recipient": f"@if(equals(outputs('Actuals_destination'),{B}),toLower(trim({recipient})),null)",
                "sams_destination": "@outputs('Actuals_destination')",
                "sams_team": f"@if(equals(outputs('Actuals_destination'),{B+1}),{CONFIG}?['sams_financeteamsteam'],null)",
                "sams_channelid": f"@if(equals(outputs('Actuals_destination'),{B+1}),{CONFIG}?['sams_financeteamschannel'],null)",
                "sams_chat": f"@if(equals(outputs('Actuals_destination'),{B+2}),{CONFIG}?['sams_financeteamschat'],null)",
                "sams_subject": f"@concat(if(equals({CONFIG}?['sams_testonly'],true),'Delivery preview - ',''),'Post-go-live review due: ',coalesce({case}?['sams_usecasenumber'],''))",
                "sams_message": (
                    f"@concat('Post-go-live review due for ',coalesce({case}?['sams_usecasenumber'],''),' · ',coalesce({case}?['sams_name'],''),"
                    f"{nl},'Live since ',formatDateTime({go_live_date},'MMMM yyyy'),'.',{nl},{nl},{quoted(ACTUALS_TODO)})"
                ),
                "sams_deliverystate": B, "sams_istest": f"@equals({CONFIG}?['sams_testonly'],true)",
            }),
        }),
    })
    per_case = chain({
        "Find_live_estimate": listed("sams_financeestimates", ["sams_golivemonth", "sams_actualsreviewedon"], f"sams_authoritativecase eq '@{{{case}?['sams_usecaseid']}}'", top=1),
        "Remind_when_review_due": truth(
            f"and(not(empty({go_live})),empty({estimate}?['sams_actualsreviewedon']),"
            f"lessOrEquals(formatDateTime(addToTime({go_live_date},outputs('Review_months'),'Month'),'yyyy-MM'),formatDateTime(utcNow(),'yyyy-MM')))", {
                "For_each_actuals_recipient": loop("@outputs('Actuals_recipients')", per_recipient),
            }),
    })
    result["actions"] = chain({
        **load_configuration(),
        "List_finance_defaults": listed("sams_roiconfigurations", ["sams_actualsreviewmonths"], "sams_code eq 'default'", top=1),
        "Review_months": compose(f"@coalesce(first(body('List_finance_defaults')?['value'])?['sams_actualsreviewmonths'],{DEFAULT_REVIEW_MONTHS})"),
        "Actuals_destination": compose("@" + destination),
        "Actuals_recipients": compose(f"@if(equals({CONFIG}?['sams_testonly'],true),createArray({CONFIG}?['sams_testrecipient']),if(equals(outputs('Actuals_destination'),{B}),split(replace(coalesce({CONFIG}?['sams_financerecipients'],''),',',';'),';'),createArray(if(equals(outputs('Actuals_destination'),{B+1}),{CONFIG}?['sams_financeteamschannel'],{CONFIG}?['sams_financeteamschat']))))"),
        "Finance_alerts_enabled": truth(f"and(equals({CONFIG}?['sams_financeenabled'],true),equals({CONFIG}?['sams_financeteamsenabled'],true))", {
            "List_live_cases": listed("sams_usecases", ["sams_usecaseid", "sams_usecasenumber", "sams_name", "sams_assessmentcycle"], f"sams_status eq {B+6} and statecode eq 0", "sams_usecasenumber asc", 500),
            "For_each_live_case": loop("@body('List_live_cases')?['value']", per_case),
        }),
    })
    return result


def payload(kind):
    factories = {
        "enroll": enrollment, "platform-input": lambda: input_change("platform-input"),
        "target-input": lambda: input_change("target-input"), "finance-input": lambda: input_change("finance-input"),
        "finance-defaults": finance_default_change, "domain-decision": domain_decision,
        "coordinate": coordinator, "notify": dispatcher, "remind": reminders, "actuals-remind": actuals_reminders,
    }
    connections = REFERENCES if kind == "notify" else {CONNECTION: REFERENCE}
    return {
        "workflowid": str(uuid5(NAMESPACE_URL, f"urn:use-case-studio:v2.1:{kind}")),
        "name": FLOWS[kind], "category": 5, "type": 1, "primaryentity": "none",
        "clientdata": {"schemaVersion": "1.0.0.0", "properties": {
            "connectionReferences": {name: {"runtimeSource": "embedded", "connection": {"connectionReferenceLogicalName": reference}, "api": {"name": name}} for name, reference in connections.items()},
            "definition": factories[kind](),
        }},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for kind in FLOWS:
        (args.output / f"domain-{kind}.json").write_text(json.dumps(payload(kind), indent=2), encoding="utf-8")
        print(f"Generated domain-{kind}.json")


if __name__ == "__main__":
    main()
