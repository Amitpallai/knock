import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { prisma } from "database";
import {
  registerUser,
  signIn,
  validateSession,
} from "../src/index";

async function expectFailure(
  operation: () => Promise<unknown>,
  expectedMessage: string,
) {
  await assert.rejects(operation, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, expectedMessage);
    return true;
  });
}

async function main() {
  const suffix = randomUUID().replaceAll("-", "");
  const email = `auth-test-${suffix}@example.test`;
  const password = "Knock-Test-Password-2026!";

  let workspaceId: string | undefined;
  let applicationId: string | undefined;
  const environmentIds: string[] = [];

  try {
    console.log("1. Creating isolated test fixtures...");

    const workspace = await prisma.workspace.create({
      data: {
        name: `Auth Test ${suffix}`,
        slug: `auth-test-${suffix}`,
      },
    });

    workspaceId = workspace.id;

    const application = await prisma.application.create({
      data: {
        workspaceId,
        name: `Auth Test App ${suffix}`,
        slug: `auth-test-app-${suffix}`,
      },
    });

    applicationId = application.id;

    const development = await prisma.environment.create({
      data: {
        applicationId,
        name: `development-${suffix}`,
        type: "DEVELOPMENT",
      },
    });

    const staging = await prisma.environment.create({
      data: {
        applicationId,
        name: `staging-${suffix}`,
        type: "STAGING",
      },
    });

    environmentIds.push(development.id, staging.id);

    console.log("PASS: Test fixtures created.");

    console.log("2. Testing successful registration...");

    const registration = await registerUser({
      environmentId: development.id,
      email: `  ${email.toUpperCase()}  `,
      password,
      firstName: "Auth",
      lastName: "Tester",
      userAgent: "Knock Registration Integration Test",
    });

    assert.equal(registration.user.email, email);
    assert.equal(registration.user.environmentId, development.id);
    assert.ok(registration.session.token);
    assert.ok(registration.session.session.id);

    console.log("PASS: User registered and session created.");

    console.log("3. Verifying password storage...");

    const credential = await prisma.passwordCredential.findUnique({
      where: {
        userId: registration.user.id,
      },
    });

    assert.ok(credential);
    assert.notEqual(credential.passwordHash, password);
    assert.ok(credential.passwordHash.startsWith("$argon2id$"));

    console.log("PASS: Argon2id hash stored; plaintext not stored.");

    console.log("4. Testing duplicate email rejection...");

    await expectFailure(
      () =>
        registerUser({
          environmentId: development.id,
          email,
          password,
        }),
      "An account with this email already exists.",
    );

    console.log("PASS: Duplicate registration rejected.");

    console.log("5. Testing successful sign-in...");

    const login = await signIn({
      environmentId: development.id,
      email: email.toUpperCase(),
      password,
      userAgent: "Knock Sign-In Integration Test",
    });

    assert.equal(login.user.id, registration.user.id);
    assert.ok(login.session.token);
    assert.notEqual(login.session.token, registration.session.token);

    console.log("PASS: Correct credentials accepted.");

    console.log("6. Testing incorrect password...");

    await expectFailure(
      () =>
        signIn({
          environmentId: development.id,
          email,
          password: "Wrong-Password-123!",
        }),
      "Invalid email or password.",
    );

    console.log("PASS: Incorrect password rejected.");

    console.log("7. Testing unknown email...");

    await expectFailure(
      () =>
        signIn({
          environmentId: development.id,
          email: `unknown-${suffix}@example.test`,
          password,
        }),
      "Invalid email or password.",
    );

    console.log("PASS: Unknown email receives generic error.");

    console.log("8. Testing environment isolation...");

    await expectFailure(
      () =>
        signIn({
          environmentId: staging.id,
          email,
          password,
        }),
      "Invalid email or password.",
    );

    const isolatedSession = await validateSession(
      registration.session.token,
      staging.id,
    );

    assert.equal(isolatedSession, null);

    console.log("PASS: Development account unavailable in staging.");

    console.log("9. Testing session creation after sign-in...");

    const loginSession = await validateSession(
      login.session.token,
      development.id,
    );

    assert.ok(loginSession);
    assert.equal(loginSession.userId, registration.user.id);

    console.log("PASS: Sign-in session is valid.");

    console.log("10. Testing disabled-account rejection...");

    await prisma.authUser.update({
      where: {
        id: registration.user.id,
      },
      data: {
        disabledAt: new Date(),
      },
    });

    await expectFailure(
      () =>
        signIn({
          environmentId: development.id,
          email,
          password,
        }),
      "Invalid email or password.",
    );

    const disabledSession = await validateSession(
      registration.session.token,
      development.id,
    );

    assert.equal(disabledSession, null);

    console.log("PASS: Disabled account cannot sign in; existing session rejected.");

    console.log("\nAll registration and sign-in tests passed!");
  } finally {
    console.log("\nCleaning up isolated test fixtures...");

    if (environmentIds.length > 0) {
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

    console.log("Cleanup completed.");

    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("\nRegistration/sign-in integration test failed:", error);
  process.exitCode = 1;
});