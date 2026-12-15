package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/kube"
	pkgmodel "github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/labels"
	k8stypes "k8s.io/apimachinery/pkg/types"
	"k8s.io/klog/v2"
	"k8s.io/kubectl/pkg/describe"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/yaml"
)

func recordResourceHistory(cs *cluster.ClientSet, user pkgmodel.User, resource resourceInfo, name, namespace, opType, resourceYAML, previousYAML string, success bool, err error) {
	errMsg := ""
	if err != nil {
		errMsg = err.Error()
	}

	history := pkgmodel.ResourceHistory{
		ClusterName:     cs.Name,
		ResourceType:    common.HistoryResourceType(resource.Resource, resource.Group),
		ResourceName:    name,
		Namespace:       namespace,
		OperationType:   opType,
		OperationSource: "ai",
		ResourceYAML:    resourceYAML,
		PreviousYAML:    previousYAML,
		Success:         success,
		ErrorMessage:    errMsg,
		OperatorID:      user.ID,
	}
	if dbErr := pkgmodel.DB.Create(&history).Error; dbErr != nil {
		klog.Errorf("Failed to create resource history: %v", dbErr)
	}
}

func objectToYAML(obj *unstructured.Unstructured) string {
	if obj == nil {
		return ""
	}
	obj.SetManagedFields(nil)
	yamlBytes, err := yaml.Marshal(obj)
	if err != nil {
		return ""
	}
	return string(yamlBytes)
}

func executeGetResource(ctx context.Context, cs *cluster.ClientSet, args map[string]interface{}) (string, bool) {
	kind, err := getRequiredString(args, "kind")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, _ := args["namespace"].(string)

	resource := resolveResourceInfo(ctx, cs, kind)
	obj := buildObjectForResource(resource)
	key := k8stypes.NamespacedName{
		Name:      name,
		Namespace: normalizeNamespace(resource, namespace),
	}
	if err := cs.K8sClient.Get(ctx, key, obj); err != nil {
		return fmt.Sprintf("Error getting %s/%s: %v", resource.Kind, name, err), true
	}

	// Clean up managed fields
	obj.SetManagedFields(nil)
	annotations := obj.GetAnnotations()
	if annotations != nil {
		delete(annotations, "kubectl.kubernetes.io/last-applied-configuration")
		obj.SetAnnotations(annotations)
	}
	redactSensitiveResourceData(resource, obj)

	yamlBytes, err := yaml.Marshal(obj.Object)
	if err != nil {
		return fmt.Sprintf("Error marshaling resource: %v", err), true
	}

	return string(yamlBytes), false
}

func executeDescribeResource(ctx context.Context, cs *cluster.ClientSet, args map[string]interface{}) (string, bool) {
	kind, err := getRequiredString(args, "kind")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, _ := args["namespace"].(string)
	resource := resolveResourceInfo(ctx, cs, kind)
	describer, ok := describe.DescriberFor(resource.GVK().GroupKind(), cs.K8sClient.Configuration)
	if !ok {
		return fmt.Sprintf("Error: no describer found for %s", resource.Kind), true
	}
	result, err := describer.Describe(normalizeNamespace(resource, namespace), name, describe.DescriberSettings{ShowEvents: true})
	if err != nil {
		return fmt.Sprintf("Error describing %s/%s: %v", resource.Kind, name, err), true
	}
	return redactDescribeOutput(result), false
}

func redactDescribeOutput(output string) string {
	const annotationKey = corev1.LastAppliedConfigAnnotation + ":"
	if !strings.Contains(output, annotationKey) {
		return output
	}

	lines := strings.Split(output, "\n")
	redacted := make([]string, 0, len(lines))
	skipContinuationIndent := -1
	for _, line := range lines {
		if skipContinuationIndent >= 0 {
			if leadingSpaces(line) > skipContinuationIndent {
				continue
			}
			skipContinuationIndent = -1
		}
		if idx := strings.Index(line, annotationKey); idx >= 0 {
			redacted = append(redacted, line[:idx+len(annotationKey)]+" ***")
			skipContinuationIndent = idx
			continue
		}
		redacted = append(redacted, line)
	}
	return strings.Join(redacted, "\n")
}

func leadingSpaces(s string) int {
	n := 0
	for n < len(s) && (s[n] == ' ' || s[n] == '\t') {
		n++
	}
	return n
}

func redactSensitiveResourceData(resource resourceInfo, obj *unstructured.Unstructured) {
	kind := strings.ToLower(strings.TrimSpace(resource.Kind))
	switch kind {
	case "secret", "configmap":
		redactObjectMapValues(obj.Object, "data")
		redactObjectMapValues(obj.Object, "stringData")
		redactObjectMapValues(obj.Object, "binaryData")
	}
}

