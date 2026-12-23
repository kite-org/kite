package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/helmutil"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	"github.com/zxh326/kite/pkg/scheduler"
	"helm.sh/helm/v4/pkg/action"
	chart "helm.sh/helm/v4/pkg/chart/v2"
	release "helm.sh/helm/v4/pkg/release/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/labels"
	"k8s.io/klog/v2"
	"sigs.k8s.io/yaml"
)

const (
	helmAIToolTimeout    = 5 * time.Minute
	helmMaxOutputChars   = 7500
	artifactHubSearchAPI = "https://artifacthub.io/api/v1/packages/search"
)

func helmActionConfig(cs *cluster.ClientSet, namespace string) (*action.Configuration, error) {
	if cs == nil || cs.K8sClient == nil || cs.K8sClient.Configuration == nil {
		return nil, fmt.Errorf("cluster Kubernetes configuration is unavailable")
	}
	return helmutil.NewActionConfig(cs.K8sClient.Configuration, helmutil.StorageNamespace(namespace))
}

func helmPermissionNamespace(namespace string) string {
	namespace = strings.TrimSpace(namespace)
	if namespace == "" {
		return common.AllNamespaces
	}
	return namespace
}

func parseOptionalBool(args map[string]interface{}, key string, defaultVal bool) bool {
	if raw, ok := args[key]; ok {
		if b, ok := raw.(bool); ok {
			return b
		}
	}
	return defaultVal
}

func parseOptionalInt(args map[string]interface{}, key string, defaultVal int) int {
	raw, ok := args[key]
	if !ok || raw == nil {
		return defaultVal
	}
	switch v := raw.(type) {
	case float64:
		return int(v)
	case int:
		return v
	case int64:
		return int(v)
	default:
		return defaultVal
	}
}

// helmRevisionFromArgs rejects a revision that is not a whole number, which
// parseOptionalInt would silently turn into "previous revision" while the
// confirmation prompt shows the requested one. It runs at authorization, so
// a bad revision is refused before any preview.
func helmRevisionFromArgs(args map[string]interface{}) (int, error) {
	raw, ok := args["revision"]
	if !ok || raw == nil {
		return 0, nil
	}
	switch v := raw.(type) {
	case float64:
		if v != math.Trunc(v) || v < 0 || v > math.MaxInt32 {
			return 0, fmt.Errorf("revision must be a non-negative integer")
		}
		return int(v), nil
	case int:
		if v < 0 || v > math.MaxInt32 {
			return 0, fmt.Errorf("revision must be a non-negative integer")
		}
		return v, nil
	case int64:
		if v < 0 || v > math.MaxInt32 {
			return 0, fmt.Errorf("revision must be a non-negative integer")
		}
		return int(v), nil
	default:
		return 0, fmt.Errorf("revision must be a non-negative integer")
	}
}

func parseHelmValuesYAML(args map[string]interface{}) (map[string]interface{}, bool, error) {
	raw, ok := args["values"]
	if !ok || raw == nil {
		return nil, false, nil
	}
	switch v := raw.(type) {
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return nil, false, nil
		}
		values := map[string]interface{}{}
		if err := yaml.Unmarshal([]byte(trimmed), &values); err != nil {
			return nil, false, fmt.Errorf("parsing values YAML failed: %w", err)
		}
		if containsRedactedHelmValue(values) {
			return nil, false, errRedactedHelmValue
		}
		return values, true, nil
	case map[string]interface{}:
		if containsRedactedHelmValue(v) {
			return nil, false, errRedactedHelmValue
		}
		return v, true, nil
	default:
		return nil, false, fmt.Errorf("values must be a YAML string")
	}
}

const redactedHelmValue = "KITE_REDACTED"

var (
	sensitiveHelmValueKey = regexp.MustCompile(`(?i)(password|passwd|pwd|secret|token|api[-_.]?key|access[-_.]?key|credential|private[-_.]?key|basic[-_.]?auth|dsn|connection[-_.]?string|^pass$|[-_.]pass$)`)
	helmSecretRefKey      = regexp.MustCompile(`(?i)(^existing|name$|ref$)`)
	// Greedy up to the last @ on the line: an unescaped character in the password
	// must not leave part of it visible, even if that masks some text around it.
	// Without one on that line, a password broken by a newline may end at an @ on
	// the next, but not past a space, colon or equals sign, which start new config.
	unparsedURLPassword  = regexp.MustCompile(`([A-Za-z][A-Za-z0-9+.-]*://[^\n:/?#]*:)(?:.+|.*\n[^\s:=]*)@`)
	errRedactedHelmValue = fmt.Errorf("values contain the redacted placeholder %q; omit those keys so existing values are kept, or ask the user for the real value", redactedHelmValue)
)

