package cluster

import (
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/clusteragent"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"k8s.io/client-go/tools/clientcmd"
)

var (
	errPrometheusUsernameRequired = errors.New("prometheus username is required when password is set")
	errPrometheusPasswordRequired = errors.New("prometheus password is required when username is set")
)

// clusterAgentServerURL derives the Kite server URL from the request context,
// using common.Host / X-Forwarded-Host / request host and common.Base.
func clusterAgentServerURL(c *gin.Context) string {
	scheme := c.Scheme()
	host := strings.TrimSpace(common.Host)
	if host == "" {
		host = strings.TrimSpace(c.GetHeader("X-Forwarded-Host"))
		if host == "" {
			host = c.Request.Host
		}
	}
	if !strings.HasPrefix(host, "http://") && !strings.HasPrefix(host, "https://") {
		host = scheme + "://" + host
	}
	return fmt.Sprintf("%s%s", strings.TrimRight(host, "/"), common.Base)
}

func (cm *ClusterManager) ListClustersForUser(user model.User) []common.ClusterInfo {
	clusters := cm.snapshotState()
	result := make([]common.ClusterInfo, 0, len(clusters))
	for name, info := range clusters {
		if rbac.CanAccessCluster(user, name) {
			result = append(result, info)
		}
	}
	sort.Slice(result, func(i, j int) bool {
		return result[i].Name < result[j].Name
	})
	return result
}

func (cm *ClusterManager) GetClusters(c *gin.Context) {
	user := c.MustGet("user").(model.User)
	c.JSON(http.StatusOK, cm.ListClustersForUser(user))
}

func (cm *ClusterManager) GetClusterList(c *gin.Context) {
	clusters, err := model.ListClusters()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	states := cm.snapshotState()
	result := make([]gin.H, 0, len(clusters))
	for _, cluster := range clusters {
		clusterInfo := gin.H{
			"id":                        cluster.ID,
			"name":                      cluster.Name,
			"description":               cluster.Description,
			"enabled":                   cluster.Enable,
			"inCluster":                 cluster.InCluster,
			"clusterAgent":              cluster.ClusterAgent,
			"connected":                 cluster.ClusterAgent && cm.clusterAgentManager.Connected(cluster.ID),
			"impersonate":               cluster.Impersonate,
			"impersonateUsernamePrefix": cluster.ImpersonateUsernamePrefix,
			"impersonateGroupsPrefix":   cluster.ImpersonateGroupsPrefix,
			"isDefault":                 cluster.IsDefault,
			"prometheusURL":             cluster.PrometheusURL,
			"prometheusUsername":        cluster.PrometheusUsername,
			"config":                    "",
		}
		if cluster.ClusterAgent {
			clusterInfo["clusterAgentVersion"] = cm.clusterAgentManager.Version(cluster.ID)
		}

		if state, ok := states[cluster.Name]; ok {
			if state.Error != "" {
				clusterInfo["error"] = state.Error
			} else if !state.Syncing {
				clusterInfo["version"] = state.Version
			}
		}

		result = append(result, clusterInfo)
	}

	c.JSON(http.StatusOK, result)
}

