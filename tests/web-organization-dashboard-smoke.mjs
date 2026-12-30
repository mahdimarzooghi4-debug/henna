import assert from "node:assert/strict";
import test from "node:test";
import {
  filterOrganizationPrograms,
  organizationProgramExpiry,
  organizationReportSummary,
  organizationUsageTotals,
  parseOrganizationDashboard,
  organizationRial,
  selectOrganizationProgram,
} from "../apps/web-marketplace/lib/organization-portal.ts";

const ORG = "60000000-0000-4000-8000-000000000031";
const PROGRAM = "60000000-0000-4000-8000-000000000032";

test("organization dashboard accepts only scoped bounded server data", () => {
  const parsed = parseOrganizationDashboard({
    organizations: [{
      id: ORG,
      name: "سازمان CI",
      managerCount: 2,
      beneficiaryCount: 14,
      programCount: 1,
    }],
    programs: [{
      id: PROGRAM,
      organizationId: ORG,
      name: "طرح CI",
      fundedRial: 10000,
      unallocatedRial: 2500,
      expiresAtUtc: "2026-11-05T00:00:00Z",
      categoryCount: 2,
    }],
    unreadNotifications: 3,
    openTickets: 1,
  });
  assert.ok(parsed);
  assert.equal(parsed.organizations[0].beneficiaryCount, 14);
  assert.equal(parsed.programs[0].unallocatedRial, 2500);
  assert.equal(organizationRial(2500), "۲۵۰ تومان");
  assert.equal(organizationRial(2501), "۲٬۵۰۱ ریال");
});

test("organization dashboard rejects cross-org and malformed values", () => {
  const base = {
    organizations: [{
      id: ORG, name: "سازمان CI",
      managerCount: 1, beneficiaryCount: 0, programCount: 1,
    }],
    programs: [{
      id: PROGRAM, organizationId: ORG, name: "طرح CI",
      fundedRial: 10000, unallocatedRial: 5000,
      expiresAtUtc: "2026-11-05T00:00:00Z", categoryCount: 1,
    }],
    unreadNotifications: 0, openTickets: 0,
  };
  assert.equal(parseOrganizationDashboard({
    ...base,
    programs: [{...base.programs[0],
      organizationId: "60000000-0000-4000-8000-000000000099"}],
  }), null);
  assert.equal(parseOrganizationDashboard({
    ...base,
    programs: [{...base.programs[0], unallocatedRial: 10001}],
  }), null);
  assert.equal(parseOrganizationDashboard({
    ...base,
    organizations: [{...base.organizations[0], programCount: 2}],
  }), null);
  assert.equal(parseOrganizationDashboard({
    ...base,
    organizations: [],
  }), null);
});


test("organization dashboard normalizes identity, rejects duplicates and unsafe totals", () => {
  const org = "aaaaaaaa-0000-4000-8000-000000000031";
  const program = "bbbbbbbb-0000-4000-8000-000000000032";
  const otherOrg = "cccccccc-0000-4000-8000-000000000031";
  const otherProgram = "dddddddd-0000-4000-8000-000000000032";
  const organization = { id: org, name: "CI", managerCount: 1, beneficiaryCount: 1, programCount: 1 };
  const entry = { id: program, organizationId: org.toUpperCase(), name: "CI program",
    fundedRial: 10, unallocatedRial: 5, expiresAtUtc: "2026-11-05T00:00:00Z", categoryCount: 1 };
  const base = { organizations: [organization], programs: [entry], unreadNotifications: 0, openTickets: 0 };
  assert.equal(parseOrganizationDashboard(base)?.programs[0].organizationId, org);
  assert.equal(parseOrganizationDashboard({ ...base,
    organizations: [organization, { ...organization, id: org.toUpperCase() }] }), null);
  assert.equal(parseOrganizationDashboard({ ...base,
    organizations: [{ ...organization, programCount: 2 }],
    programs: [entry, { ...entry, id: program.toUpperCase() }] }), null);
  const two = { ...base, organizations: [organization, { ...organization, id: otherOrg }],
    programs: [entry, { ...entry, id: otherProgram, organizationId: otherOrg }] };
  assert.equal(parseOrganizationDashboard(two)?.programs.length, 2);
  assert.equal(parseOrganizationDashboard({ ...two, programs: [
    { ...entry, fundedRial: Number.MAX_SAFE_INTEGER }, two.programs[1] ] }), null);
  assert.equal(parseOrganizationDashboard({ ...two, organizations: [
    { ...organization, beneficiaryCount: Number.MAX_SAFE_INTEGER }, two.organizations[1] ] }), null);
});