// redactHelmValues returns a copy of values with scalar leaves under sensitive
// keys masked. Non-string scalars are masked too: a numeric password or PIN
// unmarshals as a number and would otherwise reach the AI provider verbatim.
func redactHelmValues(v interface{}, sensitive bool) interface{} {
	switch t := v.(type) {
	case map[string]interface{}:
		out := make(map[string]interface{}, len(t))
		for k, val := range t {
			childSensitive := (sensitive || sensitiveHelmValueKey.MatchString(k)) && !helmSecretRefKey.MatchString(k)
			out[k] = redactHelmValues(val, childSensitive)
		}
		return out
	case []interface{}:
		out := make([]interface{}, len(t))
		for i, val := range t {
			out[i] = redactHelmValues(val, sensitive)
		}
		return out
	case string:
		if sensitive && t != "" {
			return redactedHelmValue
		}
		// A connection URL carries its password whatever the key is named.
		return maskURLPasswords(t)
	case nil, bool:
		// Flags such as automountServiceAccountToken are config, not secrets.
	default:
		if sensitive {
			return redactedHelmValue
		}
	}
	return v
}

// maskURLPasswords masks the password of every URL in s, which may be a URL, a
// list of them, or text such as a flag or a config file with URLs in it.
func maskURLPasswords(s string) string {
	parsed := ""
	if u, err := url.Parse(s); err == nil && u.Host != "" {
		if _, ok := u.User.Password(); ok {
			u.User = url.UserPassword(u.User.Username(), redactedHelmValue)
			s = u.String()
		}
		// This authority is settled. Matching it again would take the port in
		// https://registry:4873/@scope/pkg for a password.
		i := strings.Index(s, "//") + len("//")
		parsed, s = s[:i], s[i:]
	}
	return parsed + unparsedURLPassword.ReplaceAllString(s, "${1}"+redactedHelmValue+"@")
}

func containsRedactedHelmValue(v interface{}) bool {
	switch t := v.(type) {
	case map[string]interface{}:
		for _, val := range t {
			if containsRedactedHelmValue(val) {
				return true
			}
		}
	case []interface{}:
		for _, val := range t {
			if containsRedactedHelmValue(val) {
				return true
			}
		}
	case string:
		return strings.Contains(t, redactedHelmValue)
	}
	return false
}

// releaseMayRenderSubcharts reports whether the release's manifest or hooks came
// from a subchart template, or whether the manifest cannot rule that out. Helm
// also renders charts under charts/ that Chart.yaml does not declare, and names
// their templates "<chart>/charts/<subchart>/..." in "# Source:" headers; a
// manifest from a Helm 3 post-renderer carries no such headers, and Helm 4 names
// post-rendered objects that lost theirs "generated-by-postrender-...", which is
// no template path at all.
func releaseMayRenderSubcharts(rel *release.Release) bool {
	fromSubchart := func(templatePath string) bool {
		_, rest, ok := strings.Cut(templatePath, "/")
		return !ok || strings.HasPrefix(rest, "charts/")
	}
	for _, hook := range rel.Hooks {
		if fromSubchart(hook.Path) {
			return true
		}
	}
	sourced := false
	for line := range strings.SplitSeq(rel.Manifest, "\n") {
		if source, ok := strings.CutPrefix(line, "# Source: "); ok {
			if fromSubchart(source) {
				return true
			}
			sourced = true
		}
	}
	return !sourced && strings.TrimSpace(rel.Manifest) != ""
}

func truncateHelmOutput(s string) string {
	if len(s) <= helmMaxOutputChars {
		return s
	}
	return s[:alignUTF8Boundary(s, helmMaxOutputChars)] + "\n... (output truncated)"
}

func requiredHelmToolPermissions(toolName string, args map[string]interface{}) ([]toolPermission, bool, error) {
	switch toolName {
	case "list_helm_releases":
		namespace, _ := args["namespace"].(string)
		return []toolPermission{{
			Resource:  string(common.HelmReleases),
			Verb:      string(common.VerbGet),
			Namespace: helmPermissionNamespace(namespace),
		}}, true, nil
	case "get_helm_release", "get_helm_release_history":
		if _, err := getRequiredString(args, "name"); err != nil {
			return nil, true, err
		}
		namespace, err := getRequiredString(args, "namespace")
		if err != nil {
			return nil, true, err
		}
		if namespace == common.AllNamespaces {
			return nil, true, fmt.Errorf("namespace must be a specific namespace")
		}
		return []toolPermission{{
			Resource:  string(common.HelmReleases),
			Verb:      string(common.VerbGet),
			Namespace: namespace,
		}}, true, nil
	case "list_helm_repositories", "search_helm_charts", "get_helm_chart_values":
		return nil, true, nil
	case "install_helm_release":
		params, err := parseHelmInstallParams(args)
		if err != nil {
			return nil, true, err
		}
		return []toolPermission{{
			Resource:  string(common.HelmReleases),
			Verb:      string(common.VerbCreate),
			Namespace: params.Namespace,
		}}, true, nil
	case "upgrade_helm_release":
		params, err := parseHelmUpgradeParams(args)
		if err != nil {
			return nil, true, err
		}
		return []toolPermission{{
			Resource:  string(common.HelmReleases),
			Verb:      string(common.VerbUpdate),
			Namespace: params.Namespace,
		}}, true, nil
	case "rollback_helm_release":
		if _, err := getRequiredString(args, "name"); err != nil {
			return nil, true, err
		}
		if _, err := helmRevisionFromArgs(args); err != nil {
			return nil, true, err
		}
		namespace, err := getRequiredString(args, "namespace")
		if err != nil {
			return nil, true, err
		}
		if namespace == common.AllNamespaces {
			return nil, true, fmt.Errorf("namespace must be a specific namespace")
		}
		return []toolPermission{{
			Resource:  string(common.HelmReleases),
			Verb:      string(common.VerbUpdate),
			Namespace: namespace,
		}}, true, nil
	case "uninstall_helm_release":
		if _, err := getRequiredString(args, "name"); err != nil {
			return nil, true, err
		}
		namespace, err := getRequiredString(args, "namespace")
		if err != nil {
			return nil, true, err
		}
		if namespace == common.AllNamespaces {
			return nil, true, fmt.Errorf("namespace must be a specific namespace")
		}
		return []toolPermission{{
			Resource:  string(common.HelmReleases),
			Verb:      string(common.VerbDelete),
			Namespace: namespace,
		}}, true, nil
	default:
		return nil, false, nil
	}
}