func (cm *ClusterManager) CreateCluster(c *gin.Context) {
	if common.IsSectionManaged("clusters") {
		c.JSON(http.StatusForbidden, gin.H{"error": common.ManagedSectionError})
		return
	}

	var req struct {
		Name                      string `json:"name" binding:"required"`
		Description               string `json:"description"`
		Config                    string `json:"config"`
		PrometheusURL             string `json:"prometheusURL"`
		PrometheusUsername        string `json:"prometheusUsername"`
		PrometheusPassword        string `json:"prometheusPassword"`
		InCluster                 bool   `json:"inCluster"`
		ClusterAgent              bool   `json:"clusterAgent"`
		Impersonate               bool   `json:"impersonate"`
		ImpersonateUsernamePrefix string `json:"impersonateUsernamePrefix"`
		ImpersonateGroupsPrefix   string `json:"impersonateGroupsPrefix"`
		IsDefault                 bool   `json:"isDefault"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	req.ImpersonateUsernamePrefix = strings.TrimSpace(req.ImpersonateUsernamePrefix)
	req.ImpersonateGroupsPrefix = strings.TrimSpace(req.ImpersonateGroupsPrefix)
	if err := model.ValidateImpersonationPrefixes(req.ImpersonateUsernamePrefix, req.ImpersonateGroupsPrefix); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	var err error
	req.PrometheusUsername, req.PrometheusPassword, err = model.NormalizePrometheusCredentials(req.PrometheusUsername, req.PrometheusPassword)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if req.ClusterAgent {
		req.InCluster = false
		req.Config = ""
	}
	if err := model.ValidatePrometheusAuth(req.PrometheusUsername, req.PrometheusURL, req.Impersonate, req.InCluster, req.ClusterAgent); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if _, err := model.GetClusterByName(req.Name); err == nil {
		c.JSON(http.StatusConflict, gin.H{"error": "cluster already exists"})
		return
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	if req.IsDefault {
		if err := model.ClearDefaultCluster(); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	}

	var clusterAgentToken string
	var clusterAgentTokenHash string
	var clusterAgentPublicKey string
	var clusterAgentPrivateKey string
	var clusterAgentManifestGrant string
	if req.ClusterAgent {
		var err error
		clusterAgentToken, clusterAgentTokenHash, err = clusteragent.NewToken()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		clusterAgentPublicKey, clusterAgentPrivateKey, err = clusteragent.NewRegistrationKeyPair()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		clusterAgentManifestGrant, err = cm.clusterAgentManager.CreateManifestGrant(clusterAgentToken)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	}

	cluster := &model.Cluster{
		Name:                      req.Name,
		Description:               req.Description,
		Config:                    model.SecretString(req.Config),
		PrometheusURL:             req.PrometheusURL,
		PrometheusUsername:        req.PrometheusUsername,
		PrometheusPassword:        model.SecretString(req.PrometheusPassword),
		InCluster:                 req.InCluster,
		ClusterAgent:              req.ClusterAgent,
		ClusterAgentTokenHash:     clusterAgentTokenHash,
		ClusterAgentPublicKey:     clusterAgentPublicKey,
		ClusterAgentPrivateKey:    model.SecretString(clusterAgentPrivateKey),
		Impersonate:               req.Impersonate,
		ImpersonateUsernamePrefix: req.ImpersonateUsernamePrefix,
		ImpersonateGroupsPrefix:   req.ImpersonateGroupsPrefix,
		IsDefault:                 req.IsDefault,
		Enable:                    true,
	}

	if err := model.AddCluster(cluster); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	cm.Sync()

	result := gin.H{
		"id":      cluster.ID,
		"message": "cluster created successfully",
	}
	if req.ClusterAgent {
		serverURL := clusterAgentServerURL(c)
		result["clusterAgentServer"] = serverURL
		result["clusterAgentToken"] = clusterAgentToken
		result["clusterAgentPublicKey"] = clusterAgentPublicKey
		result["clusterAgentManifestURL"] = fmt.Sprintf("%s/api/v1/cluster-agent/manifest?grant=%s", strings.TrimRight(serverURL, "/"), clusterAgentManifestGrant)
	}
	c.JSON(http.StatusCreated, result)
}

func (cm *ClusterManager) UpdateCluster(c *gin.Context) {
	if common.IsSectionManaged("clusters") {
		c.JSON(http.StatusForbidden, gin.H{"error": common.ManagedSectionError})
		return
	}

	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid cluster id"})
		return
	}

	var req struct {
		Name                      string  `json:"name"`
		Description               string  `json:"description"`
		Config                    string  `json:"config"`
		PrometheusURL             string  `json:"prometheusURL"`
		PrometheusUsername        *string `json:"prometheusUsername"`
		PrometheusPassword        *string `json:"prometheusPassword"`
		InCluster                 *bool   `json:"inCluster"`
		Impersonate               *bool   `json:"impersonate"`
		ImpersonateUsernamePrefix string  `json:"impersonateUsernamePrefix"`
		ImpersonateGroupsPrefix   string  `json:"impersonateGroupsPrefix"`
		IsDefault                 *bool   `json:"isDefault"`
		Enabled                   *bool   `json:"enabled"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	req.ImpersonateUsernamePrefix = strings.TrimSpace(req.ImpersonateUsernamePrefix)
	req.ImpersonateGroupsPrefix = strings.TrimSpace(req.ImpersonateGroupsPrefix)
	if err := model.ValidateImpersonationPrefixes(req.ImpersonateUsernamePrefix, req.ImpersonateGroupsPrefix); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	cluster, err := model.GetClusterByID(uint(id))
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "cluster not found"})
		} else {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		}
		return
	}

	if cluster.ClusterAgent {
		inCluster := false
		req.InCluster = &inCluster
		req.Config = ""
	}

	updates := map[string]interface{}{
		"description":                 req.Description,
		"prometheus_url":              req.PrometheusURL,
		"impersonate_username_prefix": req.ImpersonateUsernamePrefix,
		"impersonate_groups_prefix":   req.ImpersonateGroupsPrefix,
	}

	credentialUpdates, passwordOnly, preserveStoredPassword, err := prometheusCredentialUpdates(req.PrometheusUsername, req.PrometheusPassword, cluster)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	for key, value := range credentialUpdates {
		updates[key] = value
	}
	resultingPrometheusUsername := cluster.PrometheusUsername
	if req.PrometheusUsername != nil {
		resultingPrometheusUsername = strings.TrimSpace(*req.PrometheusUsername)
	}
	resultingImpersonate := cluster.Impersonate
	if req.Impersonate != nil {
		resultingImpersonate = *req.Impersonate
	}
	resultingInCluster := cluster.InCluster
	if req.InCluster != nil {
		resultingInCluster = *req.InCluster
	}
	if cluster.ClusterAgent {
		resultingInCluster = false
	}
	if err := model.ValidatePrometheusAuth(resultingPrometheusUsername, req.PrometheusURL, resultingImpersonate, resultingInCluster, cluster.ClusterAgent); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if req.InCluster != nil {
		updates["in_cluster"] = *req.InCluster
	}
	if req.Impersonate != nil {
		updates["impersonate"] = *req.Impersonate
	}
	if req.IsDefault != nil {
		updates["is_default"] = *req.IsDefault
	}
	if req.Enabled != nil {
		updates["enable"] = *req.Enabled
	}

	if req.Name != "" && req.Name != cluster.Name {
		updates["name"] = req.Name
	}

	if req.Config != "" {
		updates["config"] = model.SecretString(req.Config)
	}

	clearDefault := req.IsDefault != nil && *req.IsDefault && !cluster.IsDefault
	err = updateClusterWithCredentialGuard(cluster, updates, clearDefault, passwordOnly, preserveStoredPassword)
	if err != nil {
		if errors.Is(err, errPrometheusUsernameRequired) || errors.Is(err, errPrometheusPasswordRequired) {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	cm.Sync()

	c.JSON(http.StatusOK, gin.H{"message": "cluster updated successfully"})
}

func updateClusterWithCredentialGuard(cluster *model.Cluster, updates map[string]interface{}, clearDefault, passwordOnly, preserveStoredPassword bool) error {
	return model.DB.Transaction(func(tx *gorm.DB) error {
		if clearDefault {
			if err := tx.Model(&model.Cluster{}).Where("is_default = ?", true).Update("is_default", false).Error; err != nil {
				return err
			}
		}
		if passwordOnly || preserveStoredPassword {
			var current model.Cluster
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id", "prometheus_username", "prometheus_password").First(&current, cluster.ID).Error; err != nil {
				return err
			}
			if passwordOnly && current.PrometheusUsername == "" {
				return errPrometheusUsernameRequired
			}
			if preserveStoredPassword && current.PrometheusPassword == "" {
				return errPrometheusPasswordRequired
			}
		}
		return tx.Model(cluster).Updates(updates).Error
	})
}

