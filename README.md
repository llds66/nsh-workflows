# NSH 公共发布工作流

通过 GitHub Actions 构建 Windows x86_64 NSH 应用、生成签名更新清单并上传到 Release 草稿。支持 TSX 和 Rust 扩展、同仓库及跨仓库发布。草稿需维护者检查后手动发布。

## 接入要求

- `nsh.json` 包含合法的 `name`、`id`、`version`、`updater.github` 和 `updater.publicKey`。应用版本采用 `YY.MDD.MICRO`，例如 `26.1227.1` 或 `27.101.1`；Tag 为对应的 `v26.1227.1` 或 `v27.101.1`。
- 以 `Asia/Shanghai` 确定日期，年份范围为 2010–2099；月份不补零、日期为两位。每个项目独立编号，当天从 1 开始递增，跨日及跨年重置为 1；内部构建不占号，Draft 和已创建的发布 Tag 均占号。
- 项目 CI 必须先检出目标 Tag，执行测试，成功后上传包含提交 SHA 的 `tested-commit/sha.txt` artifact；公共工作流会验证该提交与发布 Tag 一致。
- 保护 Tag 不被移动；手动补发时从默认分支运行，并指定已有 Tag。
- NSH 固定为 `v0.12.0`；Rust 扩展项目需配置兼容的工具链和锁文件。
- Windows 安装器由公共 `actions/package-windows` 构建，固定 NSH Setup 0.1.2 并校验发布文件的 SHA-256；使用编译器自带的简体中文语言文件。目录选择页始终显示，升级时优先使用原目录，保留 NSH 生成的默认路径。若配置或编译失败，发布流程立即终止。

## 项目 CI

项目 `.github/workflows/ci.yml` 同时支持现有触发器与 `workflow_call` 字符串输入 `tag`。checkout 使用 `ref: ${{ inputs.tag || github.sha }}`，通过 `llds66/nsh-workflows/actions/setup@v1.0.0` 安装统一的 NSH，并保留所有项目特有测试。设置 `CARGO_TARGET_DIR: ${{ github.workspace }}/target` 以使用同一路径的缓存。所有测试成功后加入：

```yaml
- name: 记录已验证提交
  if: inputs.tag != ''
  shell: pwsh
  run: |
    New-Item -ItemType Directory -Force -Path tested-commit | Out-Null
    $sha = git rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw '无法读取提交' }
    [IO.File]::WriteAllText('tested-commit/sha.txt', $sha.Trim(), [Text.UTF8Encoding]::new($false))
- uses: actions/upload-artifact@v4
  if: inputs.tag != ''
  with:
    name: tested-commit
    path: tested-commit/sha.txt
    if-no-files-found: error
```

CI 及公共发布工作流应使用同一已验证的公共版本。Tag 发布不能绕过 CI；手动输入的 Tag 可能不同于工作流分支，须显式检出输入 Tag。

## 发布调用

以下是跨仓库发布调用：

```yaml
name: 发布
on:
  push:
    tags: ["v*"]
  workflow_dispatch:
    inputs:
      tag:
        description: 已存在的发布 Tag
        required: true
        type: string
jobs:
  validate:
    permissions:
      contents: read
    uses: ./.github/workflows/ci.yml
    with:
      tag: ${{ inputs.tag || github.ref_name }}
  release:
    needs: validate
    permissions:
      contents: read
    uses: llds66/nsh-workflows/.github/workflows/release.yml@v1.0.0
    with:
      tag: ${{ inputs.tag || github.ref_name }}
    secrets:
      NSH_UPDATE_SECRET: ${{ secrets.NSH_UPDATE_SECRET }}
      RELEASE_TOKEN: ${{ secrets.RELEASE_TOKEN }}
```

`RELEASE_TOKEN` 需要目标公开仓库 Contents 写权限。同仓库发布时，将 release 的 `contents` 改为 `write` 并删除 `RELEASE_TOKEN`，使用调用方 `github.token`。`NSH_UPDATE_SECRET` 为各项目独立的更新签名私钥。公共工作流只有一个输入 `tag`。

## 发布及恢复

说明按 Conventional Commits 分类；公开源码附提交及比较链接，私有源码不主动附加链接或 SHA。提交主题本身仍可能含敏感内容，发布前请检查。同一份说明写入清单及草稿正文；修改正文不会同步已签名清单。

已正式发布的 Tag 不会覆盖。失败后可从默认分支指定相同 Tag 重试；已有草稿的必要资产会重新上传并校验。等待工作流成功后检查草稿的 Tag、内容和资产，再手动发布；补发旧版本时检查 Latest 选项。

## 版本管理

项目调用公共工作流和 Action 时，统一固定到已验证的完整稳定版 SemVer Tag，例如 `@v1.0.0`；同一项目的调用应使用相同版本。不使用 `@main` 或浮动主版本（如 `@v1`）。升级前核对 Tag 指向预期提交；已发布的版本 Tag 不得移动或覆盖。内部 Action 使用固定提交；升级时先发布并验证新 Action，再更新工作流引用。升级 NSH 时，应先在各项目验证构建、测试及客户端更新，再切换公共版本。
