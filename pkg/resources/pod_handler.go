package resources

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	semver "github.com/blang/semver/v4"
	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/kube"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/rbac"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/labels"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/strategicpatch"
	"k8s.io/apimachinery/pkg/watch"
	toolscache "k8s.io/client-go/tools/cache"
	utilexec "k8s.io/client-go/util/exec"
	"k8s.io/klog/v2"
	metricsv1 "k8s.io/metrics/pkg/apis/metrics/v1beta1"
	"sigs.k8s.io/controller-runtime/pkg/client"
)

type PodHandler struct {
	*GenericResourceHandler[*corev1.Pod, *corev1.PodList]
}

const (
	defaultPodExecTimeoutSeconds = 60
	maxPodExecTimeout            = 15 * time.Minute
	maxPodExecOutput             = 1 << 20
	maxPodExecArgs               = 128
	maxPodExecArgSize            = 4096
)

type PodExecRequest struct {
	Container      string   `json:"container"`
	Command        []string `json:"command"`
	TimeoutSeconds *int     `json:"timeoutSeconds"`
}

type PodExecResponse struct {
	Stdout    string `json:"stdout"`
	Stderr    string `json:"stderr"`
	Truncated bool   `json:"truncated"`
	ExitCode  int    `json:"exitCode"`
}

type podExecOutputLimit struct {
	mu        sync.Mutex
	remaining int
	truncated bool
}

type podExecOutputWriter struct {
	limit  *podExecOutputLimit
	buffer bytes.Buffer
}