test("organization detail selects only the exact program in the authorized snapshot", () => {
  const other = "60000000-0000-4000-8000-000000000033";
  const first = { id: PROGRAM, organizationId: ORG, name: "طرح اول",
    fundedRial: 70, unallocatedRial: 30, expiresAtUtc: "2026-11-05T00:00:00Z", categoryCount: 1 };
  const second = { ...first, id: other, name: "طرح دوم", fundedRial: 100 };
  const data = parseOrganizationDashboard({
    organizations: [{ id: ORG, name: "سازمان CI", managerCount: 1, beneficiaryCount: 0, programCount: 2 }],
    programs: [first, second], unreadNotifications: 0, openTickets: 0,
  });
  assert.ok(data);
  assert.deepEqual(selectOrganizationProgram(data, other)?.program, second);
  assert.equal(selectOrganizationProgram(data, PROGRAM)?.organization.id, ORG);
  for (const id of ["bad", "60000000-0000-4000-8000-000000000099"]) {
    assert.equal(selectOrganizationProgram(data, id), null);
  }
  assert.equal(selectOrganizationProgram({ ...data, organizations: [] }, PROGRAM), null);
});

test("program directory filters only the authorized snapshot, with an inclusive expiry boundary", () => {
  const expiry = "2026-11-05T00:00:00Z";
  const otherOrg = "60000000-0000-4000-8000-000000000033";
  const data = parseOrganizationDashboard({
    organizations: [
      {id: ORG, name:"سازمان اول", managerCount:1, beneficiaryCount:1, programCount:1},
      {id: otherOrg, name:"سازمان دوم", managerCount:1, beneficiaryCount:0, programCount:1},
    ],
    programs: [
      {id: PROGRAM, organizationId:ORG, name:"طرح یک", fundedRial:11, unallocatedRial:0, expiresAtUtc:expiry, categoryCount:1},
      {id:"60000000-0000-4000-8000-000000000034", organizationId:otherOrg, name:"طرح دو", fundedRial:11, unallocatedRial:0, expiresAtUtc:"2027-01-01T00:00:00Z", categoryCount:1},
    ],
    unreadNotifications:0, openTickets:0,
  });
  assert.ok(data);
  const atMs = Date.parse(expiry);
  assert.equal(organizationProgramExpiry(data.programs[0], atMs - 1), "not-expired");
  assert.equal(organizationProgramExpiry(data.programs[0], atMs), "expired");
  const filters = {organizationId:"all", expiry:"all", query:""};
  assert.deepEqual(filterOrganizationPrograms(data, {...filters, expiry:"expired"}, atMs), [data.programs[0]]);
  assert.deepEqual(filterOrganizationPrograms(data, {...filters, organizationId:otherOrg, expiry:"expired"}, atMs), []);
  assert.deepEqual(filterOrganizationPrograms(data, {...filters, organizationId:ORG, query:"  يك "}, atMs), [data.programs[0]]);
  assert.deepEqual(filterOrganizationPrograms(data, {...filters, organizationId:PROGRAM}, atMs), []);
});

test("report summaries expose counts only and reject a foreign organization selector", () => {
  const expiry = "2026-11-05T00:00:00Z";
  const data = parseOrganizationDashboard({
    organizations:[{id:ORG,name:"سازمان یک",managerCount:1,beneficiaryCount:2,programCount:1}],
    programs:[{id:PROGRAM,organizationId:ORG,name:"طرح یک",fundedRial:11,unallocatedRial:3,expiresAtUtc:expiry,categoryCount:1}],
    unreadNotifications:0,openTickets:0,
  });
  assert.ok(data);
  assert.equal(organizationReportSummary(data, PROGRAM, Date.parse(expiry)), null);
  const summary=organizationReportSummary(data, ORG, Date.parse(expiry));
  assert.deepEqual(summary, {
    organizationName:"سازمان یک",managerMembershipCount:1,beneficiaryMembershipCount:2,recordedPlanCount:1,
    expiredPlanCount:1,unexpiredPlanCount:0,
  });
  assert.equal(organizationReportSummary(data, ORG, Date.parse(expiry)-1)?.expiredPlanCount,0);
});

test("usage report checks exact arithmetic and never equates unavailable with zero",()=>{
 const data={organizations:[{id:ORG,name:"سازمان",managerCount:1,beneficiaryCount:1,programCount:1}],programs:[{id:PROGRAM,organizationId:ORG,name:"طرح",fundedRial:10000,unallocatedRial:6000,expiresAtUtc:"2099-01-01T00:00:00Z",categoryCount:1,usage:{allocatedRial:4000,availableRial:3500,consumedRial:500,chargedRial:600,refundedRial:100,grantCount:1,orderCount:1}}],unreadNotifications:0,openTickets:0};
 const parsed=parseOrganizationDashboard(data);assert.ok(parsed);assert.equal(organizationUsageTotals(parsed,ORG).consumedRial,500);
 assert.equal(organizationUsageTotals(parsed,"foreign"),null);
 assert.equal(parseOrganizationDashboard({...data,programs:[{...data.programs[0],usage:{...data.programs[0].usage,availableRial:0}}]}),null);
 const unavailable=parseOrganizationDashboard({...data,programs:[{...data.programs[0],usage:null}]});assert.ok(unavailable);assert.equal(organizationUsageTotals(unavailable,ORG),null);
});
