package internal

import (
	"crypto/sha256"
	"fmt"
	"os"
	"strings"

	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	"github.com/zxh326/kite/pkg/utils"
	"gopkg.in/yaml.v3"
	"gorm.io/gorm"
	"k8s.io/klog/v2"
)

// KiteConfig represents the external configuration file structure.
type KiteConfig struct {
	SuperUser              *SuperUserConfig `yaml:"superUser"`
	Clusters               []ClusterConfig  `yaml:"clusters"`
	OAuth                  []OAuthConfig    `yaml:"oauth"`
	LDAP                   *LDAPConfig      `yaml:"ldap"`
	AI                     *AIConfig        `yaml:"ai"`
	RBAC                   *RBACConfig      `yaml:"rbac"`
	AllowedImageRegistries []string         `yaml:"allowedImageRegistries"`
}

type AppliedSections map[string]bool

type SuperUserConfig struct {
	Username string `yaml:"username"`
	Password string `yaml:"password"`
}

type ClusterConfig struct {
	Name                      string `yaml:"name"`
	Description               string `yaml:"description"`
	Config                    string `yaml:"config"`
	PrometheusURL             string `yaml:"prometheusURL"`
	InCluster                 bool   `yaml:"inCluster"`
	Impersonate               bool   `yaml:"impersonate"`
	ImpersonateUsernamePrefix string `yaml:"impersonateUsernamePrefix"`
	ImpersonateGroupsPrefix   string `yaml:"impersonateGroupsPrefix"`
	Default                   bool   `yaml:"default"`
}

type OAuthConfig struct {
	Name          string `yaml:"name"`
	ClientID      string `yaml:"clientId"`
	ClientSecret  string `yaml:"clientSecret"`
	AuthURL       string `yaml:"authUrl"`
	TokenURL      string `yaml:"tokenUrl"`
	UserInfoURL   string `yaml:"userInfoUrl"`
	Scopes        string `yaml:"scopes"`
	Issuer        string `yaml:"issuer"`
	Enabled       *bool  `yaml:"enabled"`
	UsernameClaim string `yaml:"usernameClaim"`
	GroupsClaim   string `yaml:"groupsClaim"`
	AllowedGroups string `yaml:"allowedGroups"`
}

type LDAPConfig struct {
	Enabled              bool   `yaml:"enabled"`
	ServerURL            string `yaml:"serverUrl"`
	UseStartTLS          bool   `yaml:"useStartTLS"`
	BindDN               string `yaml:"bindDn"`
	BindPassword         string `yaml:"bindPassword"`
	UserBaseDN           string `yaml:"userBaseDn"`
	UserFilter           string `yaml:"userFilter"`
	UsernameAttribute    string `yaml:"usernameAttribute"`
	DisplayNameAttribute string `yaml:"displayNameAttribute"`
	GroupBaseDN          string `yaml:"groupBaseDn"`
	GroupFilter          string `yaml:"groupFilter"`
	GroupNameAttribute   string `yaml:"groupNameAttribute"`
}

type AIConfig struct {
	Enabled   bool   `yaml:"enabled"`
	Provider  string `yaml:"provider"`
	Model     string `yaml:"model"`
	APIKey    string `yaml:"apiKey"`
	BaseURL   string `yaml:"baseUrl"`
	MaxTokens int    `yaml:"maxTokens"`
}

type RBACConfig struct {
	Roles       []RoleConfig        `yaml:"roles"`
	RoleMapping []RoleMappingConfig `yaml:"roleMapping"`
}

type RoleConfig struct {
	Name        string   `yaml:"name"`
	Description string   `yaml:"description"`
	Clusters    []string `yaml:"clusters"`
	Namespaces  []string `yaml:"namespaces"`
	Resources   []string `yaml:"resources"`
	Verbs       []string `yaml:"verbs"`
}

type RoleMappingConfig struct {
	Name       string   `yaml:"name"`
	Users      []string `yaml:"users"`
	OIDCGroups []string `yaml:"oidcGroups"`
}

// LoadConfigFromFile loads and applies configuration from the given file path.
// Sensitive values can use ${ENV_VAR} placeholders which are expanded from environment variables.
func LoadConfigFromFile(path string) {
	if path == "" {
		return
	}

	cfg, _, err := readConfigFile(path)
	if err != nil {
		klog.Fatalf("%v", err)
		return
	}

	sections := applyConfig(path, cfg)
	common.SetManagedSections(sections)
}