func redactObjectMapValues(object map[string]interface{}, key string) {
	raw, ok := object[key]
	if !ok {
		return
	}
	valueMap, ok := raw.(map[string]interface{})
	if !ok {
		return
	}
	if len(valueMap) == 0 {
		return
	}
	for k := range valueMap {
		valueMap[k] = "***"
	}
	object[key] = valueMap
}

// maxListedResourceItems bounds a single list_resources result. The model picks
// the kind and namespace, so an unqualified list against `_all` in a large
// cluster would otherwise render every item into the transcript.
const maxListedResourceItems = 200

func executeListResources(ctx context.Context, cs *cluster.ClientSet, user pkgmodel.User, args map[string]interface{}) (string, bool) {
	kind, err := getRequiredString(args, "kind")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, _ := args["namespace"].(string)
	labelSelector, _ := args["label_selector"].(string)

	resource := resolveResourceInfo(ctx, cs, kind)
	namespace = strings.TrimSpace(normalizeNamespace(resource, namespace))
	if namespace == common.AllNamespaces {
		namespace = ""
	}
	list := &unstructured.UnstructuredList{}
	list.SetGroupVersionKind(resource.ListGVK())

	var listOpts []client.ListOption
	if namespace != "" {
		listOpts = append(listOpts, client.InNamespace(namespace))
	}
	if labelSelector != "" {
		selector, err := labels.Parse(labelSelector)
		if err != nil {
			return fmt.Sprintf("Error parsing label_selector: %v", err), true
		}
		listOpts = append(listOpts, client.MatchingLabelsSelector{Selector: selector})
	}

	if err := cs.K8sClient.List(ctx, list, listOpts...); err != nil {
		return fmt.Sprintf("Error listing %s: %v", resource.Kind, err), true
	}

	historyResource := common.HistoryResourceType(resource.Resource, resource.Group)
	isNamespaces := resource.Group == "" && resource.Resource == string(common.Namespaces)
	if isNamespaces || (!resource.ClusterScoped && namespace == "") {
		filtered := list.Items[:0]
		for i := range list.Items {
			item := list.Items[i]
			if isNamespaces {
				if !rbac.CanAccessNamespace(user, cs.Name, item.GetName()) {
					continue
				}
			} else if item.GetNamespace() != "" &&
				!rbac.CanAccess(user, historyResource, string(common.VerbGet), cs.Name, item.GetNamespace()) {
				continue
			}
			filtered = append(filtered, item)
		}
		list.Items = filtered
	}

	// Build a summary
	var sb strings.Builder
	kindLower := strings.ToLower(resource.Kind)
	total := len(list.Items)
	fmt.Fprintf(&sb, "Found %d %s(s)", total, resource.Kind)
	if namespace != "" {
		fmt.Fprintf(&sb, " in namespace %s", namespace)
	}
	if labelSelector != "" {
		fmt.Fprintf(&sb, " (label_selector: %s)", labelSelector)
	}
	sb.WriteString(":\n\n")

	items := list.Items
	truncated := total > maxListedResourceItems
	if truncated {
		items = items[:maxListedResourceItems]
	}

	for _, item := range items {
		name := item.GetName()
		ns := item.GetNamespace()
		creationTime := item.GetCreationTimestamp().Format("2006-01-02 15:04:05")

		if ns != "" {
			fmt.Fprintf(&sb, "- %s/%s (created: %s)", ns, name, creationTime)
		} else {
			fmt.Fprintf(&sb, "- %s (created: %s)", name, creationTime)
		}

		for _, detail := range resourceSummaryDetails(kindLower, item) {
			fmt.Fprintf(&sb, " | %s", detail)
		}
		sb.WriteString("\n")
	}

	if truncated {
		klog.V(2).Infof("list_resources: truncated %s listing from %d to %d items", resource.Kind, total, maxListedResourceItems)
		// Only suggest a namespace when one would actually narrow the result.
		// normalizeNamespace clears it for cluster-scoped kinds, so advising it
		// for Nodes sends the model into an identical retry.
		narrowing := "label_selector"
		if !resource.ClusterScoped {
			narrowing = "namespace or label_selector"
		}
		fmt.Fprintf(&sb, "\n[Only the first %d of %d items are shown. Narrow the query with %s to see the rest.]\n",
			maxListedResourceItems, total, narrowing)
	}

	return sb.String(), false
}

func resourceSummaryDetails(kindLower string, item unstructured.Unstructured) []string {
	details := make([]string, 0, 8)

	if phase, ok, _ := unstructured.NestedString(item.Object, "status", "phase"); ok && phase != "" {
		details = append(details, "phase="+phase)
	}

	details = append(details, kindSpecificResourceSummaryDetails(kindLower, item)...)

	if len(details) == 0 {
		if labels := item.GetLabels(); len(labels) > 0 {
			labelKeys := make([]string, 0, len(labels))
			for k := range labels {
				labelKeys = append(labelKeys, k)
			}
			sort.Strings(labelKeys)
			labelsSummary := make([]string, 0, 3)
			for i, k := range labelKeys {
				if i == 3 {
					break
				}
				v := labels[k]
				labelsSummary = append(labelsSummary, k+"="+v)
			}
			details = append(details, "labels="+strings.Join(labelsSummary, ","))
		}
	}

	return details
}

