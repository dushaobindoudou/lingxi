# lingxi-hermes — 灵犀的 Hermes Agent 原生插件与技能

`~/.hermes/plugins/lingxi`（本仓库 `plugin/` 的软链）提供与 MCP 同名同语义的 **18 个工具**，并注册 Hermes 生命周期 hooks：

- `on_session_start`：注册/刷新 `hermes` 身份（⚡ Hermes #7C5CFF）
- `pre_llm_call`：上报一轮开始（`running`，不看用户原话）
- `post_llm_call`：回复完成后上报 `completed`，摘要取回复首段前 110 字

工具覆盖：`lingxi_capabilities`、`lingxi_state`、`lingxi_say`、`lingxi_act`、`lingxi_express`、`lingxi_perform`、`lingxi_play`、`lingxi_remember`、`lingxi_recall`、`lingxi_remind`、`lingxi_reminders`、`lingxi_cancel_reminder`、`lingxi_wellness`（含 `nudge` 驱动内置健康关怀）、`lingxi_look`、`lingxi_configure`（含 `healthPlan` / `humanLines`）、`lingxi_register`、`lingxi_task`、`lingxi_reload_assets`。

## 安装 / 卸载

```sh
bash integrations/hosts/hermes/install.sh            # 软链插件、启用 plugins.enabled、装技能与 lingxi-hermes CLI
bash integrations/hosts/hermes/install.sh --dry-run
bash integrations/hosts/hermes/install.sh --uninstall
```

安装后重启 Hermes 会话，`hermes plugins list` 应显示 `lingxi enabled`；`~/.hermes/skills/` 下会有 `lingxi`、`lingxi-authoring`、`lingxi-health`、`lingxi-dance`、`lingxi-lines`、`lingxi-hermes`。终端可用 `lingxi-hermes`（固定 `LINGXI_AGENT=hermes`）。
