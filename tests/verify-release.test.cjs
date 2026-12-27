const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { generateKeyPairSync, createHash, sign } = require("node:crypto");
const { spawnSync } = require("node:child_process");

// 验证真实签名的清单和归档，并拒绝损坏的归档。
test("验证发布产物和清单签名", () => {
  const dir = mkdtempSync(join(tmpdir(), "nsh-release-test-"));
  try {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pub = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64");
    const archive = Buffer.from("fixture archive");
    const filename = "Sample-27.101.1-windows-x86_64.zip";
    const out = join(dir, "out");
    mkdirSync(out);
    writeFileSync(
      join(dir, "nsh.json"),
      JSON.stringify({
        name: "Sample",
        id: "test.sample",
        version: "27.101.1",
        updater: { publicKey: pub },
      }),
    );
    writeFileSync(join(out, filename), archive);
    writeFileSync(join(out, "Sample-27.101.1-windows-x86_64-setup.exe"), "installer");
    const manifest = Buffer.from(
      JSON.stringify({
        id: "test.sample",
        version: "27.101.1",
        platforms: {
          "windows-x86_64": {
            url: `https://github.com/example/releases/releases/download/v27.101.1/${filename}`,
            sha256: createHash("sha256").update(archive).digest("hex"),
            size: archive.length,
          },
        },
      }),
    );
    writeFileSync(join(out, "latest.json"), manifest);
    writeFileSync(
      join(out, "latest.json.sig"),
      sign(
        null,
        Buffer.concat([Buffer.from("nsh-updater-manifest\0"), manifest]),
        privateKey,
      ).toString("base64"),
    );
    const env = {
      ...process.env,
      APP_VERSION: "27.101.1",
      RELEASE_REPOSITORY: "example/releases",
      GITHUB_REF_NAME: "v27.101.1",
      RELEASE_PLATFORM: "windows-x86_64",
      ARCHIVE_NAME: filename,
      INSTALLER_NAME: "Sample-27.101.1-windows-x86_64-setup.exe",
    };
    const run = () =>
      spawnSync(process.execPath, [resolve("actions/verify-release/verify-release.cjs"), out], {
        cwd: dir,
        env,
      });
    assert.equal(run().status, 0);
    writeFileSync(join(out, filename), "invalid");
    assert.notEqual(run().status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
