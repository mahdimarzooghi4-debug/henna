type Row = Record<string, unknown>;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function row(value: unknown): Row | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Row : null;
}
function id(value: unknown): value is string {
  return typeof value === "string" && ID.test(value) &&
    value !== "00000000-0000-0000-0000-000000000000";
}
function textValue(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}
function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER):
  value is number {
  return typeof value === "number" && Number.isSafeInteger(value) &&
    value >= min && value <= max;
}
function utc(value: unknown): value is string {
  return typeof value === "string" && value.length <= 50 &&
    Number.isFinite(Date.parse(value));
}

export type OrganizationSummaryItem = {
  id: string;
  name: string;
  cooperationType?: "SUPPORTIVE"|"COMMERCIAL"|null;
  employeeCount?: number;
  supportRecipientCount?: number;
  managerCount: number;
  beneficiaryCount: number;
  programCount: number;
};

export type OrganizationProgramItem = {
  id: string;
  organizationId: string;
  name: string;
  programKind?: "SUPPORTIVE"|"WELFARE";
  fundingOrigin?: "HANA"|"ORGANIZATION";
  allocationMode?: "HANA_MODEL"|"ORGANIZATION_DEFINED";
  fundedRial: number;
  unallocatedRial: number;
  expiresAtUtc: string;
  categoryCount: number;
};

export type OrganizationDashboardData = {
  organizations: OrganizationSummaryItem[];
  programs: OrganizationProgramItem[];
  unreadNotifications: number;
  openTickets: number;
};

export function parseOrganizationDashboard(
  raw: unknown,
): OrganizationDashboardData | null {
  const data = row(raw);
  if (!data || !Array.isArray(data.organizations) ||
      data.organizations.length > 100 ||
      !Array.isArray(data.programs) || data.programs.length > 1000 ||
      !integer(data.unreadNotifications) || !integer(data.openTickets))
    return null;

  const organizations: OrganizationSummaryItem[] = [];
  const allowed = new Set<string>();
  let totalBeneficiaryMemberships = 0;
  for (const value of data.organizations) {
    const item = row(value);
    if (!item || !id(item.id) || !textValue(item.name, 200) ||
        !integer(item.managerCount) || !integer(item.beneficiaryCount) ||
        !integer(item.programCount)) return null;
    if(item.cooperationType!=null&&item.cooperationType!=="SUPPORTIVE"&&item.cooperationType!=="COMMERCIAL")return null;
    if((item.employeeCount!==undefined||item.supportRecipientCount!==undefined)&&(!integer(item.employeeCount)||!integer(item.supportRecipientCount)||item.employeeCount+item.supportRecipientCount>item.beneficiaryCount))return null;
    const organizationId = item.id.toLowerCase();
    if (allowed.has(organizationId)) return null;
    allowed.add(organizationId);
    totalBeneficiaryMemberships += item.beneficiaryCount;
    if (!Number.isSafeInteger(totalBeneficiaryMemberships)) return null;
    organizations.push({
      id: organizationId,
      name: item.name.trim(),
      ...(item.cooperationType==="SUPPORTIVE"||item.cooperationType==="COMMERCIAL"?{cooperationType:item.cooperationType}:{}),
      ...(integer(item.employeeCount)&&integer(item.supportRecipientCount)?{employeeCount:item.employeeCount,supportRecipientCount:item.supportRecipientCount}:{}),
      managerCount: item.managerCount,
      beneficiaryCount: item.beneficiaryCount,
      programCount: item.programCount,
    });
  }
  if (organizations.length === 0) return null;

  const programs: OrganizationProgramItem[] = [];
  const programIds = new Set<string>();
  let totalFunded = 0, totalUnallocated = 0;
  for (const value of data.programs) {
    const item = row(value);
    if (!item || !id(item.id) || !id(item.organizationId) ||
        !allowed.has(item.organizationId.toLowerCase()) || !textValue(item.name, 120) ||
        !integer(item.fundedRial) || !integer(item.unallocatedRial) ||
        item.unallocatedRial > item.fundedRial ||
        !utc(item.expiresAtUtc) || !integer(item.categoryCount, 1, 100))
      return null;
    if(item.programKind!==undefined&&item.programKind!=="SUPPORTIVE"&&item.programKind!=="WELFARE")return null;
    if(item.fundingOrigin!=null&&item.fundingOrigin!=="HANA"&&item.fundingOrigin!=="ORGANIZATION")return null;
    if(item.allocationMode!=null&&item.allocationMode!=="HANA_MODEL"&&item.allocationMode!=="ORGANIZATION_DEFINED")return null;
    if(item.allocationMode==="ORGANIZATION_DEFINED"&&item.fundingOrigin!=="ORGANIZATION")return null;
    const programId = item.id.toLowerCase();
    if (programIds.has(programId)) return null;
    programIds.add(programId);
    totalFunded += item.fundedRial;
    totalUnallocated += item.unallocatedRial;
    if (!Number.isSafeInteger(totalFunded) || !Number.isSafeInteger(totalUnallocated))
      return null;
    programs.push({
      id: programId,
      organizationId: item.organizationId.toLowerCase(),
      name: item.name.trim(),
      ...(item.programKind==="SUPPORTIVE"||item.programKind==="WELFARE"?{programKind:item.programKind}:{}),
      ...(item.fundingOrigin==="HANA"||item.fundingOrigin==="ORGANIZATION"?{fundingOrigin:item.fundingOrigin}:{}),
      ...(item.allocationMode==="HANA_MODEL"||item.allocationMode==="ORGANIZATION_DEFINED"?{allocationMode:item.allocationMode}:{}),
      fundedRial: item.fundedRial,
      unallocatedRial: item.unallocatedRial,
      expiresAtUtc: item.expiresAtUtc,
      categoryCount: item.categoryCount,
    });
  }

  for (const organization of organizations) {
    if (organization.programCount !==
        programs.filter(p => p.organizationId === organization.id).length)
      return null;
  }

  return {
    organizations,
    programs,
    unreadNotifications: data.unreadNotifications,
    openTickets: data.openTickets,
  };
}

