# Client Comparison: Hooks vs. Skills-Only

Bearing Lite supports two integration modes depending on the host client:

- **Hooks (partial hook coverage):** Loads both `skills/` and host-specific hook registrations (`SessionStart`, `PreToolUse`, `Stop`, and, where supported, `SubagentStop`). Only an explicitly bound current Bearing task runs activation/closeout advice, ownership lock, and git-sync.
- **Skills-only:** Loads `skills/` without command hooks. Transition-order, protected-action, and planning-review checks remain procedural.

| Client | Mode | Hooks Supported | Setup |
| --- | --- | --- | --- |
| **Claude Code** | Plugin with hooks | `SessionStart`, `PreToolUse`, `Stop` | [Claude Code install](../../README.md#plugin-with-hooks) |
| **Codex** | Plugin with hooks (prepared marketplace) | `SessionStart`, `PreToolUse`, `Stop` | [Codex install](../../README.md#plugin-with-hooks) |
| **Cursor** | UI/TUI plugin with hooks | `SessionStart`, `PreToolUse`, `Stop` | [Cursor install](../../README.md#ui-or-tui-plugin-installation) |
| **GitHub Copilot (VS Code & CLI)** | Plugin with hooks | `PreToolUse`, `Stop`, `SubagentStop` | [Copilot install](../../README.md#ui-or-tui-plugin-installation) |
| **Antigravity CLI (AGY)** | Plugin with hooks | `SessionStart`, `PreToolUse`, `Stop` | [AGY install](../../README.md#antigravity-cli-agy-installation) |
| **Pi** | Skills-only | None | [Pi install](../../README.md#skills-only-installation) |
| **Muse Code** | Skills-only | None | [Muse Code install](../../README.md#skills-only-installation) |
| **DeepCode** | Skills-only | None | [DeepCode install](../../README.md#skills-only-installation) |

> **Note:** Qwen Code, Kimi Code, and Grok Build are no longer supported and are excluded from release qualification. See [the hook mapping](../../hooks/com.anthropic.claude-code/mapping.md) for host-specific details.
