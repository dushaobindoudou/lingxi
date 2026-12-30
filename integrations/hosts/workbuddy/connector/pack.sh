#!/bin/bash
# 把灵犀 MCP 连接器打成可直接上传到 WorkBuddy 开放平台的 zip。
#
# 用法：
#   ./pack.sh            # 连接器文件在 zip 第一层（默认）
#   ./pack.sh --wrap     # 外面套一层 lingxi-cat-mcp/（解析失败时用）
#   ./pack.sh --check    # 只校验，不打包
#
# 校验项见下方 1–7。任何一项不过就退出 1，不产出半成品。
#
# 打包源是 package/，不是本目录 —— 本目录里的 pack.sh、PUBLISH-GUIDE.md、
# smoke.mjs 都不该进包。

set -u

cd "$(dirname "$0")" || exit 1

SRC="package"
DIST="dist"
WRAP=0
CHECK_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --wrap) WRAP=1 ;;
    --check) CHECK_ONLY=1 ;;
    *) echo "未知参数: $arg" >&2; exit 1 ;;
  esac
done

PY=""
for candidate in python3 /usr/bin/python3; do
  if command -v "$candidate" >/dev/null 2>&1; then PY="$candidate"; break; fi
done
if [ -z "$PY" ]; then
  echo "需要 python3 来做校验" >&2
  exit 1
fi

if [ ! -d "$SRC" ]; then
  echo "找不到 $SRC/" >&2
  exit 1
fi

VERSION="$("$PY" - "$SRC/connector-meta.json" <<'PY'
import json, sys
try:
    print(json.load(open(sys.argv[1], encoding='utf-8')).get('version', ''))
except Exception as exc:
    print('')
PY
)"

if [ -z "$VERSION" ]; then
  echo "connector-meta.json 读不出 version" >&2
  exit 1
fi

echo "— 校验（source 见下，v${VERSION}）"

fail=0

# 1. 目录结构：三个必需文件 + 可选 skills/
"$PY" - "$SRC" <<'PY' || fail=1
import os, sys
root = sys.argv[1]
required = ['connector-meta.json', 'mcp.json']
missing = [f for f in required if not os.path.isfile(os.path.join(root, f))]
icon = [f for f in os.listdir(root) if f in ('icon.svg', 'icon.png', 'icon.jpg')]
if missing:
    print('必填文件缺失: ' + ', '.join(missing)); sys.exit(1)
if not icon:
    print('缺图标：需要 icon.svg / icon.png / icon.jpg'); sys.exit(1)
skills = os.path.join(root, 'skills')
if os.path.isdir(skills):
    bad = [d for d in os.listdir(skills)
           if not os.path.isfile(os.path.join(skills, d, 'SKILL.md'))]
    if bad:
        print('skills/ 下这些目录没有 SKILL.md: ' + ', '.join(bad)); sys.exit(1)
print('  ✓ 结构完整（%s，skills/ %s）' % (icon[0], '有' if os.path.isdir(skills) else '无'))
PY

# 2. connector-meta.json 字段与 source 规范
"$PY" - "$SRC/connector-meta.json" <<'PY' || fail=1
import json, re, sys
meta = json.load(open(sys.argv[1], encoding='utf-8'))
required = ['name', 'name_zh', 'name_en', 'description', 'description_zh', 'description_en',
            'source', 'version', 'examples_zh', 'examples_en']
missing = [k for k in required if not meta.get(k)]
if missing:
    print('connector-meta.json 缺字段: ' + ', '.join(missing)); sys.exit(1)
if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)*', meta['source']):
    print('source 必须是 kebab-case: ' + meta['source']); sys.exit(1)
for key in ('examples_zh', 'examples_en'):
    if len(meta[key]) < 2:
        print('%s 至少要 2 条' % key); sys.exit(1)
