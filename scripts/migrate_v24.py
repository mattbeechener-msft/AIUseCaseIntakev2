"""2.4 data migration (docs/V2.4-REVIEW-REDESIGN-PLAN.md section 6). Dry-run is the default.

Steps, each idempotent and reported row by row:
  1. Retire the fixed $ consumption override (redundant -> clear; non-credit costs -> Other running costs; anything else -> left for Finance).
  2. Seed finance cost lines from today's licensing and project-cost totals (totals are reproduced exactly).
  3. Backfill the connector summary used by list search/filter.
  4. Backfill the shared forecast ROI % (same formula as the app's forecast()).
  5. Re-check credit bands against the forecast (rubric thresholds).
  6. Backfill the case activity timeline from recorded dates.
  7. Add today's value and feasibility scores to each assessment snapshot that predates them, so the coordinator logs
     the first manual score change in Activity (it cannot tell a change from an upgrade without a previous value).

Writes are never retried automatically. Applying requires --expected-org-id and refuses to overwrite an earlier report.
"""

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from configure_domain_workspaces import all_rows
from deploy_v2_schema import Dataverse
from v24_schema_def import QUADRANT_CUTOFF

B = 726410000
WORKFLOW_TOOL = B + 6
TEAM = {B: "platform", B + 1: "finance", B + 2: "decision", B + 3: "security"}
TEAM_LABEL = {"platform": "Platform", "finance": "Finance", "decision": "Decision", "security": "Security"}
DECISION_LABEL = {B: "Accepted", B + 1: "Accepted with conditions", B + 2: "Declined", B + 3: "Not applicable"}
CONNECTOR_DECISION = {B: "approved", B + 1: "approved with conditions", B + 2: "declined"}
EVENT_KIND = {name: B + index for index, name in enumerate(["submitted", "forecast", "stage", "note", "request", "response", "override", "connector", "decision", "reminder"])}
COMPLETED = B + 4
SENT = B + 2
REDUNDANT_TOLERANCE = 0.005
STEPS = ("consumption", "costlines", "summary", "events", "snapshot")


def band_for(credits):
    if credits is None or credits < 0:
        return None
    if credits == 0:
        return B
    if credits < 25000:
        return B + 1
    return B + 2 if credits <= 250000 else B + 3


def quadrant_for(value, feasibility, cutoff=QUADRANT_CUTOFF):
    """High ROI, Strategic, Tactical, Low value (sams_valuequadrant); mirrors src/v2/redesign/quadrant.ts."""
    if not all(isinstance(score, (int, float)) and 1 <= score <= 5 for score in (value, feasibility)):
        return None
    high_value, feasible = value >= cutoff, feasibility >= cutoff
    return B + (0 if high_value and feasible else 1 if high_value else 2 if feasible else 3)


def effective_credits(case, estimate):
    if estimate.get("sams_useplatformcredits") is False:
        return estimate.get("sams_creditsmonthlyoverride")
    return case.get("sams_estimatedmonthlycredits")


def credit_cost(credits, price_per_1000):
    if credits is None or price_per_1000 is None:
        return None
    return credits * price_per_1000 / 1000


def classify_consumption(case, estimate, rates):
    """Decide how a fixed consumption override is retired. Returns (action, changes, reason)."""
    override = estimate.get("sams_consumptioncostoverride")
    if override is None:
        return "none", {}, "No consumption override."
    credits = effective_credits(case, estimate)
    price = estimate.get("sams_creditpriceper1000") if estimate.get("sams_creditpriceper1000") is not None else rates.get("sams_creditcostper1000")
    projected = credit_cost(credits, price)
    if projected is not None and abs(override - projected) <= max(1.0, projected * REDUNDANT_TOLERANCE):
        return "clear-redundant", {"sams_consumptioncostoverride": None}, f"Override {override:.2f} equals the credit-based cost {projected:.2f}."
    if credits == 0:
        other = estimate.get("sams_othermonthlycost") or 0
        return "move-to-other", {"sams_othermonthlycost": round(other + override, 2), "sams_consumptioncostoverride": None}, f"0 credits; {override:.2f}/month is a non-credit running cost and moves to Other running costs."
    return "finance-review", {}, "Differs from the credit-based cost or the forecast is unknown; left unchanged for Finance to decide."