func readConfigFile(path string) (*KiteConfig, [sha256.Size]byte, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, [sha256.Size]byte{}, fmt.Errorf("failed to read config file %s: %w", path, err)
	}
	hash := sha256.Sum256(data)
	tokenized, expandEnv := tokenizeEnvVars(data)

	var root yaml.Node
	if err := yaml.Unmarshal(tokenized, &root); err != nil {
		return nil, hash, fmt.Errorf("failed to parse config file %s: %w", path, err)
	}
	if root.Kind == 0 {
		return &KiteConfig{}, hash, nil
	}
	expandEnvInNode(&root, expandEnv)

	var cfg KiteConfig
	if err := root.Decode(&cfg); err != nil {
		return nil, hash, fmt.Errorf("failed to parse config file %s: %w", path, err)
	}

	return &cfg, hash, nil
}

// tokenizeEnvVars replaces environment placeholders with YAML-safe scalar
// tokens so environment contents never become part of the YAML syntax.
func tokenizeEnvVars(data []byte) ([]byte, *strings.Replacer) {
	raw := string(data)
	prefix := "__KITE_ENV_"
	for strings.Contains(raw, prefix) {
		prefix = "_" + prefix
	}

	var replacements []string
	tokens := make(map[string]string)
	tokenized := os.Expand(raw, func(name string) string {
		token, ok := tokens[name]
		if !ok {
			token = fmt.Sprintf("%s%d_", prefix, len(tokens))
			tokens[name] = token
			replacements = append(replacements, token, os.Getenv(name))
		}
		return token
	})
	return []byte(tokenized), strings.NewReplacer(replacements...)
}

// expandEnvInNode expands scalar placeholders after YAML parsing, including
// mapping keys and explicitly tagged values. Plain implicit strings clear their
// tag so the decoder can resolve expanded booleans and numbers.
func expandEnvInNode(node *yaml.Node, expandEnv *strings.Replacer) {
	switch node.Kind {
	case yaml.DocumentNode, yaml.SequenceNode, yaml.MappingNode:
		for _, child := range node.Content {
			expandEnvInNode(child, expandEnv)
		}
	case yaml.ScalarNode:
		expanded := expandEnv.Replace(node.Value)
		if expanded == node.Value {
			return
		}
		node.Value = expanded
		if node.Style == 0 && node.ShortTag() == "!!str" {
			node.Tag = ""
		}
	}
}

func applyConfig(path string, cfg *KiteConfig) AppliedSections {
	sections := AppliedSections{}
	klog.Infof("Loading configuration from file: %s", path)

	if cfg.Clusters != nil {
		if err := applyClusters(cfg.Clusters); err != nil {
			klog.Errorf("Failed to apply cluster config: %v", err)
		} else {
			sections["clusters"] = true
			klog.Infof("Applied %d cluster(s) from config file", len(cfg.Clusters))
		}
	}

	if cfg.OAuth != nil {
		if err := applyOAuth(cfg.OAuth); err != nil {
			klog.Errorf("Failed to apply OAuth config: %v", err)
		} else {
			sections["oauth"] = true
			klog.Infof("Applied %d OAuth provider(s) from config file", len(cfg.OAuth))
		}
	}

	if cfg.LDAP != nil {
		if err := applyLDAP(cfg.LDAP); err != nil {
			klog.Errorf("Failed to apply LDAP config: %v", err)
		} else {
			sections["ldap"] = true
			klog.Info("Applied LDAP settings from config file")
		}
	}

	if cfg.AI != nil {
		if err := applyAI(cfg.AI); err != nil {
			klog.Errorf("Failed to apply AI config: %v", err)
		} else {
			sections["ai"] = true
			klog.Info("Applied AI settings from config file")
		}
	}

	if cfg.AllowedImageRegistries != nil {
		if err := applyAllowedImageRegistries(cfg.AllowedImageRegistries); err != nil {
			klog.Errorf("Failed to apply allowed image registries config: %v", err)
		} else {
			sections["allowedImageRegistries"] = true
			klog.Infof("Applied %d allowed image registry rule(s) from config file", len(cfg.AllowedImageRegistries))
		}
	}

	if cfg.RBAC != nil {
		if err := applyRBAC(cfg.RBAC); err != nil {
			klog.Errorf("Failed to apply RBAC config: %v", err)
		} else {
			sections["rbac"] = true
			klog.Infof("Applied RBAC config from config file (%d roles, %d mappings)",
				len(cfg.RBAC.Roles), len(cfg.RBAC.RoleMapping))
		}
	}

	// Apply super user AFTER RBAC so the admin role assignment
	// is not wiped by applyRBAC's "delete all assignments" step.
	if cfg.SuperUser != nil && cfg.SuperUser.Username != "" && cfg.SuperUser.Password != "" {
		if err := applySuperUser(cfg.SuperUser); err != nil {
			klog.Errorf("Failed to apply super user config: %v", err)
		} else {
			sections["superUser"] = true
			klog.Infof("Applied super user %q from config file", cfg.SuperUser.Username)
		}
	}

	return sections
}

