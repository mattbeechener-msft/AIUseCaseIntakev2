export type PortfolioDataset = 'all' | 'demo';
export const DEMO_COHORT = 'public-sector-portfolio-v1';
export const isDemo = (cohort: string | null | undefined) => cohort === DEMO_COHORT;
export const inDataset = (cohort: string | null | undefined, dataset: PortfolioDataset) => dataset === 'all' || isDemo(cohort);