func kindSpecificResourceSummaryDetails(kindLower string, item unstructured.Unstructured) []string {
	m := common.LookupResource(kindLower)
	if m == nil {
		return nil
	}
	switch m.Plural {
	case common.Pods:
		return podSummaryDetails(item)
	case common.Deployments:
		return deploymentSummaryDetails(item)
	case common.StatefulSets, common.ReplicaSets:
		return replicaSummaryDetails(item)
	case common.DaemonSets:
		return daemonSetSummaryDetails(item)
	case common.Services:
		return serviceSummaryDetails(item)
	case common.Nodes:
		return nodeSummaryDetails(item)
	case common.Namespaces:
		return namespaceSummaryDetails(item)
	case common.Jobs:
		return jobSummaryDetails(item)
	case common.PersistentVolumeClaims:
		return pvcSummaryDetails(item)
	default:
		return nil
	}
}

func podSummaryDetails(item unstructured.Unstructured) []string {
	details := make([]string, 0, 4)
	ready := int64(0)
	total := int64(0)
	restarts := int64(0)
	if statuses, found, _ := unstructured.NestedSlice(item.Object, "status", "containerStatuses"); found {
		for _, s := range statuses {
			statusMap, ok := s.(map[string]interface{})
			if !ok {
				continue
			}
			total++
			if isReady, ok := statusMap["ready"].(bool); ok && isReady {
				ready++
			}
			if restartValue, ok := asInt64(statusMap["restartCount"]); ok {
				restarts += restartValue
			}
		}
	}
	details = append(details, fmt.Sprintf("ready=%d/%d", ready, total))
	details = append(details, fmt.Sprintf("restarts=%d", restarts))
	if podIP, ok, _ := unstructured.NestedString(item.Object, "status", "podIP"); ok && podIP != "" {
		details = append(details, "podIP="+podIP)
	}
	if nodeName, ok, _ := unstructured.NestedString(item.Object, "spec", "nodeName"); ok && nodeName != "" {
		details = append(details, "node="+nodeName)
	}
	return details
}

func deploymentSummaryDetails(item unstructured.Unstructured) []string {
	details := make([]string, 0, 3)
	ready, _, _ := unstructured.NestedInt64(item.Object, "status", "readyReplicas")
	desired, hasDesired, _ := unstructured.NestedInt64(item.Object, "spec", "replicas")
	if !hasDesired {
		desired = 1
	}
	details = append(details, fmt.Sprintf("ready=%d/%d", ready, desired))
	if updated, ok, _ := unstructured.NestedInt64(item.Object, "status", "updatedReplicas"); ok {
		details = append(details, fmt.Sprintf("updated=%d", updated))
	}
	if available, ok, _ := unstructured.NestedInt64(item.Object, "status", "availableReplicas"); ok {
		details = append(details, fmt.Sprintf("available=%d", available))
	}
	return details
}

func replicaSummaryDetails(item unstructured.Unstructured) []string {
	details := make([]string, 0, 1)
	ready, _, _ := unstructured.NestedInt64(item.Object, "status", "readyReplicas")
	desired, hasDesired, _ := unstructured.NestedInt64(item.Object, "spec", "replicas")
	if !hasDesired {
		desired = 1
	}
	details = append(details, fmt.Sprintf("ready=%d/%d", ready, desired))
	return details
}

func daemonSetSummaryDetails(item unstructured.Unstructured) []string {
	ready, _, _ := unstructured.NestedInt64(item.Object, "status", "numberReady")
	desired, _, _ := unstructured.NestedInt64(item.Object, "status", "desiredNumberScheduled")
	return []string{fmt.Sprintf("ready=%d/%d", ready, desired)}
}

func serviceSummaryDetails(item unstructured.Unstructured) []string {
	details := make([]string, 0, 3)
	if serviceType, ok, _ := unstructured.NestedString(item.Object, "spec", "type"); ok && serviceType != "" {
		details = append(details, "type="+serviceType)
	}
	if clusterIP, ok, _ := unstructured.NestedString(item.Object, "spec", "clusterIP"); ok && clusterIP != "" {
		details = append(details, "clusterIP="+clusterIP)
	}
	if ingress, found, _ := unstructured.NestedSlice(item.Object, "status", "loadBalancer", "ingress"); found && len(ingress) > 0 {
		external := serviceExternalAddresses(ingress)
		if len(external) > 0 {
			details = append(details, "external="+strings.Join(external, ","))
		}
	}
	return details
}

