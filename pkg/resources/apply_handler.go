package resources

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	utilyaml "k8s.io/apimachinery/pkg/util/yaml"
	"k8s.io/klog/v2"
	"sigs.k8s.io/controller-runtime/pkg/client"
	syaml "sigs.k8s.io/yaml"
)

type ResourceApplyHandler struct {
}

func NewResourceApplyHandler() *ResourceApplyHandler {
	return &ResourceApplyHandler{}
}

type ApplyResourceRequest struct {
	YAML      string `json:"yaml" binding:"required"`
	Namespace string `json:"namespace"`
}

// ApplyResource applies one or more YAML resources to the cluster
func (h *ResourceApplyHandler) ApplyResource(c *gin.Context) {
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	user := c.MustGet("user").(model.User)

	var req ApplyResourceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	ctx := c.Request.Context()
	decoder := utilyaml.NewYAMLOrJSONDecoder(strings.NewReader(req.YAML), 4096)
	appliedResources := make([]gin.H, 0, 1)

	for {
		rawDoc := runtime.RawExtension{}
		err := decoder.Decode(&rawDoc)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			klog.V(1).Infof("Failed to read YAML document: %v", err)
			c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid YAML format: " + err.Error()})
			return
		}

		rawDoc.Raw = bytes.TrimSpace(rawDoc.Raw)
		if len(rawDoc.Raw) == 0 || bytes.Equal(rawDoc.Raw, []byte("null")) {
			continue
		}

		obj := &unstructured.Unstructured{}
		_, _, err = unstructured.UnstructuredJSONScheme.Decode(rawDoc.Raw, nil, obj)
		if err != nil {
			klog.V(1).Infof("Failed to decode YAML: %v", err)
			c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid YAML format: " + err.Error()})
			return
		}
		if obj.GetKind() == "" || obj.GetName() == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "YAML must include kind and metadata.name"})
			return
		}

		gvk := obj.GroupVersionKind()
		mapping, err := cs.K8sClient.RESTMapper().RESTMapping(gvk.GroupKind(), gvk.Version)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		authorizationNamespace := resolveApplyNamespace(obj, mapping.Scope.Name(), req.Namespace)
		resource := common.HistoryResourceType(mapping.Resource.Resource, mapping.Resource.Group)
		canCreate := canAccessApplyResource(user, resource, string(common.VerbCreate), cs.Name, authorizationNamespace)
		canUpdate := false
		if !canCreate {
			canUpdate = canAccessApplyResource(user, resource, string(common.VerbUpdate), cs.Name, authorizationNamespace)
		}
		if !canCreate && !canUpdate {
			c.JSON(http.StatusForbidden, gin.H{
				"error": rbac.NoAccess(user.Key(), string(common.VerbCreate), resource, authorizationNamespace, cs.Name)})
			return
		}

		appliedYAML, _ := syaml.Marshal(obj)
		existingObj := &unstructured.Unstructured{}
		existingObj.SetGroupVersionKind(obj.GetObjectKind().GroupVersionKind())
		existingObj.SetName(obj.GetName())
		existingObj.SetNamespace(obj.GetNamespace())

		err = cs.K8sClient.Get(ctx, client.ObjectKey{
			Name:      obj.GetName(),
			Namespace: obj.GetNamespace(),
		}, existingObj)

		operation := "get"
		switch {
		case apierrors.IsNotFound(err):
			operation = "create"
			if !canCreate {
				c.JSON(http.StatusForbidden, gin.H{
					"error": rbac.NoAccess(user.Key(), string(common.VerbCreate), resource, authorizationNamespace, cs.Name)})
				return
			}
			err = cs.K8sClient.Create(ctx, obj)
			if err != nil {
				klog.Errorf("Failed to create resource: %v", err)
			}
		case err == nil:
			operation = "update"
			if !canUpdate {
				canUpdate = canAccessApplyResource(user, resource, string(common.VerbUpdate), cs.Name, authorizationNamespace)
			}
			if !canUpdate {
				c.JSON(http.StatusForbidden, gin.H{
					"error": rbac.NoAccess(user.Key(), string(common.VerbUpdate), resource, authorizationNamespace, cs.Name)})
				return
			}
			obj.SetResourceVersion(existingObj.GetResourceVersion())
			err = cs.K8sClient.Update(ctx, obj)
			if err != nil {
				klog.Errorf("Failed to update resource: %v", err)
			}
		default:
			klog.Errorf("Failed to get resource: %v", err)
		}

		previousYAML := []byte{}
		if existingObj.GetResourceVersion() != "" {
			existingObj.SetManagedFields(nil)
			previousYAML, _ = syaml.Marshal(existingObj)
		}
		errMessage := ""
		if err != nil {
			errMessage = err.Error()
		}
		model.DB.Create(&model.ResourceHistory{
			ClusterName:   cs.Name,
			ResourceType:  resource,
			ResourceName:  obj.GetName(),
			Namespace:     obj.GetNamespace(),
			OperationType: "apply",
			ResourceYAML:  string(appliedYAML),
			PreviousYAML:  string(previousYAML),
			OperatorID:    user.ID,
			Success:       err == nil,
			ErrorMessage:  errMessage,
		})

		if err != nil {
			switch operation {
			case "create":
				c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create resource: " + err.Error()})
			case "update":
				c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update resource: " + err.Error()})
			default:
				c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to get resource: " + err.Error()})
			}
			return
		}

		klog.Infof("Successfully applied resource: %s/%s", obj.GetKind(), obj.GetName())
		appliedResources = append(appliedResources, gin.H{
			"kind":      obj.GetKind(),
			"name":      obj.GetName(),
			"namespace": obj.GetNamespace(),
		})
	}

	if len(appliedResources) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No valid resource YAML found"})
		return
	}
	if len(appliedResources) == 1 {
		c.JSON(http.StatusOK, gin.H{
			"message":   "Resource applied successfully",
			"kind":      appliedResources[0]["kind"],
			"name":      appliedResources[0]["name"],
			"namespace": appliedResources[0]["namespace"],
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message":   "Resources applied successfully",
		"count":     len(appliedResources),
		"resources": appliedResources,
	})
}

func resolveApplyNamespace(obj *unstructured.Unstructured, scopeName meta.RESTScopeName, reqNamespace string) string {
	if scopeName == meta.RESTScopeNameRoot {
		obj.SetNamespace("")
		return common.AllNamespaces
	}
	if reqNamespace != "" && reqNamespace != common.AllNamespaces {
		obj.SetNamespace(reqNamespace)
		return reqNamespace
	}
	return obj.GetNamespace()
}

func canAccessApplyResource(user model.User, resource, verb, clusterName, namespace string) bool {
	if rbac.CanAccess(user, resource, verb, clusterName, namespace) {
		return true
	}
	if resource == "customresourcedefinitions" {
		return rbac.CanAccess(user, string(common.CRDs), verb, clusterName, namespace)
	}
	return false
}
