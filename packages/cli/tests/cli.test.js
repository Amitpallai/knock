import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/knock.js", import.meta.url));

test("init scaffolds Node configuration and never overwrites by default", () => {
  const directory = mkdtempSync(join(tmpdir(), "knock-cli-"));
  try {
    const output = join(directory, "knock.server.ts");
    const first = spawnSync(
      process.execPath,
      [cli, "init", "--framework", "node", "--output", output],
      { encoding: "utf8" },
    );
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.match(readFileSync(output, "utf8"), /createKnockNode/);
    assert.match(
      readFileSync(join(directory, ".env.knock.example"), "utf8"),
      /Knock_ENVIRONMENT_ID/,
    );

    const second = spawnSync(
      process.execPath,
      [cli, "init", "--framework", "node", "--output", output],
      { encoding: "utf8" },
    );
    assert.equal(second.status, 1);
    assert.match(second.stdout + second.stderr, /already exists/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("init rejects unknown frameworks", () => {
  const result = spawnSync(
    process.execPath,
    [cli, "init", "--framework", "unknown"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /Choose --framework/);
});