func redactSensitiveManifest(manifest string) string {
	if strings.TrimSpace(manifest) == "" {
		return ""
	}
	parts := strings.Split(manifest, "\n---")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			continue
		}
		obj := &unstructured.Unstructured{}
		if err := yaml.Unmarshal([]byte(trimmed), &obj.Object); err == nil && len(obj.Object) > 0 {
			kind := strings.ToLower(strings.TrimSpace(obj.GetKind()))
			if kind == "secret" || kind == "configmap" {
				redactSensitiveResourceData(resourceInfo{Kind: obj.GetKind()}, obj)
				if marshaled, err := yaml.Marshal(obj.Object); err == nil {
					out = append(out, strings.TrimSpace(string(marshaled)))
					continue
				}
			}
		}
		out = append(out, trimmed)
	}
	return strings.Join(out, "\n---\n")
}

func executeListHelmReleases(_ context.Context, cs *cluster.ClientSet, user model.User, args map[string]interface{}) (string, bool) {
	namespace := strings.TrimSpace(fmt.Sprint(args["namespace"]))
	if args["namespace"] == nil {
		namespace = ""
	}
	labelSelector, _ := args["label_selector"].(string)
	labelSelector = strings.TrimSpace(labelSelector)
	if labelSelector != "" {
		if _, err := labels.Parse(labelSelector); err != nil {
			return fmt.Sprintf("Error: invalid label_selector: %v", err), true
		}
	}

	allNamespaces := namespace == "" || namespace == common.AllNamespaces
	cfg, err := helmActionConfig(cs, namespace)
	if err != nil {
		return fmt.Sprintf("Error initializing Helm client: %v", err), true
	}

	releases, err := helmutil.ListReleases(cfg, allNamespaces, labelSelector)
	if err != nil {
		return fmt.Sprintf("Error listing Helm releases: %v", err), true
	}

	filtered := make([]helmutil.HelmRelease, 0, len(releases))
	for _, rel := range releases {
		if allNamespaces && !rbac.CanAccess(user, string(common.HelmReleases), string(common.VerbGet), cs.Name, rel.Namespace) {
			continue
		}
		filtered = append(filtered, helmutil.ToHelmRelease(rel, false))
	}

	if len(filtered) == 0 {
		if allNamespaces {
			return "No Helm releases found across accessible namespaces.", false
		}
		return fmt.Sprintf("No Helm releases found in namespace %q.", namespace), false
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Found %d Helm release(s):\n\n", len(filtered))
	sb.WriteString("| Namespace | Name | Revision | Status | Chart | App Version | Updated |\n")
	sb.WriteString("| --- | --- | --- | --- | --- | --- | --- |\n")
	for _, item := range filtered {
		updated := "-"
		if item.Status.LastDeployed != nil {
			updated = item.Status.LastDeployed.Format(time.RFC3339)
		}
		appVersion := item.Spec.AppVersion
		if appVersion == "" {
			appVersion = "-"
		}
		fmt.Fprintf(
			&sb,
			"| %s | %s | %d | %s | %s | %s | %s |\n",
			item.Namespace,
			item.Name,
			item.Spec.Revision,
			item.Status.Status,
			item.Spec.Chart,
			appVersion,
			updated,
		)
	}
	return truncateHelmOutput(sb.String()), false
}

func executeGetHelmRelease(_ context.Context, cs *cluster.ClientSet, args map[string]interface{}) (string, bool) {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	if namespace == common.AllNamespaces {
		return "Error: namespace must be a specific namespace", true
	}

	cfg, err := helmActionConfig(cs, namespace)
	if err != nil {
		return fmt.Sprintf("Error initializing Helm client: %v", err), true
	}
	rel, err := helmutil.GetRelease(cfg, name)
	if err != nil {
		return fmt.Sprintf("Error getting Helm release %s/%s: %v", namespace, name, err), true
	}

	hr := helmutil.ToHelmRelease(rel, true)
	includeValues := parseOptionalBool(args, "include_values", true)
	includeManifest := parseOptionalBool(args, "include_manifest", false)
	includeNotes := parseOptionalBool(args, "include_notes", false)

	var sb strings.Builder
	fmt.Fprintf(&sb, "Name: %s\n", hr.Name)
	fmt.Fprintf(&sb, "Namespace: %s\n", hr.Namespace)
	fmt.Fprintf(&sb, "Revision: %d\n", hr.Spec.Revision)
	fmt.Fprintf(&sb, "Status: %s\n", hr.Status.Status)
	fmt.Fprintf(&sb, "Chart: %s (name: %s, version: %s)\n", hr.Spec.Chart, hr.Spec.ChartName, hr.Spec.ChartVersion)
	if hr.Spec.AppVersion != "" {
		fmt.Fprintf(&sb, "App Version: %s\n", hr.Spec.AppVersion)
	}
	if hr.Spec.Description != "" {
		fmt.Fprintf(&sb, "Description: %s\n", hr.Spec.Description)
	}
	if hr.Status.FirstDeployed != nil {
		fmt.Fprintf(&sb, "First Deployed: %s\n", hr.Status.FirstDeployed.Format(time.RFC3339))
	}
	if hr.Status.LastDeployed != nil {
		fmt.Fprintf(&sb, "Last Deployed: %s\n", hr.Status.LastDeployed.Format(time.RFC3339))
	}

	if len(hr.Status.Resources) > 0 {
		fmt.Fprintf(&sb, "\nManaged Resources (%d):\n", len(hr.Status.Resources))
		for _, res := range hr.Status.Resources {
			if res.Namespace != "" {
				fmt.Fprintf(&sb, "- %s %s/%s (%s)\n", res.Kind, res.Namespace, res.Name, res.APIVersion)
			} else {
				fmt.Fprintf(&sb, "- %s %s (%s)\n", res.Kind, res.Name, res.APIVersion)
			}
		}
	}

	if includeValues {
		if len(hr.Spec.Values) == 0 {
			sb.WriteString("\nUser-Supplied Values: (none)\n")
		} else if raw, err := yaml.Marshal(redactHelmValues(hr.Spec.Values, false)); err == nil {
			sb.WriteString("\nUser-Supplied Values (sensitive values shown as " + redactedHelmValue + "; never pass it back in upgrade values):\n```yaml\n")
			sb.WriteString(strings.TrimSpace(string(raw)))
			sb.WriteString("\n```\n")
		}
	}

	if includeNotes && strings.TrimSpace(hr.Spec.Notes) != "" {
		sb.WriteString("\nNotes:\n")
		sb.WriteString(strings.TrimSpace(hr.Spec.Notes))
		sb.WriteString("\n")
	}

	if includeManifest && strings.TrimSpace(hr.Spec.Manifest) != "" {
		sb.WriteString("\nManifest (Secrets/ConfigMaps redacted):\n```yaml\n")
		sb.WriteString(redactSensitiveManifest(hr.Spec.Manifest))
		sb.WriteString("\n```\n")
	}

	return truncateHelmOutput(sb.String()), false
}

func executeGetHelmReleaseHistory(_ context.Context, cs *cluster.ClientSet, args map[string]interface{}) (string, bool) {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	if namespace == common.AllNamespaces {
		return "Error: namespace must be a specific namespace", true
	}

	cfg, err := helmActionConfig(cs, namespace)
	if err != nil {
		return fmt.Sprintf("Error initializing Helm client: %v", err), true
	}
	items, err := helmutil.ReleaseHistoryItems(cfg, name)
	if err != nil {
		return fmt.Sprintf("Error getting Helm release history for %s/%s: %v", namespace, name, err), true
	}
	if len(items) == 0 {
		return fmt.Sprintf("No revision history found for Helm release %s/%s.", namespace, name), false
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Revision history for %s/%s (%d revision(s)):\n\n", namespace, name, len(items))
	sb.WriteString("| Revision | Status | Chart | App Version | Updated | Description |\n")
	sb.WriteString("| --- | --- | --- | --- | --- | --- |\n")
	for _, item := range items {
		updated := "-"
		if item.LastDeployed != nil {
			updated = item.LastDeployed.Format(time.RFC3339)
		}
		appVersion := item.AppVersion
		if appVersion == "" {
			appVersion = "-"
		}
		desc := strings.ReplaceAll(strings.TrimSpace(item.Description), "\n", " ")
		if desc == "" {
			desc = "-"
		}
		fmt.Fprintf(
			&sb,
			"| %d | %s | %s | %s | %s | %s |\n",
			item.Revision,
			item.Status,
			item.Chart,
			appVersion,
			updated,
			desc,
		)
	}
	return truncateHelmOutput(sb.String()), false
}

func executeListHelmRepositories(_ context.Context) (string, bool) {
	var repositories []model.HelmRepository
	if err := model.DB.Order("name").Find(&repositories).Error; err != nil {
		return fmt.Sprintf("Error listing Helm repositories: %v", err), true
	}
	if len(repositories) == 0 {
		return "No Helm repositories are configured in Kite. You can still search ArtifactHub with search_helm_charts (source: \"artifacthub\").", false
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Configured Helm repositories (%d):\n\n", len(repositories))
	sb.WriteString("| Name | URL | Plain HTTP | Auth Configured |\n")
	sb.WriteString("| --- | --- | --- | --- |\n")
	for _, repo := range repositories {
		hasAuth := strings.TrimSpace(repo.Username) != ""
		fmt.Fprintf(&sb, "| %s | %s | %t | %t |\n", repo.Name, repo.URL, repo.PlainHTTP, hasAuth)
	}
	return sb.String(), false
}

type helmChartSearchResult struct {
	Name        string
	Repository  string
	Source      string
	Version     string
	AppVersion  string
	ChartURL    string
	Description string
}

func executeSearchHelmCharts(ctx context.Context, args map[string]interface{}) (string, bool) {
	query, _ := args["query"].(string)
	query = strings.TrimSpace(query)
	repoFilter, _ := args["repository"].(string)
	repoFilter = strings.TrimSpace(repoFilter)
	source, _ := args["source"].(string)
	source = strings.ToLower(strings.TrimSpace(source))
	if source == "" {
		source = helmutil.ChartSourceRepository
	}
	limit := parseOptionalInt(args, "limit", 20)
	if limit < 1 {
		limit = 20
	}
	if limit > 50 {
		limit = 50
	}

	var (
		results []helmChartSearchResult
		err     error
	)
	switch source {
	case helmutil.ChartSourceRepository:
		results, err = searchConfiguredHelmCharts(query, repoFilter, limit)
	case helmutil.ChartSourceArtifactHub:
		results, err = searchArtifactHubCharts(ctx, query, repoFilter, limit)
	default:
		return fmt.Sprintf("Error: unsupported source %q; use %q or %q", source, helmutil.ChartSourceRepository, helmutil.ChartSourceArtifactHub), true
	}
	if err != nil {
		return fmt.Sprintf("Error searching Helm charts: %v", err), true
	}
	if len(results) == 0 {
		return "No matching Helm charts found.", false
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Found %d Helm chart(s) (source: %s):\n\n", len(results), source)
	for _, item := range results {
		fmt.Fprintf(&sb, "- **%s/%s** (version: `%s`", item.Repository, item.Name, item.Version)
		if item.AppVersion != "" {
			fmt.Fprintf(&sb, ", appVersion: `%s`", item.AppVersion)
		}
		sb.WriteString(")\n")
		if item.Description != "" {
			desc := strings.ReplaceAll(strings.TrimSpace(item.Description), "\n", " ")
			if len(desc) > 160 {
				desc = desc[:160] + "..."
			}
			fmt.Fprintf(&sb, "  Description: %s\n", desc)
		}
		if item.ChartURL != "" {
			fmt.Fprintf(&sb, "  Chart URL: `%s`\n", item.ChartURL)
		}
	}
	return truncateHelmOutput(sb.String()), false
}

func searchConfiguredHelmCharts(query, repoFilter string, limit int) ([]helmChartSearchResult, error) {
	db := model.DB.Order("name")
	if repoFilter != "" {
		db = db.Where("name = ?", repoFilter)
	}
	var repositories []model.HelmRepository
	if err := db.Find(&repositories).Error; err != nil {
		return nil, err
	}
	if len(repositories) == 0 {
		if repoFilter != "" {
			return nil, fmt.Errorf("repository %q not found", repoFilter)
		}
		return nil, nil
	}

	lowerQuery := strings.ToLower(query)
	results := make([]helmChartSearchResult, 0)
	for _, repository := range repositories {
		indexFile, err := helmutil.LoadRepositoryCatalog(repository)
		if err != nil {
			klog.V(2).Infof("Failed to load Helm repository %s catalog: %v", repository.Name, err)
			continue
		}
		for chartName, versions := range indexFile.Entries {
			if len(versions) == 0 {
				continue
			}
			latest := versions[0]
			for _, v := range versions[1:] {
				if helmutil.CompareChartVersions(v.Version, latest.Version) > 0 {
					latest = v
				}
			}
			if lowerQuery != "" {
				matchName := strings.Contains(strings.ToLower(chartName), lowerQuery)
				matchDesc := strings.Contains(strings.ToLower(latest.Description), lowerQuery)
				if !matchName && !matchDesc {
					continue
				}
			}
			chartURL := ""
			if len(latest.URLs) > 0 {
				chartURL = helmutil.ResolveURL(repository.URL, latest.URLs[0])
			}
			results = append(results, helmChartSearchResult{
				Name:        chartName,
				Repository:  repository.Name,
				Source:      helmutil.ChartSourceRepository,
				Version:     latest.Version,
				AppVersion:  latest.AppVersion,
				ChartURL:    chartURL,
				Description: latest.Description,
			})
		}
	}

	sort.Slice(results, func(i, j int) bool {
		if results[i].Name != results[j].Name {
			return results[i].Name < results[j].Name
		}
		return results[i].Repository < results[j].Repository
	})
	if len(results) > limit {
		results = results[:limit]
	}
	return results, nil
}

func searchArtifactHubCharts(ctx context.Context, query, repoFilter string, limit int) ([]helmChartSearchResult, error) {
	searchURL, err := url.Parse(artifactHubSearchAPI)
	if err != nil {
		return nil, err
	}
	params := searchURL.Query()
	params.Set("kind", "0")
	params.Set("facets", "false")
	params.Set("limit", strconv.Itoa(limit))
	params.Set("offset", "0")
	params.Set("deprecated", "false")
	if repoFilter != "" {
		params.Set("repo", repoFilter)
	}
	if query != "" {
		params.Set("ts_query_web", query)
		params.Set("sort", "relevance")
	} else {
		params.Set("sort", "stars")
	}
	searchURL.RawQuery = params.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, searchURL.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "kite")
	client := http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("ArtifactHub search failed: %s", resp.Status)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	var payload struct {
		Packages []struct {
			Name        string `json:"name"`
			Version     string `json:"version"`
			AppVersion  string `json:"app_version"`
			Description string `json:"description"`
			Repository  struct {
				Name string `json:"name"`
				Kind int    `json:"kind"`
			} `json:"repository"`
		} `json:"packages"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}

	results := make([]helmChartSearchResult, 0, len(payload.Packages))
	for _, pkg := range payload.Packages {
		if pkg.Repository.Kind != 0 {
			continue
		}
		version := pkg.Version
		chartURL := ""
		if latestPkg, err := helmutil.LatestChartPackage(ctx, helmutil.ChartSourceArtifactHub, pkg.Repository.Name, pkg.Name); err == nil {
			chartURL = latestPkg.URL
			if strings.TrimSpace(latestPkg.Version) != "" {
				version = latestPkg.Version
			}
		}
		results = append(results, helmChartSearchResult{
			Name:        pkg.Name,
			Repository:  pkg.Repository.Name,
			Source:      helmutil.ChartSourceArtifactHub,
			Version:     version,
			AppVersion:  pkg.AppVersion,
			ChartURL:    chartURL,
			Description: pkg.Description,
		})
	}
	return results, nil
}

type helmInstallParams struct {
	Name            string
	Namespace       string
	ChartURL        string
	RepositoryName  string
	Source          string
	Values          map[string]interface{}
	Description     string
	CreateNamespace bool
	Wait            bool
}

func parseHelmInstallParams(args map[string]interface{}) (helmInstallParams, error) {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return helmInstallParams{}, err
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return helmInstallParams{}, err
	}
	if namespace == common.AllNamespaces {
		return helmInstallParams{}, fmt.Errorf("namespace must be a specific namespace")
	}
	chartURL, err := getRequiredString(args, "chart_url")
	if err != nil {
		return helmInstallParams{}, err
	}
	values, _, err := parseHelmValuesYAML(args)
	if err != nil {
		return helmInstallParams{}, err
	}
	if values == nil {
		values = map[string]interface{}{}
	}
	repoName, _ := args["repository_name"].(string)
	source, _ := args["source"].(string)
	desc, _ := args["description"].(string)

	return helmInstallParams{
		Name:            name,
		Namespace:       namespace,
		ChartURL:        chartURL,
		RepositoryName:  strings.TrimSpace(repoName),
		Source:          strings.TrimSpace(source),
		Values:          values,
		Description:     strings.TrimSpace(desc),
		CreateNamespace: parseOptionalBool(args, "create_namespace", false),
		Wait:            parseOptionalBool(args, "wait", false),
	}, nil
}

func runHelmInstall(ctx context.Context, cs *cluster.ClientSet, params helmInstallParams, dryRun bool) (*release.Release, error) {
	repository, err := helmutil.ResolveChartRepository(params.RepositoryName, params.Source)
	if err != nil {
		return nil, fmt.Errorf("repository %q not found", params.RepositoryName)
	}
	loadedChart, err := helmutil.LoadArchive(params.ChartURL, repository)
	if err != nil {
		return nil, err
	}
	cfg, err := helmActionConfig(cs, params.Namespace)
	if err != nil {
		return nil, err
	}
	desc := params.Description
	if desc == "" {
		desc = "Install requested from Kite AI"
		if dryRun {
			desc = "Dry run install requested from Kite AI"
		}
	}
	return helmutil.InstallRelease(ctx, cfg, loadedChart, params.Values, helmutil.InstallReleaseOptions{
		ReleaseName:     params.Name,
		Namespace:       params.Namespace,
		Timeout:         helmAIToolTimeout,
		Description:     desc,
		CreateNamespace: params.CreateNamespace,
		DryRun:          dryRun,
		Wait:            params.Wait,
	})
}

func executeInstallHelmRelease(ctx context.Context, cs *cluster.ClientSet, user model.User, args map[string]interface{}) (string, bool) {
	params, err := parseHelmInstallParams(args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	var rel *release.Release
	var runErr error
	defer func() {
		helmutil.RecordReleaseHistory(cs.Name, user.ID, "ai", "install", params.Name, params.Namespace, nil, rel, runErr == nil, runErr)
	}()

	rel, runErr = runHelmInstall(ctx, cs, params, false)
	if runErr != nil {
		return fmt.Sprintf("Error installing Helm release %s/%s: %v", params.Namespace, params.Name, runErr), true
	}

	hr := helmutil.ToHelmRelease(rel, false)
	return fmt.Sprintf(
		"Successfully installed Helm release %s/%s (chart: %s, revision: %d, status: %s).",
		hr.Namespace,
		hr.Name,
		hr.Spec.Chart,
		hr.Spec.Revision,
		hr.Status.Status,
	), false
}

type helmUpgradeParams struct {
	Name              string
	Namespace         string
	ChartURL          string
	RepositoryName    string
	Source            string
	Values            map[string]interface{}
	HasValues         bool
	ReuseValues       bool
	ResetValues       bool
	ResetThenReuse    bool
	Description       string
	ForceConflicts    bool
	RollbackOnFailure bool
	Wait              bool
}

func parseHelmUpgradeParams(args map[string]interface{}) (helmUpgradeParams, error) {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return helmUpgradeParams{}, err
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return helmUpgradeParams{}, err
	}
	if namespace == common.AllNamespaces {
		return helmUpgradeParams{}, fmt.Errorf("namespace must be a specific namespace")
	}
	chartURL, _ := args["chart_url"].(string)
	values, hasValues, err := parseHelmValuesYAML(args)
	if err != nil {
		return helmUpgradeParams{}, err
	}
	if values == nil {
		values = map[string]interface{}{}
	}
	var strategyRaw string
	if raw, ok := args["values_strategy"]; ok && raw != nil {
		s, ok := raw.(string)
		if !ok {
			return helmUpgradeParams{}, fmt.Errorf("values_strategy must be a string")
		}
		strategyRaw = s
	}
	var reuseValues, resetValues, resetThenReuseValues bool
	switch strings.ToLower(strings.TrimSpace(strategyRaw)) {
	case "", "reset_then_reuse":
		resetThenReuseValues = true
	case "reset":
		resetValues = true
	case "reuse":
		reuseValues = true
	default:
		return helmUpgradeParams{}, fmt.Errorf("invalid values_strategy %q: must be one of reset_then_reuse, reset, reuse", strategyRaw)
	}
	repoName, _ := args["repository_name"].(string)
	source, _ := args["source"].(string)
	desc, _ := args["description"].(string)

	return helmUpgradeParams{
		Name:              name,
		Namespace:         namespace,
		ChartURL:          strings.TrimSpace(chartURL),
		RepositoryName:    strings.TrimSpace(repoName),
		Source:            strings.TrimSpace(source),
		Values:            values,
		HasValues:         hasValues,
		ReuseValues:       reuseValues,
		ResetValues:       resetValues,
		ResetThenReuse:    resetThenReuseValues,
		Description:       strings.TrimSpace(desc),
		ForceConflicts:    parseOptionalBool(args, "force_conflicts", false),
		RollbackOnFailure: parseOptionalBool(args, "rollback_on_failure", false),
		Wait:              parseOptionalBool(args, "wait", false),
	}, nil
}

func runHelmUpgrade(ctx context.Context, cs *cluster.ClientSet, params helmUpgradeParams, dryRun bool) (*release.Release, *release.Release, error) {
	cfg, err := helmActionConfig(cs, params.Namespace)
	if err != nil {
		return nil, nil, err
	}
	current, err := helmutil.GetRelease(cfg, params.Name)
	if err != nil {
		return nil, nil, err
	}

	var chartToUpgrade *chart.Chart
	if params.ChartURL != "" {
		repository, err := helmutil.ResolveChartRepository(params.RepositoryName, params.Source)
		if err != nil {
			return current, nil, fmt.Errorf("repository %q not found", params.RepositoryName)
		}
		chartToUpgrade, err = helmutil.LoadArchive(params.ChartURL, repository)
		if err != nil {
			return current, nil, err
		}
	} else {
		if current.Chart == nil {
			return current, nil, fmt.Errorf("current release chart is missing; provide chart_url to upgrade")
		}
		// The release stores its chart without subchart contents (kite-org/kite#768),
		// so re-rendering a chart with subcharts leaves their resources out and Helm
		// deletes the deployed ones. Helm prunes disabled dependencies from the
		// stored metadata, but the lock still lists them for values to enable; the
		// rendered output reveals subcharts vendored without a declaration.
		meta, lock := current.Chart.Metadata, current.Chart.Lock
		if (meta != nil && len(meta.Dependencies) > 0) || (lock != nil && len(lock.Dependencies) > 0) || releaseMayRenderSubcharts(current) {
			return current, nil, fmt.Errorf("cannot upgrade without chart_url: the chart has subcharts, or its manifest cannot rule them out, and the stored release chart does not include them, so re-rendering would leave their resources out and delete any already deployed; provide chart_url to upgrade with a full chart package; to keep the installed chart version, use the URL get_helm_chart_values returns for that version, or ask the user for it")
		}
		chartToUpgrade = current.Chart
	}

	desc := params.Description
	if desc == "" {
		desc = "Upgrade requested from Kite AI"
		if dryRun {
			desc = "Dry run upgrade requested from Kite AI"
		}
	}

	rel, err := helmutil.UpgradeRelease(ctx, cfg, params.Name, chartToUpgrade, params.Values, helmutil.UpgradeReleaseOptions{
		Namespace:            params.Namespace,
		Timeout:              helmAIToolTimeout,
		ReuseValues:          params.ReuseValues,
		ResetValues:          params.ResetValues,
		ResetThenReuseValues: params.ResetThenReuse,
		Description:          desc,
		ForceConflicts:       params.ForceConflicts,
		RollbackOnFailure:    params.RollbackOnFailure,
		DryRun:               dryRun,
		Wait:                 params.Wait,
	})
	return current, rel, err
}

func executeUpgradeHelmRelease(ctx context.Context, cs *cluster.ClientSet, user model.User, args map[string]interface{}) (string, bool) {
	params, err := parseHelmUpgradeParams(args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	var current, next *release.Release
	var runErr error
	defer func() {
		helmutil.RecordReleaseHistory(cs.Name, user.ID, "ai", "upgrade", params.Name, params.Namespace, current, next, runErr == nil, runErr)
	}()

	current, next, runErr = runHelmUpgrade(ctx, cs, params, false)
	if runErr != nil {
		return fmt.Sprintf("Error upgrading Helm release %s/%s: %v", params.Namespace, params.Name, runErr), true
	}

	hr := helmutil.ToHelmRelease(next, false)
	return fmt.Sprintf(
		"Successfully upgraded Helm release %s/%s to revision %d (chart: %s, status: %s).",
		hr.Namespace,
		hr.Name,
		hr.Spec.Revision,
		hr.Spec.Chart,
		hr.Status.Status,
	), false
}

func executeRollbackHelmRelease(_ context.Context, cs *cluster.ClientSet, user model.User, args map[string]interface{}) (string, bool) {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	if namespace == common.AllNamespaces {
		return "Error: namespace must be a specific namespace", true
	}
	revision, err := helmRevisionFromArgs(args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	cfg, err := helmActionConfig(cs, namespace)
	if err != nil {
		return fmt.Sprintf("Error initializing Helm client: %v", err), true
	}
	current, err := helmutil.GetRelease(cfg, name)
	if err != nil {
		return fmt.Sprintf("Error getting Helm release %s/%s: %v", namespace, name, err), true
	}

	success := false
	var next *release.Release
	var runErr error
	defer func() {
		helmutil.RecordReleaseHistory(cs.Name, user.ID, "ai", "rollback", name, namespace, current, next, success, runErr)
	}()

	targetRevision := revision
	if targetRevision == 0 {
		targetRevision = current.Version - 1
	}
	if targetRevision <= 0 {
		runErr = fmt.Errorf("no previous helm release revision found")
		return "Error: no previous helm release revision found", true
	}

	if err := helmutil.RollbackRelease(cfg, name, helmutil.RollbackReleaseOptions{
		Version: targetRevision,
		Timeout: helmAIToolTimeout,
	}); err != nil {
		runErr = err
		return fmt.Sprintf("Error rolling back Helm release %s/%s to revision %d: %v", namespace, name, targetRevision, err), true
	}
	if next, err = helmutil.GetRelease(cfg, name); err != nil {
		klog.Errorf("Failed to read rolled back helm release: %v", err)
	}
	success = true
	return fmt.Sprintf("Successfully rolled back Helm release %s/%s to revision %d.", namespace, name, targetRevision), false
}

func executeUninstallHelmRelease(_ context.Context, cs *cluster.ClientSet, user model.User, args map[string]interface{}) (string, bool) {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	if namespace == common.AllNamespaces {
		return "Error: namespace must be a specific namespace", true
	}
	description, _ := args["description"].(string)
	description = strings.TrimSpace(description)
	if description == "" {
		description = "Uninstalled from Kite AI"
	}

	cfg, err := helmActionConfig(cs, namespace)
	if err != nil {
		return fmt.Sprintf("Error initializing Helm client: %v", err), true
	}
	current, err := helmutil.GetRelease(cfg, name)
	if err != nil {
		return fmt.Sprintf("Error getting Helm release %s/%s: %v", namespace, name, err), true
	}

	success := false
	var runErr error
	defer func() {
		helmutil.RecordReleaseHistory(cs.Name, user.ID, "ai", "delete", name, namespace, current, nil, success, runErr)
	}()

	if err := helmutil.UninstallRelease(cfg, name, helmutil.UninstallReleaseOptions{
		Timeout:     helmAIToolTimeout,
		Description: description,
	}); err != nil {
		runErr = err
		return fmt.Sprintf("Error uninstalling Helm release %s/%s: %v", namespace, name, err), true
	}
	var cleanupWarning string
	if err := model.DB.
		Where("cluster_name = ? AND type = ? AND key = ?", cs.Name, scheduler.HelmReleaseAutoUpgradeTaskType, scheduler.HelmReleaseAutoUpgradeTaskKey(namespace, name)).
		Delete(&model.ScheduledTask{}).Error; err != nil {
		klog.Errorf("Failed to delete helm release auto upgrade task: %v", err)
		cleanupWarning = fmt.Sprintf(" Warning: failed to remove associated auto-upgrade task (%v).", err)
	}
	success = true
	return fmt.Sprintf("Successfully uninstalled Helm release %s/%s.%s", namespace, name, cleanupWarning), false
}
