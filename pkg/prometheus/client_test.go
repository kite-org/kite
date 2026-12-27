package prometheus

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	v1 "github.com/prometheus/client_golang/api/prometheus/v1"
	"github.com/prometheus/common/model"
)

type fakePromAPI struct {
	queryRangeResponses map[string]model.Value
	queryRangeCalls     []v1.Range
	queryRangeQueries   []string
}

func (f *fakePromAPI) Config(context.Context) (v1.ConfigResult, error) {
	return v1.ConfigResult{}, nil
}

func (f *fakePromAPI) Query(context.Context, string, time.Time, ...v1.Option) (model.Value, v1.Warnings, v1.Infos, error) {
	return &model.String{}, nil, nil, nil
}

func (f *fakePromAPI) QueryRange(_ context.Context, query string, r v1.Range, _ ...v1.Option) (model.Value, v1.Warnings, v1.Infos, error) {
	f.queryRangeCalls = append(f.queryRangeCalls, r)
	f.queryRangeQueries = append(f.queryRangeQueries, query)
	if value, ok := f.queryRangeResponses[query]; ok {
		return value, nil, nil, nil
	}
	return nil, nil, nil, fmt.Errorf("unexpected query: %s", query)
}

func matrixValue(ts time.Time, value float64) model.Value {
	return model.Matrix{
		&model.SampleStream{
			Values: []model.SamplePair{
				{
					Timestamp: model.TimeFromUnixNano(ts.UnixNano()),
					Value:     model.SampleValue(value),
				},
			},
		},
	}
}

func TestQueryRange(t *testing.T) {
	now := time.Date(2026, 3, 27, 12, 0, 0, 0, time.UTC)
	api := &fakePromAPI{
		queryRangeResponses: map[string]model.Value{
			"query": matrixValue(now, 1.5),
			"bad":   &model.String{Value: "unexpected"},
		},
	}
	client := &Client{client: api}

	got, err := client.queryRange(context.Background(), "query", now.Add(-time.Minute), now, 30*time.Second)
	if err != nil {
		t.Fatalf("queryRange() error = %v", err)
	}
	if len(got) != 1 {
		t.Fatalf("queryRange() len = %d, want 1", len(got))
	}
	if !got[0].Timestamp.Equal(now) {
		t.Fatalf("queryRange() timestamp = %v, want %v", got[0].Timestamp, now)
	}
	if got[0].Value != 1.5 {
		t.Fatalf("queryRange() value = %v, want 1.5", got[0].Value)
	}

	if _, err := client.queryRange(context.Background(), "bad", now.Add(-time.Minute), now, 30*time.Second); err == nil || !strings.Contains(err.Error(), "unexpected result type") {
		t.Fatalf("queryRange() error = %v, want unexpected result type", err)
	}
}

func TestFillMissingDataPoints(t *testing.T) {
	if got := FillMissingDataPoints(time.Now().Add(-time.Minute), time.Second, nil); got != nil {
		t.Fatalf("FillMissingDataPoints() nil = %#v, want nil", got)
	}

	now := time.Now()
	step := time.Minute
	timeRange := 10 * time.Minute
	existing := []UsageDataPoint{
		{
			Timestamp: now.Add(-timeRange + 3*step),
			Value:     42,
		},
	}

	got := FillMissingDataPoints(now.Add(-timeRange), step, existing)
	if len(got) != 3 {
		t.Fatalf("FillMissingDataPoints() len = %d, want 3", len(got))
	}
	if got[0].Value != 0 || got[1].Value != 0 || got[2].Value != 42 {
		t.Fatalf("FillMissingDataPoints() values = %#v, want two zeros then original point", got)
	}
	if !got[2].Timestamp.Equal(existing[0].Timestamp) {
		t.Fatalf("FillMissingDataPoints() last timestamp = %v, want %v", got[2].Timestamp, existing[0].Timestamp)
	}
}