def annual_benefit(case, estimate, rates):
    """Economic benefit a year: hours x 12 x hourly cost, plus any cash benefit. Mirrors the coordinator; needs no costs."""
    estimate = estimate or {}
    currency = estimate.get("_transactioncurrencyid_value")
    if currency and rates.get("_transactioncurrencyid_value") and currency != rates["_transactioncurrencyid_value"]:
        return None
    hours = usable_hours(case, estimate)
    hourly = estimate.get("sams_hourlycostoverride") if estimate.get("sams_hourlycostoverride") is not None else rates.get("sams_hourlycost")
    if hours is None or hourly is None:
        return None
    return float(round(hours * 12 * hourly + (estimate.get("sams_cashsavedpermonth") or 0) * 12))


def usable_hours(case, estimate):
    """Finance's adjusted usable hours when set, else Solutioning's estimate on the case. Mirrors the coordinator."""
    adjusted = (estimate or {}).get("sams_hoursoverride")
    return adjusted if adjusted is not None else case.get("sams_hourssavedpermonth")


def forecast_cost(case, estimate, rates):
    """First-year cost: one-time project cost plus 12 months of operating cost. None when an input is missing."""
    currency = estimate.get("_transactioncurrencyid_value")
    if currency and rates.get("_transactioncurrencyid_value") and currency != rates["_transactioncurrencyid_value"]:
        return None
    tool = case.get("sams_finaltool") if case.get("sams_finaltool") is not None else case.get("sams_recommendedtool")
    template = estimate.get("sams_costtemplate")
    workflow = template == B + 1 or (template is None and tool == WORKFLOW_TOOL)
    licensing = estimate.get("sams_monthlylicensingcost")
    if licensing is None:
        licensing = rates.get("sams_workflowlicensingcost" if workflow else "sams_agentlicensingcost")
    price = estimate.get("sams_creditpriceper1000") if estimate.get("sams_creditpriceper1000") is not None else rates.get("sams_creditcostper1000")
    consumption = estimate.get("sams_consumptioncostoverride")
    if consumption is None:
        consumption = credit_cost(effective_credits(case, estimate), price)
    other = estimate.get("sams_othermonthlycost")
    project = estimate.get("sams_projectcostforecast")
    if None in (licensing, consumption, other, project):
        return None
    cost = project + (licensing + consumption + other) * 12
    return cost if cost > 0 else None


def forecast_roi(case, estimate, rates):
    """Base-scenario first-year ROI %, mirroring code-app/src/v2/finance.ts forecast(). None when incomplete."""
    cost = forecast_cost(case, estimate, rates)
    hourly = estimate.get("sams_hourlycostoverride") if estimate.get("sams_hourlycostoverride") is not None else rates.get("sams_hourlycost")
    hours = usable_hours(case, estimate)
    cash = estimate.get("sams_cashsavedpermonth")
    if cost is None or None in (hours, hourly, cash):
        return None
    benefit = hours * 12 * hourly + cash * 12
    return round((benefit - cost) / cost * 100, 1)


def forecast_cash_roi(case, estimate, rates):
    """First-year ROI % from cash savings alone (no redeployable-time value). Needs no hours, and applies only when
    there is a cash benefit: a time-only case has no cash ROI rather than -100%. Mirrors the coordinator."""
    cost = forecast_cost(case, estimate, rates)
    cash = estimate.get("sams_cashsavedpermonth")
    if cost is None or not cash or cash <= 0:
        return None
    return round((cash * 12 - cost) / cost * 100, 1)


def annual_cash_benefit(estimate, rates):
    """Cash savings a year, or None when Finance has not entered a cash figure."""
    estimate = estimate or {}
    currency = estimate.get("_transactioncurrencyid_value")
    if currency and rates.get("_transactioncurrencyid_value") and currency != rates["_transactioncurrencyid_value"]:
        return None
    cash = estimate.get("sams_cashsavedpermonth")
    return None if cash is None else float(round(cash * 12))


def cost_lines(case, estimate):
    """Lines that reproduce today's licensing and project totals exactly."""
    label = case.get("sams_usecasenumber") or case.get("sams_name") or case["sams_usecaseid"]
    lines = []
    if estimate.get("sams_monthlylicensingcost") is not None:
        lines.append({"kind": B, "name": "Licensing (migrated monthly total)", "quantity": 1, "unit": estimate["sams_monthlylicensingcost"], "order": 1})
    if estimate.get("sams_projectcostforecast") is not None:
        lines.append({"kind": B + 1, "name": "Implementation (migrated forecast)", "quantity": 1, "unit": estimate["sams_projectcostforecast"], "order": 1})
    return [{**line, "title": f"{label} / {line['name']}"[:100]} for line in lines]


