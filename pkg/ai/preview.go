package ai

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/helmutil"
	"github.com/zxh326/kite/pkg/rbac"
	"helm.sh/helm/v4/pkg/action"
	release "helm.sh/helm/v4/pkg/release/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	k8stypes "k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/yaml"
)

type ToolArtifact struct {
	Kind         string   `json:"kind"` // "k8s-diff" | "k8s-exec"
	Operation    string   `json:"operation,omitempty"`
	ResourceKind string   `json:"resourceKind,omitempty"`
	ResourceName string   `json:"resourceName,omitempty"`
	Namespace    string   `json:"namespace,omitempty"`
	BeforeYAML   string   `json:"beforeYAML,omitempty"`
	AfterYAML    string   `json:"afterYAML,omitempty"`
	DryRunError  string   `json:"dryRunError,omitempty"`
	Command      []string `json:"command,omitempty"`
	Container    string   `json:"container,omitempty"`
}

func cleanObjectForPreview(resource resourceInfo, obj *unstructured.Unstructured) string {
	if obj == nil {
		return ""
	}
	copyObj := obj.DeepCopy()
	copyObj.SetManagedFields(nil)
	annotations := copyObj.GetAnnotations()
	if annotations != nil {
		delete(annotations, "kubectl.kubernetes.io/last-applied-configuration")
		if len(annotations) == 0 {
			copyObj.SetAnnotations(nil)
		} else {
			copyObj.SetAnnotations(annotations)
		}
	}
	redactSensitiveResourceData(resource, copyObj)
	raw, err := yaml.Marshal(copyObj.Object)
	if err != nil {
		return ""
	}
	return string(raw)
}

func canReadResourceForPreview(c *gin.Context, cs *cluster.ClientSet, resource resourceInfo, namespace string) bool {
	user, ok := currentUserFromGin(c)
	if !ok {
		return false
	}
	return rbac.CanAccess(
		user,
		common.HistoryResourceType(resource.Resource, resource.Group),
		string(common.VerbGet),
		cs.Name,
		permissionNamespace(resource, namespace),
	)
}

func buildMutationPreview(c *gin.Context, cs *cluster.ClientSet, toolName string, args map[string]interface{}) *ToolArtifact {
	if c == nil || cs == nil || cs.K8sClient == nil {
		return nil
	}
	ctx := c.Request.Context()

	switch toolName {
	case "apply_resource", "create_resource", "update_resource":
		obj, err := parseResourceYAML(args)
		if err != nil {
			return &ToolArtifact{
				Kind:        "k8s-diff",
				Operation:   strings.TrimSuffix(toolName, "_resource"),
				DryRunError: err.Error(),
			}
		}
		resource := resolveResourceInfoForObject(ctx, cs, obj)
		obj.SetNamespace(normalizeNamespace(resource, obj.GetNamespace()))
		if !canReadResourceForPreview(c, cs, resource, obj.GetNamespace()) {
			return nil
		}
		key := k8stypes.NamespacedName{Name: obj.GetName(), Namespace: obj.GetNamespace()}

		artifact := &ToolArtifact{
			Kind:         "k8s-diff",
			Operation:    strings.TrimSuffix(toolName, "_resource"),
			ResourceKind: resource.Kind,
			ResourceName: obj.GetName(),
			Namespace:    obj.GetNamespace(),
		}

		prev := buildObjectForResource(resource)
		if getErr := cs.K8sClient.Get(ctx, key, prev); getErr == nil {
			artifact.BeforeYAML = cleanObjectForPreview(resource, prev)
		} else if !apierrors.IsNotFound(getErr) {
			artifact.DryRunError = fmt.Sprintf("Failed to read current resource: %v", getErr)
		}

		dryRunObj := obj.DeepCopy()
		var dryRunErr error
		switch toolName {
		case "apply_resource":
			dryRunErr = cs.K8sClient.Apply(ctx, client.ApplyConfigurationFromUnstructured(dryRunObj), client.FieldOwner("kite-ai-agent"), client.DryRunAll)
		case "create_resource":
			dryRunErr = cs.K8sClient.Create(ctx, dryRunObj, client.DryRunAll)
		case "update_resource":
			dryRunErr = cs.K8sClient.Update(ctx, dryRunObj, client.DryRunAll)
		}
		if dryRunErr != nil {
			artifact.DryRunError = dryRunErr.Error()
			artifact.AfterYAML = cleanObjectForPreview(resource, obj)
		} else {
			artifact.AfterYAML = cleanObjectForPreview(resource, dryRunObj)
		}
		return artifact

	case "patch_resource":
		return buildPatchPreview(c, cs, args)

	case "delete_resource":
		kind, err := getRequiredString(args, "kind")
		if err != nil {
			return nil
		}
		name, err := getRequiredString(args, "name")
		if err != nil {
			return nil
		}
		namespace, _ := args["namespace"].(string)
		resource := resolveResourceInfo(ctx, cs, kind)
		normNS := normalizeNamespace(resource, namespace)
		if !canReadResourceForPreview(c, cs, resource, normNS) {
			return nil
		}

		artifact := &ToolArtifact{
			Kind:         "k8s-diff",
			Operation:    "delete",
			ResourceKind: resource.Kind,
			ResourceName: name,
			Namespace:    normNS,
		}

		obj := buildObjectForResource(resource)
		key := k8stypes.NamespacedName{Name: name, Namespace: normNS}
		if getErr := cs.K8sClient.Get(ctx, key, obj); getErr == nil {
			artifact.BeforeYAML = cleanObjectForPreview(resource, obj)
		} else if !apierrors.IsNotFound(getErr) {
			artifact.DryRunError = getErr.Error()
		}
		return artifact

	case "exec_in_pod":
		options, err := parseExecInPodOptions(args)
		if err != nil {
			return nil
		}
		return &ToolArtifact{
			Kind:         "k8s-exec",
			Operation:    "exec",
			ResourceKind: "Pod",
			ResourceName: options.Name,
			Namespace:    options.Namespace,
			Container:    options.Container,
			Command:      options.Command,
		}

	case "install_helm_release":
		return buildHelmInstallPreview(c, cs, args)

	case "upgrade_helm_release":
		return buildHelmUpgradePreview(c, cs, args)

	case "rollback_helm_release":
		return buildHelmRollbackPreview(c, cs, args)

	case "uninstall_helm_release":
		return buildHelmUninstallPreview(c, cs, args)
	}

	return nil
}