func TestGetResourceUsageHistory(t *testing.T) {
	sampleTime := time.Date(2026, 3, 27, 11, 30, 0, 0, time.UTC)
	api := &fakePromAPI{queryRangeResponses: map[string]model.Value{}}
	client := &Client{client: api}

	cpuQuery := `sum(max by (namespace, pod, container, cpu) (rate(container_cpu_usage_seconds_total{container!="POD",container!="",node="node-a"}[2m]))) / clamp_min(sum(max by (node) (kube_node_status_allocatable{resource="cpu",node="node-a"})), 1e-9) * 100`
	memoryQuery := `sum(max by (namespace, pod, container) (container_memory_working_set_bytes{container!="POD",container!="",node="node-a"})) / clamp_min(sum(max by (node) (kube_node_status_allocatable{resource="memory",node="node-a"})), 1) * 100`
	networkInQuery := `sum(rate(container_network_receive_bytes_total{interface!="lo",node="node-a"}[2m]))`
	networkOutQuery := `sum(rate(container_network_transmit_bytes_total{interface!="lo",node="node-a"}[2m]))`
	for _, query := range []string{cpuQuery, memoryQuery, networkInQuery, networkOutQuery} {
		api.queryRangeResponses[query] = matrixValue(sampleTime, 1)
	}

	got, err := client.GetResourceUsageHistory(context.Background(), "node-a", "1h", "node")
	if err != nil {
		t.Fatalf("GetResourceUsageHistory() error = %v", err)
	}
	if len(got.CPU) != 1 || len(got.Memory) != 1 || len(got.NetworkIn) != 1 || len(got.NetworkOut) != 1 {
		t.Fatalf("GetResourceUsageHistory() lengths = %#v", got)
	}
	if len(api.queryRangeCalls) < 4 {
		t.Fatalf("GetResourceUsageHistory() query calls = %d, want >= 4", len(api.queryRangeCalls))
	}
	if api.queryRangeCalls[0].Step != 2*time.Minute {
		t.Fatalf("GetResourceUsageHistory() step = %v, want 2m", api.queryRangeCalls[0].Step)
	}
	for i := 1; i < len(api.queryRangeCalls); i++ {
		if api.queryRangeCalls[i] != api.queryRangeCalls[0] {
			t.Fatalf("GetResourceUsageHistory() range %d = %#v, want %#v", i, api.queryRangeCalls[i], api.queryRangeCalls[0])
		}
	}
}

func TestGetResourceUsageHistoryUnsupportedDuration(t *testing.T) {
	client := &Client{client: &fakePromAPI{}}

	if _, err := client.GetResourceUsageHistory(context.Background(), "", "bad", "node"); err == nil || !strings.Contains(err.Error(), "unsupported duration") {
		t.Fatalf("GetResourceUsageHistory() error = %v, want unsupported duration", err)
	}
}

func TestGetPodMetrics(t *testing.T) {
	sampleTime := time.Date(2026, 3, 27, 11, 0, 0, 0, time.UTC)
	api := &fakePromAPI{queryRangeResponses: map[string]model.Value{}}
	client := &Client{client: api}

	queries := []string{
		`sum(max by (namespace, pod, container, cpu) (rate(container_cpu_usage_seconds_total{container!="POD",container!="",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",container="api",namespace="default"}[2m])))`,
		`sum(max by (namespace, pod, container) (container_memory_working_set_bytes{container!="POD",container!="",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",container="api",namespace="default"})) / 1024 / 1024`,
		`sum(rate(container_network_receive_bytes_total{interface!="lo",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",namespace="default"}[2m]))`,
		`sum(rate(container_network_transmit_bytes_total{interface!="lo",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",namespace="default"}[2m]))`,
		`sum(max by (namespace, pod, container, device) (rate(container_fs_reads_bytes_total{container!="POD",container!="",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",container="api",namespace="default"}[2m])))`,
		`sum(max by (namespace, pod, container, device) (rate(container_fs_writes_bytes_total{container!="POD",container!="",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",container="api",namespace="default"}[2m])))`,
	}
	for _, query := range queries {
		api.queryRangeResponses[query] = matrixValue(sampleTime, 2)
	}

	got, err := client.GetPodMetrics(context.Background(), "default", "web", "api", "30m")
	if err != nil {
		t.Fatalf("GetPodMetrics() error = %v", err)
	}
	if got.Fallback {
		t.Fatalf("GetPodMetrics() fallback = true, want false")
	}
	if len(api.queryRangeCalls) < len(queries) {
		t.Fatalf("GetPodMetrics() query calls = %d, want >= %d", len(api.queryRangeCalls), len(queries))
	}
	if api.queryRangeCalls[0].Step != 15*time.Second {
		t.Fatalf("GetPodMetrics() step = %v, want 15s", api.queryRangeCalls[0].Step)
	}
	for i, query := range queries {
		if api.queryRangeQueries[i] != query {
			t.Fatalf("GetPodMetrics() query %d = %q, want %q", i, api.queryRangeQueries[i], query)
		}
	}
}