func serviceExternalAddresses(ingress []interface{}) []string {
	external := make([]string, 0, len(ingress))
	for _, entry := range ingress {
		ingressMap, ok := entry.(map[string]interface{})
		if !ok {
			continue
		}
		if ip, ok := ingressMap["ip"].(string); ok && ip != "" {
			external = append(external, ip)
			continue
		}
		if hostname, ok := ingressMap["hostname"].(string); ok && hostname != "" {
			external = append(external, hostname)
		}
	}
	sort.Strings(external)
	return external
}

func nodeSummaryDetails(item unstructured.Unstructured) []string {
	details := make([]string, 0, 3)
	if ready := nodeReadyStatus(item.Object); ready != "" {
		details = append(details, "ready="+ready)
	}
	if version, ok, _ := unstructured.NestedString(item.Object, "status", "nodeInfo", "kubeletVersion"); ok && version != "" {
		details = append(details, "kubelet="+version)
	}
	roles := nodeRoles(item.GetLabels())
	if len(roles) > 0 {
		details = append(details, "roles="+strings.Join(roles, ","))
	}
	return details
}

func namespaceSummaryDetails(item unstructured.Unstructured) []string {
	if phase, ok, _ := unstructured.NestedString(item.Object, "status", "phase"); ok && phase != "" {
		return []string{"status=" + phase}
	}
	return nil
}

func jobSummaryDetails(item unstructured.Unstructured) []string {
	succeeded, _, _ := unstructured.NestedInt64(item.Object, "status", "succeeded")
	failed, _, _ := unstructured.NestedInt64(item.Object, "status", "failed")
	active, _, _ := unstructured.NestedInt64(item.Object, "status", "active")
	return []string{
		fmt.Sprintf("active=%d", active),
		fmt.Sprintf("succeeded=%d", succeeded),
		fmt.Sprintf("failed=%d", failed),
	}
}

func pvcSummaryDetails(item unstructured.Unstructured) []string {
	details := make([]string, 0, 3)
	if phase, ok, _ := unstructured.NestedString(item.Object, "status", "phase"); ok && phase != "" {
		details = append(details, "status="+phase)
	}
	if storageClass, ok, _ := unstructured.NestedString(item.Object, "spec", "storageClassName"); ok && storageClass != "" {
		details = append(details, "storageClass="+storageClass)
	}
	if capacity, ok, _ := unstructured.NestedString(item.Object, "status", "capacity", "storage"); ok && capacity != "" {
		details = append(details, "capacity="+capacity)
	}
	return details
}

func nodeReadyStatus(obj map[string]interface{}) string {
	conditions, found, _ := unstructured.NestedSlice(obj, "status", "conditions")
	if !found {
		return ""
	}
	for _, c := range conditions {
		conditionMap, ok := c.(map[string]interface{})
		if !ok {
			continue
		}
		typeValue, _ := conditionMap["type"].(string)
		if typeValue != "Ready" {
			continue
		}
		if statusValue, ok := conditionMap["status"].(string); ok {
			return statusValue
		}
		return fmt.Sprintf("%v", conditionMap["status"])
	}
	return ""
}

func nodeRoles(labels map[string]string) []string {
	roles := make([]string, 0, 3)
	for key := range labels {
		if strings.HasPrefix(key, "node-role.kubernetes.io/") {
			role := strings.TrimPrefix(key, "node-role.kubernetes.io/")
			if role == "" {
				role = "worker"
			}
			roles = append(roles, role)
		}
	}
	sort.Strings(roles)
	return roles
}

func asInt64(v interface{}) (int64, bool) {
	switch n := v.(type) {
	case int:
		return int64(n), true
	case int8:
		return int64(n), true
	case int16:
		return int64(n), true
	case int32:
		return int64(n), true
	case int64:
		return n, true
	case uint:
		return int64(n), true
	case uint8:
		return int64(n), true
	case uint16:
		return int64(n), true
	case uint32:
		return int64(n), true
	case uint64:
		if n > ^uint64(0)>>1 {
			return 0, false
		}
		return int64(n), true
	case float64:
		return int64(n), true
	case float32:
		return int64(n), true
	default:
		return 0, false
	}
}

// Pod log bounds. maxPodLogBytes is what the model receives; it stays below
// every provider's maxToolResultChars, whose head cut would otherwise drop the
// newest lines this tool deliberately keeps. maxPodLogTailLines
// bounds the window requested from the kubelet: tail_lines is sent server-side,
// so an unclamped value makes the kubelet seek back through the whole log file
// before any byte cap stops the read. It is also what the tool schema advertises,
// so the model plans against the bound that is actually enforced.
//
// maxPodLogReadBytes bounds the transfer. It is deliberately larger than
// maxPodLogBytes because the API serves logs oldest-first: to return the NEWEST
// bytes of the window (where a crash trace lives) the tail has to be reachable,
// which a cap equal to the output would truncate away.
const (
	maxPodLogBytes     = 24 * 1024
	maxPodLogReadBytes = 8 * maxPodLogBytes
	maxPodLogTailLines = 2000
	defaultPodLogTail  = 100
)

