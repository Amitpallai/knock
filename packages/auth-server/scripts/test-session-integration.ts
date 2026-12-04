import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { prisma } from "database";
import {
  createSession,
  validateSession,
  revokeSession,
} from "../src/index";
import {
  generateSessionToken,
  hashSessionToken,
} from "@knock/auth-core";

async function main() {
  const suffix = randomUUID().replaceAll("-", "");

  let workspaceId: string | undefined;
  let applicationId: string | undefined;
  const environmentIds: string[] = [];

  try {
    console.log("1. Creating isolated test workspace...");

    const workspace = await prisma.workspace.create({
      data: {
        name: `Knock Session Test ${suffix}`,
        slug: `session-test-${suffix}`,
      },
    });

    workspaceId = workspace.id;

    console.log("PASS: Test workspace created.");

    console.log("2. Creating test application...");

    const application = await prisma.application.create({
      data: {
        workspaceId: workspace.id,
        name: `Session Test App ${suffix}`,
        slug: `session-test-app-${suffix}`,
      },
    });

    applicationId = application.id;

    console.log("PASS: Test application created.");

    console.log("3. Creating two isolated environments...");

    const development = await prisma.environment.create({
      data: {
        applicationId: application.id,
        name: `development-${suffix}`,
        type: "DEVELOPMENT",
      },
    });

    const staging = await prisma.environment.create({
      data: {
        applicationId: application.id,
        name: `staging-${suffix}`,
        type: "STAGING",
      },
    });

    environmentIds.push(development.id, staging.id);

    console.log("PASS: Development and staging environments created.");

    console.log("4. Creating a test user...");

    const user = await prisma.authUser.create({
      data: {
        environmentId: development.id,
        email: `session-${suffix}@example.test`,
        normalizedEmail: `session-${suffix}@example.test`,
      },
    });

    console.log("PASS: Test user created.");

    console.log("5. Creating a database-backed session...");

    const created = await createSession({
      environmentId: development.id,
      userId: user.id,
      userAgent: "Knock Integration Test",
    });

    const stored = await prisma.authSession.findUniqueOrThrow({
      where: {
        id: created.session.id,
      },
    });

    assert.equal(stored.tokenHash, hashSessionToken(created.token));
    assert.notEqual(stored.tokenHash, created.token);
    assert.equal(stored.environmentId, development.id);
    assert.equal(stored.userId, user.id);

    console.log("PASS: Session created; only token hash stored.");

    console.log("6. Validating session in its correct environment...");

    const validSession = await validateSession(
      created.token,
      development.id,
    );

    assert.ok(validSession);
    assert.equal(validSession.userId, user.id);

    console.log("PASS: Valid session accepted.");

    console.log("7. Testing cross-environment isolation...");

    const crossEnvironmentSession = await validateSession(
      created.token,
      staging.id,
    );

    assert.equal(crossEnvironmentSession, null);

    await assert.rejects(
      () =>
        createSession({
          environmentId: staging.id,
          userId: user.id,
        }),
      /User not found in this environment/,
    );

    console.log("PASS: Cross-environment access rejected.");

    console.log("8. Testing session expiration...");

    const expiredToken = generateSessionToken();

    await prisma.authSession.create({
      data: {
        environmentId: development.id,
        userId: user.id,
        tokenHash: expiredToken.tokenHash,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const expiredSession = await validateSession(
      expiredToken.token,
      development.id,
    );

    assert.equal(expiredSession, null);

    console.log("PASS: Expired session rejected.");

    console.log("9. Testing session revocation...");

    const revoked = await revokeSession(
      created.token,
      development.id,
    );

    assert.equal(revoked, true);

    const afterRevocation = await validateSession(
      created.token,
      development.id,
    );

    assert.equal(afterRevocation, null);

    console.log("PASS: Revoked session rejected.");

    console.log("10. Testing repeated revocation...");

    const secondRevocation = await revokeSession(
      created.token,
      development.id,
    );

    assert.equal(secondRevocation, false);

    console.log("PASS: Repeated revocation handled safely.");

    console.log("\nAll session integration tests passed!");
  } finally {
    console.log("\nCleaning up test records...");

    if (environmentIds.length > 0) {
      await prisma.authSession.deleteMany({
        where: {
          environmentId: {
            in: environmentIds,
          },
        },
      });

      await prisma.authUser.deleteMany({
        where: {
          environmentId: {
            in: environmentIds,
          },
        },
      });

      await prisma.environment.deleteMany({
        where: {
          id: {
            in: environmentIds,
          },
        },
      });
    }

    if (applicationId) {
      await prisma.application.deleteMany({
        where: {
          id: applicationId,
        },
      });
    }

    if (workspaceId) {
      await prisma.workspace.deleteMany({
        where: {
          id: workspaceId,
        },
      });
    }

    console.log("Test records cleaned up.");

    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("\nSession integration tests failed:", error);
  process.exitCode = 1;
});