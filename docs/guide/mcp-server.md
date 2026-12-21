# MCP Server

Kite exposes a built-in [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server over Streamable HTTP at `/mcp` (or `<BASE>/mcp` when configured with a subpath). External AI coding and operations clients—such as Claude Code, Cursor, or VS Code—can connect directly to Kite to inspect and manage your clusters under Kite's existing RBAC, cluster impersonation, and audit logging.

## Setup

1. Sign in to Kite as an administrator and open **Settings → API Keys**.
2. Click **Add API Key** to create a dedicated key for your MCP client.
3. Click **Assign** on the API key row and bind the desired RBAC role(s) (for example, `viewer` for read-only access, or a custom role scoped to specific clusters and namespaces).
4. Click **MCP Config** on the API key row to view and copy the ready-to-use client configuration.

## Authentication

The `/mcp` endpoint authenticates **only with Kite API keys** (JWT cookies and anonymous access are not accepted). Pass the key in one of the following headers:

- `Authorization: Bearer kite<id>-<key>` (recommended)
- `Authorization: kite<id>-<key>`
- `X-API-Key: kite<id>-<key>`

## Client Configuration

### Generic JSON (Cursor, VS Code, etc.)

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

To pin a client connection to a specific default cluster, add an optional `x-cluster-name` header.

## Cluster Selection

Kite's MCP server supports multi-cluster access through a single connection:

1. Clients can call `list_clusters` to discover all clusters accessible to the API key.
2. Every cluster-scoped tool accepts an optional `cluster` parameter.
3. Resolution order:
   - Explicit `cluster` tool argument
   - `x-cluster-name` HTTP request header
   - Kite's default cluster

## Available Tools

| Category | Read-Only Tools | Mutation / Exec Tools |
|---|---|---|
| **Clusters** | `list_clusters` | — |
| **Kubernetes** | `get_cluster_overview`, `list_resources`, `get_resource`, `describe_resource`, `get_pod_logs` | `apply_resource`, `patch_resource`, `delete_resource`, `exec_in_pod` |
| **Monitoring** | `query_prometheus` | — |
| **Helm (Cluster)** | `list_helm_releases`, `get_helm_release`, `get_helm_release_history` | `install_helm_release`, `upgrade_helm_release`, `rollback_helm_release`, `uninstall_helm_release` |
| **Helm (Repositories)** | `list_helm_repositories`, `search_helm_charts`, `get_helm_chart_values` | — |

## Permissions And Safety

- Every tool call is authorized against the RBAC roles assigned to the API key, including cluster access checks and Kubernetes impersonation when enabled on the target cluster.
- Resource mutations are recorded in Kite's resource history / audit logs under the API key's identity.
- Unlike the built-in web AI assistant, MCP tool calls do not show Kite's web confirmation dialog; assign least-privilege RBAC roles (such as read-only roles) to API keys used with external agents.

For related setup details, see:

- [RBAC Configuration](../config/rbac-config)
- [Kubernetes Impersonation](../config/impersonation)
- [AI Assistant](./ai-assistant)
