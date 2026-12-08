package model

import (
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"strings"
)

const (
	MCPTransportStreamableHTTP = "streamable_http"
	MCPTransportSSE            = "sse"

	MCPConfirmationNonReadOnly = "non_read_only"
	MCPConfirmationAlways      = "always"
	MCPConfirmationNever       = "never"

	DefaultMCPTimeoutSeconds = 30
	MinMCPTimeoutSeconds     = 5
	MaxMCPTimeoutSeconds     = 300
)

var mcpServerNamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)

type MCPServer struct {
	Model
	Name               LowerCaseString `json:"name" gorm:"type:varchar(64);uniqueIndex;not null"`
	URL                string          `json:"url" gorm:"type:varchar(2048);not null"`
	Transport          string          `json:"transport" gorm:"type:varchar(32);not null;default:'streamable_http'"`
	Headers            SecretString    `json:"-" gorm:"type:text"`
	Enabled            bool            `json:"enabled" gorm:"type:boolean;not null;default:true"`
	TimeoutSeconds     int             `json:"timeoutSeconds" gorm:"type:integer;not null;default:30"`
	ConfirmationPolicy string          `json:"confirmationPolicy" gorm:"type:varchar(32);not null;default:'non_read_only'"`
	DisabledTools      SliceString     `json:"disabledTools" gorm:"type:text"`
	Description        string          `json:"description" gorm:"type:varchar(500)"`
}

func NormalizeMCPServerName(name string) string {
	return strings.ToLower(strings.TrimSpace(name))
}

func ValidateMCPServerName(name string) error {
	normalized := NormalizeMCPServerName(name)
	if normalized == "" {
		return errors.New("server name is required")
	}
	if strings.Contains(normalized, "__") {
		return errors.New("server name cannot contain '__'")
	}
	if !mcpServerNamePattern.MatchString(normalized) {
		return errors.New("server name must start with a letter or digit and contain only lowercase letters, digits, '-' or '_'")
	}
	return nil
}

func ValidateMCPServerURL(rawURL string) error {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return errors.New("server URL is required")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" {
		return errors.New("invalid server URL")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return errors.New("server URL must use http or https")
	}
	return nil
}

func NormalizeMCPTransport(transport string) string {
	switch strings.ToLower(strings.TrimSpace(transport)) {
	case MCPTransportSSE:
		return MCPTransportSSE
	default:
		return MCPTransportStreamableHTTP
	}
}

func IsValidMCPTransport(transport string) bool {
	switch strings.ToLower(strings.TrimSpace(transport)) {
	case "", MCPTransportStreamableHTTP, MCPTransportSSE:
		return true
	default:
		return false
	}
}

func NormalizeMCPConfirmationPolicy(policy string) string {
	switch strings.ToLower(strings.TrimSpace(policy)) {
	case MCPConfirmationAlways:
		return MCPConfirmationAlways
	case MCPConfirmationNever:
		return MCPConfirmationNever
	default:
		return MCPConfirmationNonReadOnly
	}
}

func IsValidMCPConfirmationPolicy(policy string) bool {
	switch strings.ToLower(strings.TrimSpace(policy)) {
	case "", MCPConfirmationNonReadOnly, MCPConfirmationAlways, MCPConfirmationNever:
		return true
	default:
		return false
	}
}

func NormalizeMCPTimeoutSeconds(timeout int) int {
	if timeout <= 0 {
		return DefaultMCPTimeoutSeconds
	}
	if timeout < MinMCPTimeoutSeconds {
		return MinMCPTimeoutSeconds
	}
	if timeout > MaxMCPTimeoutSeconds {
		return MaxMCPTimeoutSeconds
	}
	return timeout
}

func (s *MCPServer) ParsedHeaders() map[string]string {
	raw := strings.TrimSpace(string(s.Headers))
	if raw == "" {
		return nil
	}
	var headers map[string]string
	if err := json.Unmarshal([]byte(raw), &headers); err != nil {
		return nil
	}
	return headers
}

func (s *MCPServer) NormalizedDisabledTools() []string {
	out := make([]string, 0, len(s.DisabledTools))
	seen := make(map[string]struct{}, len(s.DisabledTools))
	for _, item := range s.DisabledTools {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		if _, ok := seen[trimmed]; ok {
			continue
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func EncodeMCPHeaders(headers map[string]string) (SecretString, error) {
	cleaned := make(map[string]string)
	for k, v := range headers {
		key := strings.TrimSpace(k)
		if key == "" {
			continue
		}
		cleaned[key] = v
	}
	if len(cleaned) == 0 {
		return "", nil
	}
	raw, err := json.Marshal(cleaned)
	if err != nil {
		return "", err
	}
	return SecretString(raw), nil
}

func GetAllMCPServers() ([]MCPServer, error) {
	var servers []MCPServer
	if DB == nil {
		return servers, nil
	}
	err := DB.Order("id ASC").Find(&servers).Error
	return servers, err
}

func GetEnabledMCPServers() ([]MCPServer, error) {
	var servers []MCPServer
	if DB == nil {
		return servers, nil
	}
	err := DB.Where("enabled = ?", true).Order("id ASC").Find(&servers).Error
	return servers, err
}

func GetMCPServerByID(id uint) (*MCPServer, error) {
	var server MCPServer
	if err := DB.First(&server, id).Error; err != nil {
		return nil, err
	}
	return &server, nil
}

func GetMCPServerByName(name string) (*MCPServer, error) {
	var server MCPServer
	if err := DB.Where("name = ?", NormalizeMCPServerName(name)).First(&server).Error; err != nil {
		return nil, err
	}
	return &server, nil
}

func CreateMCPServer(server *MCPServer) error {
	return DB.Create(server).Error
}

func UpdateMCPServer(server *MCPServer, updates map[string]interface{}) error {
	return DB.Model(server).Updates(updates).Error
}

func DeleteMCPServer(id uint) error {
	return DB.Delete(&MCPServer{}, id).Error
}
