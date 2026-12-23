# MCP Server

Kite 内置了基于 Streamable HTTP 的 [Model Context Protocol (MCP)](https://modelcontextprotocol.io) 服务端，接入路径为 `/mcp`（如果配置了子路径，则为 `<BASE>/mcp`）。外部 AI 客户端（如 Claude Code、Cursor、VS Code 等）可以直接接入 Kite，在现有多集群管理、RBAC 权限、集群身份模拟与操作审计体系下访问 Kubernetes 集群。

## 快速开始

1. 使用管理员账号登录 Kite，进入 **Settings → API Keys**。
2. 点击 **Add API Key** 为 MCP 客户端创建一个专用 API 密钥。
3. 在该密钥行操作菜单中点击 **Assign**，为其绑定对应的 RBAC 角色（例如只读场景绑定 `viewer`，或绑定限定集群/命名空间的自定义角色）。
4. 点击操作菜单中的 **MCP Config**，查看并复制现成的客户端配置。

## 认证方式

`/mcp` 端点**仅支持 Kite API Key 认证**（不接受 Cookie JWT 或匿名访问），支持以下任意一种请求头：

- `Authorization: Bearer kite<id>-<key>`（推荐）
- `Authorization: kite<id>-<key>`
- `X-API-Key: kite<id>-<key>`

## 客户端配置

### 通用 JSON（Cursor、VS Code 等）

```json
{
  "mcpServers": {
    "kite": {
      "type": "http",
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer kite<id>-<key>"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add --transport http kite http://localhost:8080/mcp \
  --header "Authorization: Bearer kite<id>-<key>"
```

如需为该连接固定默认集群，可在 `headers` 中额外传入 `x-cluster-name`。

## 多集群切换

单条 Kite MCP 连接即可跨多集群操作：

1. 客户端可调用 `list_clusters` 获取当前 API Key 有权访问的所有集群。
2. 所有集群作用域工具均支持可选的 `cluster` 参数。
3. 目标集群解析优先级：
   - 工具参数传入的 `cluster`
   - 请求头 `x-cluster-name`
   - Kite 默认集群

## 暴露的工具列表

| 分类 | 只读工具 | 变更 / 执行工具 |
|---|---|---|
| **集群** | `list_clusters` | — |
| **Kubernetes** | `get_cluster_overview`、`list_resources`、`get_resource`、`describe_resource`、`get_pod_logs` | `apply_resource`、`patch_resource`、`delete_resource`、`exec_in_pod` |
| **监控** | `query_prometheus` | — |
| **Helm（集群内）** | `list_helm_releases`、`get_helm_release`、`get_helm_release_history` | `install_helm_release`、`upgrade_helm_release`、`rollback_helm_release`、`uninstall_helm_release` |
| **Helm（仓库）** | `list_helm_repositories`、`search_helm_charts`、`get_helm_chart_values` | — |

## 权限与安全

- 每次工具调用都会严格校验该 API Key 绑定的 RBAC 权限（含集群访问权限及目标集群启用的 Kubernetes 身份模拟）。
- 资源变更操作会以该 API Key 的身份记录到 Kite 的资源历史 / 审计日志中。
- 与内置网页 AI 助手不同，外部 MCP 调用不会触发 Kite 的网页确认弹窗；建议遵循最小权限原则，为外部 Agent 分配只读或受限命名空间的角色。

相关配置可参考：

- [RBAC 配置](../config/rbac-config)
- [Kubernetes 身份模拟](../config/impersonation)
- [AI 助手](./ai-assistant)