func executeGetPodLogs(ctx context.Context, cs *cluster.ClientSet, args map[string]interface{}) (string, bool) {
	name, _ := args["name"].(string)
	namespace, _ := args["namespace"].(string)
	container, _ := args["container"].(string)

	tailLines := int64(defaultPodLogTail)
	tailClamped := false
	if tl, ok := args["tail_lines"].(float64); ok {
		// Range-check while the value is still a float64. Converting an
		// out-of-range or NaN float to int64 is implementation-defined in Go
		// (amd64 yields MinInt64, arm64 saturates to MaxInt64), so clamping
		// after the conversion would give a platform-dependent window.
		switch {
		case math.IsNaN(tl) || tl < 1:
			tailLines = 1
			tailClamped = true
		case tl > maxPodLogTailLines:
			tailLines = maxPodLogTailLines
			tailClamped = true
		default:
			tailLines = int64(tl)
		}
		if tailClamped {
			klog.V(2).Infof("get_pod_logs: clamped requested tail_lines %v to %d", tl, tailLines)
		}
	}
	previous, _ := args["previous"].(bool)

	if name == "" || namespace == "" {
		return "Error: name and namespace are required", true
	}

	limitBytes := int64(maxPodLogReadBytes)
	logOpts := &corev1.PodLogOptions{
		TailLines: &tailLines,
		Previous:  previous,
		// Bound the transfer server-side so the kubelet does not stream a
		// multi-megabyte window that is discarded on arrival.
		LimitBytes: &limitBytes,
	}
	if container != "" {
		logOpts.Container = container
	}

	req := cs.K8sClient.ClientSet.CoreV1().Pods(namespace).GetLogs(name, logOpts)
	stream, err := req.Stream(ctx)
	if err != nil {
		return fmt.Sprintf("Error getting logs for pod %s/%s: %v", namespace, name, err), true
	}
	defer func() {
		if err := stream.Close(); err != nil {
			klog.Warningf("Failed to close pod log stream for %s/%s: %v", namespace, name, err)
		}
	}()

	logBytes, err := io.ReadAll(io.LimitReader(stream, maxPodLogReadBytes))
	if err != nil {
		return fmt.Sprintf("Error reading logs: %v", err), true
	}
	// The API applies TailLines first, then LimitBytes from the START of that
	// window — so hitting the read bound means the NEWEST bytes were dropped
	// server-side, the opposite direction from the client-side cut below.
	serverCapped := len(logBytes) >= maxPodLogReadBytes
	truncated := len(logBytes) > maxPodLogBytes
	if truncated {
		// Logs arrive oldest-first, so keep the TAIL: the model asked for recent
		// lines and a crash trace sits at the end of the window. Cutting the head
		// can land mid-rune, so advance to the next rune boundary instead of
		// emitting an invalid leading sequence.
		logBytes = logBytes[len(logBytes)-maxPodLogBytes:]
		for len(logBytes) > 0 && !utf8.RuneStart(logBytes[0]) {
			logBytes = logBytes[1:]
		}
	}

	if len(logBytes) == 0 {
		return fmt.Sprintf("No logs available for pod %s/%s", namespace, name), false
	}

	notice := ""
	if truncated {
		klog.V(2).Infof("get_pod_logs: truncated %s/%s logs at %d bytes (serverCapped=%v)", namespace, name, maxPodLogBytes, serverCapped)
		if serverCapped {
			notice = fmt.Sprintf("\n[The requested window exceeded %d KB, so it was cut at both ends: the newest lines were dropped by the API and only %d KB of what remained is shown. Use a smaller tail_lines, or filter by container, to read a specific section.]",
				maxPodLogReadBytes/1024, maxPodLogBytes/1024)
		} else {
			notice = fmt.Sprintf("\n[Older lines were dropped: only the most recent %d KB of the requested window is shown.]",
				maxPodLogBytes/1024)
		}
	}
	if tailClamped {
		// State the clamp explicitly. The schema's maximum is advisory and
		// providers do not reliably enforce it, so without this the model can
		// conclude an error is absent from a window it never actually received.
		notice += fmt.Sprintf("\n[tail_lines was clamped to %d; this tool serves 1 to %d lines.]", tailLines, maxPodLogTailLines)
	}
	return fmt.Sprintf("Logs for pod %s/%s:\n\n```\n%s\n```%s", namespace, name, logBytes, notice), false
}

