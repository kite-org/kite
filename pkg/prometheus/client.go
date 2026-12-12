package prometheus

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/prometheus/client_golang/api"
	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
	"github.com/prometheus/common/model"
	"k8s.io/klog/v2"
)

type Client struct {
	client promAPI
}

type promAPI interface {
	Query(ctx context.Context, query string, ts time.Time, opts ...v1.Option) (model.Value, v1.Warnings, v1.Infos, error)
	QueryRange(ctx context.Context, query string, r v1.Range, opts ...v1.Option) (model.Value, v1.Warnings, v1.Infos, error)
}

// UsageDataPoint represents a single time point in usage metrics
type UsageDataPoint struct {
	Timestamp time.Time `json:"timestamp"`
	Value     float64   `json:"value"`
}

// TimeRange represents an explicit custom [Start, End] query window
type TimeRange struct {
	Start time.Time
	End   time.Time
}

// NamedSeries represents a labeled time series (e.g. per-pod breakdown)
type NamedSeries struct {
	Name string           `json:"name"`
	Data []UsageDataPoint `json:"data"`
}

// ResourceUsageHistory contains historical usage data for a cluster or node
type ResourceUsageHistory struct {
	CPU        []UsageDataPoint `json:"cpu"`
	Memory     []UsageDataPoint `json:"memory"`
	NetworkIn  []UsageDataPoint `json:"networkIn"`
	NetworkOut []UsageDataPoint `json:"networkOut"`
	DiskRead   []UsageDataPoint `json:"diskRead"`
	DiskWrite  []UsageDataPoint `json:"diskWrite"`
	DiskUsage  []UsageDataPoint `json:"diskUsage,omitempty"`
	Load1      []UsageDataPoint `json:"load1,omitempty"`
	Load5      []UsageDataPoint `json:"load5,omitempty"`
	Load15     []UsageDataPoint `json:"load15,omitempty"`
	PodCount   []UsageDataPoint `json:"podCount,omitempty"`
}

// PodMetrics contains metrics for a specific pod or workload
type PodMetrics struct {
	CPU              []UsageDataPoint `json:"cpu"`
	Memory           []UsageDataPoint `json:"memory"`
	NetworkIn        []UsageDataPoint `json:"networkIn"`
	NetworkOut       []UsageDataPoint `json:"networkOut"`
	DiskRead         []UsageDataPoint `json:"diskRead"`
	DiskWrite        []UsageDataPoint `json:"diskWrite"`
	CPUThrottling    []UsageDataPoint `json:"cpuThrottling,omitempty"`
	MemoryRSS        []UsageDataPoint `json:"memoryRss,omitempty"`
	MemoryCache      []UsageDataPoint `json:"memoryCache,omitempty"`
	NetworkDropsIn   []UsageDataPoint `json:"networkDropsIn,omitempty"`
	NetworkDropsOut  []UsageDataPoint `json:"networkDropsOut,omitempty"`
	NetworkErrorsIn  []UsageDataPoint `json:"networkErrorsIn,omitempty"`
	NetworkErrorsOut []UsageDataPoint `json:"networkErrorsOut,omitempty"`
	Restarts         []UsageDataPoint `json:"restarts,omitempty"`
	FilesystemUsage  []UsageDataPoint `json:"filesystemUsage,omitempty"`
	CPUByPod         []NamedSeries    `json:"cpuByPod,omitempty"`
	MemoryByPod      []NamedSeries    `json:"memoryByPod,omitempty"`
	Fallback         bool             `json:"fallback"`
}

// PVCMetrics contains volume usage and capacity history for a PVC
type PVCMetrics struct {
	UsedBytes      []UsageDataPoint `json:"usedBytes"`
	CapacityBytes  []UsageDataPoint `json:"capacityBytes"`
	AvailableBytes []UsageDataPoint `json:"availableBytes"`
	InodesUsed     []UsageDataPoint `json:"inodesUsed,omitempty"`
	InodesTotal    []UsageDataPoint `json:"inodesTotal,omitempty"`
}

