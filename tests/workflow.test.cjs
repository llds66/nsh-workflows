const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");

// 在真正的发布步骤中验证日历日期与 NSH 支持的版本范围。
test("发布 Tag 使用合法的 CalVer 日期和正序号", () => {
  const yaml = fs.readFileSync(".github/workflows/release.yml", "utf8");
  const blocks = [...yaml.matchAll(/^        run: \|\r?\n((?:          .*\r?\n|\r?\n)*)/gm)].map(
    (m) => m[1].replace(/^          /gm, ""),
  );
  const script = blocks.find((block) => block.includes("发布 Tag 必须是 vYY.MDD.MICRO"));
  assert.ok(script);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsh-calver-test-"));
  try {
    const file = path.join(dir, "calver.ps1");
    fs.writeFileSync(file, "\ufeff$ErrorActionPreference='Stop'; " + script);
    const run = (tag) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", file], {
      cwd: dir,
      env: { ...process.env, RELEASE_TAG: tag },
      encoding: "utf8",
    });
    for (const tag of ["v26.1227.1", "v27.101.1", "v27.205.1", "v27.1001.1", "v28.229.1", "v99.1231.1"]) {
      const result = run(tag);
      assert.equal(result.status, 0, `${tag}: ${result.stderr}`);
    }
    for (const tag of ["v09.101.1", "v27.0101.1", "v27.229.1", "v27.931.1", "v27.1301.1", "v27.101.0", "v27.101.01", "v27.101.-1", "v27.101.18446744073709551616", "v0.1.5"]) {
      assert.notEqual(run(tag).status, 0, tag);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("说明生成处理首发、后续发布、草稿和重试", () => {
  const yaml = fs.readFileSync(".github/workflows/release.yml", "utf8");
  const blocks = [...yaml.matchAll(/^        run: \|\r?\n((?:          .*\r?\n|\r?\n)*)/gm)].map(
    (m) => m[1].replace(/^          /gm, ""),
  );
  const notes = blocks.find((b) => b.includes("$categories = [ordered]"));
  assert.ok(notes);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsh-workflow-test-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
    git("init");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--allow-empty",
      "-m",
      "feat: first",
    );
    git("tag", "v0.1.6");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--allow-empty",
      "-m",
      "fix(ui): second",
    );
    git("tag", "v0.1.7");
    const setup = `$ErrorActionPreference='Stop'; $env:GH_TOKEN='test'; $env:RELEASE_REPOSITORY='example/releases'; $env:GITHUB_REPOSITORY='example/source'; $env:GITHUB_SERVER_URL='https://github.com'; $env:RUNNER_TEMP='${dir.replaceAll("'", "''")}'; $env:GITHUB_OUTPUT=Join-Path $env:RUNNER_TEMP 'output'; $env:RELEASE_TAG='v0.1.7'; function gh { $global:LASTEXITCODE=0; $env:FIXTURE }; `;
    const run = (source, expected = 0) => {
      const file = path.join(dir, "test.ps1");
      fs.writeFileSync(file, "\ufeff" + source);
      const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", file], {
        cwd: dir,
        encoding: "utf8",
      });
      if (expected === 0) assert.equal(result.status, 0, result.stderr);
      else assert.notEqual(result.status, 0);
    };
    for (const [fixture, range, visibility] of [
      ["[[]]", "refs/tags/v0.1.7", "true"],
      [
        '[[{"tag_name":"v0.1.6","draft":false,"prerelease":false}]]',
        "refs/tags/v0.1.6..refs/tags/v0.1.7",
        "true",
      ],
      [
        '[[{"tag_name":"v0.1.6","draft":false,"prerelease":false},{"tag_name":"v0.1.7","draft":true,"prerelease":false}]]',
        "refs/tags/v0.1.6..refs/tags/v0.1.7",
        "false",
      ],
    ]) {
      run(
        setup +
          `$env:SOURCE_PRIVATE='${visibility}'; $env:FIXTURE='${fixture}'; ` +
          notes +
          `\nif ($range -ne '${range}') { throw 'range' }; $body=[IO.File]::ReadAllText($notesFile); if ($body -notmatch '^## ') { throw 'empty' }; if ('${visibility}' -eq 'true' -and $body -match 'github.com') { throw 'private link' }; if ('${visibility}' -eq 'false' -and $body -notmatch '/compare/') { throw 'missing compare' }`,
      );
    }
    run(
      setup + `$env:FIXTURE='[[{"tag_name":"v0.1.7","draft":false,"prerelease":false}]]'; ` + notes,
    );
    assert.match(fs.readFileSync(path.join(dir, "output"), "utf8"), /skip=true/);
    run(
      setup +
        `$env:FIXTURE='[[{"tag_name":"v0.1.7","draft":true},{"tag_name":"v0.1.7","draft":true}]]'; ` +
        notes,
      1,
    );
    git("tag", "v26.1231.1");
    git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "fix: next year");
    git("tag", "v27.101.1");
    for (const [current, fixture, expected] of [
      ["v26.1231.1", '[{"tag_name":"v0.1.7","draft":false,"prerelease":false}]', "v0.1.7..refs/tags/v26.1231.1"],
      ["v27.101.1", '[{"tag_name":"v0.1.7","draft":false,"prerelease":false},{"tag_name":"v26.1231.1","draft":false,"prerelease":false}]', "v26.1231.1..refs/tags/v27.101.1"],
      ["v27.101.1", '[{"tag_name":"v0.1.7","draft":false,"prerelease":false},{"tag_name":"v26.1231.1","draft":true,"prerelease":false},{"tag_name":"v26.1232.1","draft":false,"prerelease":false}]', "v0.1.7..refs/tags/v27.101.1"],
    ]) {
      run(setup + `$env:RELEASE_TAG='${current}'; $env:SOURCE_PRIVATE='true'; $env:FIXTURE='[${fixture}]'; ` + notes +
        `\nif ($range -ne 'refs/tags/${expected}') { throw "wrong range: $range" }`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 检查发布步骤保留草稿及完整 Tag，且能识别跨仓库。
test("草稿发布使用已生成的说明和正确的目标仓库", () => {
  const yaml = fs.readFileSync(".github/workflows/release.yml", "utf8");
  const blocks = [...yaml.matchAll(/^        run: \|\r?\n((?:          .*\r?\n|\r?\n)*)/gm)].map(
    (m) => m[1].replace(/^          /gm, ""),
  );
  const publish = blocks.find((b) => b.includes("gh release upload"));
  assert.ok(publish);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsh-publish-test-"));
  try {
    const out = path.join(dir, "out");
    fs.mkdirSync(out);
    for (const name of [
      "Sample-26.1227.1-windows-x86_64-setup.exe",
      "Sample-26.1227.1-windows-x86_64.zip",
      "latest.json",
      "latest.json.sig",
    ])
      fs.writeFileSync(path.join(out, name), "x");
    fs.writeFileSync(path.join(dir, "release-notes.md"), "notes\n");
    for (const [cross, resume] of [[false, false], [true, false], [false, true], [true, true]]) {
      const fixture = `[{"draft":true,"tag_name":"v26.1227.1","id":42,"assets":[${["Sample-26.1227.1-windows-x86_64-setup.exe", "Sample-26.1227.1-windows-x86_64.zip", "latest.json", "latest.json.sig"].map((name) => `{"name":"${name}","state":"uploaded","size":1}`).join(",")}]}]`;
      const script =
        `$ErrorActionPreference='Stop'; $env:GH_TOKEN='test'; $env:RUNNER_TEMP='${dir.replaceAll("'", "''")}'; $env:OUTPUT_DIR='out'; $env:GITHUB_REPOSITORY='example/source'; $env:RELEASE_REPOSITORY='example/${cross ? "releases" : "source"}'; $env:RELEASE_TAG='v26.1227.1'; $env:APP_NAME='Sample'; $env:APP_VERSION='26.1227.1'; $env:INSTALLER_NAME='Sample-26.1227.1-windows-x86_64-setup.exe'; $env:ARCHIVE_NAME='Sample-26.1227.1-windows-x86_64.zip'; $global:calls=0; function gh { $global:LASTEXITCODE=0; if ($args[0] -eq 'release') { return }; if ($args[0] -ne 'api') { throw 'unexpected' }; $a=$args -join ' '; if ($a -match 'releases\\?per_page') { $global:calls++; if ($global:calls -eq 1) { return '${resume ? `[${fixture}]` : "[[]]"}' }; return '[${fixture}]' }; if ($a -match '/git/matching-refs/') { return '[{"ref":"refs/tags/v26.1227.1"}]' }; if ($a -match '/branches/') { return '{"commit":{"sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}' }; if ($a -match 'releases/42' -and $a -match 'PATCH') { return }; if ($a -match 'releases/42') { return '{"draft":true,"tag_name":"v26.1227.1"}' }; return '{"private":false,"default_branch":"main","size":1}' }; ` +
        publish +
        `\n$p=Get-Content -Raw (Join-Path $env:RUNNER_TEMP 'release-payload.json') | ConvertFrom-Json; if ($p.tag_name -ne 'v26.1227.1' -or $p.body -ne "notes\`n" -or $null -ne $p.draft) { throw 'payload invalid' }`;
      const file = path.join(dir, "publish.ps1");
      const mockGit = `function git { $global:LASTEXITCODE=0; if ($args[0] -eq 'ls-remote') { return "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\`trefs/tags/v26.1227.1" }; if ($args[0] -eq 'rev-parse') { return 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }; throw 'unexpected git' }; `;
      fs.writeFileSync(file, "\ufeff" + mockGit + script);
      const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", file], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 无扩展的 TSX 跳过 Cargo；本地或远程依赖按保守策略检查工具链。
test("自动判断是否需要 Rust 工具链", () => {
  const action = fs.readFileSync("actions/setup/action.yml", "utf8");
  const match = action.match(/^      run: \|\r?\n((?:        .*\r?\n|\r?\n)*)/m);
  assert.ok(match);
  const script = match[1].replace(/^        /gm, "");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsh-rust-test-"));
  try {
    const file = path.join(dir, "check.ps1");
    fs.writeFileSync(
      file,
      "\ufeff" +
        `$ErrorActionPreference='Stop'; $env:GITHUB_OUTPUT='output'; function rustc { $global:LASTEXITCODE=1 }; ` +
        script,
    );
    const run = (config) => {
      fs.writeFileSync(path.join(dir, "nsh.json"), JSON.stringify(config));
      return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", file], {
        cwd: dir,
        encoding: "utf8",
      });
    };
    assert.equal(run({ name: "tsx" }).status, 0);
    assert.notEqual(run({ dependencies: { ext: { path: "ext" } } }).status, 0);
    assert.notEqual(run({ dependencies: { ext: { github: "example/ext" } } }).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 确认 CI artifact 与发布提交不同时立即停止。
test("发布提交必须与 CI 验证提交一致", () => {
  const yaml = fs.readFileSync(".github/workflows/release.yml", "utf8");
  const blocks = [...yaml.matchAll(/^        run: \|\r?\n((?:          .*\r?\n|\r?\n)*)/gm)].map(
    (m) => m[1].replace(/^          /gm, ""),
  );
  const script = blocks.find((b) => b.includes("测试提交与发布 Tag 不一致"));
  assert.ok(script);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsh-ci-test-"));
  try {
    fs.mkdirSync(path.join(dir, "tested-commit"));
    const testFile = path.join(dir, "test.ps1");
    fs.writeFileSync(
      testFile,
      "\ufeff" +
        `$ErrorActionPreference='Stop'; $env:RUNNER_TEMP='${dir.replaceAll("'", "''")}'; function git { $global:LASTEXITCODE=0; return 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }; ` +
        script,
    );
    const run = (sha) => {
      fs.writeFileSync(path.join(dir, "tested-commit", "sha.txt"), sha);
      return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", testFile], {
        cwd: dir,
      });
    };
    assert.equal(run("a".repeat(40)).status, 0);
    assert.notEqual(run("b".repeat(40)).status, 0);
    assert.notEqual(run("bad").status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
