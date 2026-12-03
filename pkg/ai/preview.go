package ai

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/rbac"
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
	}

	return nil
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