// NamespaceMetrics contains aggregated metrics and top pods for a namespace
type NamespaceMetrics struct {
	CPU           []UsageDataPoint `json:"cpu"`
	Memory        []UsageDataPoint `json:"memory"`
	NetworkIn     []UsageDataPoint `json:"networkIn"`
	NetworkOut    []UsageDataPoint `json:"networkOut"`
	DiskRead      []UsageDataPoint `json:"diskRead"`
	DiskWrite     []UsageDataPoint `json:"diskWrite"`
	TopPodsCPU    []NamedSeries    `json:"topPodsCpu,omitempty"`
	TopPodsMemory []NamedSeries    `json:"topPodsMemory,omitempty"`
}

func NewClientWithRoundTripper(prometheusURL string, rt http.RoundTripper) (*Client, error) {
	if prometheusURL == "" {
		return nil, fmt.Errorf("prometheus URL cannot be empty")
	}
	client, err := api.NewClient(api.Config{
		Address:      prometheusURL,
		RoundTripper: rt,
	})
	if err != nil {
		return nil, fmt.Errorf("error creating prometheus client: %w", err)
	}

	v1api := v1.NewAPI(client)
	return &Client{
		client: v1api,
	}, nil
}

func resolveDurationParams(duration string, isCluster bool) (time.Duration, time.Duration, string, error) {
	if isCluster {
		switch duration {
		case "15m":
			return 15 * time.Minute, 30 * time.Second, "1m", nil
		case "30m":
			return 30 * time.Minute, 1 * time.Minute, "1m", nil
		case "1h":
			return 1 * time.Hour, 2 * time.Minute, "2m", nil
		case "6h":
			return 6 * time.Hour, 5 * time.Minute, "5m", nil
		case "24h":
			return 24 * time.Hour, 30 * time.Minute, "30m", nil
		case "7d":
			return 7 * 24 * time.Hour, 1 * time.Hour, "1h", nil
		default:
			return 0, 0, "", fmt.Errorf("unsupported duration: %s", duration)
		}
	}

	switch duration {
	case "15m":
		return 15 * time.Minute, 15 * time.Second, "1m", nil
	case "30m":
		return 30 * time.Minute, 15 * time.Second, "1m", nil
	case "1h":
		return 1 * time.Hour, 1 * time.Minute, "2m", nil
	case "6h":
		return 6 * time.Hour, 2 * time.Minute, "5m", nil
	case "24h":
		return 24 * time.Hour, 5 * time.Minute, "10m", nil
	case "7d":
		return 7 * 24 * time.Hour, 30 * time.Minute, "30m", nil
	default:
		return 0, 0, "", fmt.Errorf("unsupported duration: %s", duration)
	}
}

func resolveCustomRangeParams(custom TimeRange) (time.Time, time.Time, time.Duration, string, error) {
	if !custom.End.After(custom.Start) {
		return time.Time{}, time.Time{}, 0, "", fmt.Errorf("end time must be after start time")
	}
	span := custom.End.Sub(custom.Start)
	var step time.Duration
	var rateWindow string
	switch {
	case span <= 30*time.Minute:
		step = 15 * time.Second
		rateWindow = "1m"
	case span <= 2*time.Hour:
		step = 1 * time.Minute
		rateWindow = "2m"
	case span <= 6*time.Hour:
		step = 2 * time.Minute
		rateWindow = "5m"
	case span <= 24*time.Hour:
		step = 5 * time.Minute
		rateWindow = "10m"
	case span <= 3*24*time.Hour:
		step = 15 * time.Minute
		rateWindow = "15m"
	case span <= 7*24*time.Hour:
		step = 30 * time.Minute
		rateWindow = "30m"
	default:
		step = 1 * time.Hour
		rateWindow = "1h"
	}
	return custom.Start, custom.End, step, rateWindow, nil
}

func resolveQueryWindow(duration string, custom *TimeRange, isCluster bool) (time.Time, time.Time, time.Duration, string, error) {
	if custom != nil {
		start, end, step, rateWindow, err := resolveCustomRangeParams(*custom)
		if err != nil {
			return time.Time{}, time.Time{}, 0, "", err
		}
		alignedStart := start.Truncate(step)
		alignedEnd := end.Truncate(step)
		if alignedEnd.After(alignedStart) {
			return alignedStart, alignedEnd, step, rateWindow, nil
		}
		return start, end, step, rateWindow, nil
	}
	timeRange, step, rateWindow, err := resolveDurationParams(duration, isCluster)
	if err != nil {
		return time.Time{}, time.Time{}, 0, "", err
	}
	// Align query window to step boundaries so historical points remain stable across refreshes
	end := time.Now().Truncate(step)
	return end.Add(-timeRange), end, step, rateWindow, nil
}

