package main

import (
	"net/http"

	"github.com/gin-gonic/gin"
	promclient "github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/zxh326/kite/pkg/ai"
	"github.com/zxh326/kite/pkg/apikeys"
	"github.com/zxh326/kite/pkg/audit"
	"github.com/zxh326/kite/pkg/auth"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/helm"
	"github.com/zxh326/kite/pkg/images"
	"github.com/zxh326/kite/pkg/metrics"
	"github.com/zxh326/kite/pkg/middleware"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/plugins"
	"github.com/zxh326/kite/pkg/proxy"
	"github.com/zxh326/kite/pkg/rbac"
	"github.com/zxh326/kite/pkg/resources"
	"github.com/zxh326/kite/pkg/search"
	"github.com/zxh326/kite/pkg/settings"
	"github.com/zxh326/kite/pkg/system"
	"github.com/zxh326/kite/pkg/templates"
	"github.com/zxh326/kite/pkg/terminal"
	"github.com/zxh326/kite/pkg/users"
	"github.com/zxh326/kite/pkg/version"
	ctrlmetrics "sigs.k8s.io/controller-runtime/pkg/metrics"
)

func setupAPIRouter(r *gin.RouterGroup, cm *cluster.ClusterManager) {
	authHandler := auth.NewAuthHandler()
	helmChartsHandler := helm.NewHelmChartHandler()

	registerBaseRoutes(r)
	r.GET("/plugin-assets/:id/:version/:digest/*path", plugins.ServeAsset)
	r.HEAD("/plugin-assets/:id/:version/:digest/*path", plugins.ServeAsset)
	r.GET("/api/v1/bootstrap", authHandler.Bootstrap)
	r.GET("/api/v1/cluster-agent/connect", cm.ConnectClusterAgent)
	r.POST("/api/v1/cluster-agent/register", cm.RegisterClusterAgent)
	r.GET("/api/v1/cluster-agent/manifest", cm.GetClusterAgentManifest)
	registerAuthRoutes(r, authHandler)
	registerUserRoutes(r, authHandler)
	registerAdminRoutes(r, authHandler, cm, helmChartsHandler)
	registerProtectedRoutes(r, authHandler, cm, helmChartsHandler)

	mcpHandler := ai.NewMCPServerHandler(cm)
	r.Match([]string{http.MethodGet, http.MethodPost, http.MethodDelete}, "/mcp", authHandler.RequireAPIKeyOnly(), mcpHandler)
}

func registerBaseRoutes(r *gin.RouterGroup) {
	r.GET("/metrics", gin.WrapH(promhttp.HandlerFor(promclient.Gatherers{
		promclient.DefaultGatherer,
		ctrlmetrics.Registry,
	}, promhttp.HandlerOpts{})))
	r.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "ok"})
	})
	r.GET("/api/v1/version", version.GetVersion)
}

func registerAuthRoutes(r *gin.RouterGroup, authHandler *auth.AuthHandler) {
	authGroup := r.Group("/api/auth")
	authGroup.POST("/setup/create_super_user", authHandler.CreateSuperUser)
	authGroup.POST("/login/password", authHandler.PasswordLogin)
	authGroup.POST("/login/ldap", authHandler.LDAPLogin)
	authGroup.POST("/passkey/login/begin", authHandler.PasskeyLoginBegin)
	authGroup.POST("/passkey/login/finish", authHandler.PasskeyLoginFinish)
	authGroup.GET("/login", authHandler.Login)
	authGroup.GET("/callback", authHandler.Callback)
	authGroup.POST("/logout", authHandler.Logout)
	authGroup.POST("/refresh", authHandler.RefreshToken)
	authGroup.GET("/user", authHandler.RequireAuth(), authHandler.GetUser)
}

func registerUserRoutes(r *gin.RouterGroup, authHandler *auth.AuthHandler) {
	userGroup := r.Group("/api/users")
	userGroup.PUT("/me", authHandler.RequireAuth(), users.UpdateCurrentUser)
	userGroup.POST("/me/password", authHandler.RequireAuth(), users.ChangeCurrentUserPassword)
	userGroup.POST("/me/mfa/setup", authHandler.RequireAuth(), users.SetupCurrentUserMFA)
	userGroup.POST("/me/mfa/enable", authHandler.RequireAuth(), users.EnableCurrentUserMFA)
	userGroup.POST("/me/mfa/disable", authHandler.RequireAuth(), users.DisableCurrentUserMFA)
	userGroup.GET("/me/passkeys", authHandler.RequireAuth(), users.ListCurrentUserPasskeys)
	userGroup.POST("/me/passkeys/begin", authHandler.RequireAuth(), users.BeginCurrentUserPasskeyRegistration)
	userGroup.POST("/me/passkeys/finish", authHandler.RequireAuth(), users.FinishCurrentUserPasskeyRegistration)
	userGroup.DELETE("/me/passkeys/:id", authHandler.RequireAuth(), users.DeleteCurrentUserPasskey)
	userGroup.POST("/sidebar_preference", authHandler.RequireAuth(), users.UpdateSidebarPreference)
}