func (w *podExecOutputWriter) Write(p []byte) (int, error) {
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

func NewPodHandler() *PodHandler {
	return &PodHandler{
		GenericResourceHandler: NewGenericResourceHandler[*corev1.Pod, *corev1.PodList](common.Pods),
	}
}

type PodMetrics struct {
	CPUUsage      int64 `json:"cpuUsage,omitempty"`
	CPULimit      int64 `json:"cpuLimit,omitempty"`
	CPURequest    int64 `json:"cpuRequest,omitempty"`
	MemoryUsage   int64 `json:"memoryUsage,omitempty"`
	MemoryLimit   int64 `json:"memoryLimit,omitempty"`
	MemoryRequest int64 `json:"memoryRequest,omitempty"`
}

type PodWithMetrics struct {
	*corev1.Pod `json:",inline"`
	Metrics     *PodMetrics `json:"metrics"`
}

type PodListWithMetrics struct {
	Items           []*PodWithMetrics `json:"items"`
	metav1.TypeMeta `json:",inline"`
	// Standard list metadata.
	// More info: https://git.k8s.io/community/contributors/devel/sig-architecture/api-conventions.md#types-kinds
	// +optional
	metav1.ListMeta `json:"metadata" protobuf:"bytes,1,opt,name=metadata"`
}

func GetPodMetrics(metricsMap map[string]metricsv1.PodMetrics, pod *corev1.Pod) *PodMetrics {
	key := pod.Namespace + "/" + pod.Name
	podMetrics, ok := metricsMap[key]
	if !ok || len(podMetrics.Containers) == 0 {
		return nil
	}
	var cpuUsage, memUsage int64
	for _, container := range podMetrics.Containers {
		if cpuQuantity, ok := container.Usage["cpu"]; ok {
			cpuUsage += cpuQuantity.MilliValue()
		}
		if memQuantity, ok := container.Usage["memory"]; ok {
			memUsage += memQuantity.Value()
		}
	}
	var cpuLimit, memLimit int64
	var cpuRequest, memRequest int64
	for _, container := range pod.Spec.Containers {
		if cpuQuantity, ok := container.Resources.Limits["cpu"]; ok {
			cpuLimit += cpuQuantity.MilliValue()
		}
		if memQuantity, ok := container.Resources.Limits["memory"]; ok {
			memLimit += memQuantity.Value()
		}
		if cpuQuantity, ok := container.Resources.Requests["cpu"]; ok {
			cpuRequest += cpuQuantity.MilliValue()
		}
		if memQuantity, ok := container.Resources.Requests["memory"]; ok {
			memRequest += memQuantity.Value()
		}
	}
	return &PodMetrics{
		CPUUsage:      cpuUsage,
		MemoryUsage:   memUsage,
		CPULimit:      cpuLimit,
		MemoryLimit:   memLimit,
		CPURequest:    cpuRequest,
		MemoryRequest: memRequest,
	}
}

func (h *PodHandler) ListMetrics(c *gin.Context) (map[string]metricsv1.PodMetrics, error) {
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	var metricsList metricsv1.PodMetricsList
	var listOpts []client.ListOption
	if namespace := c.Param("namespace"); namespace != "" && namespace != common.AllNamespaces {
		listOpts = append(listOpts, client.InNamespace(namespace))
	}
	if labelSelector := c.Query("labelSelector"); labelSelector != "" {
		selector, err := metav1.ParseToLabelSelector(labelSelector)
		if err != nil {
			return nil, fmt.Errorf("invalid labelSelector parameter: %w", err)
		}
		labelSelectorOption, err := metav1.LabelSelectorAsSelector(selector)
		if err != nil {
			return nil, fmt.Errorf("failed to convert labelSelector: %w", err)
		}
		listOpts = append(listOpts, client.MatchingLabelsSelector{Selector: labelSelectorOption})
	}
	if err := cs.K8sClient.List(c.Request.Context(), &metricsList, listOpts...); err != nil {
		klog.Warningf("Failed to list pod metrics: %v", err)
	}

	metricsMap := lo.KeyBy(metricsList.Items, func(item metricsv1.PodMetrics) string {
		return item.Namespace + "/" + item.Name
	})

	return metricsMap, nil
}

func (h *PodHandler) List(c *gin.Context) {
	objlist, err := h.list(c)
	if err != nil {
		return
	}
	reduce := c.Query("reduce") == "true"
	metricsMap, err := h.ListMetrics(c)
	if err != nil {
		klog.Warningf("Failed to list pod metrics: %v", err)
	}

	result := &PodListWithMetrics{
		TypeMeta: objlist.TypeMeta,
		ListMeta: objlist.ListMeta,
		Items:    make([]*PodWithMetrics, len(objlist.Items)),
	}

	for i := range objlist.Items {
		pod := &objlist.Items[i]
		metrics := GetPodMetrics(metricsMap, pod)
		if reduce {
			pod = reducePod(pod)
		}
		result.Items[i] = &PodWithMetrics{
			Pod:     pod,
			Metrics: metrics,
		}
	}
	c.JSON(http.StatusOK, result)
}

func reducePod(pod *corev1.Pod) *corev1.Pod {
	if pod == nil {
		return nil
	}
	return &corev1.Pod{
		TypeMeta: pod.TypeMeta,
		ObjectMeta: metav1.ObjectMeta{
			Name:              pod.Name,
			Namespace:         pod.Namespace,
			CreationTimestamp: pod.CreationTimestamp,
			DeletionTimestamp: pod.DeletionTimestamp,
			GenerateName:      pod.GenerateName,
		},
		Spec: corev1.PodSpec{
			NodeName: pod.Spec.NodeName,
			InitContainers: lo.Map(pod.Spec.InitContainers, func(c corev1.Container, _ int) corev1.Container {
				return corev1.Container{Name: c.Name, Image: c.Image, RestartPolicy: c.RestartPolicy}
			}),
			Containers: lo.Map(pod.Spec.Containers, func(c corev1.Container, _ int) corev1.Container {
				return corev1.Container{Name: c.Name, Image: c.Image, RestartPolicy: c.RestartPolicy}
			}),
		},
		Status: pod.Status,
	}
}

func (h *PodHandler) Resize(c *gin.Context) {
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	if !isPodResizeSupported(cs.Version) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "pod resize requires kubernetes >= 1.35.0"})
		return
	}

	patchBytes, err := c.GetRawData()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "failed to read patch data"})
		return
	}

	name := c.Param("name")
	namespace := c.Param("namespace")
	oldPod := &corev1.Pod{}
	namespacedName := types.NamespacedName{Name: name}
	if namespace != "" && namespace != common.AllNamespaces {
		namespacedName.Namespace = namespace
	}
	if err := cs.K8sClient.Get(c.Request.Context(), namespacedName, oldPod); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	var updatedPod *corev1.Pod

	originalBytes, err := json.Marshal(oldPod)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	patchedBytes, err := strategicpatch.StrategicMergePatch(originalBytes, patchBytes, &corev1.Pod{})
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	updatedPod = &corev1.Pod{}
	if err := json.Unmarshal(patchedBytes, updatedPod); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if updatedPod.Name != oldPod.Name || updatedPod.Namespace != oldPod.Namespace {
		c.JSON(http.StatusBadRequest, gin.H{"error": "pod name and namespace must not change during resize"})
		return
	}

	resizedPod, err := cs.K8sClient.ClientSet.CoreV1().Pods(updatedPod.Namespace).UpdateResize(
		c.Request.Context(),
		updatedPod.Name,
		updatedPod,
		metav1.UpdateOptions{},
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, resizedPod)
}

