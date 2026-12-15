package ai

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/version"
	"k8s.io/klog/v2"
)

const (
	mcpToolPrefix      = "mcp__"
	mcpToolsCacheTTL   = 60 * time.Second
	maxMCPToolNameLen  = 64
	maxMCPOutputLength = 32000
)

var mcpToolNameSanitizer = regexp.MustCompile(`[^a-zA-Z0-9_-]`)

type MCPToolSummary struct {
	Name        string `json:"name"`
	FullName    string `json:"fullName"`
	Title       string `json:"title,omitempty"`
	Description string `json:"description,omitempty"`
	ReadOnly    bool   `json:"readOnly"`
	Destructive bool   `json:"destructive"`
	Disabled    bool   `json:"disabled"`
}

type mcpCachedTool struct {
	ServerID           uint
	ServerName         string
	RemoteName         string
	FullName           string
	Title              string
	Description        string
	Properties         map[string]any
	Required           []string
	ReadOnly           bool
	Destructive        bool
	ConfirmationPolicy string
}

type mcpServerCacheEntry struct {
	fetchedAt time.Time
	tools     []mcpCachedTool
}

var (
	mcpCacheMu sync.RWMutex
	mcpCache   = make(map[uint]mcpServerCacheEntry)
)

func InvalidateMCPCache(serverID uint) {
	mcpCacheMu.Lock()
	defer mcpCacheMu.Unlock()
	if serverID == 0 {
		mcpCache = make(map[uint]mcpServerCacheEntry)
		return
	}
	delete(mcpCache, serverID)
}

func isMCPToolName(name string) bool {
	return strings.HasPrefix(name, mcpToolPrefix)
}

func formatMCPToolName(serverName, remoteToolName string) string {
	raw := mcpToolPrefix + serverName + "__" + remoteToolName
	sanitizedTool := mcpToolNameSanitizer.ReplaceAllString(remoteToolName, "_")
	candidate := mcpToolPrefix + serverName + "__" + sanitizedTool
	if candidate == raw && len(candidate) <= maxMCPToolNameLen {
		return candidate
	}
	hash := sha256.Sum256([]byte(raw))
	suffix := "_" + hex.EncodeToString(hash[:])[:8]
	maxBase := maxMCPToolNameLen - len(suffix)
	if len(candidate) > maxBase {
		candidate = candidate[:maxBase]
	}
	return candidate + suffix
}

type mcpHeaderRoundTripper struct {
	base    http.RoundTripper
	headers map[string]string
}

func (rt *mcpHeaderRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	cloned := req.Clone(req.Context())
	for k, v := range rt.headers {
		if strings.TrimSpace(k) == "" {
			continue
		}
		cloned.Header.Set(k, v)
	}
	return rt.base.RoundTrip(cloned)
}

func newMCPHTTPClient(headers map[string]string) *http.Client {
	base := http.DefaultTransport
	if len(headers) == 0 {
		return &http.Client{Transport: base}
	}
	return &http.Client{
		Transport: &mcpHeaderRoundTripper{
			base:    base,
			headers: headers,
		},
	}
}

func connectMCPServer(ctx context.Context, server *model.MCPServer) (*mcp.ClientSession, error) {
	client := mcp.NewClient(&mcp.Implementation{
		Name:    "kite",
		Version: version.Version,
	}, nil)

	httpClient := newMCPHTTPClient(server.ParsedHeaders())
	var transport mcp.Transport
	switch model.NormalizeMCPTransport(server.Transport) {
	case model.MCPTransportSSE:
		transport = &mcp.SSEClientTransport{
			Endpoint:   strings.TrimSpace(server.URL),
			HTTPClient: httpClient,
		}
	default:
		transport = &mcp.StreamableClientTransport{
			Endpoint:             strings.TrimSpace(server.URL),
			HTTPClient:           httpClient,
			DisableStandaloneSSE: true,
			MaxRetries:           1,
		}
	}

	return client.Connect(ctx, transport, nil)
}

func extractToolSchema(inputSchema any) (map[string]any, []string) {
	props := map[string]any{}
	var required []string

	schemaMap, ok := inputSchema.(map[string]any)
	if !ok && inputSchema != nil {
		if raw, err := json.Marshal(inputSchema); err == nil {
			_ = json.Unmarshal(raw, &schemaMap)
		}
	}
	if schemaMap == nil {
		return props, nil
	}

	if rawProps, ok := schemaMap["properties"].(map[string]any); ok && rawProps != nil {
		props = rawProps
	}
	switch req := schemaMap["required"].(type) {
	case []string:
		required = req
	case []any:
		for _, item := range req {
			if s, ok := item.(string); ok && s != "" {
				required = append(required, s)
			}
		}
	}
	return props, required
}