type execInPodOptions struct {
	Name      string
	Namespace string
	Container string
	Command   []string
	Timeout   time.Duration
}

const maxExecInPodOutputBytes = 1 * 1024 * 1024

type execOutputLimit struct {
	mu        sync.Mutex
	remaining int
	truncated bool
}

type execOutputWriter struct {
	limit  *execOutputLimit
	buffer bytes.Buffer
}

func (w *execOutputWriter) Write(p []byte) (int, error) {
	w.limit.mu.Lock()
	defer w.limit.mu.Unlock()

	written := len(p)
	if len(p) > w.limit.remaining {
		p = p[:w.limit.remaining]
		w.limit.truncated = true
	}
	if len(p) > 0 {
		_, _ = w.buffer.Write(p)
		w.limit.remaining -= len(p)
	}
	return written, nil
}

func parseExecInPodOptions(args map[string]interface{}) (execInPodOptions, error) {
	name, err := getRequiredString(args, "name")
	if err != nil {
		return execInPodOptions{}, err
	}
	namespace, err := getRequiredString(args, "namespace")
	if err != nil {
		return execInPodOptions{}, err
	}
	container, _ := args["container"].(string)
	container = strings.TrimSpace(container)

	var command []string
	switch values := args["command"].(type) {
	case []string:
		command = values
	case []interface{}:
		command = make([]string, 0, len(values))
		for _, value := range values {
			argument, ok := value.(string)
			if !ok {
				return execInPodOptions{}, fmt.Errorf("every command argument must be a string")
			}
			command = append(command, argument)
		}
	}
	if len(command) == 0 || strings.TrimSpace(command[0]) == "" {
		return execInPodOptions{}, fmt.Errorf("command is required")
	}
	rawTimeout := args["timeout_seconds"]
	timeoutSeconds, ok := asInt64(rawTimeout)
	if !ok || timeoutSeconds <= 0 {
		return execInPodOptions{}, fmt.Errorf("timeout_seconds must be a positive integer")
	}
	if value, ok := rawTimeout.(float64); ok && value != float64(timeoutSeconds) {
		return execInPodOptions{}, fmt.Errorf("timeout_seconds must be a positive integer")
	}
	timeout := time.Duration(timeoutSeconds) * time.Second
	if timeout/time.Second != time.Duration(timeoutSeconds) {
		return execInPodOptions{}, fmt.Errorf("timeout_seconds is too large")
	}
	return execInPodOptions{
		Name:      name,
		Namespace: namespace,
		Container: container,
		Command:   command,
		Timeout:   timeout,
	}, nil
}