func isPodResizeSupported(version string) bool {
	parsed, err := parseKubeSemver(version)
	if err != nil {
		return false
	}
	return parsed.GTE(semver.MustParse("1.35.0"))
}

func parseKubeSemver(version string) (semver.Version, error) {
	trimmed := strings.TrimSpace(version)
	trimmed = strings.TrimPrefix(trimmed, "v")
	if idx := strings.IndexAny(trimmed, "-+"); idx >= 0 {
		trimmed = trimmed[:idx]
	}
	if trimmed == "" {
		return semver.Version{}, errors.New("empty version")
	}
	return semver.Parse(trimmed)
}

// registerCustomRoutes adds pod-specific extra routes (SSE watch)
func (h *PodHandler) registerCustomRoutes(group *gin.RouterGroup) {
	// watch pods in namespace (or _all)
	group.GET("/:namespace/watch", h.Watch)
	group.PATCH("/:namespace/:name/resize", h.Resize)
	group.PATCH("/:namespace/:name/debug", h.Debug)
	group.POST("/:namespace/:name/debug-copy", h.DebugCopy)
	execGroup := group.Group("/:namespace/:name/exec")
	execGroup.Use(requirePodExecAccess)
	execGroup.POST("", h.Exec)
	filesGroup := group.Group("/:namespace/:name/files")
	filesGroup.Use(requirePodExecAccess)
	filesGroup.GET("", h.ListFiles)
	filesGroup.GET("/preview", h.PreviewFile)
	filesGroup.GET("/download", h.DownloadFile)
	filesGroup.PUT("/upload", h.UploadFile)
}

func requirePodExecAccess(c *gin.Context) {
	user := c.MustGet("user").(model.User)
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	namespace := c.Param("namespace")
	if !rbac.CanAccess(user, string(common.Pods), string(common.VerbExec), cs.Name, namespace) {
		c.JSON(http.StatusForbidden, gin.H{"error": rbac.NoAccess(user.Key(), string(common.VerbExec), string(common.Pods), namespace, cs.Name)})
		c.Abort()
		return
	}
	c.Next()
}

func validatePodExecRequest(request PodExecRequest) error {
	if len(request.Command) == 0 || strings.TrimSpace(request.Command[0]) == "" {
		return errors.New("command is required")
	}
	if len(request.Command) > maxPodExecArgs {
		return fmt.Errorf("command cannot contain more than %d arguments", maxPodExecArgs)
	}
	for _, argument := range request.Command {
		if len(argument) > maxPodExecArgSize {
			return fmt.Errorf("command arguments cannot exceed %d bytes", maxPodExecArgSize)
		}
	}
	if request.TimeoutSeconds == nil || *request.TimeoutSeconds <= 0 || *request.TimeoutSeconds > int(maxPodExecTimeout/time.Second) {
		return fmt.Errorf("timeoutSeconds must be between 1 and %d", int(maxPodExecTimeout/time.Second))
	}
	return nil
}