// GetResourceUsageHistory fetches historical usage data for cluster or node
func (c *Client) GetResourceUsageHistory(ctx context.Context, instance string, duration string, nodeLabel string) (*ResourceUsageHistory, error) {
	return c.GetResourceUsageHistoryWithRange(ctx, instance, duration, nil, nodeLabel)
}

// GetResourceUsageHistoryWithRange fetches historical usage data for cluster or node with an optional custom time range
func (c *Client) GetResourceUsageHistoryWithRange(ctx context.Context, instance string, duration string, custom *TimeRange, nodeLabel string) (*ResourceUsageHistory, error) {
	start, now, step, rateWindow, err := resolveQueryWindow(duration, custom, true)
	if err != nil {
		return nil, err
	}

	conditions := []string{
		`container!="POD"`, // Exclude the "POD" container
		`container!=""`,    // Exclude empty containers
	}
	cpuConditions := []string{
		`resource="cpu"`,
	}
	memoryConditions := []string{
		`resource="memory"`,
	}
	if instance != "" {
		conditions = append(conditions, fmt.Sprintf(`%s=%q`, nodeLabel, instance))
		cpuConditions = append(cpuConditions, fmt.Sprintf(`node=%q`, instance))
		memoryConditions = append(memoryConditions, fmt.Sprintf(`node=%q`, instance))
	}

	containerCond := strings.Join(conditions, ",")
	// Query CPU usage percentage - using container CPU usage
	cpuQuery := fmt.Sprintf(`sum(rate(container_cpu_usage_seconds_total{%s}[%s])) / sum(kube_node_status_allocatable{%s}) * 100`, containerCond, rateWindow, strings.Join(cpuConditions, ","))
	cpuData, err := c.queryRange(ctx, cpuQuery, start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying CPU usage: %w", err)
	}

	// Query Memory usage percentage - using container memory working set
	memoryQuery := fmt.Sprintf(`sum(container_memory_working_set_bytes{%s}) / sum(kube_node_status_allocatable{%s}) * 100`, containerCond, strings.Join(memoryConditions, ","))
	memoryData, err := c.queryRange(ctx, memoryQuery, start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying Memory usage: %w", err)
	}

	netConditions := []string{}
	if instance != "" {
		netConditions = append(netConditions, fmt.Sprintf(`%s=%q`, nodeLabel, instance))
	}
	netCond := strings.Join(netConditions, ",")

	// Query Network incoming bytes rate (bytes per second)
	networkInQuery := fmt.Sprintf(`sum(rate(container_network_receive_bytes_total{%s}[%s]))`, netCond, rateWindow)
	networkInData, err := c.queryRange(ctx, networkInQuery, start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying Network incoming bytes: %w", err)
	}

	// Query Network outgoing bytes rate (bytes per second)
	networkOutQuery := fmt.Sprintf(`sum(rate(container_network_transmit_bytes_total{%s}[%s]))`, netCond, rateWindow)
	networkOutData, err := c.queryRange(ctx, networkOutQuery, start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying Network outgoing bytes: %w", err)
	}

	if len(cpuData) == 0 && len(memoryData) == 0 && len(networkInData) == 0 && len(networkOutData) == 0 {
		return nil, fmt.Errorf("metrics-server or kube-state-metrics may not be available or configured correctly")
	}

	// Optional node/cluster extended metrics (best-effort; do not fail if exporter is absent)
	diskReadData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_fs_reads_bytes_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)
	diskWriteData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_fs_writes_bytes_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)

	var diskUsageData, load1Data, load5Data, load15Data, podCountData []UsageDataPoint
	if instance != "" {
		nodeFsCond := fmt.Sprintf(`%s=%q,fstype!~"tmpfs|overlay|squashfs|nsfs"`, nodeLabel, instance)
		diskUsageData = c.queryRangeOptional(ctx, fmt.Sprintf(`(1 - sum(node_filesystem_avail_bytes{%s}) / clamp_min(sum(node_filesystem_size_bytes{%s}), 1)) * 100`, nodeFsCond, nodeFsCond), start, now, step)
		nodeCond := fmt.Sprintf(`%s=%q`, nodeLabel, instance)
		load1Data = c.queryRangeOptional(ctx, fmt.Sprintf(`avg(node_load1{%s})`, nodeCond), start, now, step)
		load5Data = c.queryRangeOptional(ctx, fmt.Sprintf(`avg(node_load5{%s})`, nodeCond), start, now, step)
		load15Data = c.queryRangeOptional(ctx, fmt.Sprintf(`avg(node_load15{%s})`, nodeCond), start, now, step)
		podCountData = c.queryRangeOptional(ctx, fmt.Sprintf(`count(kube_pod_info{node=%q})`, instance), start, now, step)
	}

	return &ResourceUsageHistory{
		CPU:        normalizeUsageDataPoints(cpuData),
		Memory:     normalizeUsageDataPoints(memoryData),
		NetworkIn:  normalizeUsageDataPoints(networkInData),
		NetworkOut: normalizeUsageDataPoints(networkOutData),
		DiskRead:   normalizeUsageDataPoints(diskReadData),
		DiskWrite:  normalizeUsageDataPoints(diskWriteData),
		DiskUsage:  diskUsageData,
		Load1:      load1Data,
		Load5:      load5Data,
		Load15:     load15Data,
		PodCount:   podCountData,
	}, nil
}

