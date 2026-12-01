export interface DomainAccess {
  userId: string;
  platformRead: boolean;
  /** Portfolio dashboards (Insights > Portfolio). Same records as All use cases; no platform-only columns. */
  portfolioRead: boolean;
  platformEdit: boolean;
  financeRead: boolean;
  financeEdit: boolean;
  financeSettings: boolean;
  securityRead: boolean;
  securityEdit: boolean;
  registryEdit: boolean;
  registryPropose: boolean;
  productAdmin: boolean;
}

export function accessFromPrivileges(userId: string, privilegeNames: string[]): DomainAccess {
  const names = new Set(privilegeNames.map(name => name.toLowerCase()));
  const has = (action: string, table: string) => names.has(`prv${action}${table}`.toLowerCase());
  const platformRead = has('Write', 'sams_usecase') || has('Write', 'sams_productconfiguration');
  return {
    userId,
    platformRead,
    // Every Use Case Studio review role (including Executive Reader) reads product configuration; submitters do not.
    portfolioRead: platformRead || (has('Read', 'sams_usecase') && has('Read', 'sams_productconfiguration')),
    platformEdit: has('Write', 'sams_usecase'),
    financeRead: has('Read', 'sams_financeestimate'),
    financeEdit: has('Write', 'sams_financeestimate'),
    financeSettings: has('Write', 'sams_roiconfiguration'),
    securityRead: has('Read', 'sams_securityreview'),
    securityEdit: has('Create', 'sams_securitydecisionrequest'),
    registryEdit: has('Write', 'sams_connector'),
    registryPropose: has('Create', 'sams_connector'),
    productAdmin: has('Write', 'sams_productconfiguration'),
  };
}