func applyPodExecRequestDefaults(request *PodExecRequest) {
	if request.TimeoutSeconds == nil {
		timeoutSeconds := defaultPodExecTimeoutSeconds
		request.TimeoutSeconds = &timeoutSeconds
	}
}

func podExecExitCode(err error) (int, bool) {
	var exitErr utilexec.ExitError
	if errors.As(err, &exitErr) {
		return exitErr.ExitStatus(), true
	}
	return 0, false
}

func (h *PodHandler) Exec(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64*1024)
	var request PodExecRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("invalid exec request: %v", err)})
		return
	}
	applyPodExecRequestDefaults(&request)
	if err := validatePodExecRequest(request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), time.Duration(*request.TimeoutSeconds)*time.Second)
	defer cancel()
	limit := &podExecOutputLimit{remaining: maxPodExecOutput}
	stdout := &podExecOutputWriter{limit: limit}
	stderr := &podExecOutputWriter{limit: limit}
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	user := c.MustGet("user").(model.User)
	err := cs.K8sClient.ExecCommand(ctx, kube.ExecOptions{
		Namespace:     c.Param("namespace"),
		PodName:       c.Param("name"),
		ContainerName: request.Container,
		UserKey:       user.Key(),
		Command:       request.Command,
		Stdout:        stdout,
		Stderr:        stderr,
	})
	if err != nil {
		if exitCode, ok := podExecExitCode(err); ok && ctx.Err() == nil {
			c.JSON(http.StatusOK, PodExecResponse{
				Stdout:    stdout.buffer.String(),
				Stderr:    stderr.buffer.String(),
				Truncated: limit.truncated,
				ExitCode:  exitCode,
			})
			return
		}
		status := http.StatusInternalServerError
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			status = http.StatusGatewayTimeout
		}
		c.JSON(status, gin.H{"error": fmt.Sprintf("pod command failed: %v", err)})
		return
	}
	c.JSON(http.StatusOK, PodExecResponse{
		Stdout:    stdout.buffer.String(),
		Stderr:    stderr.buffer.String(),
		Truncated: limit.truncated,
		ExitCode:  0,
	})
}

type FileInfo struct {
	Name    string `json:"name"`
	IsDir   bool   `json:"isDir"`
	Size    string `json:"size"`
	ModTime string `json:"modTime"`
	Mode    string `json:"mode"`
	UID     string `json:"uid,omitempty"`
	GID     string `json:"gid,omitempty"`
}

func sanitizeContainerPath(p string) string {
	if strings.HasPrefix(p, "-") {
		return "./" + p
	}
	return p
}

func (h *PodHandler) ListFiles(c *gin.Context) {
	namespace := c.Param("namespace")
	podName := c.Param("name")
	container := c.Query("container")
	path := c.Query("path")
	if path == "" {
		path = "/"
	}
	cleanPath := sanitizeContainerPath(path)
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	user := c.MustGet("user").(model.User)
	cmd := []string{"ls", "-lah", "--full-time", cleanPath}
	stdout, stderr, err := cs.K8sClient.ExecCommandBuffered(c.Request.Context(), namespace, podName, container, user.Key(), cmd)
	if err != nil && (strings.Contains(stderr, "full-time") || strings.Contains(stderr, "unrecognized option") || strings.Contains(stderr, "illegal option")) {
		stdout, stderr, err = cs.K8sClient.ExecCommandBuffered(c.Request.Context(), namespace, podName, container, user.Key(), []string{"ls", "-lah", cleanPath})
	}
	if err != nil {
		if strings.Contains(err.Error(), "not found") || strings.Contains(stderr, "not found") {
			c.JSON(http.StatusBadRequest, gin.H{
				"error": fmt.Sprintf("File browsing is not supported for %s container (missing 'ls' command)", container),
			})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": fmt.Sprintf("Failed to list files: %v: %s", err, strings.TrimSpace(stderr)),
		})
		return
	}

	files := parseLsOutput(stdout)
	c.JSON(http.StatusOK, files)
}

