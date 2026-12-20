package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/middleware"
	pkgmodel "github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	"github.com/zxh326/kite/pkg/version"
)

type MCPClusterProvider interface {
	GetClientSet(clusterName string) (*cluster.ClientSet, error)
	ListClustersForUser(user pkgmodel.User) []common.ClusterInfo
}

type mcpRequestContextKey struct{}

type mcpRequestContext struct {
	user           pkgmodel.User
	defaultCluster string
}

var clusterIndependentMCPTools = map[string]bool{
	"list_helm_repositories": true,
	"search_helm_charts":     true,
	"get_helm_chart_values":  true,
}

const mcpServerInstructions = `Kite MCP Server provides multi-cluster Kubernetes, Helm, and Prometheus access authorized by the caller's Kite API key and RBAC roles.

Cluster selection:
- Call list_clusters first when the user mentions a specific cluster, wants to compare clusters, or when you are unsure which cluster is active.
- Pass the cluster name via the optional "cluster" argument on cluster-scoped tools. Omit "cluster" to target the default cluster (or the cluster set by the x-cluster-name header).

Diagnostics and safety:
- Prefer get_cluster_overview and list_resources (compact summaries) before get_resource (full YAML), describe_resource, or get_pod_logs.
- All calls are enforced by Kite RBAC. Mutation and exec tools execute immediately when permitted, so confirm intent with the user before creating, modifying, deleting, or executing commands in cluster resources.`

func NewMCPServer(cm MCPClusterProvider) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{
		Name:    "kite",
		Version: version.Version,
	}, &mcp.ServerOptions{
		Instructions: mcpServerInstructions,
	})

	registerMCPListClustersTool(server, cm)
	for _, def := range mcpServerToolDefinitions() {
		registerMCPBuiltinTool(server, cm, def)
	}

	return server
}

func NewMCPServerHandler(cm MCPClusterProvider) gin.HandlerFunc {
	server := NewMCPServer(cm)
	httpHandler := mcp.NewStreamableHTTPHandler(
		func(*http.Request) *mcp.Server { return server },
		&mcp.StreamableHTTPOptions{
			Stateless:                    true,
			PropagateRequestCancellation: true,
			JSONResponse:                 true,
			DisableLocalhostProtection:   true,
		},
	)

	return func(c *gin.Context) {
		user, ok := currentUserFromGin(c)
		if !ok {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "API key required"})
			return
		}
		defaultCluster := strings.TrimSpace(c.GetHeader(middleware.ClusterNameHeader))
		if defaultCluster != "" {
			if decoded, err := url.PathUnescape(defaultCluster); err == nil {
				defaultCluster = strings.TrimSpace(decoded)
			}
		}
		ctx := context.WithValue(c.Request.Context(), mcpRequestContextKey{}, mcpRequestContext{
			user:           user,
			defaultCluster: defaultCluster,
		})
		httpHandler.ServeHTTP(c.Writer, c.Request.WithContext(ctx))
	}
}

func mcpServerToolDefinitions() []agentToolDefinition {
	baseDefs := append(toolDefinitions(nil), queryPrometheusToolDefinition())
	defs := make([]agentToolDefinition, 0, len(baseDefs))
	for _, def := range baseDefs {
		if InteractionTools[def.Name] {
			continue
		}
		defs = append(defs, def)
	}
	return defs
}

func registerMCPListClustersTool(server *mcp.Server, cm MCPClusterProvider) {
	openWorld := false
	destructive := false
	server.AddTool(&mcp.Tool{
		Name:        "list_clusters",
		Description: "List Kubernetes clusters accessible to this API key, including version, default status, and connection errors.",
		InputSchema: map[string]any{
			"type":       "object",
			"properties": map[string]any{},
		},
		Annotations: &mcp.ToolAnnotations{
			ReadOnlyHint:    true,
			DestructiveHint: &destructive,
			IdempotentHint:  true,
			OpenWorldHint:   &openWorld,
		},
	}, func(ctx context.Context, _ *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		reqCtx, ok := ctx.Value(mcpRequestContextKey{}).(mcpRequestContext)
		if !ok {
			return mcpToolTextResult("Error: authenticated user not found in context", true), nil
		}
		clusters := cm.ListClustersForUser(reqCtx.user)
		if len(clusters) == 0 {
			return mcpToolTextResult("No accessible clusters found. Ensure this API key has roles assigned in Kite RBAC.", false), nil
		}
		data, err := json.MarshalIndent(clusters, "", "  ")
		if err != nil {
			// MCP tool errors are surfaced via CallToolResult.IsError rather than protocol errors.
			return mcpToolTextResult("Error: failed to encode cluster list: "+err.Error(), true), nil //nolint:nilerr
		}
		return mcpToolTextResult(string(data), false), nil
	})
}