func applySuperUser(cfg *SuperUserConfig) error {
	existing, err := model.GetUserByUsername(cfg.Username)
	if err == nil {
		// User exists — update password and ensure admin role
		hash, err := utils.HashPassword(cfg.Password)
		if err != nil {
			return err
		}
		existing.Password = hash
		if err := model.DB.Save(existing).Error; err != nil {
			return err
		}
		if err := ensureAdminRole(cfg.Username); err != nil {
			return err
		}
		rbac.TriggerSync()
		return nil
	}

	// User does not exist — create
	u := &model.User{
		Username: cfg.Username,
		Password: cfg.Password,
	}
	if err := model.AddSuperUser(u); err != nil {
		return err
	}
	rbac.TriggerSync()
	return nil
}

// ensureAdminRole ensures the user has an admin role assignment (idempotent).
func ensureAdminRole(username string) error {
	adminRole, err := model.GetRoleByName("admin")
	if err != nil {
		return err
	}
	var count int64
	model.DB.Model(&model.RoleAssignment{}).
		Where("role_id = ? AND subject_type = ? AND subject = ?",
			adminRole.ID, model.SubjectTypeUser, username).
		Count(&count)
	if count > 0 {
		return nil
	}
	return model.DB.Create(&model.RoleAssignment{
		RoleID:      adminRole.ID,
		SubjectType: model.SubjectTypeUser,
		Subject:     username,
	}).Error
}