func normalizeUsageDataPoints(points []UsageDataPoint) []UsageDataPoint {
	if points == nil {
		return []UsageDataPoint{}
	}
	return points
}

func (c *Client) queryRange(ctx context.Context, query string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	r := v1.Range{
		Start: start,
		End:   end,
		Step:  step,
	}

	result, warnings, _, err := c.client.QueryRange(ctx, query, r)
	if err != nil {
		klog.Error("queryRange", "error", err)
		return nil, err
	}
	if len(warnings) > 0 {
		fmt.Printf("Warnings: %v\n", warnings)
	}

	dataPoints := []UsageDataPoint{}

	switch result.Type() {
	case model.ValMatrix:
		matrix := result.(model.Matrix)
		if len(matrix) > 0 {
			for _, sample := range matrix[0].Values {
				dataPoints = append(dataPoints, UsageDataPoint{
					Timestamp: sample.Timestamp.Time(),
					Value:     float64(sample.Value),
				})
			}
		}
	default:
		return nil, fmt.Errorf("unexpected result type: %s", result.Type())
	}

	return dataPoints, nil
}

// Query executes an instant query against Prometheus
func (c *Client) Query(ctx context.Context, query string, ts time.Time, opts ...v1.Option) (model.Value, v1.Warnings, error) {
	result, warnings, _, err := c.client.Query(ctx, query, ts, opts...)
	return result, warnings, err
}

// QueryRange executes a range query against Prometheus
func (c *Client) QueryRange(ctx context.Context, query string, r v1.Range, opts ...v1.Option) (model.Value, v1.Warnings, error) {
	result, warnings, _, err := c.client.QueryRange(ctx, query, r, opts...)
	return result, warnings, err
}

func (c *Client) queryRangeOptional(ctx context.Context, query string, start, end time.Time, step time.Duration) []UsageDataPoint {
	data, err := c.queryRange(ctx, query, start, end, step)
	if err != nil {
		return nil
	}
	return data
}

func (c *Client) queryRangeByPod(ctx context.Context, query string, start, end time.Time, step time.Duration) []NamedSeries {
	r := v1.Range{
		Start: start,
		End:   end,
		Step:  step,
	}
	result, _, _, err := c.client.QueryRange(ctx, query, r)
	if err != nil {
		return nil
	}
	matrix, ok := result.(model.Matrix)
	if !ok || len(matrix) == 0 {
		return nil
	}

	series := make([]NamedSeries, 0, len(matrix))
	for _, stream := range matrix {
		name := string(stream.Metric[model.LabelName("pod")])
		if name == "" {
			continue
		}
		points := make([]UsageDataPoint, 0, len(stream.Values))
		for _, sample := range stream.Values {
			points = append(points, UsageDataPoint{
				Timestamp: sample.Timestamp.Time(),
				Value:     float64(sample.Value),
			})
		}
		series = append(series, NamedSeries{
			Name: name,
			Data: points,
		})
	}
	sort.Slice(series, func(i, j int) bool {
		return series[i].Name < series[j].Name
	})
	return series
}