func parseLsOutput(output string) []FileInfo {
	lines := strings.Split(output, "\n")
	files := make([]FileInfo, 0)
	for _, line := range lines {
		if strings.HasPrefix(line, "total") || strings.TrimSpace(line) == "" {
			continue
		}
		parts := strings.Fields(line)
		if len(parts) < 9 {
			continue
		}

		mode := parts[0]
		isDir := strings.HasPrefix(mode, "d")

		uid := parts[2]
		gid := parts[3]
		size := parts[4]
		dateStart := 5
		nameStart := 8
		if (strings.HasPrefix(mode, "c") || strings.HasPrefix(mode, "b")) && strings.HasSuffix(size, ",") && len(parts) >= 10 {
			size = parts[4] + " " + parts[5]
			dateStart = 6
			nameStart = 9
		}

		modTime := strings.Join(parts[dateStart:dateStart+2], " ")
		if third := parts[dateStart+2]; !strings.HasPrefix(third, "+") && !strings.HasPrefix(third, "-") {
			modTime = strings.Join(parts[dateStart:dateStart+3], " ")
		}
		name := strings.Join(parts[nameStart:], " ")
		if strings.HasPrefix(mode, "l") {
			if idx := strings.Index(name, " -> "); idx >= 0 {
				name = name[:idx]
			}
		}
		// Skip . and ..
		if name == "." || name == ".." {
			continue
		}
		files = append(files, FileInfo{
			Name:    name,
			IsDir:   isDir,
			Size:    size,
			ModTime: modTime,
			Mode:    mode,
			UID:     uid,
			GID:     gid,
		})
	}
	sort.Slice(files, func(i, j int) bool {
		// Directories first
		if files[i].IsDir && !files[j].IsDir {
			return true
		}
		if !files[i].IsDir && files[j].IsDir {
			return false
		}
		return strings.ToLower(files[i].Name) < strings.ToLower(files[j].Name)
	})
	return files
}

func (h *PodHandler) PreviewFile(c *gin.Context) {
	namespace := c.Param("namespace")
	podName := c.Param("name")
	container := c.Query("container")
	path := c.Query("path")
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	user := c.MustGet("user").(model.User)
	if path == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "path is required"})
		return
	}

	cleanPath := sanitizeContainerPath(path)
	cmd := []string{"cat", cleanPath}

	contentType := mime.TypeByExtension(filepath.Ext(path))
	if contentType == "" {
		contentType = "text/plain; charset=utf-8"
	}
	c.Header("Content-Type", contentType)
	c.Header("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": filepath.Base(path)}))
	c.Header("Content-Security-Policy", "sandbox")
	c.Header("X-Content-Type-Options", "nosniff")

	err := cs.K8sClient.ExecCommand(c.Request.Context(), kube.ExecOptions{
		Namespace:     namespace,
		PodName:       podName,
		ContainerName: container,
		UserKey:       user.Key(),
		Command:       cmd,
		Stdout:        c.Writer,
		Stderr:        nil,
		TTY:           false,
	})

	if err != nil {
		klog.Errorf("Failed to preview file: %v", err)
		if !c.Writer.Written() {
			c.Writer.Header().Del("Content-Type")
			c.Writer.Header().Del("Content-Disposition")
			c.Writer.Header().Del("Content-Security-Policy")
			c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("failed to preview file: %v", err)})
		}
	}
}