func prometheusCredentialUpdates(username, password *string, cluster *model.Cluster) (map[string]interface{}, bool, bool, error) {
	updates := make(map[string]interface{})
	if username != nil {
		prometheusUsername := strings.TrimSpace(*username)
		updates["prometheus_username"] = prometheusUsername
		switch {
		case prometheusUsername == "":
			if password != nil && *password != "" {
				return nil, false, false, errors.New("prometheus username is required when password is set")
			}
			updates["prometheus_password"] = model.SecretString("")
			return updates, false, false, nil
		case password != nil && *password != "":
			updates["prometheus_password"] = model.SecretString(*password)
			return updates, false, false, nil
		case cluster.PrometheusPassword == "":
			return nil, false, false, errors.New("prometheus password is required when username is set")
		default:
			return updates, false, true, nil
		}
	}
	if password != nil && *password != "" {
		if cluster.PrometheusUsername == "" {
			return nil, false, false, errors.New("prometheus username is required when password is set")
		}
		updates["prometheus_password"] = model.SecretString(*password)
		return updates, true, false, nil
	}
	return updates, false, false, nil
}

func (cm *ClusterManager) DeleteCluster(c *gin.Context) {
	if common.IsSectionManaged("clusters") {
		c.JSON(http.StatusForbidden, gin.H{"error": common.ManagedSectionError})
		return
	}

	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid cluster id"})
		return
	}

	cluster, err := model.GetClusterByID(uint(id))
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "cluster not found"})
		} else {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		}
		return
	}

	if cluster.IsDefault {
		c.JSON(http.StatusBadRequest, gin.H{"error": "cannot delete default cluster"})
		return
	}

	if err := model.DeleteCluster(cluster); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if cluster.ClusterAgent {
		cm.clusterAgentManager.Disconnect(cluster.ID)
	}

	cm.Sync()

	c.JSON(http.StatusOK, gin.H{"message": "cluster deleted successfully"})
}

