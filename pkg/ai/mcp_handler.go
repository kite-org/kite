package ai

import (
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/model"
	"gorm.io/gorm"
)

type MCPServerResponse struct {
	ID                 uint     `json:"id"`
	Name               string   `json:"name"`
	URL                string   `json:"url"`
	Transport          string   `json:"transport"`
	HeaderKeys         []string `json:"headerKeys"`
	Enabled            bool     `json:"enabled"`
	TimeoutSeconds     int      `json:"timeoutSeconds"`
	ConfirmationPolicy string   `json:"confirmationPolicy"`
	DisabledTools      []string `json:"disabledTools"`
	Description        string   `json:"description"`
	CreatedAt          string   `json:"createdAt"`
	UpdatedAt          string   `json:"updatedAt"`
}

type MCPServerUpsertRequest struct {
	Name               string             `json:"name"`
	URL                string             `json:"url"`
	Transport          string             `json:"transport"`
	Headers            *map[string]string `json:"headers,omitempty"`
	ClearHeaders       bool               `json:"clearHeaders,omitempty"`
	Enabled            *bool              `json:"enabled,omitempty"`
	TimeoutSeconds     *int               `json:"timeoutSeconds,omitempty"`
	ConfirmationPolicy string             `json:"confirmationPolicy,omitempty"`
	DisabledTools      *[]string          `json:"disabledTools,omitempty"`
	Description        *string            `json:"description,omitempty"`
}

type MCPServerTestRequest struct {
	ID             uint               `json:"id,omitempty"`
	Name           string             `json:"name"`
	URL            string             `json:"url"`
	Transport      string             `json:"transport"`
	Headers        *map[string]string `json:"headers,omitempty"`
	ClearHeaders   bool               `json:"clearHeaders,omitempty"`
	TimeoutSeconds *int               `json:"timeoutSeconds,omitempty"`
	DisabledTools  []string           `json:"disabledTools,omitempty"`
}

func toMCPServerResponse(s model.MCPServer) MCPServerResponse {
	headers := s.ParsedHeaders()
	headerKeys := make([]string, 0, len(headers))
	for k := range headers {
		headerKeys = append(headerKeys, k)
	}
	sort.Strings(headerKeys)

	return MCPServerResponse{
		ID:                 s.ID,
		Name:               string(s.Name),
		URL:                s.URL,
		Transport:          model.NormalizeMCPTransport(s.Transport),
		HeaderKeys:         headerKeys,
		Enabled:            s.Enabled,
		TimeoutSeconds:     model.NormalizeMCPTimeoutSeconds(s.TimeoutSeconds),
		ConfirmationPolicy: model.NormalizeMCPConfirmationPolicy(s.ConfirmationPolicy),
		DisabledTools:      s.NormalizedDisabledTools(),
		Description:        s.Description,
		CreatedAt:          s.CreatedAt.Format("2006-01-02T15:04:05Z07:00"),
		UpdatedAt:          s.UpdatedAt.Format("2006-01-02T15:04:05Z07:00"),
	}
}

func HandleListMCPServers(c *gin.Context) {
	servers, err := model.GetAllMCPServers()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to list MCP servers: %v", err)})
		return
	}
	resp := make([]MCPServerResponse, 0, len(servers))
	for _, s := range servers {
		resp = append(resp, toMCPServerResponse(s))
	}
	c.JSON(http.StatusOK, gin.H{"servers": resp})
}

func HandleCreateMCPServer(c *gin.Context) {
	var req MCPServerUpsertRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid request: %v", err)})
		return
	}
	if err := model.ValidateMCPServerName(req.Name); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := model.ValidateMCPServerURL(req.URL); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if !model.IsValidMCPTransport(req.Transport) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "transport must be 'streamable_http' or 'sse'"})
		return
	}
	if !model.IsValidMCPConfirmationPolicy(req.ConfirmationPolicy) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "confirmationPolicy must be 'non_read_only', 'always', or 'never'"})
		return
	}

	var encodedHeaders model.SecretString
	if req.Headers != nil && !req.ClearHeaders {
		var err error
		encodedHeaders, err = model.EncodeMCPHeaders(*req.Headers)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid headers: %v", err)})
			return
		}
	}

	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	timeout := model.DefaultMCPTimeoutSeconds
	if req.TimeoutSeconds != nil {
		timeout = model.NormalizeMCPTimeoutSeconds(*req.TimeoutSeconds)
	}
	var disabledTools model.SliceString
	if req.DisabledTools != nil {
		disabledTools = model.SliceString(*req.DisabledTools)
	}
	desc := ""
	if req.Description != nil {
		desc = strings.TrimSpace(*req.Description)
	}

	server := &model.MCPServer{
		Name:               model.LowerCaseString(model.NormalizeMCPServerName(req.Name)),
		URL:                strings.TrimSpace(req.URL),
		Transport:          model.NormalizeMCPTransport(req.Transport),
		Headers:            encodedHeaders,
		Enabled:            enabled,
		TimeoutSeconds:     timeout,
		ConfirmationPolicy: model.NormalizeMCPConfirmationPolicy(req.ConfirmationPolicy),
		DisabledTools:      disabledTools,
		Description:        desc,
	}
	if err := model.CreateMCPServer(server); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") || strings.Contains(strings.ToLower(err.Error()), "duplicate") {
			c.JSON(http.StatusConflict, gin.H{"error": fmt.Sprintf("MCP server %q already exists", server.Name)})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to create MCP server: %v", err)})
		return
	}
	InvalidateMCPCache(server.ID)
	c.JSON(http.StatusCreated, toMCPServerResponse(*server))
}

