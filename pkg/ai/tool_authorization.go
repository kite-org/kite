package ai

import (
	"context"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	pkgmodel "github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	k8stypes "k8s.io/apimachinery/pkg/types"
)

type toolPermission struct {
	Resource  string
	Verb      string
	Namespace string
}

func permissionNamespace(resource resourceInfo, namespace string) string {
	if resource.ClusterScoped {
		return ""
	}
	namespace = strings.TrimSpace(namespace)
	if namespace == "" {
		return common.AllNamespaces
	}
	return namespace
}

func requiredToolPermissions(ctx context.Context, cs *cluster.ClientSet, toolName string, args map[string]interface{}) ([]toolPermission, error) {
	switch toolName {
	case "get_resource", "describe_resource":
		kind, err := getRequiredString(args, "kind")
		if err != nil {
			return nil, err
		}
		namespace, _ := args["namespace"].(string)
		resource := resolveResourceInfo(ctx, cs, kind)
		return []toolPermission{{
			Resource:  common.HistoryResourceType(resource.Resource, resource.Group),
			Verb:      string(common.VerbGet),
			Namespace: permissionNamespace(resource, namespace),
		}}, nil
	case "list_resources":
		kind, err := getRequiredString(args, "kind")
		if err != nil {
			return nil, err
		}
		namespace, _ := args["namespace"].(string)
		resource := resolveResourceInfo(ctx, cs, kind)
		return []toolPermission{{
			Resource:  common.HistoryResourceType(resource.Resource, resource.Group),
			Verb:      string(common.VerbGet),
			Namespace: permissionNamespace(resource, namespace),
		}}, nil
	case "get_pod_logs":
		if _, err := getRequiredString(args, "name"); err != nil {
			return nil, err
		}
		namespace, err := getRequiredString(args, "namespace")
		if err != nil {
			return nil, err
		}
		return []toolPermission{{
			Resource:  string(common.Pods),
			Verb:      string(common.VerbLog),
			Namespace: namespace,
		}}, nil
	case "exec_in_pod":
		options, err := parseExecInPodOptions(args)
		if err != nil {
			return nil, err
		}
		return []toolPermission{{
			Resource:  string(common.Pods),
			Verb:      string(common.VerbExec),
			Namespace: options.Namespace,
		}}, nil
	case "get_cluster_overview":
		return []toolPermission{
			{Resource: string(common.Nodes), Verb: string(common.VerbGet), Namespace: ""},
			{Resource: string(common.Pods), Verb: string(common.VerbGet), Namespace: common.AllNamespaces},
			{Resource: string(common.Namespaces), Verb: string(common.VerbGet), Namespace: ""},
			{Resource: string(common.Services), Verb: string(common.VerbGet), Namespace: common.AllNamespaces},
		}, nil
	case "create_resource":
		obj, err := parseResourceYAML(args)
		if err != nil {
			return nil, err
		}
		resource := resolveResourceInfoForObject(ctx, cs, obj)
		return []toolPermission{{
			Resource:  common.HistoryResourceType(resource.Resource, resource.Group),
			Verb:      string(common.VerbCreate),
			Namespace: permissionNamespace(resource, obj.GetNamespace()),
		}}, nil
	case "apply_resource":
		obj, err := parseResourceYAML(args)
		if err != nil {
			return nil, err
		}
		resource := resolveResourceInfoForObject(ctx, cs, obj)
		existing := buildObjectForResource(resource)
		err = cs.K8sClient.Get(ctx, k8stypes.NamespacedName{
			Name:      obj.GetName(),
			Namespace: normalizeNamespace(resource, obj.GetNamespace()),
		}, existing)
		verb := common.VerbUpdate
		if apierrors.IsNotFound(err) {
			verb = common.VerbCreate
		} else if err != nil {
			return nil, err
		}
		return []toolPermission{{
			Resource:  common.HistoryResourceType(resource.Resource, resource.Group),
			Verb:      string(verb),
			Namespace: permissionNamespace(resource, obj.GetNamespace()),
		}}, nil
	case "update_resource":
		obj, err := parseResourceYAML(args)
		if err != nil {
			return nil, err
		}
		resource := resolveResourceInfoForObject(ctx, cs, obj)
		return []toolPermission{{
			Resource:  common.HistoryResourceType(resource.Resource, resource.Group),
			Verb:      string(common.VerbUpdate),
			Namespace: permissionNamespace(resource, obj.GetNamespace()),
		}}, nil
	case "patch_resource":
		kind, err := getRequiredString(args, "kind")
		if err != nil {
			return nil, err
		}
		if _, err := getRequiredString(args, "name"); err != nil {
			return nil, err
		}
		namespace, _ := args["namespace"].(string)
		resource := resolveResourceInfo(ctx, cs, kind)
		return []toolPermission{{
			Resource:  common.HistoryResourceType(resource.Resource, resource.Group),
			Verb:      string(common.VerbUpdate),
			Namespace: permissionNamespace(resource, namespace),
		}}, nil
	case "delete_resource":
		kind, err := getRequiredString(args, "kind")
		if err != nil {
			return nil, err
		}
		if _, err := getRequiredString(args, "name"); err != nil {
			return nil, err
		}
		namespace, _ := args["namespace"].(string)
		resource := resolveResourceInfo(ctx, cs, kind)
		return []toolPermission{{
			Resource:  common.HistoryResourceType(resource.Resource, resource.Group),
			Verb:      string(common.VerbDelete),
			Namespace: permissionNamespace(resource, namespace),
		}}, nil
	case "query_prometheus":
		// Prometheus queries can access metrics from any namespace
		// Require at least read permission on pods in all namespaces
		// This ensures users can only query metrics if they have cluster-wide read access
		return []toolPermission{{
			Resource:  string(common.Pods),
			Verb:      string(common.VerbGet),
			Namespace: common.AllNamespaces,
		}}, nil
	default:
		if perms, ok, err := requiredHelmToolPermissions(toolName, args); ok {
			return perms, err
		}
		return nil, nil
	}
}