func canReadHelmReleaseForPreview(c *gin.Context, cs *cluster.ClientSet, namespace string) bool {
	user, ok := currentUserFromGin(c)
	if !ok {
		return false
	}
	return rbac.CanAccess(user, string(common.HelmReleases), string(common.VerbGet), cs.Name, namespace)
}

const maxPreviewYAMLChars = 32 * 1024

func summarizeLargeManifestForPreview(manifest string) string {
	if strings.TrimSpace(manifest) == "" {
		return ""
	}
	parts := strings.Split(manifest, "\n---")
	out := make([]string, 0, len(parts))
	total := 0
	truncated := false
	for _, part := range parts {
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			continue
		}
		doc := trimmed
		obj := &unstructured.Unstructured{}
		if err := yaml.Unmarshal([]byte(trimmed), &obj.Object); err == nil && len(obj.Object) > 0 {
			kind := strings.ToLower(strings.TrimSpace(obj.GetKind()))
			switch kind {
			case "secret", "configmap":
				redactSensitiveResourceData(resourceInfo{Kind: obj.GetKind()}, obj)
				if marshaled, err := yaml.Marshal(obj.Object); err == nil {
					doc = strings.TrimSpace(string(marshaled))
				}
			case "customresourcedefinition":
				doc = fmt.Sprintf(
					"apiVersion: %s\nkind: %s\nmetadata:\n  name: %s\n# (CRD spec omitted from preview)",
					obj.GetAPIVersion(),
					obj.GetKind(),
					obj.GetName(),
				)
			}
		}
		if total+len(doc) > maxPreviewYAMLChars {
			truncated = true
			break
		}
		out = append(out, doc)
		total += len(doc) + 5
	}
	result := strings.Join(out, "\n---\n")
	if truncated {
		result += "\n# ... remaining resources omitted (manifest too large for preview)\n"
	}
	return result
}

