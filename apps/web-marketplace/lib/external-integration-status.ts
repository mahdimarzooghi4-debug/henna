type Row = Record<string, unknown>;

export type ExternalIntegrationStatus = {
  sms: { configured: boolean; requiredForPublicSignIn: true };
  sellerIdentity: {
    configured: boolean;
    requiredForNaturalSellerVerification: true;
  };
  payment: { configured: boolean; requiredForExternalPayment: true };
  ibanOwnership: {
    configured: boolean;
    requiredForWithdrawalOwnership: true;
  };
  logistics: { configured: boolean; requiredForDelivery: true };
  allExternalReady: boolean;
  kalabarg?:{configured:boolean};bnpl?:{configured:boolean};customerSms?:{configured:boolean};bankSettlement?:{configured:boolean};
};

function row(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Row : null;
}
function readiness(
  value: unknown,
  requiredKey: string,
): { configured: boolean; [key: string]: boolean } | null {
  const x = row(value);
  if (!x || typeof x.configured !== "boolean" || x[requiredKey] !== true)
    return null;
  return { configured: x.configured, [requiredKey]: true };
}

export function parseExternalIntegrationStatus(
  value: unknown,
): ExternalIntegrationStatus | null {
  const x = row(value);
  if (!x || typeof x.allExternalReady !== "boolean") return null;
  const sms = readiness(x.sms, "requiredForPublicSignIn");
  const sellerIdentity = readiness(
    x.sellerIdentity, "requiredForNaturalSellerVerification");
  const payment = readiness(x.payment, "requiredForExternalPayment");
  const ibanOwnership = readiness(
    x.ibanOwnership, "requiredForWithdrawalOwnership");
  const logistics = readiness(x.logistics, "requiredForDelivery");
  if (!sms || !sellerIdentity || !payment || !ibanOwnership || !logistics)
    return null;
  const expected = sms.configured && sellerIdentity.configured &&
    payment.configured && ibanOwnership.configured && logistics.configured;
  const additions:Partial<Pick<ExternalIntegrationStatus,"kalabarg"|"bnpl"|"customerSms"|"bankSettlement">>={};
  for(const key of ["kalabarg","bnpl","customerSms","bankSettlement"] as const){if(x[key]!==undefined){const v=row(x[key]);if(!v||typeof v.configured!=="boolean")return null;additions[key]={configured:v.configured};}}
  if(x.allExternalReady!==(expected&&Object.values(additions).every(v=>v.configured)))return null;
  return {
    ...additions,sms: sms as ExternalIntegrationStatus["sms"],
    sellerIdentity:
      sellerIdentity as ExternalIntegrationStatus["sellerIdentity"],
    payment: payment as ExternalIntegrationStatus["payment"],
    ibanOwnership:
      ibanOwnership as ExternalIntegrationStatus["ibanOwnership"],
    logistics: logistics as ExternalIntegrationStatus["logistics"],
    allExternalReady: x.allExternalReady,
  };
}