func registerAdminRoutes(r *gin.RouterGroup, authHandler *auth.AuthHandler, cm *cluster.ClusterManager, helmChartsHandler *helm.HelmChartHandler) {
	adminAPI := r.Group("/api/v1/admin")
	adminAPI.Use(authHandler.RequireAuth(), authHandler.RequireAdmin())

	adminAPI.GET("/audit-logs", audit.ListAuditLogs)
	adminAPI.GET("/plugins", plugins.ListInstalled)
	adminAPI.GET("/plugin-catalog", plugins.ListCatalog)
	adminAPI.GET("/plugin-catalog/readme", plugins.GetCatalogReadme)
	adminAPI.POST("/plugins", plugins.Install)
	adminAPI.PATCH("/plugins/:id", plugins.Update)
	adminAPI.DELETE("/plugins/:id", plugins.Delete)

	oauthProviderAPI := adminAPI.Group("/oauth-providers")
	oauthProviderAPI.GET("/", authHandler.ListOAuthProviders)
	oauthProviderAPI.POST("/", authHandler.CreateOAuthProvider)
	oauthProviderAPI.GET("/:id", authHandler.GetOAuthProvider)
	oauthProviderAPI.PUT("/:id", authHandler.UpdateOAuthProvider)
	oauthProviderAPI.DELETE("/:id", authHandler.DeleteOAuthProvider)

	ldapSettingAPI := adminAPI.Group("/ldap-setting")
	ldapSettingAPI.GET("/", authHandler.GetLDAPSetting)
	ldapSettingAPI.PUT("/", authHandler.UpdateLDAPSetting)

	clusterAPI := adminAPI.Group("/clusters")
	clusterAPI.GET("/", cm.GetClusterList)
	clusterAPI.POST("/", cm.CreateCluster)
	clusterAPI.POST("/import", cm.ImportClustersFromKubeconfig)
	clusterAPI.PUT("/:id", cm.UpdateCluster)
	clusterAPI.DELETE("/:id", cm.DeleteCluster)

	rbacAPI := adminAPI.Group("/roles")
	rbacAPI.GET("/", rbac.ListRoles)
	rbacAPI.POST("/", rbac.CreateRole)
	rbacAPI.GET("/:id", rbac.GetRole)
	rbacAPI.PUT("/:id", rbac.UpdateRole)
	rbacAPI.DELETE("/:id", rbac.DeleteRole)
	rbacAPI.POST("/:id/assign", rbac.AssignRole)
	rbacAPI.DELETE("/:id/assign", rbac.UnassignRole)

	userAPI := adminAPI.Group("/users")
	userAPI.GET("/", users.ListUsers)
	userAPI.POST("/", users.CreatePasswordUser)
	userAPI.PUT("/:id", users.UpdateUser)
	userAPI.DELETE("/:id", users.DeleteUser)
	userAPI.POST("/:id/reset_password", users.ResetPassword)
	userAPI.POST("/:id/enable", users.SetUserEnabled)
	adminAPI.POST("/sidebar_preference/global", users.UpdateGlobalSidebarPreference)
	adminAPI.DELETE("/sidebar_preference/global", users.ClearGlobalSidebarPreference)

	apiKeyAPI := adminAPI.Group("/apikeys")
	apiKeyAPI.GET("/", apikeys.ListAPIKeys)
	apiKeyAPI.POST("/", apikeys.CreateAPIKey)
	apiKeyAPI.DELETE("/:id", apikeys.DeleteAPIKey)

	generalSettingAPI := adminAPI.Group("/general-setting")
	generalSettingAPI.GET("/", settings.HandleGetGeneralSetting)
	generalSettingAPI.PUT("/", settings.HandleUpdateGeneralSetting)

	mcpServerAPI := adminAPI.Group("/mcp-servers")
	mcpServerAPI.GET("/", ai.HandleListMCPServers)
	mcpServerAPI.POST("/", ai.HandleCreateMCPServer)
	mcpServerAPI.POST("/test", ai.HandleTestMCPServerConfig)
	mcpServerAPI.PUT("/:id", ai.HandleUpdateMCPServer)
	mcpServerAPI.DELETE("/:id", ai.HandleDeleteMCPServer)
	mcpServerAPI.POST("/:id/test", ai.HandleTestMCPServerByID)

	templateAPI := adminAPI.Group("/templates")
	templateAPI.POST("/", templates.CreateTemplate)
	templateAPI.PUT("/:id", templates.UpdateTemplate)
	templateAPI.DELETE("/:id", templates.DeleteTemplate)

	helmChartsHandler.RegisterAdminRoutes(adminAPI)
}