func buildHelmDiffPreviewYAML(current, next *release.Release) (string, string) {
	if current == nil || next == nil {
		return "", ""
	}
	diff := helmutil.ToHelmReleaseDryRunDiffResponse(current, next)
	beforeDocs := make([]string, 0)
	afterDocs := make([]string, 0)
	beforeSize := 0
	afterSize := 0
	omitted := 0
	for _, res := range diff.Resources {
		if res.Status == "unchanged" {
			continue
		}
		var beforeDoc, afterDoc string
		if res.OriginalContent != "" {
			beforeDoc = summarizeLargeManifestForPreview(res.OriginalContent)
		}
		if res.ModifiedContent != "" {
			afterDoc = summarizeLargeManifestForPreview(res.ModifiedContent)
		}
		nextBeforeSize := beforeSize
		if beforeDoc != "" {
			if len(beforeDocs) > 0 {
				nextBeforeSize += 5
			}
			nextBeforeSize += len(beforeDoc)
		}
		nextAfterSize := afterSize
		if afterDoc != "" {
			if len(afterDocs) > 0 {
				nextAfterSize += 5
			}
			nextAfterSize += len(afterDoc)
		}
		if nextBeforeSize > maxPreviewYAMLChars || nextAfterSize > maxPreviewYAMLChars {
			omitted++
			continue
		}
		if beforeDoc != "" {
			beforeDocs = append(beforeDocs, beforeDoc)
			beforeSize = nextBeforeSize
		}
		if afterDoc != "" {
			afterDocs = append(afterDocs, afterDoc)
			afterSize = nextAfterSize
		}
	}
	if len(beforeDocs) == 0 && len(afterDocs) == 0 && omitted == 0 {
		return "# No manifest changes detected\n", "# No manifest changes detected\n"
	}
	beforeYAML := strings.Join(beforeDocs, "\n---\n")
	afterYAML := strings.Join(afterDocs, "\n---\n")
	if omitted > 0 {
		note := fmt.Sprintf("\n# ... %d additional changed resource(s) omitted (preview size limit reached)\n", omitted)
		beforeYAML += note
		afterYAML += note
	}
	return beforeYAML, afterYAML
}

func buildHelmInstallPreview(c *gin.Context, cs *cluster.ClientSet, args map[string]interface{}) *ToolArtifact {
	params, err := parseHelmInstallParams(args)
	if err != nil {
		return &ToolArtifact{
			Kind:         "k8s-diff",
			Operation:    "install",
			ResourceKind: "HelmRelease",
			DryRunError:  err.Error(),
		}
	}
	artifact := &ToolArtifact{
		Kind:         "k8s-diff",
		Operation:    "install",
		ResourceKind: "HelmRelease",
		ResourceName: params.Name,
		Namespace:    params.Namespace,
	}
	rel, dryRunErr := runHelmInstall(c.Request.Context(), cs, params, true)
	if dryRunErr != nil {
		artifact.DryRunError = dryRunErr.Error()
		return artifact
	}
	artifact.AfterYAML = summarizeLargeManifestForPreview(rel.Manifest)
	return artifact
}

func buildHelmUpgradePreview(c *gin.Context, cs *cluster.ClientSet, args map[string]interface{}) *ToolArtifact {
	params, err := parseHelmUpgradeParams(args)
	if err != nil {
		return &ToolArtifact{
			Kind:         "k8s-diff",
			Operation:    "upgrade",
			ResourceKind: "HelmRelease",
			DryRunError:  err.Error(),
		}
	}
	if !canReadHelmReleaseForPreview(c, cs, params.Namespace) {
		return nil
	}
	artifact := &ToolArtifact{
		Kind:         "k8s-diff",
		Operation:    "upgrade",
		ResourceKind: "HelmRelease",
		ResourceName: params.Name,
		Namespace:    params.Namespace,
	}
	current, next, dryRunErr := runHelmUpgrade(c.Request.Context(), cs, params, true)
	if dryRunErr != nil {
		artifact.DryRunError = dryRunErr.Error()
		return artifact
	}
	artifact.BeforeYAML, artifact.AfterYAML = buildHelmDiffPreviewYAML(current, next)
	return artifact
}