func HandleUpdateMCPServer(c *gin.Context) {
	id, err := parseUintParam(c, "id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid MCP server ID"})
		return
	}
	existing, err := model.GetMCPServerByID(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "MCP server not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to load MCP server: %v", err)})
		return
	}

	var req MCPServerUpsertRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid request: %v", err)})
		return
	}

	updates := map[string]interface{}{}
	if strings.TrimSpace(req.Name) != "" {
		if err := model.ValidateMCPServerName(req.Name); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		updates["name"] = model.LowerCaseString(model.NormalizeMCPServerName(req.Name))
	}
	if strings.TrimSpace(req.URL) != "" {
		if err := model.ValidateMCPServerURL(req.URL); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		updates["url"] = strings.TrimSpace(req.URL)
	}
	if strings.TrimSpace(req.Transport) != "" {
		if !model.IsValidMCPTransport(req.Transport) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "transport must be 'streamable_http' or 'sse'"})
			return
		}
		updates["transport"] = model.NormalizeMCPTransport(req.Transport)
	}
	if req.ConfirmationPolicy != "" {
		if !model.IsValidMCPConfirmationPolicy(req.ConfirmationPolicy) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "confirmationPolicy must be 'non_read_only', 'always', or 'never'"})
			return
		}
		updates["confirmation_policy"] = model.NormalizeMCPConfirmationPolicy(req.ConfirmationPolicy)
	}
	if req.ClearHeaders {
		updates["headers"] = model.SecretString("")
	} else if req.Headers != nil {
		encoded, err := model.EncodeMCPHeaders(*req.Headers)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid headers: %v", err)})
			return
		}
		updates["headers"] = encoded
	}
	if req.Enabled != nil {
		updates["enabled"] = *req.Enabled
	}
	if req.TimeoutSeconds != nil {
		updates["timeout_seconds"] = model.NormalizeMCPTimeoutSeconds(*req.TimeoutSeconds)
	}
	if req.DisabledTools != nil {
		updates["disabled_tools"] = model.SliceString(*req.DisabledTools)
	}
	if req.Description != nil {
		updates["description"] = strings.TrimSpace(*req.Description)
	}

	if len(updates) > 0 {
		if err := model.UpdateMCPServer(existing, updates); err != nil {
			if strings.Contains(strings.ToLower(err.Error()), "unique") || strings.Contains(strings.ToLower(err.Error()), "duplicate") {
				c.JSON(http.StatusConflict, gin.H{"error": "MCP server name already exists"})
				return
			}
			c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to update MCP server: %v", err)})
			return
		}
	}

	InvalidateMCPCache(id)
	updated, err := model.GetMCPServerByID(id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to reload MCP server: %v", err)})
		return
	}
	c.JSON(http.StatusOK, toMCPServerResponse(*updated))
}

func HandleDeleteMCPServer(c *gin.Context) {
	id, err := parseUintParam(c, "id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid MCP server ID"})
		return
	}
	if err := model.DeleteMCPServer(id); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to delete MCP server: %v", err)})
		return
	}
	InvalidateMCPCache(id)
	c.JSON(http.StatusOK, gin.H{"message": "MCP server deleted"})
}

func HandleTestMCPServerByID(c *gin.Context) {
	id, err := parseUintParam(c, "id")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid MCP server ID"})
		return
	}
	server, err := model.GetMCPServerByID(id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "MCP server not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to load MCP server: %v", err)})
		return
	}
	tools, err := TestMCPServerConnection(c.Request.Context(), server)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": fmt.Sprintf("Failed to connect to MCP server: %v", err)})
		return
	}
	c.JSON(http.StatusOK, gin.H{"tools": tools})
}

func HandleTestMCPServerConfig(c *gin.Context) {
	var req MCPServerTestRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid request: %v", err)})
		return
	}
	if err := model.ValidateMCPServerURL(req.URL); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if !model.IsValidMCPTransport(req.Transport) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "transport must be 'streamable_http' or 'sse'"})
		return
	}

	var headers model.SecretString
	if !req.ClearHeaders {
		if req.Headers != nil {
			var err error
			headers, err = model.EncodeMCPHeaders(*req.Headers)
			if err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid headers: %v", err)})
				return
			}
		} else if req.ID > 0 {
			if existing, err := model.GetMCPServerByID(req.ID); err == nil {
				headers = existing.Headers
			}
		}
	}

	name := model.NormalizeMCPServerName(req.Name)
	if name == "" {
		name = "preview"
	}
	timeout := model.DefaultMCPTimeoutSeconds
	if req.TimeoutSeconds != nil {
		timeout = model.NormalizeMCPTimeoutSeconds(*req.TimeoutSeconds)
	}

	tempServer := &model.MCPServer{
		Name:           model.LowerCaseString(name),
		URL:            strings.TrimSpace(req.URL),
		Transport:      model.NormalizeMCPTransport(req.Transport),
		Headers:        headers,
		TimeoutSeconds: timeout,
		DisabledTools:  model.SliceString(req.DisabledTools),
	}
	tools, err := TestMCPServerConnection(c.Request.Context(), tempServer)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": fmt.Sprintf("Failed to connect to MCP server: %v", err)})
		return
	}
	c.JSON(http.StatusOK, gin.H{"tools": tools})
}

func parseUintParam(c *gin.Context, key string) (uint, error) {
	val, err := strconv.ParseUint(strings.TrimSpace(c.Param(key)), 10, 64)
	if err != nil || val == 0 {
		return 0, errors.New("invalid id")
	}
	return uint(val), nil
}
