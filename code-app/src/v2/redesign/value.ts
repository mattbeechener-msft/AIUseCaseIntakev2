// Value captured at intake, shown to every reviewer: redeployable hours and their economic benefit.
// The coordinator stores the annual benefit (hours × 12 × standard hourly cost + any cash benefit) on the case, so
// teams without access to Finance rates still see it. ROI waits for Finance's cost figures.

export const DEFAULT_CURRENCY = 'USD';

export interface IntakeValue {
  hoursMonth: number | null;
  hoursYear: number | null;
  benefitMonth: number | null;
  benefitYear: number | null;
}

export function intakeValue(record: { hoursSavedPerMonth: number | null; forecastHoursPerMonth?: number | null; forecastAnnualBenefit: number | null }): IntakeValue {
  const hours = caseHours(record);
  const benefit = record.forecastAnnualBenefit;
  return {
    hoursMonth: hours,
    hoursYear: hours === null ? null : hours * 12,
    benefitMonth: benefit === null ? null : Math.round(benefit / 12),
    benefitYear: benefit,
  };
}

/** Usable hours the business case uses: Finance's adjusted figure (kept on the case by the coordinator), else Solutioning's. */
export function caseHours(record: { hoursSavedPerMonth: number | null; forecastHoursPerMonth?: number | null }): number | null {
  return record.forecastHoursPerMonth ?? record.hoursSavedPerMonth;
}