func fetchMCPServerTools(ctx context.Context, server *model.MCPServer) ([]mcpCachedTool, error) {
	timeout := time.Duration(model.NormalizeMCPTimeoutSeconds(server.TimeoutSeconds)) * time.Second
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	session, err := connectMCPServer(callCtx, server)
	if err != nil {
		return nil, err
	}
	defer func() { _ = session.Close() }()

	serverName := string(server.Name)
	policy := model.NormalizeMCPConfirmationPolicy(server.ConfirmationPolicy)
	var tools []mcpCachedTool

	for tool, err := range session.Tools(callCtx, nil) {
		if err != nil {
			return nil, err
		}
		if tool == nil || strings.TrimSpace(tool.Name) == "" {
			continue
		}
		props, required := extractToolSchema(tool.InputSchema)
		readOnly := false
		destructive := true
		title := strings.TrimSpace(tool.Title)
		if tool.Annotations != nil {
			readOnly = tool.Annotations.ReadOnlyHint
			if tool.Annotations.DestructiveHint != nil {
				destructive = *tool.Annotations.DestructiveHint
			} else if readOnly {
				destructive = false
			}
			if title == "" {
				title = strings.TrimSpace(tool.Annotations.Title)
			}
		}
		desc := strings.TrimSpace(tool.Description)
		if desc == "" {
			desc = fmt.Sprintf("Tool %s from MCP server %s", tool.Name, serverName)
		} else {
			desc = fmt.Sprintf("[MCP: %s] %s", serverName, desc)
		}
		tools = append(tools, mcpCachedTool{
			ServerID:           server.ID,
			ServerName:         serverName,
			RemoteName:         tool.Name,
			FullName:           formatMCPToolName(serverName, tool.Name),
			Title:              title,
			Description:        desc,
			Properties:         props,
			Required:           required,
			ReadOnly:           readOnly,
			Destructive:        destructive,
			ConfirmationPolicy: policy,
		})
	}

	sort.Slice(tools, func(i, j int) bool {
		return tools[i].RemoteName < tools[j].RemoteName
	})
	return tools, nil
}

func getMCPServerToolsCached(ctx context.Context, server *model.MCPServer) ([]mcpCachedTool, error) {
	mcpCacheMu.RLock()
	entry, ok := mcpCache[server.ID]
	mcpCacheMu.RUnlock()
	if ok && time.Since(entry.fetchedAt) < mcpToolsCacheTTL {
		return entry.tools, nil
	}

	tools, err := fetchMCPServerTools(ctx, server)
	if err != nil {
		return nil, err
	}

	mcpCacheMu.Lock()
	mcpCache[server.ID] = mcpServerCacheEntry{
		fetchedAt: time.Now(),
		tools:     tools,
	}
	mcpCacheMu.Unlock()
	return tools, nil
}

func TestMCPServerConnection(ctx context.Context, server *model.MCPServer) ([]MCPToolSummary, error) {
	tools, err := fetchMCPServerTools(ctx, server)
	if err != nil {
		return nil, err
	}
	if server.ID > 0 {
		mcpCacheMu.Lock()
		mcpCache[server.ID] = mcpServerCacheEntry{
			fetchedAt: time.Now(),
			tools:     tools,
		}
		mcpCacheMu.Unlock()
	}

	disabledSet := make(map[string]struct{})
	for _, name := range server.NormalizedDisabledTools() {
		disabledSet[name] = struct{}{}
	}

	summaries := make([]MCPToolSummary, 0, len(tools))
	for _, t := range tools {
		_, disabled := disabledSet[t.RemoteName]
		summaries = append(summaries, MCPToolSummary{
			Name:        t.RemoteName,
			FullName:    t.FullName,
			Title:       t.Title,
			Description: strings.TrimPrefix(t.Description, fmt.Sprintf("[MCP: %s] ", t.ServerName)),
			ReadOnly:    t.ReadOnly,
			Destructive: t.Destructive,
			Disabled:    disabled,
		})
	}
	return summaries, nil
}

func loadActiveMCPTools(ctx context.Context, mode string) ([]agentToolDefinition, map[string]mcpCachedTool) {
	servers, err := model.GetEnabledMCPServers()
	if err != nil || len(servers) == 0 {
		return nil, nil
	}

	readOnlyMode := normalizeAIMode(mode) == AIModeReadOnly

	type fetchResult struct {
		server model.MCPServer
		tools  []mcpCachedTool
	}
	results := make([]fetchResult, len(servers))
	var wg sync.WaitGroup
	for i := range servers {
		wg.Add(1)
		go func(idx int, srv model.MCPServer) {
			defer wg.Done()
			tools, err := getMCPServerToolsCached(ctx, &srv)
			if err != nil {
				klog.Warningf("Failed to load tools from MCP server %q (%s): %v", srv.Name, srv.URL, err)
				return
			}
			results[idx] = fetchResult{server: srv, tools: tools}
		}(i, servers[i])
	}
	wg.Wait()

	var defs []agentToolDefinition
	toolMap := make(map[string]mcpCachedTool)
	for _, res := range results {
		if len(res.tools) == 0 {
			continue
		}
		disabledSet := make(map[string]struct{})
		for _, name := range res.server.NormalizedDisabledTools() {
			disabledSet[name] = struct{}{}
		}
		policy := model.NormalizeMCPConfirmationPolicy(res.server.ConfirmationPolicy)
		for _, t := range res.tools {
			if _, disabled := disabledSet[t.RemoteName]; disabled {
				continue
			}
			if readOnlyMode && !t.ReadOnly {
				continue
			}
			t.ConfirmationPolicy = policy
			if _, exists := toolMap[t.FullName]; exists {
				continue
			}
			toolMap[t.FullName] = t
			defs = append(defs, agentToolDefinition{
				Name:        t.FullName,
				Description: t.Description,
				Properties:  t.Properties,
				Required:    t.Required,
			})
		}
	}
	return defs, toolMap
}