for key in ('description_zh', 'description_en'):
    n = len(meta[key])
    if not 20 <= n <= 120:
        print('%s 长度 %d，官方建议 20～100 字' % (key, n))
if meta.get('type', 'mcp') != 'mcp':
    print('type 应为 mcp（当前 %s）' % meta.get('type')); sys.exit(1)
print('  ✓ meta 字段齐全，source=%s' % meta['source'])
PY

# 3. mcp.json：只有一个 server、stdio 有 command、远程必须 https、不得本机路径
"$PY" - "$SRC/mcp.json" <<'PY' || fail=1
import json, re, sys
path = sys.argv[1]
raw = open(path, encoding='utf-8').read()
data = json.loads(raw)
servers = data.get('mcpServers') or {}
if len(servers) != 1:
    print('mcp.json 必须且只能配一个 server，当前 %d 个' % len(servers)); sys.exit(1)
name, cfg = next(iter(servers.items()))
kind = cfg.get('type') or ('stdio' if cfg.get('command') else '')
if kind == 'stdio':
    if not cfg.get('command'):
        print('stdio server 缺 command'); sys.exit(1)
elif kind in ('sse', 'streamableHttp'):
    if not str(cfg.get('url', '')).startswith('https://'):
        print('远程 server 必须用 https'); sys.exit(1)
else:
    print('type 必须是 stdio / sse / streamableHttp，当前 %r' % kind); sys.exit(1)
if cfg.get('runtime', {}).get('type') not in (None, 'node'):
    print('runtime.type 目前只支持 node'); sys.exit(1)
bad = re.findall(r'/(?:Users|home|Applications)/[^\s"]*', raw)
if bad:
    print('mcp.json 里出现本机绝对路径: ' + ', '.join(bad[:3])); sys.exit(1)
print('  ✓ mcp.json：%s，type=%s' % (name, kind))
PY

# 4. 包里的 npm 版本必须真实存在（避免上传后 npx 404）
"$PY" - "$SRC/mcp.json" <<'PY' || fail=1
import json, re, subprocess, sys
cfg = next(iter(json.load(open(sys.argv[1], encoding='utf-8'))['mcpServers'].values()))
args = cfg.get('args') or []
spec = next((a for a in args if re.match(r'^[@\w./-]+@\d', a)), None)
if not spec:
    print('  · args 里没有钉版本，跳过 npm 校验')
    sys.exit(0)
pkg, ver = spec.rsplit('@', 1)
# 声明了镜像时，用户的 npx 先走镜像：每个源都得有这一版，否则刚发的版本在国内会 404。
registries = cfg.get('npmRegistries') or ([cfg['npmRegistry']] if cfg.get('npmRegistry') else [])
registries = list(dict.fromkeys(r.rstrip('/') for r in registries + ['https://registry.npmjs.org']))
missing = []
for registry in registries:
    try:
        out = subprocess.run(['npm', 'view', '%s@%s' % (pkg, ver), 'version', '--registry', registry],
                             capture_output=True, text=True, timeout=60)
    except Exception as exc:
        print('  · 无法查询 %s（%s），跳过' % (registry, exc)); continue
    if out.returncode != 0 or ver not in out.stdout:
        missing.append(registry)
if missing:
    print('这些源上没有 %s —— npx 会 404，先发布或等镜像同步: %s' % (spec, ', '.join(missing))); sys.exit(1)
print('  ✓ %d 个源上都有 %s' % (len(registries), spec))
PY

# 5. 体积（平台硬限制 3 MB，未压缩）
"$PY" - "$SRC" <<'PY' || fail=1
import os, sys
root = sys.argv[1]
total = 0
for dirpath, _, filenames in os.walk(root):
    for f in filenames:
        if f == '.DS_Store':
            continue
        total += os.path.getsize(os.path.join(dirpath, f))
mb = total / 1024 / 1024
if mb > 3:
    print('未压缩体积 %.2f MB，超过平台 3 MB 限制' % mb); sys.exit(1)
