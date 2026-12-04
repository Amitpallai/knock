import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import CreateApplicationForm from "../components/create-application-form";

export const dynamic = "force-dynamic";

export default async function NewApplicationPage() {
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);

  const workspaces = data.workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
  }));

  return <CreateApplicationForm workspaces={workspaces} />;
}