import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getApplicationDetails,
  GetApplicationError,
} from "@knock/auth-server";
import { requirePlatformUser } from "@/lib/platform-auth";
import ApplicationSetupGuide from "./setup-guide";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ applicationId: string }>;
};

export default async function ApplicationGetStartedPage({ params }: Props) {
  const user = await requirePlatformUser();
  const { applicationId } = await params;

  let application;

  try {
    application = await getApplicationDetails({
      userId: user.id,
      applicationId,
    });
  } catch (error) {
    if (error instanceof GetApplicationError && error.code === "NOT_FOUND") {
      notFound();
    }

    throw error;
  }

  const development = application.environments.find(
    (environment) => environment.type === "DEVELOPMENT",
  );

  if (!development) {
    throw new Error("The application does not have a Development environment.");
  }

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6 lg:px-10">
      <div className="mx-auto max-w-5xl">
        <Link
          href={`/dashboard/applications/${encodeURIComponent(application.id)}`}
          className="text-sm text-violet-600 hover:text-violet-500"
        >
          Back to {application.name}
        </Link>
        <div className="mt-5">
          <p className="text-sm font-medium text-violet-600">Application setup</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">
            Add Knock authentication to your app
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Install the Knock SDK and connect it to the Development
            environment for <span className="font-medium">{application.name}</span>.
          </p>
        </div>
        <ApplicationSetupGuide
          appName={application.name}
          environmentId={development.id}
          initialFramework={application.framework}
          initialBaseUrl={process.env.NEXT_PUBLIC_APP_URL ?? ""}
        />
      </div>
    </main>
  );
}