func resolveMCPTool(ctx context.Context, fullName string, known map[string]mcpCachedTool) (mcpCachedTool, *model.MCPServer, error) {
	if !isMCPToolName(fullName) {
		return mcpCachedTool{}, nil, fmt.Errorf("not an MCP tool: %s", fullName)
	}
	if tool, ok := known[fullName]; ok {
		server, err := model.GetMCPServerByID(tool.ServerID)
		if err != nil || !server.Enabled {
			return mcpCachedTool{}, nil, fmt.Errorf("MCP server %q is not available", tool.ServerName)
		}
		return tool, server, nil
	}

	rest := strings.TrimPrefix(fullName, mcpToolPrefix)
	serverName, _, ok := strings.Cut(rest, "__")
	if !ok || serverName == "" {
		return mcpCachedTool{}, nil, fmt.Errorf("invalid MCP tool name: %s", fullName)
	}
	server, err := model.GetMCPServerByName(serverName)
	if err != nil || !server.Enabled {
		return mcpCachedTool{}, nil, fmt.Errorf("MCP server %q is not available", serverName)
	}
	tools, err := getMCPServerToolsCached(ctx, server)
	if err != nil {
		return mcpCachedTool{}, nil, fmt.Errorf("failed to load tools from MCP server %q: %w", serverName, err)
	}
	for _, t := range tools {
		if t.FullName == fullName {
			t.ConfirmationPolicy = model.NormalizeMCPConfirmationPolicy(server.ConfirmationPolicy)
			return t, server, nil
		}
	}
	return mcpCachedTool{}, nil, fmt.Errorf("MCP tool %q not found on server %q", fullName, serverName)
}

func mcpToolRequiresConfirmation(ctx context.Context, fullName string, known map[string]mcpCachedTool) bool {
	if !isMCPToolName(fullName) {
		return false
	}
	tool, _, err := resolveMCPTool(ctx, fullName, known)
	if err != nil {
		return false
	}
	switch tool.ConfirmationPolicy {
	case model.MCPConfirmationAlways:
		return true
	case model.MCPConfirmationNever:
		return false
	default:
		return !tool.ReadOnly
	}
}

func executeMCPTool(ctx context.Context, fullName string, args map[string]interface{}, known map[string]mcpCachedTool) (string, bool) {
	tool, server, err := resolveMCPTool(ctx, fullName, known)
	if err != nil {
		return fmt.Sprintf("Error: %v", err), true
	}

	for _, disabled := range server.NormalizedDisabledTools() {
		if disabled == tool.RemoteName {
			return fmt.Sprintf("Error: MCP tool %q is disabled on server %q", tool.RemoteName, server.Name), true
		}
	}

	timeout := time.Duration(model.NormalizeMCPTimeoutSeconds(server.TimeoutSeconds)) * time.Second
	callCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	session, err := connectMCPServer(callCtx, server)
	if err != nil {
		return fmt.Sprintf("Error connecting to MCP server %q: %v", server.Name, err), true
	}
	defer func() { _ = session.Close() }()

	if args == nil {
		args = map[string]interface{}{}
	}
	res, err := session.CallTool(callCtx, &mcp.CallToolParams{
		Name:      tool.RemoteName,
		Arguments: args,
	})
	if err != nil {
		return fmt.Sprintf("Error calling MCP tool %q on server %q: %v", tool.RemoteName, server.Name, err), true
	}

	text := formatMCPCallResult(res)
	return text, res != nil && res.IsError
}

func formatMCPCallResult(res *mcp.CallToolResult) string {
	if res == nil {
		return ""
	}
	var parts []string
	for _, item := range res.Content {
		switch c := item.(type) {
		case *mcp.TextContent:
			if strings.TrimSpace(c.Text) != "" {
				parts = append(parts, c.Text)
			}
		case *mcp.EmbeddedResource:
			if c.Resource != nil {
				if c.Resource.Text != "" {
					parts = append(parts, c.Resource.Text)
				} else if c.Resource.URI != "" {
					parts = append(parts, fmt.Sprintf("[Resource: %s]", c.Resource.URI))
				}
			}
		default:
			if raw, err := json.Marshal(item); err == nil {
				parts = append(parts, string(raw))
			}
		}
	}
	if len(parts) == 0 && res.StructuredContent != nil {
		if raw, err := json.MarshalIndent(res.StructuredContent, "", "  "); err == nil {
			parts = append(parts, string(raw))
		}
	}
	output := strings.Join(parts, "\n")
	if len(output) > maxMCPOutputLength {
		output = output[:maxMCPOutputLength] + "\n... (truncated)"
	}
	return output
}