type clusterRouteHandlers struct {
	helmCharts      *helm.HelmChartHandler
	metrics         *metrics.Handler
	logs            *resources.LogsHandler
	terminal        *terminal.TerminalHandler
	nodeTerminal    *terminal.NodeTerminalHandler
	kubectlTerminal *terminal.KubectlTerminalHandler
	search          *search.SearchHandler
	resourceApply   *resources.ResourceApplyHandler
	proxy           *proxy.ProxyHandler
}

func requireClusterAccess() gin.HandlerFunc {
	return func(c *gin.Context) {
		cs := c.MustGet("cluster").(*cluster.ClientSet)
		user := c.MustGet("user").(model.User)
		if !rbac.CanAccessCluster(user, cs.Name) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Access denied"})
			return
		}
		c.Next()
	}
}

func registerProtectedRoutes(r *gin.RouterGroup, authHandler *auth.AuthHandler, cm *cluster.ClusterManager, helmChartsHandler *helm.HelmChartHandler) {
	api := r.Group("/api/v1")
	api.GET("/clusters", authHandler.RequireAuth(), cm.GetClusters)
	api.GET("/plugins", authHandler.RequireAuth(), plugins.ListActive)
	api.GET("/plugins/:id/settings", authHandler.RequireAuth(), plugins.GetSetting)
	api.PUT("/plugins/:id/settings", authHandler.RequireAuth(), authHandler.RequireAdmin(), plugins.UpdateSetting)

	handlers := &clusterRouteHandlers{
		helmCharts:      helmChartsHandler,
		metrics:         metrics.NewHandler(),
		logs:            resources.NewLogsHandler(),
		terminal:        terminal.NewTerminalHandler(),
		nodeTerminal:    terminal.NewNodeTerminalHandler(),
		kubectlTerminal: terminal.NewKubectlTerminalHandler(),
		search:          search.NewSearchHandler(resources.SearchFuncs()),
		resourceApply:   resources.NewResourceApplyHandler(),
		proxy:           proxy.NewProxyHandler(),
	}

	defaultAPI := api.Group("")
	defaultAPI.Use(authHandler.RequireAuth(), middleware.ClusterMiddleware(cm))
	registerClusterProtectedRoutes(defaultAPI, handlers)

	clusterAPI := api.Group("/_clusters/:cluster")
	clusterAPI.Use(authHandler.RequireAuth(), middleware.ClusterMiddleware(cm))
	registerClusterProtectedRoutes(clusterAPI, handlers)
}

func registerClusterProtectedRoutes(api *gin.RouterGroup, handlers *clusterRouteHandlers) {
	api.GET("/overview", system.GetOverview)

	api.GET("/prometheus/query", handlers.metrics.QueryPrometheus)
	api.GET("/prometheus/query_range", handlers.metrics.QueryPrometheus)
	api.GET("/prometheus/resource-usage-history", handlers.metrics.GetResourceUsageHistory)
	api.GET("/prometheus/pods/:namespace/:podName/metrics", handlers.metrics.GetPodMetrics)
	api.GET("/prometheus/pvcs/:namespace/:pvcName/metrics", handlers.metrics.GetPVCMetrics)

	api.GET("/logs/:namespace/:podName/ws", handlers.logs.HandleLogsWebSocket)

	api.GET("/terminal/:namespace/:podName/ws", handlers.terminal.HandleTerminalWebSocket)

	api.GET("/node-terminal/:nodeName/ws", handlers.nodeTerminal.HandleNodeTerminalWebSocket)

	api.GET("/kubectl-terminal/ws", handlers.kubectlTerminal.HandleKubectlTerminalWebSocket)

	api.GET("/search", handlers.search.GlobalSearch)

	api.POST("/resources/apply", handlers.resourceApply.ApplyResource)
	api.GET("/resources/resolve", resources.ResolveResource)

	api.GET("/image/tags", images.GetImageTags)
	api.GET("/templates", templates.ListTemplates)

	handlers.helmCharts.RegisterRoutes(api)

	handlers.proxy.RegisterRoutes(api)

	aiGroup := api.Group("/ai", requireClusterAccess())
	aiGroup.GET("/models", ai.HandleListModels)
	aiGroup.GET("/threads", ai.HandleListThreads)
	aiGroup.POST("/threads", ai.HandleCreateThread)
	aiGroup.GET("/threads/:id", ai.HandleGetThread)
	aiGroup.PUT("/threads/:id", ai.HandleUpdateThread)
	aiGroup.DELETE("/threads/:id", ai.HandleDeleteThread)
	aiGroup.POST("/chat", ai.HandleChat)
	aiGroup.POST("/continue", ai.HandleContinue)

	api.Use(middleware.RBACMiddleware())
	resources.RegisterRoutes(api)
}