func currentUserFromGin(c *gin.Context) (pkgmodel.User, bool) {
	rawUser, ok := c.Get("user")
	if !ok {
		return pkgmodel.User{}, false
	}
	user, ok := rawUser.(pkgmodel.User)
	return user, ok
}

func AuthorizeToolForUser(ctx context.Context, user pkgmodel.User, cs *cluster.ClientSet, toolName string, args map[string]interface{}) (string, bool) {
	if cs == nil {
		return "Error: cluster client is required", true
	}

	permissions, err := requiredToolPermissions(ctx, cs, toolName, args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	for _, permission := range permissions {
		if rbac.CanAccess(user, permission.Resource, permission.Verb, cs.Name, permission.Namespace) {
			continue
		}
		return "Forbidden: " + rbac.NoAccess(user.Key(), permission.Verb, permission.Resource, permission.Namespace, cs.Name), true
	}
	return "", false
}

func AuthorizeTool(c *gin.Context, cs *cluster.ClientSet, toolName string, args map[string]interface{}) (string, bool) {
	if c == nil {
		return "Error: authorization context is required", true
	}
	if cs == nil {
		return "Error: cluster client is required", true
	}
	user, ok := currentUserFromGin(c)
	if !ok {
		return "Error: authenticated user not found in context", true
	}
	return AuthorizeToolForUser(c.Request.Context(), user, cs, toolName, args)
}

// ExecuteTool runs a tool and returns the result as a string.
func ExecuteTool(ctx context.Context, c *gin.Context, cs *cluster.ClientSet, toolName string, args map[string]interface{}) (string, bool) {
	if result, isError := AuthorizeTool(c, cs, toolName, args); isError {
		return result, true
	}

	user, _ := currentUserFromGin(c)
	return executeAuthorizedTool(ctx, user, cs, toolName, args)
}

// ExecuteToolForUser authorizes and runs a built-in tool for the given user.
func ExecuteToolForUser(ctx context.Context, user pkgmodel.User, cs *cluster.ClientSet, toolName string, args map[string]interface{}) (string, bool) {
	if result, isError := AuthorizeToolForUser(ctx, user, cs, toolName, args); isError {
		return result, true
	}
	return executeAuthorizedTool(ctx, user, cs, toolName, args)
}

func executeAuthorizedTool(ctx context.Context, user pkgmodel.User, cs *cluster.ClientSet, toolName string, args map[string]interface{}) (string, bool) {
	switch toolName {
	case "get_resource":
		return executeGetResource(ctx, cs, args)
	case "describe_resource":
		return executeDescribeResource(ctx, cs, args)
	case "list_resources":
		return executeListResources(ctx, cs, user, args)
	case "get_pod_logs":
		return executeGetPodLogs(ctx, cs, args)
	case "exec_in_pod":
		return executeExecInPod(ctx, cs, user, args)
	case "get_cluster_overview":
		return executeGetClusterOverview(ctx, cs)
	case "create_resource":
		return executeCreateResource(ctx, cs, user, args)
	case "apply_resource":
		return executeApplyResource(ctx, cs, user, args)
	case "update_resource":
		return executeUpdateResource(ctx, cs, user, args)
	case "patch_resource":
		return executePatchResource(ctx, cs, user, args)
	case "delete_resource":
		return executeDeleteResource(ctx, cs, user, args)
	case "query_prometheus":
		return executeQueryPrometheus(ctx, cs, args)
	case "list_helm_releases":
		return executeListHelmReleases(ctx, cs, user, args)
	case "get_helm_release":
		return executeGetHelmRelease(ctx, cs, args)
	case "get_helm_release_history":
		return executeGetHelmReleaseHistory(ctx, cs, args)
	case "list_helm_repositories":
		return executeListHelmRepositories(ctx)
	case "search_helm_charts":
		return executeSearchHelmCharts(ctx, args)
	case "get_helm_chart_values":
		return executeGetHelmChartValues(ctx, args)
	case "install_helm_release":
		return executeInstallHelmRelease(ctx, cs, user, args)
	case "upgrade_helm_release":
		return executeUpgradeHelmRelease(ctx, cs, user, args)
	case "rollback_helm_release":
		return executeRollbackHelmRelease(ctx, cs, user, args)
	case "uninstall_helm_release":
		return executeUninstallHelmRelease(ctx, cs, user, args)
	default:
		if isMCPToolName(toolName) {
			return executeMCPTool(ctx, toolName, args, nil)
		}
		return fmt.Sprintf("Unknown tool: %s", toolName), true
	}
}