func (cm *ClusterManager) ConnectClusterAgent(c *gin.Context) {
	cm.clusterAgentManager.ServeHTTP(c.Writer, c.Request)
}

func (cm *ClusterManager) RegisterClusterAgent(c *gin.Context) {
	cm.clusterAgentManager.Register(c.Writer, c.Request)
}

func (cm *ClusterManager) GetClusterAgentManifest(c *gin.Context) {
	grant := strings.TrimSpace(c.Query("grant"))
	token, err := cm.clusterAgentManager.ResolveManifestGrant(grant)
	if errors.Is(err, clusteragent.ErrInvalidManifestGrant) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired manifest grant"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to validate manifest grant"})
		return
	}
	if token == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired manifest grant"})
		return
	}
	publicKey, err := cm.clusterAgentManager.RegistrationPublicKey(token)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to load cluster agent registration key"})
		return
	}
	if publicKey == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired manifest grant"})
		return
	}
	serverURL := clusterAgentServerURL(c)
	image := model.DefaultGeneralClusterAgentImageValue()
	if setting, err := model.GetGeneralSetting(); err == nil && setting != nil && setting.ClusterAgentImage != "" {
		image = setting.ClusterAgentImage
	}
	manifest := clusteragent.GenerateManifest(serverURL, token, publicKey, image)
	c.Header("Cache-Control", "no-store")
	c.Header("Content-Disposition", `attachment; filename="kite-cluster-agent.yaml"`)
	c.Data(http.StatusOK, "text/yaml; charset=utf-8", []byte(manifest))
}

func (cm *ClusterManager) ImportClustersFromKubeconfig(c *gin.Context) {
	if common.IsSectionManaged("clusters") {
		c.JSON(http.StatusForbidden, gin.H{"error": common.ManagedSectionError})
		return
	}

	var clusterReq common.ImportClustersRequest
	if err := c.ShouldBindJSON(&clusterReq); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if !clusterReq.InCluster && clusterReq.Config == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "config is required when inCluster is false"})
		return
	}

	cc, err := model.CountClusters()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if clusterReq.InCluster && cc > 0 {
		c.JSON(http.StatusForbidden, gin.H{"error": "in-cluster import not allowed when clusters exist"})
		return
	}

	if clusterReq.InCluster {
		// In-cluster config
		cluster := &model.Cluster{
			Name:        "in-cluster",
			InCluster:   true,
			Description: "Kubernetes in-cluster config",
			IsDefault:   true,
			Enable:      true,
		}
		if err := model.AddCluster(cluster); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		cm.Sync()
		c.JSON(http.StatusCreated, gin.H{
			"message":       fmt.Sprintf("imported %d clusters successfully", 1),
			"importedCount": 1,
		})
		return
	}

	kubeconfig, err := clientcmd.Load([]byte(clusterReq.Config))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	importedCount := ImportClustersFromKubeconfig(kubeconfig, cc == 0)
	cm.Sync()
	c.JSON(http.StatusCreated, gin.H{
		"message":       fmt.Sprintf("imported %d clusters successfully", importedCount),
		"importedCount": importedCount,
	})
}
