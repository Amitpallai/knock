import { getPlatformDashboardData } from "@knock/auth-server";
import { requirePlatformUser } from "@/lib/platform-auth";
import CustomerUserDetail from "../customer-user-detail";

export const dynamic = "force-dynamic";

export default async function CustomerUserDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ environmentId?: string }>;
}) {
  const [user, routeParams, query] = await Promise.all([
    requirePlatformUser(),
    params,
    searchParams,
  ]);
  const environmentId = query.environmentId ?? "";
  const dashboard = await getPlatformDashboardData(user.id);
  const environment = dashboard.workspaces
    .flatMap((workspace) =>
      workspace.applications.flatMap((application) =>
        application.environments.map((item) => ({
          id: item.id,
          role: workspace.role,
        })),
      ),
    )
    .find((item) => item.id === environmentId);

  return (
    <CustomerUserDetail
      userId={routeParams.userId}
      environmentId={environmentId}
      role={environment?.role ?? null}
    />
  );
}