func registerMCPBuiltinTool(server *mcp.Server, cm MCPClusterProvider, def agentToolDefinition) {
	props := make(map[string]any, len(def.Properties)+1)
	maps.Copy(props, def.Properties)
	if !clusterIndependentMCPTools[def.Name] {
		props["cluster"] = map[string]any{
			"type":        "string",
			"description": "Optional cluster name. Omit to use the default cluster (or the x-cluster-name header). Call list_clusters to see available clusters.",
		}
	}

	inputSchema := map[string]any{
		"type":       "object",
		"properties": props,
	}
	if len(def.Required) > 0 {
		inputSchema["required"] = def.Required
	}

	toolName := def.Name
	server.AddTool(&mcp.Tool{
		Name:        toolName,
		Description: def.Description,
		InputSchema: inputSchema,
		Annotations: mcpToolAnnotations(toolName),
	}, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		reqCtx, ok := ctx.Value(mcpRequestContextKey{}).(mcpRequestContext)
		if !ok {
			return mcpToolTextResult("Error: authenticated user not found in context", true), nil
		}

		args, err := decodeMCPToolArguments(req)
		if err != nil {
			return mcpToolTextResult("Error: invalid arguments: "+err.Error(), true), nil //nolint:nilerr
		}

		if clusterIndependentMCPTools[toolName] {
			switch toolName {
			case "list_helm_repositories":
				result, isErr := executeListHelmRepositories(ctx)
				return mcpToolTextResult(result, isErr), nil
			case "search_helm_charts":
				result, isErr := executeSearchHelmCharts(ctx, args)
				return mcpToolTextResult(result, isErr), nil
			case "get_helm_chart_values":
				result, isErr := executeGetHelmChartValues(ctx, args)
				return mcpToolTextResult(result, isErr), nil
			}
		}

		clusterName := reqCtx.defaultCluster
		if rawCluster, exists := args["cluster"]; exists && rawCluster != nil {
			clusterStr, ok := rawCluster.(string)
			if !ok {
				return mcpToolTextResult("Error: cluster must be a string", true), nil
			}
			if trimmed := strings.TrimSpace(clusterStr); trimmed != "" {
				clusterName = trimmed
			}
		}

		cs, err := cm.GetClientSet(clusterName)
		if err != nil {
			return mcpToolTextResult("Error: "+err.Error(), true), nil //nolint:nilerr
		}
		if !rbac.CanAccessCluster(reqCtx.user, cs.Name) {
			return mcpToolTextResult(fmt.Sprintf("Forbidden: user %s does not have access to cluster %s", reqCtx.user.Key(), cs.Name), true), nil
		}
		if cs.Impersonate {
			cs, err = cs.ForUser(reqCtx.user)
			if err != nil {
				return mcpToolTextResult("Forbidden: "+err.Error(), true), nil //nolint:nilerr
			}
		}

		result, isErr := ExecuteToolForUser(ctx, reqCtx.user, cs, toolName, args)
		return mcpToolTextResult(result, isErr), nil
	})
}

func decodeMCPToolArguments(req *mcp.CallToolRequest) (map[string]any, error) {
	if req == nil || req.Params == nil || len(req.Params.Arguments) == 0 {
		return map[string]any{}, nil
	}
	var args map[string]any
	if err := json.Unmarshal(req.Params.Arguments, &args); err != nil {
		return nil, err
	}
	if args == nil {
		return map[string]any{}, nil
	}
	return args, nil
}

func mcpToolAnnotations(toolName string) *mcp.ToolAnnotations {
	isMutation := MutationTools[toolName]
	openWorld := toolName == "search_helm_charts" || toolName == "get_helm_chart_values"
	if !isMutation {
		destructive := false
		return &mcp.ToolAnnotations{
			ReadOnlyHint:    true,
			DestructiveHint: &destructive,
			IdempotentHint:  true,
			OpenWorldHint:   &openWorld,
		}
	}
	destructive := toolName != "install_helm_release"
	return &mcp.ToolAnnotations{
		ReadOnlyHint:    false,
		DestructiveHint: &destructive,
		IdempotentHint:  toolName == "apply_resource",
		OpenWorldHint:   &openWorld,
	}
}

func mcpToolTextResult(text string, isError bool) *mcp.CallToolResult {
	return &mcp.CallToolResult{
		Content: []mcp.Content{
			&mcp.TextContent{Text: text},
		},
		IsError: isError,
	}
}