func (h *PodHandler) DownloadFile(c *gin.Context) {
	namespace := c.Param("namespace")
	podName := c.Param("name")
	container := c.Query("container")
	path := c.Query("path")

	cs := c.MustGet("cluster").(*cluster.ClientSet)
	user := c.MustGet("user").(model.User)

	if path == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "path is required"})
		return
	}
	cleanPath := sanitizeContainerPath(path)
	_, _, err := cs.K8sClient.ExecCommandBuffered(c.Request.Context(), namespace, podName, container, user.Key(), []string{"test", "-d", cleanPath})
	isDir := err == nil

	var cmd []string
	c.Header("X-Content-Type-Options", "nosniff")
	if isDir {
		c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(path) + ".tar"}))
		c.Header("Content-Type", "application/x-tar")
		cmd = []string{"tar", "cf", "-", cleanPath}
	} else {
		c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(path)}))
		c.Header("Content-Type", "application/octet-stream")
		cmd = []string{"cat", cleanPath}
	}

	err = cs.K8sClient.ExecCommand(c.Request.Context(), kube.ExecOptions{
		Namespace:     namespace,
		PodName:       podName,
		ContainerName: container,
		UserKey:       user.Key(),
		Command:       cmd,
		Stdout:        c.Writer,
		Stderr:        nil,
		TTY:           false,
	})

	if err != nil {
		klog.Errorf("Failed to download file: %v", err)
		if !c.Writer.Written() {
			c.Writer.Header().Del("Content-Type")
			c.Writer.Header().Del("Content-Disposition")
			c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("failed to download file: %v", err)})
		}
	}
}

func (h *PodHandler) UploadFile(c *gin.Context) {
	namespace := c.Param("namespace")
	podName := c.Param("name")
	container := c.Query("container")
	path := c.Query("path")
	cs := c.MustGet("cluster").(*cluster.ClientSet)
	user := c.MustGet("user").(model.User)
	if path == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "path is required"})
		return
	}

	file, header, err := c.Request.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "failed to get file from request"})
		return
	}
	defer func() {
		if err := file.Close(); err != nil {
			klog.Errorf("failed to close uploaded file: %v", err)
		}
	}()

	filename := filepath.Base(header.Filename)
	if filename == "." || filename == ".." || strings.Contains(filename, "/") || strings.Contains(filename, "\\") {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid filename"})
		return
	}

	destPath := sanitizeContainerPath(filepath.Join(path, filename))
	cmd := []string{"tee", destPath}

	err = cs.K8sClient.ExecCommand(c.Request.Context(), kube.ExecOptions{
		Namespace:     namespace,
		PodName:       podName,
		ContainerName: container,
		UserKey:       user.Key(),
		Command:       cmd,
		Stdin:         file, // Stream file content directly
		Stdout:        nil,
		Stderr:        nil,
		TTY:           false,
	})

	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("failed to upload file: %v", err)})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "file uploaded successfully"})
}

func writeSSE(c *gin.Context, event string, payload any) error {
	c.Writer.Header().Set("Content-Type", "text/event-stream")
	c.Writer.Header().Set("Cache-Control", "no-cache, no-transform")
	c.Writer.Header().Set("Connection", "keep-alive")
	c.Writer.Header().Set("X-Accel-Buffering", "no")
	// Try to stream chunked
	c.Writer.Header().Set("Transfer-Encoding", "chunked")

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		return fmt.Errorf("streaming unsupported")
	}

	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(c.Writer, "event: %s\n", event); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(c.Writer, "data: %s\n\n", b); err != nil {
		return err
	}
	flusher.Flush()
	return nil
}