export function organizationRial(value: number) {
  return new Intl.NumberFormat("fa-IR").format(value) + " ریال";
}

export function organizationDate(value: string) {
  return new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium" })
    .format(new Date(value));
}

/** Select from the same parsed, server-scoped snapshot; never query an
 * additional program just because its ID appeared in a URL. */
export function selectOrganizationProgram(data: OrganizationDashboardData, requestedId: string) {
  if (!id(requestedId)) return null;
  const program = data.programs.find(item => item.id === requestedId.toLowerCase());
  if (!program) return null;
  const organization = data.organizations.find(item => item.id === program.organizationId);
  return organization ? { program, organization } : null;
}

export type ProgramExpiry = "not-expired" | "expired";

export function organizationProgramExpiry(program: OrganizationProgramItem, atMs: number): ProgramExpiry {
  return Date.parse(program.expiresAtUtc) <= atMs ? "expired" : "not-expired";
}

export function organizationProgramExpiryLabel(expiry: ProgramExpiry) {
  return expiry === "expired" ? "منقضی" : "هنوز منقضی نشده";
}

export function filterOrganizationPrograms(
  data: OrganizationDashboardData,
  filters: { organizationId: string; expiry: "all" | ProgramExpiry; query: string },
  atMs: number,
) {
  const clean = (value: string) => value.normalize("NFKC").replace(/ي/g, "ی")
    .replace(/ك/g, "ک").trim().toLocaleLowerCase("fa-IR");
  const search = clean(filters.query).slice(0, 120);
  return data.programs.filter(program =>
    (filters.organizationId === "all" || program.organizationId === filters.organizationId) &&
    (filters.expiry === "all" || organizationProgramExpiry(program, atMs) === filters.expiry) &&
    (!search || clean(program.name).includes(search)));
}

/** A snapshot summary, not an eligibility, usage, financial or person-level report. */
export function organizationReportSummary(
  data: OrganizationDashboardData,
  organizationId: string,
  atMs: number,
) {
  const org = data.organizations.find(item => item.id === organizationId);
  if (!org) return null;
  const plans = data.programs.filter(program => program.organizationId === organizationId);
  const expiredPlanCount = plans.filter(program => organizationProgramExpiry(program, atMs) === "expired").length;
  return {
    organizationName: org.name,
    managerMembershipCount: org.managerCount,
    beneficiaryMembershipCount: org.beneficiaryCount,
    recordedPlanCount: plans.length,
    expiredPlanCount,
    unexpiredPlanCount: plans.length - expiredPlanCount,
  };
}