print('  ✓ 未压缩体积 %.1f KB（上限 3 MB）' % (total / 1024))
PY

# 6. 敏感信息（密钥、私钥、凭据、本机路径）
"$PY" - "$SRC" <<'PY' || fail=1
import os, re, sys
root = sys.argv[1]
patterns = [
    (re.compile(r'sk-[A-Za-z0-9]{16,}'), '疑似 API key'),
    (re.compile(r'AKID[A-Za-z0-9]{10,}'), '疑似腾讯云 SecretId'),
    (re.compile(r'BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY'), '私钥'),
    (re.compile(r'(?i)(api[_-]?key|secret|password|cookie)\s*[:=]\s*["\'][A-Za-z0-9_\-]{12,}'), '疑似凭据'),
    (re.compile(r'/Users/[a-z0-9_.-]+/'), '本机用户绝对路径'),
]
hits = []
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d not in ('.git', '__pycache__')]
    for f in filenames:
        p = os.path.join(dirpath, f)
        try:
            text = open(p, encoding='utf-8').read()
        except (UnicodeDecodeError, OSError):
            continue
        for pat, label in patterns:
            if pat.search(text):
                hits.append('%s（%s）' % (os.path.relpath(p, root), label))
if hits:
    print('发现可疑内容: ' + '; '.join(sorted(set(hits)))); sys.exit(1)
print('  ✓ 未发现密钥、凭据或本机路径')
PY

# 7. 能力描述与实际一致：只有 macOS 版，描述里必须写明
"$PY" - "$SRC/connector-meta.json" <<'PY' || fail=1
import json, sys
meta = json.load(open(sys.argv[1], encoding='utf-8'))
blob = ' '.join(str(meta.get(k, '')) for k in
                ('description_zh', 'description_en', 'description'))
if 'macOS' not in blob and 'macos' not in blob.lower():
    print('description 里没提 macOS —— 只支持 macOS 的连接器必须写明，否则算功能描述不实')
    sys.exit(1)
print('  ✓ 描述里写明 macOS 限制')
PY

if [ "$fail" -ne 0 ]; then
  echo ""
  echo "校验未通过，未生成 zip。" >&2
  exit 1
fi

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo ""
  echo "只校验，未打包。"
  exit 0
fi

# 打包
mkdir -p "$DIST"
SOURCE="$("$PY" - "$SRC/connector-meta.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['source'])
PY
)"
if [ "$WRAP" -eq 1 ]; then
  ZIP="$DIST/$SOURCE-v$VERSION.zip"
else
  ZIP="$DIST/$SOURCE-v$VERSION-flat.zip"
fi
rm -f "$ZIP"

"$PY" - "$SRC" "$ZIP" "$WRAP" "$SOURCE" <<'PY' || exit 1
import os, sys, zipfile
root, out, wrap, arcroot = sys.argv[1], sys.argv[2], sys.argv[3] == '1', sys.argv[4]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in ('.git', '__pycache__'))
        for f in sorted(filenames):
            if f == '.DS_Store':
                continue
            p = os.path.join(dirpath, f)
            rel = os.path.relpath(p, root)
            z.write(p, os.path.join(arcroot, rel) if wrap else rel)
PY

SIZE="$(wc -c < "$ZIP" | tr -d ' ')"
echo ""
echo "— 产出"
echo "  $ZIP"
echo "  $(printf '%s' "$SIZE" | awk '{printf "%.1f KB", $1/1024}')"
echo ""
echo "  包内文件："
unzip -Z1 "$ZIP" | sed 's/^/    /'
echo ""
if [ "$WRAP" -eq 1 ]; then
  echo "  外面套了一层 $SOURCE/：第一层解析失败时用它。"
else
  echo "  连接器文件在 zip 第一层：先传这个。"
fi
echo "  下一步：https://open.workbuddy.cn/ 的「发布管理 → 连接器 → 创建」"
