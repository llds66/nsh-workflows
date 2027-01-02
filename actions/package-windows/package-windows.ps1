param([string] $ProjectRoot = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $ProjectRoot).Path
$config = Get-Content -LiteralPath (Join-Path $root 'nsh.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$name = [string]$config.name
if (-not $name -or $name.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0 -or $name -in '.', '..') {
    throw 'nsh.json 中的应用名称不能用作安装脚本文件名。'
}

# 使用 PATH 中的 NSH Setup，兼容本地安装和 CI 工具目录。
$compiler = $null
foreach ($candidate in @(Get-Command ISCC.exe -CommandType Application -All -ErrorAction SilentlyContinue)) {
    $ErrorActionPreference = 'Continue'
    $identity = (& $candidate.Source /? 2>&1 | Out-String)
    $ErrorActionPreference = 'Stop'
    if ($identity -match 'NSH Setup 0\.1\.2\)') { $compiler = $candidate.Source; break }
}
if (-not $compiler) { throw 'PATH 中未找到 NSH Setup 0.1.2 的 ISCC.exe。' }
$compilerDir = Split-Path -Parent $compiler
$fragment = Join-Path $PSScriptRoot 'languages.iss'
if (-not (Test-Path -LiteralPath (Join-Path $compilerDir 'Languages\ChineseSimplified.isl') -PathType Leaf)) {
    throw 'NSH Setup 缺少 Languages\ChineseSimplified.isl。'
}
$languages = [IO.File]::ReadAllText($fragment, [Text.Encoding]::UTF8).Trim()
if (@([regex]::Matches($languages, '(?im)^\s*\[Languages\]\s*$')).Count -ne 1 -or
    @([regex]::Matches($languages, '(?im)^\s*\[[^\]]+\]\s*$')).Count -ne 1) {
    throw 'languages.iss 必须且只能包含一个 [Languages] 段。'
}

$originalPath = $env:Path
Push-Location $root
try {
    # 保留 nsh 的资源、更新归档和安装器生成流程。
    $env:Path = $compilerDir + [IO.Path]::PathSeparator + $originalPath
    $ErrorActionPreference = 'Continue'
    & nsh package --target windows
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code -ne 0) { throw "nsh package 失败：$code" }

    $out = Join-Path $root '.nsh\out'
    $script = Join-Path $out ($name + '.iss')
    $text = [IO.File]::ReadAllText($script, [Text.Encoding]::UTF8)
    if ($text -match '(?im)^\s*\[Languages\]\s*$') {
        throw 'nsh 生成的脚本已有 [Languages] 段，请检查兼容性。'
    }
    # 只覆盖配置片段列出的 Setup 指令；生成器变化时拒绝猜测。
    $sections = [regex]::Matches($text, '(?im)^\[Setup\][^\S\r\n]*\r?\n(?:(?!^\[)[^\r\n]*(?:\r?\n|$))*')
    if ($sections.Count -ne 1) { throw '生成脚本必须包含一个 [Setup] 段。' }
    $setup = $sections[0].Value
    $defaultDirs = [regex]::Matches($setup, '(?im)^DefaultDirName=([^\r\n]*)')
    if ($defaultDirs.Count -ne 1 -or [string]::IsNullOrWhiteSpace($defaultDirs[0].Groups[1].Value)) {
        throw '生成脚本必须包含一个非空的默认安装目录。'
    }
    $settings = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'setup.ini') -Encoding UTF8
    $seen = @{}
    foreach ($line in $settings) {
        if ($line -match '^\s*(?:;|$)') { continue }
        if ($line -notmatch '^\s*(DisableDirPage|UsePreviousAppDir)\s*=\s*(yes|no)\s*$') {
            throw "不支持的安装器配置：$line"
        }
        $key, $value = $Matches[1], $Matches[2]
        if ($seen.ContainsKey($key)) { throw "重复的安装器配置：$key" }
        $seen[$key] = $true
        $pattern = '(?im)^' + [regex]::Escape($key) + '\s*=[^\r\n]*'
        $matches = [regex]::Matches($setup, $pattern)
        if ($matches.Count -gt 1) { throw "生成脚本中存在重复指令：$key" }
        if ($matches.Count -eq 1) {
            $setup = [regex]::Replace($setup, $pattern, "$key=$value")
        } else {
            $setup = $setup.TrimEnd() + "`r`n$key=$value`r`n`r`n"
        }
    }
    if (-not $seen.ContainsKey('DisableDirPage') -or -not $seen.ContainsKey('UsePreviousAppDir')) {
        throw 'setup.ini 必须配置 DisableDirPage 和 UsePreviousAppDir。'
    }
    $text = $text.Remove($sections[0].Index, $sections[0].Length).Insert($sections[0].Index, $setup)
    [IO.File]::WriteAllText($script, $text.TrimEnd() + "`r`n`r`n" + $languages + "`r`n", [Text.UTF8Encoding]::new($false))
    $ErrorActionPreference = 'Continue'
    & $compiler "/O$out" $script
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code -ne 0) { throw "NSH Setup 编译失败：$code" }
} finally {
    $env:Path = $originalPath
    Pop-Location
}