// Watch implements SSE-based watch for pods list with initial snapshot and incremental updates
func (h *PodHandler) Watch(c *gin.Context) {
	cs := c.MustGet("cluster").(*cluster.ClientSet)

	// Parse params
	namespace := c.Param("namespace")
	if namespace == "" {
		namespace = common.AllNamespaces
	}
	reduce := c.DefaultQuery("reduce", "false") == "true"
	labelSelector := c.Query("labelSelector")
	fieldSelector := c.Query("fieldSelector")

	// Reauthorize every streamed item against the latest role configuration so
	// role revocations take effect without waiting for the connection to close.
	// For cross-namespace watches this also drops events from unauthorized
	// namespaces after the middleware's resource-level entry check.
	user := c.MustGet("user").(model.User)

	parsedLabelSelector := labels.Everything()
	listOpts := metav1.ListOptions{}
	if labelSelector != "" {
		sel, err := labels.Parse(labelSelector)
		if err != nil {
			_ = writeSSE(c, "error", gin.H{"error": fmt.Sprintf("invalid labelSelector: %v", err)})
			return
		}
		parsedLabelSelector = sel
		listOpts.LabelSelector = labelSelector
	}
	if fieldSelector != "" {
		listOpts.FieldSelector = fieldSelector
	}

	ns := namespace
	if ns == common.AllNamespaces {
		ns = ""
	}
	metricsMap, err := h.ListMetrics(c)
	if err != nil {
		klog.Warningf("Failed to list pod metrics: %v", err)
	}

	eventCh, stopWatch, isStopped, overflowCh, err := openPodWatchStream(c.Request.Context(), c.Writer, cs, ns, listOpts, parsedLabelSelector, fieldSelector)
	if err != nil {
		_ = writeSSE(c, "error", gin.H{"error": err.Error()})
		return
	}
	defer stopWatch()

	// Keep-alive pings & lightweight metrics updates
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()

	flusher, _ := c.Writer.(http.Flusher)

	for {
		select {
		case <-c.Request.Context().Done():
			_ = writeSSE(c, "close", gin.H{"message": "connection closed"})
			return
		case <-cs.K8sClient.Done():
			_ = writeSSE(c, "close", gin.H{"message": "cluster client stopped"})
			return
		case <-overflowCh:
			_ = writeSSE(c, "close", gin.H{"message": "watch buffer overflow"})
			return
		case <-ticker.C:
			if isStopped != nil && isStopped() {
				_ = writeSSE(c, "close", gin.H{"message": "watch informer stopped"})
				return
			}
			metricsMap, _ = h.ListMetrics(c)
			if len(metricsMap) > 0 {
				metricsPayload := h.collectWatchMetricsSnapshot(c, cs, user, ns, listOpts, parsedLabelSelector, fieldSelector, metricsMap)
				if len(metricsPayload) > 0 {
					_ = writeSSE(c, "metrics", metricsPayload)
				}
			}
			_, _ = fmt.Fprintf(c.Writer, ": ping\n\n") // comment line per SSE
			flusher.Flush()
		case event, ok := <-eventCh:
			if !ok {
				_ = writeSSE(c, "close", gin.H{"message": "watch channel closed"})
				return
			}

			pod, ok := event.Object.(*corev1.Pod)
			if !ok || pod == nil {
				continue
			}
			if !rbac.CanAccessCurrent(user, string(common.Pods), string(common.VerbGet), cs.Name, pod.Namespace) {
				continue
			}

			metrics := GetPodMetrics(metricsMap, pod)
			outPod := pod
			if reduce {
				outPod = reducePod(pod)
			}
			obj := &PodWithMetrics{Pod: outPod, Metrics: metrics}
			switch event.Type {
			case watch.Added:
				_ = writeSSE(c, "added", obj)
			case watch.Modified:
				_ = writeSSE(c, "modified", obj)
			case watch.Deleted:
				_ = writeSSE(c, "deleted", obj)
			case watch.Error:
				_ = writeSSE(c, "error", gin.H{"error": "watch error"})
			default:
				// ignore
			}
		}
	}
}