func buildPodConditions(excludePodContainers bool, exactPod bool, namespace, podName, container string) string {
	var conditions []string
	if excludePodContainers {
		conditions = append(conditions,
			`container!="POD"`, // Exclude the "POD" container
			`container!=""`,    // Exclude empty containers
		)
	}
	if podName != "" {
		if exactPod {
			conditions = append(conditions, fmt.Sprintf(`pod=%q`, podName))
		} else {
			conditions = append(conditions, fmt.Sprintf(`pod=~%q`, podName+".*"))
		}
	}
	if container != "" {
		conditions = append(conditions, fmt.Sprintf(`container=%q`, container))
	}
	if namespace != "" {
		conditions = append(conditions, fmt.Sprintf(`namespace=%q`, namespace))
	}
	return strings.Join(conditions, ",")
}

func (c *Client) queryPodMetricRange(ctx context.Context, queryFormat string, excludePodContainers bool, namespace, podName, container string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	query := fmt.Sprintf(queryFormat, buildPodConditions(excludePodContainers, false, namespace, podName, container))
	return c.queryRange(ctx, query, start, end, step)
}

func (c *Client) GetCPUUsage(ctx context.Context, namespace, podNamePrefix, container string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	return c.queryPodMetricRange(ctx, `sum(rate(container_cpu_usage_seconds_total{%s}[1m]))`, true, namespace, podNamePrefix, container, start, end, step)
}

func (c *Client) GetMemoryUsage(ctx context.Context, namespace, podNamePrefix, container string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	return c.queryPodMetricRange(ctx, `sum(container_memory_working_set_bytes{%s}) / 1024 / 1024`, true, namespace, podNamePrefix, container, start, end, step)
}

func (c *Client) GetNetworkInUsage(ctx context.Context, namespace, podNamePrefix, container string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	return c.queryPodMetricRange(ctx, `sum(rate(container_network_receive_bytes_total{%s}[1m]))`, false, namespace, podNamePrefix, container, start, end, step)
}

func (c *Client) GetNetworkOutUsage(ctx context.Context, namespace, podNamePrefix, container string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	return c.queryPodMetricRange(ctx, `sum(rate(container_network_transmit_bytes_total{%s}[1m]))`, false, namespace, podNamePrefix, container, start, end, step)
}

func (c *Client) GetDiskReadUsage(ctx context.Context, namespace, podNamePrefix, container string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	return c.queryPodMetricRange(ctx, `sum(rate(container_fs_reads_bytes_total{%s}[1m]))`, true, namespace, podNamePrefix, container, start, end, step)
}

func (c *Client) GetDiskWriteUsage(ctx context.Context, namespace, podNamePrefix, container string, start, end time.Time, step time.Duration) ([]UsageDataPoint, error) {
	return c.queryPodMetricRange(ctx, `sum(rate(container_fs_writes_bytes_total{%s}[1m]))`, true, namespace, podNamePrefix, container, start, end, step)
}

func FillMissingDataPoints(startTime time.Time, step time.Duration, existing []UsageDataPoint) []UsageDataPoint {
	if len(existing) == 0 {
		return existing
	}

	firstTime := existing[0].Timestamp

	if firstTime.Sub(startTime) <= step {
		return existing
	}

	result := []UsageDataPoint{}
	for t := startTime.Add(step); t.Before(firstTime); t = t.Add(step) {
		result = append(result, UsageDataPoint{
			Timestamp: t,
			Value:     0.0,
		})
	}

	return append(result, existing...)
}

// GetPodMetrics fetches metrics for pods matching a pod name prefix.
func (c *Client) GetPodMetrics(ctx context.Context, namespace, podName, container string, duration string) (*PodMetrics, error) {
	return c.getPodMetrics(ctx, namespace, podName, container, duration, nil, false, false)
}

// GetPodMetricsWithOptions fetches metrics for pods matching a pod name prefix with optional per-pod breakdown and custom time range.
func (c *Client) GetPodMetricsWithOptions(ctx context.Context, namespace, podName, container string, duration string, custom *TimeRange, exactPod bool, perPod bool) (*PodMetrics, error) {
	return c.getPodMetrics(ctx, namespace, podName, container, duration, custom, exactPod, perPod)
}

// GetExactPodMetrics fetches metrics for a single exact pod name.
func (c *Client) GetExactPodMetrics(ctx context.Context, namespace, podName, container string, duration string) (*PodMetrics, error) {
	return c.getPodMetrics(ctx, namespace, podName, container, duration, nil, true, false)
}