func executeExecInPod(ctx context.Context, cs *cluster.ClientSet, user pkgmodel.User, args map[string]interface{}) (string, bool) {
	options, err := parseExecInPodOptions(args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	execCtx, cancel := context.WithTimeout(ctx, options.Timeout)
	defer cancel()
	outputLimit := &execOutputLimit{remaining: maxExecInPodOutputBytes}
	stdout := &execOutputWriter{limit: outputLimit}
	stderr := &execOutputWriter{limit: outputLimit}
	execErr := cs.K8sClient.ExecCommand(execCtx, kube.ExecOptions{
		Namespace:     options.Namespace,
		PodName:       options.Name,
		ContainerName: options.Container,
		UserKey:       user.Key(),
		Command:       options.Command,
		Stdout:        stdout,
		Stderr:        stderr,
	})

	commandJSON, err := json.Marshal(options.Command)
	if err != nil {
		return "Error formatting command: " + err.Error(), true
	}
	var result strings.Builder
	fmt.Fprintf(&result, "Command in pod %s/%s", options.Namespace, options.Name)
	if options.Container != "" {
		fmt.Fprintf(&result, " (container: %s)", options.Container)
	}
	fmt.Fprintf(&result, ": %s (timeout: %s)\n", commandJSON, options.Timeout)
	if stdout.buffer.Len() > 0 {
		fmt.Fprintf(&result, "\nstdout:\n%s\n", stdout.buffer.String())
	}
	if stderr.buffer.Len() > 0 {
		fmt.Fprintf(&result, "\nstderr:\n%s\n", stderr.buffer.String())
	}
	if outputLimit.truncated {
		result.WriteString("\nOutput truncated at 1 MiB.\n")
	}
	if execErr != nil {
		fmt.Fprintf(&result, "\nError: %v", execErr)
		return result.String(), true
	}
	if stdout.buffer.Len() == 0 && stderr.buffer.Len() == 0 {
		result.WriteString("\nCommand completed with no output.")
	}
	return result.String(), false
}

func executeGetClusterOverview(ctx context.Context, cs *cluster.ClientSet) (string, bool) {
	var sb strings.Builder
	fmt.Fprintf(&sb, "Cluster: %s\n\n", cs.Name)

	// Nodes
	nodes := &corev1.NodeList{}
	if err := cs.K8sClient.List(ctx, nodes); err != nil {
		fmt.Fprintf(&sb, "Error listing nodes: %v\n", err)
	} else {
		ready := 0
		for _, node := range nodes.Items {
			for _, cond := range node.Status.Conditions {
				if cond.Type == corev1.NodeReady && cond.Status == corev1.ConditionTrue {
					ready++
				}
			}
		}
		fmt.Fprintf(&sb, "Nodes: %d total, %d ready\n", len(nodes.Items), ready)
	}

	// Pods
	pods := &corev1.PodList{}
	if err := cs.K8sClient.List(ctx, pods); err != nil {
		fmt.Fprintf(&sb, "Error listing pods: %v\n", err)
	} else {
		running, pending, failed, succeeded := 0, 0, 0, 0
		for _, pod := range pods.Items {
			switch pod.Status.Phase {
			case corev1.PodRunning:
				running++
			case corev1.PodPending:
				pending++
			case corev1.PodFailed:
				failed++
			case corev1.PodSucceeded:
				succeeded++
			}
		}
		fmt.Fprintf(&sb, "Pods: %d total (%d running, %d pending, %d failed, %d succeeded)\n", len(pods.Items), running, pending, failed, succeeded)
	}

	// Namespaces
	namespaces := &corev1.NamespaceList{}
	if err := cs.K8sClient.List(ctx, namespaces); err == nil {
		fmt.Fprintf(&sb, "Namespaces: %d\n", len(namespaces.Items))
	}

	// Services
	services := &corev1.ServiceList{}
	if err := cs.K8sClient.List(ctx, services); err == nil {
		fmt.Fprintf(&sb, "Services: %d\n", len(services.Items))
	}

	return sb.String(), false
}

func executeCreateResource(ctx context.Context, cs *cluster.ClientSet, user pkgmodel.User, args map[string]interface{}) (string, bool) {
	obj, err := parseResourceYAML(args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	yamlStr, _ := getRequiredString(args, "yaml")
	resource := resolveResourceInfoForObject(ctx, cs, obj)
	err = cs.K8sClient.Create(ctx, obj)

	recordResourceHistory(cs, user, resource, obj.GetName(), obj.GetNamespace(), "create", yamlStr, "", err == nil, err)

	if err != nil {
		return fmt.Sprintf("Error creating %s/%s: %v", obj.GetKind(), obj.GetName(), err), true
	}

	klog.V(1).Infof("AI Agent created resource: %s/%s in namespace %s", obj.GetKind(), obj.GetName(), obj.GetNamespace())
	return fmt.Sprintf("Successfully created %s/%s", obj.GetKind(), obj.GetName()), false
}

func executeApplyResource(ctx context.Context, cs *cluster.ClientSet, user pkgmodel.User, args map[string]interface{}) (string, bool) {
	obj, err := parseResourceYAML(args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	resource := resolveResourceInfoForObject(ctx, cs, obj)
	obj.SetNamespace(normalizeNamespace(resource, obj.GetNamespace()))
	previous := buildObjectForResource(resource)
	key := k8stypes.NamespacedName{Name: obj.GetName(), Namespace: obj.GetNamespace()}
	previousYAML := ""
	if getErr := cs.K8sClient.Get(ctx, key, previous); getErr == nil {
		previousYAML = objectToYAML(previous)
	} else if !apierrors.IsNotFound(getErr) {
		return fmt.Sprintf("Error finding %s/%s: %v", resource.Kind, obj.GetName(), getErr), true
	}

	err = cs.K8sClient.Apply(ctx, client.ApplyConfigurationFromUnstructured(obj), client.FieldOwner("kite-ai-agent"))
	currentYAML := ""
	if err == nil {
		current := buildObjectForResource(resource)
		if getErr := cs.K8sClient.Get(ctx, key, current); getErr == nil {
			currentYAML = objectToYAML(current)
		}
	}
	if currentYAML == "" {
		currentYAML, _ = getRequiredString(args, "yaml")
	}
	recordResourceHistory(cs, user, resource, obj.GetName(), obj.GetNamespace(), "apply", currentYAML, previousYAML, err == nil, err)

	if err != nil {
		return fmt.Sprintf("Error applying %s/%s: %v", resource.Kind, obj.GetName(), err), true
	}
	klog.V(1).Infof("AI Agent applied resource: %s/%s in namespace %s", resource.Kind, obj.GetName(), obj.GetNamespace())
	return fmt.Sprintf("Successfully applied %s/%s", resource.Kind, obj.GetName()), false
}

func executeUpdateResource(ctx context.Context, cs *cluster.ClientSet, user pkgmodel.User, args map[string]interface{}) (string, bool) {
	obj, err := parseResourceYAML(args)
	if err != nil {
		return "Error: " + err.Error(), true
	}

	yamlStr, _ := getRequiredString(args, "yaml")

	// Get previous state
	resource := resolveResourceInfoForObject(ctx, cs, obj)
	prevObj := buildObjectForResource(resource)
	key := k8stypes.NamespacedName{
		Name:      obj.GetName(),
		Namespace: normalizeNamespace(resource, obj.GetNamespace()),
	}
	var previousYAML string
	if getErr := cs.K8sClient.Get(ctx, key, prevObj); getErr == nil {
		previousYAML = objectToYAML(prevObj)
	}

	err = cs.K8sClient.Update(ctx, obj)

	recordResourceHistory(cs, user, resource, obj.GetName(), obj.GetNamespace(), "update", yamlStr, previousYAML, err == nil, err)

	if err != nil {
		return fmt.Sprintf("Error updating %s/%s: %v", obj.GetKind(), obj.GetName(), err), true
	}

	klog.V(1).Infof("AI Agent updated resource: %s/%s in namespace %s", obj.GetKind(), obj.GetName(), obj.GetNamespace())
	return fmt.Sprintf("Successfully updated %s/%s", obj.GetKind(), obj.GetName()), false
}

func executePatchResource(ctx context.Context, cs *cluster.ClientSet, user pkgmodel.User, args map[string]interface{}) (string, bool) {
	kind, err := getRequiredString(args, "kind")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, _ := args["namespace"].(string)
	patchStr, err := getRequiredString(args, "patch")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	if !json.Valid([]byte(patchStr)) {
		return "Error: patch must be valid JSON", true
	}

	resource := resolveResourceInfo(ctx, cs, kind)
	obj := buildObjectForResource(resource)

	key := k8stypes.NamespacedName{
		Name:      name,
		Namespace: normalizeNamespace(resource, namespace),
	}
	if err := cs.K8sClient.Get(ctx, key, obj); err != nil {
		return fmt.Sprintf("Error finding %s/%s: %v", resource.Kind, name, err), true
	}

	// Get previous state
	previousYAML := objectToYAML(obj.DeepCopy())

	patchType := k8stypes.StrategicMergePatchType
	switch value, _ := args["patch_type"].(string); value {
	case "merge":
		patchType = k8stypes.MergePatchType
	case "json":
		patchType = k8stypes.JSONPatchType
	}
	patchBytes := []byte(patchStr)
	patch := client.RawPatch(patchType, patchBytes)
	err = cs.K8sClient.Patch(ctx, obj, patch)

	// Get current state after patch
	currentYAML := ""
	if err == nil {
		currentYAML = objectToYAML(obj)
	}

	recordResourceHistory(cs, user, resource, name, normalizeNamespace(resource, namespace), "patch", currentYAML, previousYAML, err == nil, err)

	if err != nil {
		return fmt.Sprintf("Error patching %s/%s: %v", resource.Kind, name, err), true
	}

	klog.V(1).Infof("AI Agent patched resource: %s/%s in namespace %s", resource.Kind, name, normalizeNamespace(resource, namespace))
	return fmt.Sprintf("Successfully patched %s/%s", resource.Kind, name), false
}

func executeDeleteResource(ctx context.Context, cs *cluster.ClientSet, user pkgmodel.User, args map[string]interface{}) (string, bool) {
	kind, err := getRequiredString(args, "kind")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	name, err := getRequiredString(args, "name")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	namespace, _ := args["namespace"].(string)

	resource := resolveResourceInfo(ctx, cs, kind)
	obj := buildObjectForResource(resource)

	key := k8stypes.NamespacedName{
		Name:      name,
		Namespace: normalizeNamespace(resource, namespace),
	}

	// Get previous state before deletion
	var previousYAML string
	if getErr := cs.K8sClient.Get(ctx, key, obj); getErr != nil {
		if apierrors.IsNotFound(getErr) {
			return fmt.Sprintf("%s/%s not found, already deleted", resource.Kind, name), false
		}
		return fmt.Sprintf("Error finding %s/%s: %v", resource.Kind, name, getErr), true
	}

	previousYAML = objectToYAML(obj)
	err = cs.K8sClient.Delete(ctx, obj)

	recordResourceHistory(cs, user, resource, name, normalizeNamespace(resource, namespace), "delete", "", previousYAML, err == nil || apierrors.IsNotFound(err), err)

	if err != nil {
		if apierrors.IsNotFound(err) {
			return fmt.Sprintf("%s/%s not found, already deleted", resource.Kind, name), false
		}
		return fmt.Sprintf("Error deleting %s/%s: %v", resource.Kind, name, err), true
	}

	klog.V(1).Infof("AI Agent deleted resource: %s/%s in namespace %s", resource.Kind, name, normalizeNamespace(resource, namespace))
	return fmt.Sprintf("Successfully deleted %s/%s", resource.Kind, name), false
}
