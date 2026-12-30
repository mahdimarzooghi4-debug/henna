type OrganizationReturnTo = "/organization" | "/organization/onboarding" | "/organization/programs" |
  "/organization/programs/requests" | "/organization/status" | "/organization/roster" | "/organization/usage" | "/organization/reports" |
  "/organization/finance" | "/organization/support" | "/organization/account" | "/organization/notifications" |
  `/organization/programs/${string}`;

export type AuthReturnTo = "/seller/register" | "/seller" | "/cart" | "/checkout" |
  "/orders" | "/admin/dashboard" | "/admin/workforce" | "/account" | "/account/addresses" | "/buyer/profile" | "/wallet" | `/orders/${string}` | OrganizationReturnTo;

const orderPath = /^\/orders\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const organizationProgramPath = /^\/organization\/programs\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function safeAuthReturnTo(value: unknown): AuthReturnTo | null {
  switch (value) {
    case "/seller/register": case "/seller": case "/cart": case "/checkout":
    case "/orders": case "/admin/dashboard": case "/admin/workforce": case "/account": case "/account/addresses": case "/buyer/profile": case "/wallet":
    case "/organization": case "/organization/onboarding": case "/organization/programs": case "/organization/programs/requests": case "/organization/status":
    case "/organization/usage": case "/organization/reports": case "/organization/roster":
    case "/organization/finance": case "/organization/support": case "/organization/account": case "/organization/notifications":
      return value;
    default:
      return typeof value === "string" &&
        (orderPath.test(value) || organizationProgramPath.test(value))
        ? value as AuthReturnTo : null;
  }
}