func openPodWatchStream(
	ctx context.Context,
	rw http.ResponseWriter,
	cs *cluster.ClientSet,
	ns string,
	listOpts metav1.ListOptions,
	parsedLabelSelector labels.Selector,
	fieldSelector string,
) (<-chan watch.Event, func(), func() bool, <-chan struct{}, error) {
	if cs.K8sClient.CacheEnabled && cs.K8sClient.Cache != nil && fieldSelector == "" {
		informer, err := cs.K8sClient.Cache.GetInformer(ctx, &corev1.Pod{})
		if err != nil {
			return nil, nil, nil, nil, fmt.Errorf("failed to start watch: %w", err)
		}
		if informer.IsStopped() {
			return nil, nil, nil, nil, fmt.Errorf("watch informer is stopped")
		}
		ch := make(chan watch.Event, 2048)
		overflowCh := make(chan struct{})
		var reg toolscache.ResourceEventHandlerRegistration
		regReady := make(chan struct{})
		var stopOnce sync.Once
		stop := func() {
			stopOnce.Do(func() {
				<-regReady
				if reg != nil {
					_ = informer.RemoveEventHandler(reg)
				}
			})
		}
		var overflowOnce sync.Once
		onOverflow := func() {
			overflowOnce.Do(func() {
				close(overflowCh)
				_ = http.NewResponseController(rw).SetWriteDeadline(time.Now())
				go stop()
			})
		}
		extractPod := func(raw any) *corev1.Pod {
			if tombstone, ok := raw.(toolscache.DeletedFinalStateUnknown); ok {
				raw = tombstone.Obj
			}
			pod, _ := raw.(*corev1.Pod)
			return pod
		}
		enqueue := func(evType watch.EventType, raw any) {
			pod := extractPod(raw)
			if pod == nil {
				return
			}
			select {
			case ch <- watch.Event{Type: evType, Object: pod}:
			default:
				onOverflow()
			}
		}
		reg, err = informer.AddEventHandlerWithResyncPeriod(toolscache.FilteringResourceEventHandler{
			FilterFunc: func(obj any) bool {
				pod := extractPod(obj)
				if pod == nil {
					return false
				}
				if ns != "" && pod.Namespace != ns {
					return false
				}
				return parsedLabelSelector.Matches(labels.Set(pod.Labels))
			},
			Handler: toolscache.ResourceEventHandlerFuncs{
				AddFunc:    func(obj any) { enqueue(watch.Added, obj) },
				UpdateFunc: func(_, newObj any) { enqueue(watch.Modified, newObj) },
				DeleteFunc: func(obj any) { enqueue(watch.Deleted, obj) },
			},
		}, 0)
		close(regReady)
		if err != nil {
			return nil, nil, nil, nil, fmt.Errorf("failed to register watch handler: %w", err)
		}
		return ch, stop, informer.IsStopped, overflowCh, nil
	}

	watchInterface, err := cs.K8sClient.ClientSet.CoreV1().Pods(ns).Watch(ctx, listOpts)
	if err != nil {
		return nil, nil, nil, nil, fmt.Errorf("failed to start watch: %w", err)
	}
	return watchInterface.ResultChan(), watchInterface.Stop, nil, nil, nil
}

func (h *PodHandler) collectWatchMetricsSnapshot(
	c *gin.Context,
	cs *cluster.ClientSet,
	user model.User,
	ns string,
	listOpts metav1.ListOptions,
	parsedLabelSelector labels.Selector,
	fieldSelector string,
	metricsMap map[string]metricsv1.PodMetrics,
) map[string]*PodMetrics {
	snapshot := make(map[string]*PodMetrics, len(metricsMap))
	if cs.K8sClient.CacheEnabled && fieldSelector == "" {
		for key, metrics := range metricsMap {
			if ns != "" && metrics.Namespace != ns {
				continue
			}
			if !rbac.CanAccessCurrent(user, string(common.Pods), string(common.VerbGet), cs.Name, metrics.Namespace) {
				continue
			}
			var pod corev1.Pod
			if err := cs.K8sClient.Get(c.Request.Context(), types.NamespacedName{
				Namespace: metrics.Namespace,
				Name:      metrics.Name,
			}, &pod); err != nil {
				continue
			}
			if !parsedLabelSelector.Matches(labels.Set(pod.Labels)) {
				continue
			}
			if pm := GetPodMetrics(metricsMap, &pod); pm != nil {
				snapshot[key] = pm
			}
		}
		return snapshot
	}

	if cs.K8sClient.ClientSet == nil {
		return snapshot
	}
	podList, err := cs.K8sClient.ClientSet.CoreV1().Pods(ns).List(c.Request.Context(), listOpts)
	if err != nil {
		klog.V(1).Infof("Failed to list pods for metrics refresh: %v", err)
		return snapshot
	}
	for i := range podList.Items {
		pod := &podList.Items[i]
		if !rbac.CanAccessCurrent(user, string(common.Pods), string(common.VerbGet), cs.Name, pod.Namespace) {
			continue
		}
		if pm := GetPodMetrics(metricsMap, pod); pm != nil {
			snapshot[pod.Namespace+"/"+pod.Name] = pm
		}
	}
	return snapshot
}