func applyClusters(clusters []ClusterConfig) error {
	return model.DB.Transaction(func(tx *gorm.DB) error {
		// Delete all existing clusters, then insert from config
		if err := tx.Where("1 = 1").Delete(&model.Cluster{}).Error; err != nil {
			return err
		}

		for _, c := range clusters {
			usernamePrefix := strings.TrimSpace(c.ImpersonateUsernamePrefix)
			groupsPrefix := strings.TrimSpace(c.ImpersonateGroupsPrefix)
			if err := model.ValidateImpersonationPrefixes(usernamePrefix, groupsPrefix); err != nil {
				return fmt.Errorf("cluster %q: %w", c.Name, err)
			}
			cluster := &model.Cluster{
				Name:                      c.Name,
				Description:               c.Description,
				Config:                    model.SecretString(c.Config),
				PrometheusURL:             c.PrometheusURL,
				InCluster:                 c.InCluster,
				Impersonate:               c.Impersonate,
				ImpersonateUsernamePrefix: usernamePrefix,
				ImpersonateGroupsPrefix:   groupsPrefix,
				IsDefault:                 c.Default,
				Enable:                    true,
			}
			if err := tx.Create(cluster).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func applyOAuth(providers []OAuthConfig) error {
	return model.DB.Transaction(func(tx *gorm.DB) error {
		// Delete all existing OAuth providers, then insert from config
		if err := tx.Where("1 = 1").Delete(&model.OAuthProvider{}).Error; err != nil {
			return err
		}

		for _, p := range providers {
			enabled := true
			if p.Enabled != nil {
				enabled = *p.Enabled
			}
			scopes := p.Scopes
			provider := &model.OAuthProvider{
				Name:          model.LowerCaseString(strings.TrimSpace(p.Name)),
				ClientID:      p.ClientID,
				ClientSecret:  model.SecretString(p.ClientSecret),
				AuthURL:       p.AuthURL,
				TokenURL:      p.TokenURL,
				UserInfoURL:   p.UserInfoURL,
				Scopes:        scopes,
				Issuer:        p.Issuer,
				Enabled:       enabled,
				UsernameClaim: p.UsernameClaim,
				GroupsClaim:   p.GroupsClaim,
				AllowedGroups: p.AllowedGroups,
			}
			if err := tx.Create(provider).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func applyLDAP(cfg *LDAPConfig) error {
	setting := &model.LDAPSetting{
		Enabled:              cfg.Enabled,
		ServerURL:            cfg.ServerURL,
		UseStartTLS:          cfg.UseStartTLS,
		BindDN:               cfg.BindDN,
		BindPassword:         model.SecretString(cfg.BindPassword),
		UserBaseDN:           cfg.UserBaseDN,
		UserFilter:           cfg.UserFilter,
		UsernameAttribute:    cfg.UsernameAttribute,
		DisplayNameAttribute: cfg.DisplayNameAttribute,
		GroupBaseDN:          cfg.GroupBaseDN,
		GroupFilter:          cfg.GroupFilter,
		GroupNameAttribute:   cfg.GroupNameAttribute,
	}

	_, err := model.UpdateLDAPSetting(setting)
	return err
}

func applyAI(cfg *AIConfig) error {
	provider := strings.ToLower(strings.TrimSpace(cfg.Provider))
	if provider == "" {
		provider = model.DefaultGeneralAIProvider
	}
	if !model.IsGeneralAIProviderSupported(provider) {
		return fmt.Errorf("unsupported AI provider")
	}
	aiModel := strings.TrimSpace(cfg.Model)
	if aiModel == "" {
		aiModel = model.DefaultGeneralAIModelByProvider(provider)
	}
	apiKey := strings.TrimSpace(cfg.APIKey)
	if cfg.Enabled && apiKey == "" {
		return fmt.Errorf("AI apiKey is required when enabled is true")
	}
	maxTokens := cfg.MaxTokens
	if maxTokens <= 0 {
		maxTokens = 16384
	}

	_, err := model.UpdateGeneralSetting(map[string]interface{}{
		"ai_agent_enabled": cfg.Enabled,
		"ai_provider":      provider,
		"ai_model":         aiModel,
		"ai_api_key":       model.SecretString(apiKey),
		"ai_base_url":      strings.TrimSpace(cfg.BaseURL),
		"ai_max_tokens":    maxTokens,
	})
	return err
}

func applyAllowedImageRegistries(entries []string) error {
	normalized, err := common.NormalizeAllowedImageRegistries(entries)
	if err != nil {
		return err
	}
	_, err = model.UpdateGeneralSetting(map[string]interface{}{
		"allowed_image_registries": model.SliceString(normalized),
	})
	return err
}

func applyRBAC(cfg *RBACConfig) error {
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		// Delete all non-system roles and their assignments
		if err := tx.Where("is_system = ?", false).Delete(&model.Role{}).Error; err != nil {
			return err
		}

		// Delete all role assignments (including system role assignments, they'll be re-created from config)
		if err := tx.Where("1 = 1").Delete(&model.RoleAssignment{}).Error; err != nil {
			return err
		}

		// Upsert roles from config
		for _, r := range cfg.Roles {
			var existing model.Role
			if err := tx.Where("name = ?", r.Name).First(&existing).Error; err == nil {
				// Update existing role (likely a system role)
				existing.Description = r.Description
				existing.Clusters = r.Clusters
				existing.Namespaces = r.Namespaces
				existing.Resources = r.Resources
				existing.Verbs = r.Verbs
				if err := tx.Save(&existing).Error; err != nil {
					return err
				}
			} else {
				// Create new role
				role := &model.Role{
					Name:        r.Name,
					Description: r.Description,
					Clusters:    r.Clusters,
					Namespaces:  r.Namespaces,
					Resources:   r.Resources,
					Verbs:       r.Verbs,
				}
				if err := tx.Create(role).Error; err != nil {
					return err
				}
			}
		}

		// Apply role mappings
		for _, m := range cfg.RoleMapping {
			var role model.Role
			if err := tx.Where("name = ?", m.Name).First(&role).Error; err != nil {
				klog.Warningf("Role %q not found for mapping, skipping", m.Name)
				continue
			}
			for _, user := range m.Users {
				assignment := &model.RoleAssignment{
					RoleID:      role.ID,
					SubjectType: model.SubjectTypeUser,
					Subject:     user,
				}
				if err := tx.Create(assignment).Error; err != nil {
					return err
				}
			}
			for _, group := range m.OIDCGroups {
				assignment := &model.RoleAssignment{
					RoleID:      role.ID,
					SubjectType: model.SubjectTypeGroup,
					Subject:     group,
				}
				if err := tx.Create(assignment).Error; err != nil {
					return err
				}
			}
		}

		return nil
	})
	if err != nil {
		return err
	}

	// Trigger RBAC sync to update in-memory cache (outside transaction)
	rbac.TriggerSync()
	return nil
}