def connector_summary(case_id, assessments, connector_names, systems):
    names = []
    for row in assessments:
        if row.get("_sams_usecaseid_assessment_value") != case_id:
            continue
        if row.get("sams_planprotocol") == 3 and row.get("sams_appliedincluded") is not True:
            continue
        name = connector_names.get(row.get("_sams_connectorid_assessment_value"))
        if name:
            names.append(name)
    if not names:
        names = [row["sams_name"] for row in systems if row.get("_sams_usecaseid_value") == case_id and row.get("sams_name")]
    return ", ".join(dict.fromkeys(names))[:2000] or None


def snapshot_with_scores(case):
    """The snapshot with today's scores in the coordinator's format (string(createArray(value, feasibility))), or None
    when there is no snapshot yet or it already holds them. Other keys are kept as they are."""
    raw = case.get("sams_assessmentinputsnapshot")
    if not raw:
        return None
    snapshot = json.loads(raw)
    if not isinstance(snapshot, dict) or "scores" in snapshot:
        return None
    snapshot["scores"] = json.dumps([case.get("sams_valuescore"), case.get("sams_feasibilityscore")], separators=(",", ":"))
    return json.dumps(snapshot, separators=(",", ":"), ensure_ascii=False)


def event(key, case_id, kind, title, occurred, detail=None, team=None, source=None):
    return {"key": key, "case": case_id, "kind": kind, "title": title[:300], "detail": (detail or None) and detail[:4000], "team": team, "occurred": occurred, "source": source}


def case_events(case, reviews, assessments, connector_names, deliveries):
    case_id = case["sams_usecaseid"]
    created = case.get("createdon")
    events = []
    if created:
        events.append(event(f"{case_id}:submitted", case_id, "submitted", "Submitted through the intake agent", created, case.get("sams_submitteremail"), source=case_id))
        credits = case.get("sams_estimatedmonthlycredits")
        if credits is not None:
            events.append(event(f"{case_id}:forecast", case_id, "forecast", f"Intake agent forecast {credits:,} credits / month", created, case.get("sams_creditdrivers"), None, case_id))
    for row in reviews:
        if row.get("_sams_usecaseid_value") != case_id or not row.get("sams_reviewedon") or row.get("sams_appliedstate") != COMPLETED:
            continue
        team = TEAM.get(row.get("sams_domain"))
        decision = DECISION_LABEL.get(row.get("sams_applieddecision"))
        if team == "decision":
            events.append(event(f"{row['sams_domainreviewid']}:decision", case_id, "decision", f"Final decision: {decision or 'recorded'}", row["sams_reviewedon"], None, "platform", row["sams_domainreviewid"]))
        elif team:
            events.append(event(f"{row['sams_domainreviewid']}:stage", case_id, "stage", f"{TEAM_LABEL[team]} review complete", row["sams_reviewedon"], decision, team, row["sams_domainreviewid"]))
    for row in assessments:
        if row.get("_sams_usecaseid_assessment_value") != case_id or not row.get("sams_casedecisionon") or row.get("sams_casedecision") not in CONNECTOR_DECISION:
            continue
        name = connector_names.get(row.get("_sams_connectorid_assessment_value"), "Connector")
        events.append(event(f"{row['sams_connectorassessmentid']}:connector:{row.get('sams_casedecisionrevision') or row['sams_casedecisionon']}", case_id, "connector",
                            f"{name}: {CONNECTOR_DECISION[row['sams_casedecision']]}", row["sams_casedecisionon"], row.get("sams_casedecisionconditions"), "security", row["sams_connectorassessmentid"]))
    for row in deliveries:
        if row.get("_sams_usecaseid_value") != case_id or row.get("sams_deliverystate") != SENT or not row.get("sams_deliveredon") or row.get("sams_event") != "final-decision":
            continue
        events.append(event(f"{row['sams_notificationdeliveryid']}:email", case_id, "decision", "Decision email sent to the requester", row["sams_deliveredon"], None, "platform", row["sams_notificationdeliveryid"]))
    return events


