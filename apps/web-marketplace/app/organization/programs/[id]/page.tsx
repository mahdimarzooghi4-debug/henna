import { OrganizationDashboard } from "../../../../components/organization-dashboard";

export default async function OrganizationProgramDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <OrganizationDashboard programId={id} />;
}
