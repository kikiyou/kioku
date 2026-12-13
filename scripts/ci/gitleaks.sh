#!/usr/bin/env bash
# CI 密钥泄漏扫描：补齐本地 pre-commit（外部 fork PR 未必执行）之外的公开仓防护，遵守 .gitleaks.toml。
# 面向干净检出工作树（CI 环境）；优先复用 PATH 中支持 git/dir 子命令的 gitleaks，否则按固定版本与 sha256 校验下载。
# 环境变量：BASE_SHA（PR 基准）、BEFORE（push 基准）、CI_TOOLS_DIR（可选工具缓存目录）。
set -euo pipefail
cd "$(dirname "$0")/../.."

gitleaks_version=8.30.1
gitleaks_sha256() {
  case "$1" in
    linux_x64)    echo 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
    linux_arm64)  echo e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
    darwin_arm64) echo b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
    darwin_x64)   echo dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
    *) return 1 ;;
  esac
}

die() { printf 'gitleaks：%s\n' "$*" >&2; exit 1; }

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

is_valid_sha() {
  [[ "$1" =~ ^[0-9a-f]{40}$ ]] && ! [[ "$1" =~ ^0+$ ]]
}

tmpdir=
cleanup() { [ -z "$tmpdir" ] || rm -rf "$tmpdir"; }
trap cleanup EXIT

gitleaks_bin=
resolve_gitleaks() {
  if command -v gitleaks >/dev/null 2>&1 \
    && gitleaks git --help >/dev/null 2>&1 \
    && gitleaks dir --help >/dev/null 2>&1; then
    gitleaks_bin=$(command -v gitleaks)
    return 0
  fi
  local os arch sum root cache_dir cached url
  case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) die "不支持的系统 $(uname -s)" ;; esac
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) die "不支持的架构 $(uname -m)" ;; esac
  sum=$(gitleaks_sha256 "${os}_${arch}") || die "没有 ${os}_${arch} 的校验值"
  root=${CI_TOOLS_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/ci-tools}
  cache_dir="$root/gitleaks-${gitleaks_version}"
  cached="$cache_dir/gitleaks"
  if [ ! -x "$cached" ]; then
    mkdir -p "$cache_dir"
    tmpdir=$(mktemp -d "$cache_dir/.tmp.XXXXXX")
    url="https://github.com/gitleaks/gitleaks/releases/download/v${gitleaks_version}/gitleaks_${gitleaks_version}_${os}_${arch}.tar.gz"
    curl -fsSL --retry 3 --connect-timeout 15 --max-time 60 -o "$tmpdir/gitleaks.tar.gz" "$url" \
      || die "下载失败：$url"
    [ "$(sha256_of "$tmpdir/gitleaks.tar.gz")" = "$sum" ] || die "校验失败：$url"
    tar -xzf "$tmpdir/gitleaks.tar.gz" -C "$tmpdir" gitleaks
    chmod +x "$tmpdir/gitleaks"
    mv -f "$tmpdir/gitleaks" "$cached"
  fi
  gitleaks_bin=$cached
}

resolve_gitleaks

range=
if is_valid_sha "${BASE_SHA:-}" && git cat-file -e "${BASE_SHA}^{commit}" 2>/dev/null; then
  range="${BASE_SHA}..HEAD"
elif is_valid_sha "${BEFORE:-}" && git cat-file -e "${BEFORE}^{commit}" 2>/dev/null; then
  range="${BEFORE}..HEAD"
fi

run_scan() {
  if [ -n "$range" ]; then
    if [ -z "$(git rev-list "$range" --)" ]; then
      echo "密钥扫描跳过（提交范围无新提交）"
      return 0
    fi
    "$gitleaks_bin" git --no-banner --redact --verbose --log-level warn --log-opts "$range" .
  else
    echo "密钥扫描：未获取到有效基线提交，回退扫描当前工作树"
    "$gitleaks_bin" dir --no-banner --redact --verbose --log-level warn .
  fi
}

if ! run_scan; then
  echo "gitleaks 发现疑似密钥（明文已打码）。确认误报时请在 .gitleaks.toml 的 allowlist 登记，或在对应行尾加 gitleaks:allow" >&2
  exit 1
fi
echo "密钥扫描通过"