class Migration:
    def __init__(self, client, apply=False, steps=STEPS):
        self.client = client
        self.apply = apply
        self.steps = set(steps)
        self.report = {"mode": "apply" if apply else "dry-run", "selectedSteps": sorted(self.steps), "startedUtc": datetime.now(timezone.utc).isoformat(), "steps": {}}

    def record(self, step, item):
        self.report["steps"].setdefault(step, []).append(item)

    def write(self, method, path, body, step):
        if self.apply and step in self.steps:
            return self.client.call(method, path, body)
        return None

    def load(self):
        c = self.client
        self.rates = c.call("GET", "sams_roiconfigurations?$select=sams_hourlycost,sams_agentlicensingcost,sams_workflowlicensingcost,sams_creditcostper1000,_transactioncurrencyid_value&$filter=sams_code eq 'default'")["value"]
        if len(self.rates) != 1:
            raise RuntimeError("Exactly one default ROI configuration is required.")
        self.rates = self.rates[0]
        self.cases = all_rows(c, "sams_usecases?$select=sams_usecaseid,sams_usecasenumber,sams_name,createdon,sams_submitteremail,sams_estimatedmonthlycredits,sams_creditband,sams_creditdrivers,sams_hourssavedpermonth,sams_recommendedtool,sams_finaltool,sams_connectorsummary,sams_forecastroipercent,sams_forecastannualbenefit,sams_forecastcashroipercent,sams_forecastcashannualbenefit,sams_forecastbenefitfocus,sams_forecasthourspermonth,sams_valuescore,sams_feasibilityscore,sams_valuequadrant,sams_assessmentinputsnapshot")
        self.estimates = {row["_sams_usecaseid_value"]: row for row in all_rows(c, "sams_financeestimates?$select=sams_financeestimateid,_sams_usecaseid_value,_ownerid_value,sams_cashsavedpermonth,sams_hoursoverride,sams_hourlycostoverride,sams_monthlylicensingcost,sams_consumptioncostoverride,sams_projectcostforecast,sams_othermonthlycost,sams_costtemplate,sams_benefitfocus,_transactioncurrencyid_value,sams_useplatformcredits,sams_creditsmonthlyoverride,sams_creditpriceper1000,sams_contingencypercent")}
        self.lines = {row["_sams_financeestimateid_value"] for row in all_rows(c, "sams_financecostlines?$select=_sams_financeestimateid_value")}
        self.assessments = all_rows(c, "sams_connectorassessments?$select=sams_connectorassessmentid,_sams_usecaseid_assessment_value,_sams_connectorid_assessment_value,sams_planprotocol,sams_appliedincluded,sams_casedecision,sams_casedecisionon,sams_casedecisionconditions,sams_casedecisionrevision")
        self.connectors = {row["sams_connectorid"]: row["sams_name"] for row in all_rows(c, "sams_connectors?$select=sams_connectorid,sams_name")}
        self.systems = all_rows(c, "sams_usecasesystems?$select=sams_name,_sams_usecaseid_value")
        self.reviews = all_rows(c, "sams_domainreviews?$select=sams_domainreviewid,_sams_usecaseid_value,sams_domain,sams_reviewedon,sams_applieddecision,sams_appliedstate")
        self.deliveries = all_rows(c, "sams_notificationdeliveries?$select=sams_notificationdeliveryid,_sams_usecaseid_value,sams_event,sams_deliverystate,sams_deliveredon")
        self.events = {row["sams_eventkey"] for row in all_rows(c, "sams_caseevents?$select=sams_eventkey")}

    def run(self):
        self.load()
        for case in self.cases:
            case_id = case["sams_usecaseid"]
            label = case.get("sams_usecasenumber") or case.get("sams_name")
            estimate = self.estimates.get(case_id)
            if estimate:
                action, changes, reason = classify_consumption(case, estimate, self.rates)
                if action != "none":
                    self.record("consumption", {"case": label, "action": action, "reason": reason, "changes": changes})
                    if changes:
                        self.write("PATCH", f"sams_financeestimates({estimate['sams_financeestimateid']})", changes, "consumption")
                        estimate.update(changes)
                if estimate["sams_financeestimateid"] not in self.lines:
                    for line in cost_lines(case, estimate):
                        self.record("costLines", {"case": label, "kind": "licensing" if line["kind"] == B else "implementation", "amount": line["unit"]})
                        self.write("POST", "sams_financecostlines", {
                            "sams_name": line["title"], "sams_kind": line["kind"], "sams_quantity": line["quantity"], "sams_unitcost": line["unit"], "sams_sortorder": line["order"],
                            "sams_authoritativecase": case_id, "sams_UseCaseId@odata.bind": f"/sams_usecases({case_id})",
                            "sams_FinanceEstimateId@odata.bind": f"/sams_financeestimates({estimate['sams_financeestimateid']})",
                            **({"ownerid@odata.bind": f"/teams({estimate['_ownerid_value']})"} if estimate.get("_ownerid_value") else {}),
                        }, "costlines")
                    if estimate.get("sams_contingencypercent") is None and estimate.get("sams_projectcostforecast") is not None:
                        self.write("PATCH", f"sams_financeestimates({estimate['sams_financeestimateid']})", {"sams_contingencypercent": 0}, "costlines")
            case_changes = {}
            summary = connector_summary(case_id, self.assessments, self.connectors, self.systems)
            if summary != case.get("sams_connectorsummary"):
                case_changes["sams_connectorsummary"] = summary
            roi = forecast_roi(case, estimate, self.rates) if estimate else None
            if roi != case.get("sams_forecastroipercent"):
                case_changes["sams_forecastroipercent"] = roi
            benefit = annual_benefit(case, estimate, self.rates)
            if benefit != case.get("sams_forecastannualbenefit"):
                case_changes["sams_forecastannualbenefit"] = benefit
            cash_roi = forecast_cash_roi(case, estimate, self.rates) if estimate else None
            if cash_roi != case.get("sams_forecastcashroipercent"):
                case_changes["sams_forecastcashroipercent"] = cash_roi
            cash_benefit = annual_cash_benefit(estimate, self.rates)
            if cash_benefit != case.get("sams_forecastcashannualbenefit"):
                case_changes["sams_forecastcashannualbenefit"] = cash_benefit
            focus = estimate.get("sams_benefitfocus") if estimate else None
            if focus != case.get("sams_forecastbenefitfocus"):
                case_changes["sams_forecastbenefitfocus"] = focus
            hours = usable_hours(case, estimate)
            if hours != case.get("sams_forecasthourspermonth"):
                case_changes["sams_forecasthourspermonth"] = hours
            quadrant = quadrant_for(case.get("sams_valuescore"), case.get("sams_feasibilityscore"))
            if quadrant != case.get("sams_valuequadrant"):
                case_changes["sams_valuequadrant"] = quadrant
            band = band_for(case.get("sams_estimatedmonthlycredits"))
            if band is not None and band != case.get("sams_creditband"):
                case_changes["sams_creditband"] = band
                self.record("bands", {"case": label, "credits": case.get("sams_estimatedmonthlycredits"), "from": case.get("sams_creditband"), "to": band})
            if case_changes:
                self.record("caseSummary", {"case": label, **{key.removeprefix("sams_"): value for key, value in case_changes.items()}})
                self.write("PATCH", f"sams_usecases({case_id})", case_changes, "summary")
            snapshot = snapshot_with_scores(case)
            if snapshot is not None:
                self.record("snapshot", {"case": label, "scores": [case.get("sams_valuescore"), case.get("sams_feasibilityscore")]})
                self.write("PATCH", f"sams_usecases({case_id})", {"sams_assessmentinputsnapshot": snapshot}, "snapshot")
            for item in case_events(case, self.reviews, self.assessments, self.connectors, self.deliveries):
                if item["key"] in self.events:
                    continue
                self.record("events", {"case": label, "kind": item["kind"], "title": item["title"], "occurred": item["occurred"]})
                self.write("POST", "sams_caseevents", {
                    "sams_name": item["title"][:100], "sams_eventkey": item["key"], "sams_kind": EVENT_KIND[item["kind"]], "sams_title": item["title"],
                    "sams_detail": item["detail"], "sams_occurredon": item["occurred"], "sams_sourceid": item["source"],
                    **({"sams_team": {v: k for k, v in TEAM.items()}[item["team"]]} if item["team"] else {}),
                    "sams_UseCaseId@odata.bind": f"/sams_usecases({case_id})",
                }, "events")
                self.events.add(item["key"])
        self.report["summary"] = {step: len(rows) for step, rows in self.report["steps"].items()}
        self.report["consumptionActions"] = {}
        for row in self.report["steps"].get("consumption", []):
            self.report["consumptionActions"][row["action"]] = self.report["consumptionActions"].get(row["action"], 0) + 1
        return self.report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--expected-org-id", required=True)
    parser.add_argument("--report", type=Path, required=True, help="Write to a private evidence folder, never into the repository.")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--steps", default=",".join(STEPS), help="Comma-separated subset of: " + ", ".join(STEPS) + ". Finance steps (consumption, costlines) ship with the Finance rework.")
    args = parser.parse_args()
    steps = [step.strip() for step in args.steps.split(",") if step.strip()]
    if not steps or any(step not in STEPS for step in steps):
        parser.error("Choose steps from: " + ", ".join(STEPS))
    if args.apply and args.report.exists():
        raise RuntimeError("A report already exists at that path. Inspect earlier writes before applying again.")
    client = Dataverse(args.environment, args.tenant, api_url=args.api_url)
    if UUID(client.call("GET", "WhoAmI")["OrganizationId"]) != UUID(args.expected_org_id):
        raise RuntimeError("Organization mismatch. Nothing was changed.")
    report = Migration(client, apply=args.apply, steps=steps).run()
    args.report.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps({"mode": report["mode"], "summary": report["summary"], "consumptionActions": report["consumptionActions"]}, indent=2))


if __name__ == "__main__":
    main()