func (c *Client) getPodMetrics(ctx context.Context, namespace, podName, container string, duration string, custom *TimeRange, exactPod bool, perPod bool) (*PodMetrics, error) {
	start, now, step, rateWindow, err := resolveQueryWindow(duration, custom, false)
	if err != nil {
		return nil, err
	}

	containerCond := buildPodConditions(true, exactPod, namespace, podName, container)
	networkCond := buildPodConditions(false, exactPod, namespace, podName, container)

	cpuData, err := c.queryRange(ctx, fmt.Sprintf(`sum(rate(container_cpu_usage_seconds_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying pod CPU usage: %w", err)
	}
	memoryData, err := c.queryRange(ctx, fmt.Sprintf(`sum(container_memory_working_set_bytes{%s}) / 1024 / 1024`, containerCond), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying pod Memory usage: %w", err)
	}

	networkInData, err := c.queryRange(ctx, fmt.Sprintf(`sum(rate(container_network_receive_bytes_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying pod Network incoming usage: %w", err)
	}

	networkOutData, err := c.queryRange(ctx, fmt.Sprintf(`sum(rate(container_network_transmit_bytes_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying pod Network outgoing usage: %w", err)
	}

	diskReadData, err := c.queryRange(ctx, fmt.Sprintf(`sum(rate(container_fs_reads_bytes_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying pod Disk read usage: %w", err)
	}

	diskWriteData, err := c.queryRange(ctx, fmt.Sprintf(`sum(rate(container_fs_writes_bytes_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying pod Disk write usage: %w", err)
	}

	// Extended optional metrics (best-effort)
	cpuThrottlingData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_cpu_cfs_throttled_periods_total{%s}[%s])) / clamp_min(sum(rate(container_cpu_cfs_periods_total{%s}[%s])), 1e-9) * 100`, containerCond, rateWindow, containerCond, rateWindow), start, now, step)
	memoryRSSData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(container_memory_rss{%s}) / 1024 / 1024`, containerCond), start, now, step)
	memoryCacheData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(container_memory_cache{%s}) / 1024 / 1024`, containerCond), start, now, step)
	networkDropsInData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_network_receive_packets_dropped_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	networkDropsOutData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_network_transmit_packets_dropped_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	networkErrorsInData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_network_receive_errors_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	networkErrorsOutData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_network_transmit_errors_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	restartsData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(kube_pod_container_status_restarts_total{%s})`, networkCond), start, now, step)
	fsUsageData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(container_fs_usage_bytes{%s}) / 1024 / 1024`, containerCond), start, now, step)

	var cpuByPod, memoryByPod []NamedSeries
	if perPod && !exactPod {
		cpuByPod = c.queryRangeByPod(ctx, fmt.Sprintf(`sum by (pod) (rate(container_cpu_usage_seconds_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)
		memoryByPod = c.queryRangeByPod(ctx, fmt.Sprintf(`sum by (pod) (container_memory_working_set_bytes{%s}) / 1024 / 1024`, containerCond), start, now, step)
	}

	return &PodMetrics{
		CPU:              normalizeUsageDataPoints(FillMissingDataPoints(start, step, cpuData)),
		Memory:           normalizeUsageDataPoints(FillMissingDataPoints(start, step, memoryData)),
		NetworkIn:        normalizeUsageDataPoints(FillMissingDataPoints(start, step, networkInData)),
		NetworkOut:       normalizeUsageDataPoints(FillMissingDataPoints(start, step, networkOutData)),
		DiskRead:         normalizeUsageDataPoints(FillMissingDataPoints(start, step, diskReadData)),
		DiskWrite:        normalizeUsageDataPoints(FillMissingDataPoints(start, step, diskWriteData)),
		CPUThrottling:    FillMissingDataPoints(start, step, cpuThrottlingData),
		MemoryRSS:        FillMissingDataPoints(start, step, memoryRSSData),
		MemoryCache:      FillMissingDataPoints(start, step, memoryCacheData),
		NetworkDropsIn:   FillMissingDataPoints(start, step, networkDropsInData),
		NetworkDropsOut:  FillMissingDataPoints(start, step, networkDropsOutData),
		NetworkErrorsIn:  FillMissingDataPoints(start, step, networkErrorsInData),
		NetworkErrorsOut: FillMissingDataPoints(start, step, networkErrorsOutData),
		Restarts:         FillMissingDataPoints(start, step, restartsData),
		FilesystemUsage:  FillMissingDataPoints(start, step, fsUsageData),
		CPUByPod:         cpuByPod,
		MemoryByPod:      memoryByPod,
		Fallback:         false,
	}, nil
}

// GetPVCMetrics fetches volume usage and capacity history for a PersistentVolumeClaim
func (c *Client) GetPVCMetrics(ctx context.Context, namespace, pvcName, duration string, custom *TimeRange) (*PVCMetrics, error) {
	start, now, step, _, err := resolveQueryWindow(duration, custom, false)
	if err != nil {
		return nil, err
	}
	cond := fmt.Sprintf(`namespace=%q,persistentvolumeclaim=%q`, namespace, pvcName)

	usedBytes, err := c.queryRange(ctx, fmt.Sprintf(`sum(kubelet_volume_stats_used_bytes{%s})`, cond), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying PVC used bytes: %w", err)
	}
	capacityBytes, err := c.queryRange(ctx, fmt.Sprintf(`sum(kubelet_volume_stats_capacity_bytes{%s})`, cond), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying PVC capacity bytes: %w", err)
	}
	availableBytes := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(kubelet_volume_stats_available_bytes{%s})`, cond), start, now, step)
	inodesUsed := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(kubelet_volume_stats_inodes_used{%s})`, cond), start, now, step)
	inodesTotal := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(kubelet_volume_stats_inodes{%s})`, cond), start, now, step)

	return &PVCMetrics{
		UsedBytes:      normalizeUsageDataPoints(usedBytes),
		CapacityBytes:  normalizeUsageDataPoints(capacityBytes),
		AvailableBytes: normalizeUsageDataPoints(availableBytes),
		InodesUsed:     inodesUsed,
		InodesTotal:    inodesTotal,
	}, nil
}

// GetNamespaceMetrics fetches aggregated resource usage and top pods for a Namespace
func (c *Client) GetNamespaceMetrics(ctx context.Context, namespace, duration string, custom *TimeRange) (*NamespaceMetrics, error) {
	start, now, step, rateWindow, err := resolveQueryWindow(duration, custom, false)
	if err != nil {
		return nil, err
	}
	containerCond := buildPodConditions(true, false, namespace, "", "")
	networkCond := buildPodConditions(false, false, namespace, "", "")

	cpuData, err := c.queryRange(ctx, fmt.Sprintf(`sum(rate(container_cpu_usage_seconds_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying namespace CPU usage: %w", err)
	}
	memoryData, err := c.queryRange(ctx, fmt.Sprintf(`sum(container_memory_working_set_bytes{%s}) / 1024 / 1024`, containerCond), start, now, step)
	if err != nil {
		return nil, fmt.Errorf("error querying namespace Memory usage: %w", err)
	}
	networkInData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_network_receive_bytes_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	networkOutData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_network_transmit_bytes_total{%s}[%s]))`, networkCond, rateWindow), start, now, step)
	diskReadData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_fs_reads_bytes_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)
	diskWriteData := c.queryRangeOptional(ctx, fmt.Sprintf(`sum(rate(container_fs_writes_bytes_total{%s}[%s]))`, containerCond, rateWindow), start, now, step)

	topPodsCPU := c.queryRangeByPod(ctx, fmt.Sprintf(`topk(5, sum by (pod) (rate(container_cpu_usage_seconds_total{%s}[%s])))`, containerCond, rateWindow), start, now, step)
	topPodsMemory := c.queryRangeByPod(ctx, fmt.Sprintf(`topk(5, sum by (pod) (container_memory_working_set_bytes{%s}) / 1024 / 1024)`, containerCond), start, now, step)

	return &NamespaceMetrics{
		CPU:           normalizeUsageDataPoints(cpuData),
		Memory:        normalizeUsageDataPoints(memoryData),
		NetworkIn:     normalizeUsageDataPoints(networkInData),
		NetworkOut:    normalizeUsageDataPoints(networkOutData),
		DiskRead:      normalizeUsageDataPoints(diskReadData),
		DiskWrite:     normalizeUsageDataPoints(diskWriteData),
		TopPodsCPU:    topPodsCPU,
		TopPodsMemory: topPodsMemory,
	}, nil
}