func TestGetPodMetricsUnsupportedDuration(t *testing.T) {
	client := &Client{client: &fakePromAPI{}}

	if _, err := client.GetPodMetrics(context.Background(), "default", "web", "api", "bad"); err == nil || !strings.Contains(err.Error(), "unsupported duration") {
		t.Fatalf("GetPodMetrics() error = %v, want unsupported duration", err)
	}
}

func TestPodMetricQueries(t *testing.T) {
	start := time.Date(2026, 3, 27, 11, 0, 0, 0, time.UTC)
	end := start.Add(30 * time.Minute)
	step := 15 * time.Second

	methods := []struct {
		name                 string
		excludePodContainers bool
		queryFormat          string
		call                 func(c *Client, namespace, podNamePrefix, container string) ([]UsageDataPoint, error)
	}{
		{
			name:                 "GetCPUUsage",
			excludePodContainers: true,
			queryFormat:          `sum(max by (namespace, pod, container, cpu) (rate(container_cpu_usage_seconds_total{%s}[2m])))`,
			call: func(c *Client, namespace, podNamePrefix, container string) ([]UsageDataPoint, error) {
				return c.GetCPUUsage(context.Background(), namespace, podNamePrefix, container, start, end, step)
			},
		},
		{
			name:                 "GetMemoryUsage",
			excludePodContainers: true,
			queryFormat:          `sum(max by (namespace, pod, container) (container_memory_working_set_bytes{%s})) / 1024 / 1024`,
			call: func(c *Client, namespace, podNamePrefix, container string) ([]UsageDataPoint, error) {
				return c.GetMemoryUsage(context.Background(), namespace, podNamePrefix, container, start, end, step)
			},
		},
		{
			name:                 "GetNetworkInUsage",
			excludePodContainers: false,
			queryFormat:          `sum(rate(container_network_receive_bytes_total{%s}[2m]))`,
			call: func(c *Client, namespace, podNamePrefix, container string) ([]UsageDataPoint, error) {
				return c.GetNetworkInUsage(context.Background(), namespace, podNamePrefix, container, start, end, step)
			},
		},
		{
			name:                 "GetNetworkOutUsage",
			excludePodContainers: false,
			queryFormat:          `sum(rate(container_network_transmit_bytes_total{%s}[2m]))`,
			call: func(c *Client, namespace, podNamePrefix, container string) ([]UsageDataPoint, error) {
				return c.GetNetworkOutUsage(context.Background(), namespace, podNamePrefix, container, start, end, step)
			},
		},
		{
			name:                 "GetDiskReadUsage",
			excludePodContainers: true,
			queryFormat:          `sum(max by (namespace, pod, container, device) (rate(container_fs_reads_bytes_total{%s}[2m])))`,
			call: func(c *Client, namespace, podNamePrefix, container string) ([]UsageDataPoint, error) {
				return c.GetDiskReadUsage(context.Background(), namespace, podNamePrefix, container, start, end, step)
			},
		},
		{
			name:                 "GetDiskWriteUsage",
			excludePodContainers: true,
			queryFormat:          `sum(max by (namespace, pod, container, device) (rate(container_fs_writes_bytes_total{%s}[2m])))`,
			call: func(c *Client, namespace, podNamePrefix, container string) ([]UsageDataPoint, error) {
				return c.GetDiskWriteUsage(context.Background(), namespace, podNamePrefix, container, start, end, step)
			},
		},
	}

	tests := []struct {
		name              string
		namespace         string
		podNamePrefix     string
		container         string
		wantContainerCond string
		wantNetworkCond   string
	}{
		{
			name:              "all empty",
			wantContainerCond: `container!="POD",container!=""`,
			wantNetworkCond:   `interface!="lo"`,
		},
		{
			name:              "namespace only",
			namespace:         "default",
			wantContainerCond: `container!="POD",container!="",namespace="default"`,
			wantNetworkCond:   `interface!="lo",namespace="default"`,
		},
		{
			name:              "pod prefix only",
			podNamePrefix:     "web",
			wantContainerCond: `container!="POD",container!="",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$"`,
			wantNetworkCond:   `interface!="lo",pod=~"^web-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$"`,
		},
		{
			name:              "container only",
			container:         "api",
			wantContainerCond: `container!="POD",container!="",container="api"`,
			wantNetworkCond:   `interface!="lo"`,
		},
		{
			name:              "namespace and pod prefix",
			namespace:         "prod",
			podNamePrefix:     "worker",
			wantContainerCond: `container!="POD",container!="",pod=~"^worker-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",namespace="prod"`,
			wantNetworkCond:   `interface!="lo",pod=~"^worker-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",namespace="prod"`,
		},
		{
			name:              "pod prefix and container",
			podNamePrefix:     "worker",
			container:         "sidecar",
			wantContainerCond: `container!="POD",container!="",pod=~"^worker-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",container="sidecar"`,
			wantNetworkCond:   `interface!="lo",pod=~"^worker-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$"`,
		},
		{
			name:              "namespace and container",
			namespace:         "prod",
			container:         "sidecar",
			wantContainerCond: `container!="POD",container!="",container="sidecar",namespace="prod"`,
			wantNetworkCond:   `interface!="lo",namespace="prod"`,
		},
		{
			name:              "special characters quoted",
			namespace:         `ns"1`,
			podNamePrefix:     `pod\a`,
			container:         `c"2`,
			wantContainerCond: `container!="POD",container!="",pod=~"^pod\\\\a-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",container="c\"2",namespace="ns\"1"`,
			wantNetworkCond:   `interface!="lo",pod=~"^pod\\\\a-([a-z0-9]{6,10}-[a-z0-9]{5}|[a-z0-9]{5}|[0-9]+)$",namespace="ns\"1"`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			for _, m := range methods {
				t.Run(m.name, func(t *testing.T) {
					cond := tt.wantNetworkCond
					if m.excludePodContainers {
						cond = tt.wantContainerCond
					}
					wantQuery := fmt.Sprintf(m.queryFormat, cond)

					api := &fakePromAPI{
						queryRangeResponses: map[string]model.Value{
							wantQuery: matrixValue(start, 3.5),
						},
					}
					client := &Client{client: api}

					got, err := m.call(client, tt.namespace, tt.podNamePrefix, tt.container)
					if err != nil {
						t.Fatalf("%s() error = %v", m.name, err)
					}
					if len(got) != 1 || got[0].Value != 3.5 {
						t.Fatalf("%s() data = %#v, want single point with value 3.5", m.name, got)
					}
					if len(api.queryRangeQueries) != 1 || api.queryRangeQueries[0] != wantQuery {
						t.Fatalf("%s() query = %q, want %q", m.name, api.queryRangeQueries, wantQuery)
					}
					wantRange := v1.Range{Start: start, End: end, Step: step}
					if len(api.queryRangeCalls) != 1 || api.queryRangeCalls[0] != wantRange {
						t.Fatalf("%s() range = %#v, want %#v", m.name, api.queryRangeCalls, wantRange)
					}
				})
			}
		})
	}
}