func buildHelmRollbackPreview(c *gin.Context, cs *cluster.ClientSet, args map[string]interface{}) *ToolArtifact {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return nil
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return nil
	}
	if !canReadHelmReleaseForPreview(c, cs, namespace) {
		return nil
	}
	artifact := &ToolArtifact{
		Kind:         "k8s-diff",
		Operation:    "rollback",
		ResourceKind: "HelmRelease",
		ResourceName: name,
		Namespace:    namespace,
	}
	cfg, err := helmActionConfig(cs, namespace)
	if err != nil {
		artifact.DryRunError = err.Error()
		return artifact
	}
	current, err := helmutil.GetRelease(cfg, name)
	if err != nil {
		artifact.DryRunError = err.Error()
		return artifact
	}

	targetRevision, err := helmRevisionFromArgs(args)
	if err != nil {
		artifact.DryRunError = err.Error()
		return artifact
	}
	if targetRevision == 0 {
		targetRevision = current.Version - 1
	}
	if targetRevision <= 0 {
		artifact.DryRunError = "no previous helm release revision found"
		return artifact
	}

	releasers, err := action.NewHistory(cfg).Run(name)
	if err != nil {
		artifact.DryRunError = err.Error()
		return artifact
	}
	releases, err := helmutil.ReleasesFromReleasers(releasers)
	if err != nil {
		artifact.DryRunError = err.Error()
		return artifact
	}
	var target *release.Release
	for _, rel := range releases {
		if rel.Version == targetRevision {
			target = rel
			break
		}
	}
	if target == nil {
		artifact.DryRunError = fmt.Sprintf("revision %d not found", targetRevision)
		return artifact
	}
	artifact.BeforeYAML, artifact.AfterYAML = buildHelmDiffPreviewYAML(current, target)
	return artifact
}

func buildHelmUninstallPreview(c *gin.Context, cs *cluster.ClientSet, args map[string]interface{}) *ToolArtifact {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return nil
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return nil
	}
	if !canReadHelmReleaseForPreview(c, cs, namespace) {
		return nil
	}
	artifact := &ToolArtifact{
		Kind:         "k8s-diff",
		Operation:    "delete",
		ResourceKind: "HelmRelease",
		ResourceName: name,
		Namespace:    namespace,
	}
	cfg, err := helmActionConfig(cs, namespace)
	if err != nil {
		artifact.DryRunError = err.Error()
		return artifact
	}
	current, err := helmutil.GetRelease(cfg, name)
	if err != nil {
		artifact.DryRunError = err.Error()
		return artifact
	}
	artifact.BeforeYAML = summarizeLargeManifestForPreview(current.Manifest)
	return artifact
}

func buildPatchPreview(c *gin.Context, cs *cluster.ClientSet, args map[string]interface{}) *ToolArtifact {
	ctx := c.Request.Context()
	kind, err := getRequiredString(args, "kind")
	if err != nil {
		return nil
	}
	name, err := getRequiredString(args, "name")
	if err != nil {
		return nil
	}
	patchStr, err := getRequiredString(args, "patch")
	if err != nil {
		return nil
	}
	namespace, _ := args["namespace"].(string)
	resource := resolveResourceInfo(ctx, cs, kind)
	normNS := normalizeNamespace(resource, namespace)
	if !canReadResourceForPreview(c, cs, resource, normNS) {
		return nil
	}

	artifact := &ToolArtifact{
		Kind:         "k8s-diff",
		Operation:    "patch",
		ResourceKind: resource.Kind,
		ResourceName: name,
		Namespace:    normNS,
	}

	if !json.Valid([]byte(patchStr)) {
		artifact.DryRunError = "patch must be valid JSON"
		artifact.AfterYAML = patchStr
		return artifact
	}

	obj := buildObjectForResource(resource)
	key := k8stypes.NamespacedName{Name: name, Namespace: normNS}
	if getErr := cs.K8sClient.Get(ctx, key, obj); getErr != nil {
		artifact.DryRunError = getErr.Error()
		return artifact
	}
	artifact.BeforeYAML = cleanObjectForPreview(resource, obj)

	patchType := k8stypes.StrategicMergePatchType
	switch value, _ := args["patch_type"].(string); value {
	case "merge":
		patchType = k8stypes.MergePatchType
	case "json":
		patchType = k8stypes.JSONPatchType
	}
	dryRunObj := obj.DeepCopy()
	if patchErr := cs.K8sClient.Patch(ctx, dryRunObj, client.RawPatch(patchType, []byte(patchStr)), client.DryRunAll); patchErr != nil {
		artifact.DryRunError = patchErr.Error()
		artifact.AfterYAML = patchStr
	} else {
		artifact.AfterYAML = cleanObjectForPreview(resource, dryRunObj)
	}
	return artifact
}
