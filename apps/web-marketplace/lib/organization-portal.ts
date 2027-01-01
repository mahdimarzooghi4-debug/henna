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
  cooperationType?: "SUPPORTIVE"|"COMMERCIAL"|"BOTH"|null;
  employeeCount?: number;
  supportRecipientCount?: number;
  enrollmentPendingCount?:number; enrollmentLinkedCount?:number; enrollmentRevokedCount?:number;
  managerCount: number;
  beneficiaryCount: number;
  programCount: number;
};

export type OrganizationUsageMonth={year:number;month:number;fundedRial:number;allocatedRial:number;chargedRial:number;refundedRial:number};
export type OrganizationProgramUsage = { allocatedRial:number; availableRial:number; consumedRial:number; chargedRial:number; refundedRial:number; grantCount:number; orderCount:number; months?:OrganizationUsageMonth[] };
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
  usage?: OrganizationProgramUsage|null;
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
    if(item.cooperationType!=null&&item.cooperationType!=="SUPPORTIVE"&&item.cooperationType!=="COMMERCIAL"&&item.cooperationType!=="BOTH")return null;
    if((item.employeeCount!==undefined||item.supportRecipientCount!==undefined)&&(!integer(item.employeeCount)||!integer(item.supportRecipientCount)||item.employeeCount+item.supportRecipientCount>item.beneficiaryCount))return null;
    if([item.enrollmentPendingCount,item.enrollmentLinkedCount,item.enrollmentRevokedCount].some(v=>v!==undefined)&&![item.enrollmentPendingCount,item.enrollmentLinkedCount,item.enrollmentRevokedCount].every(v=>integer(v)))return null;
    const organizationId = item.id.toLowerCase();
    if (allowed.has(organizationId)) return null;
    allowed.add(organizationId);
    totalBeneficiaryMemberships += item.beneficiaryCount;
    if (!Number.isSafeInteger(totalBeneficiaryMemberships)) return null;
    organizations.push({
      id: organizationId,
      name: item.name.trim(),
      ...(item.cooperationType==="SUPPORTIVE"||item.cooperationType==="COMMERCIAL"||item.cooperationType==="BOTH"?{cooperationType:item.cooperationType}:{}),
      ...(integer(item.employeeCount)&&integer(item.supportRecipientCount)?{employeeCount:item.employeeCount,supportRecipientCount:item.supportRecipientCount}:{}),
      ...(integer(item.enrollmentPendingCount)&&integer(item.enrollmentLinkedCount)&&integer(item.enrollmentRevokedCount)?{enrollmentPendingCount:item.enrollmentPendingCount,enrollmentLinkedCount:item.enrollmentLinkedCount,enrollmentRevokedCount:item.enrollmentRevokedCount}:{}),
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
    let usage:OrganizationProgramUsage|null|undefined;
    if(item.usage===null)usage=null;
    else if(item.usage!==undefined){
      const u=row(item.usage);
      if(!u||!integer(u.allocatedRial)||!integer(u.availableRial)||!integer(u.consumedRial)||!integer(u.chargedRial)||!integer(u.refundedRial)||!integer(u.grantCount)||!integer(u.orderCount)||
         u.allocatedRial!==item.fundedRial-item.unallocatedRial||u.availableRial!==u.allocatedRial-u.consumedRial||
         u.consumedRial!==u.chargedRial-u.refundedRial||u.refundedRial>u.chargedRial||
         (u.grantCount===0&&u.allocatedRial!==0)||(u.orderCount===0&&u.chargedRial!==0))return null;
      usage={allocatedRial:u.allocatedRial,availableRial:u.availableRial,consumedRial:u.consumedRial,chargedRial:u.chargedRial,refundedRial:u.refundedRial,grantCount:u.grantCount,orderCount:u.orderCount};
      if(u.months!==undefined){if(!Array.isArray(u.months)||u.months.length>2400)return null;const months:OrganizationUsageMonth[]=[],seen=new Set<string>();let funded=0,allocated=0,charged=0,refunded=0;for(const raw of u.months){const m=row(raw);if(!m||!integer(m.year,1300,1500)||!integer(m.month,1,12)||!integer(m.fundedRial)||!integer(m.allocatedRial)||!integer(m.chargedRial)||!integer(m.refundedRial)||seen.has(m.year+"-"+m.month))return null;seen.add(m.year+"-"+m.month);funded+=m.fundedRial;allocated+=m.allocatedRial;charged+=m.chargedRial;refunded+=m.refundedRial;if(![funded,allocated,charged,refunded].every(Number.isSafeInteger))return null;months.push({year:m.year,month:m.month,fundedRial:m.fundedRial,allocatedRial:m.allocatedRial,chargedRial:m.chargedRial,refundedRial:m.refundedRial});}if(funded!==item.fundedRial||allocated!==u.allocatedRial||charged!==u.chargedRial||refunded!==u.refundedRial)return null;usage.months=months;}
    }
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
      ...(usage!==undefined?{usage}:{}),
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
  return new Intl.NumberFormat("fa-IR-u-nu-arabext").format(value%10===0?value/10:value) + (value%10===0?" تومان":" ریال");
}

export function organizationDate(value: string) {
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-arabext", { dateStyle: "medium", calendar:"persian",numberingSystem:"arabext",timeZone:"Asia/Tehran" })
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

/** Complete scoped snapshot only. Null is not a zero balance. */
export function organizationUsageTotals(data:OrganizationDashboardData,organizationId:string){
 const plans=data.programs.filter(p=>p.organizationId===organizationId);
 if(!data.organizations.some(o=>o.id===organizationId)||plans.some(p=>!p.usage))return null;
 const sum:OrganizationProgramUsage={allocatedRial:0,availableRial:0,consumedRial:0,chargedRial:0,refundedRial:0,grantCount:0,orderCount:0};
 for(const plan of plans)for(const key of ["allocatedRial","availableRial","consumedRial","chargedRial","refundedRial","grantCount","orderCount"] as const){
  sum[key]+=plan.usage![key];if(!Number.isSafeInteger(sum[key]))return null;
 }
 return sum;
}

export function organizationMonthlyTrend(data:OrganizationDashboardData,organizationId:string):OrganizationUsageMonth[]|null{
 if(!data.organizations.some(x=>x.id===organizationId))return null;const programs=data.programs.filter(p=>p.organizationId===organizationId);if(programs.some(p=>!p.usage?.months))return null;
 const grouped=new Map<string,OrganizationUsageMonth>();for(const p of programs)for(const m of p.usage!.months!){const key=m.year+"-"+m.month,prior=grouped.get(key)??{year:m.year,month:m.month,fundedRial:0,allocatedRial:0,chargedRial:0,refundedRial:0};for(const field of ["fundedRial","allocatedRial","chargedRial","refundedRial"] as const){prior[field]+=m[field];if(!Number.isSafeInteger(prior[field]))return null;}grouped.set(key,prior);}
 return [...grouped.values()].sort((a,b)=>a.year-b.year||a.month-b.month);
}
