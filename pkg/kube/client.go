package kube

import (
	"context"
	"fmt"
	"net/http"
	"os"
	goruntime "runtime"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/go-logr/logr"
	"github.com/zxh326/kite/pkg/version"
	corev1 "k8s.io/api/core/v1"
	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	"k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/scheme"
	"k8s.io/client-go/rest"
	toolscache "k8s.io/client-go/tools/cache"
	"k8s.io/klog/v2"
	"sigs.k8s.io/controller-runtime/pkg/cache"

	metricsv1 "k8s.io/metrics/pkg/apis/metrics/v1"
	metricsv1beta1 "k8s.io/metrics/pkg/apis/metrics/v1beta1"
	metricsclient "k8s.io/metrics/pkg/client/clientset/versioned"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/cluster"
	ctrllog "sigs.k8s.io/controller-runtime/pkg/log"
)

var runtimeScheme = runtime.NewScheme()

const (
	defaultCacheSyncTimeout   = 60 * time.Second
	defaultKubeAPIQPS         = 50
	defaultKubeAPIBurst       = 100
	kubectlLastAppliedAnno    = "kubectl.kubernetes.io/last-applied-configuration"
	metricsV1FallbackCacheTTL = 5 * time.Minute
)

// cacheSyncTimeout returns the configured cache sync timeout, overridable via
// the KITE_CACHE_SYNC_TIMEOUT env var (in seconds). The initial LIST for
// informers on large/remote clusters can take a long time, so the default is
// generous and remains configurable for edge cases.
func cacheSyncTimeout() time.Duration {
	if v := os.Getenv("KITE_CACHE_SYNC_TIMEOUT"); v != "" {
		if secs, err := strconv.Atoi(v); err == nil && secs > 0 {
			return time.Duration(secs) * time.Second
		}
	}
	return defaultCacheSyncTimeout
}

// kubeAPIQPS returns the QPS limit for the Kubernetes API client, overridable
// via the KITE_KUBE_API_QPS env var. Defaults to 50 (client-go default is 5,
// which is too low for large/remote clusters during the initial cache sync).
func kubeAPIQPS() float32 {
	if v := os.Getenv("KITE_KUBE_API_QPS"); v != "" {
		if qps, err := strconv.ParseFloat(v, 32); err == nil && qps > 0 {
			return float32(qps)
		}
	}
	return defaultKubeAPIQPS
}

// kubeAPIBurst returns the burst limit for the Kubernetes API client,
// overridable via the KITE_KUBE_API_BURST env var. Defaults to 100 (client-go
// default is 10).
func kubeAPIBurst() int {
	if v := os.Getenv("KITE_KUBE_API_BURST"); v != "" {
		if burst, err := strconv.Atoi(v); err == nil && burst > 0 {
			return burst
		}
	}
	return defaultKubeAPIBurst
}

func init() {
	ctrllog.SetLogger(controllerRuntimeLogger(klog.NewKlogr()))
	_ = scheme.AddToScheme(runtimeScheme)
	_ = apiextensionsv1.AddToScheme(runtimeScheme)
	_ = metricsv1.AddToScheme(runtimeScheme)
	_ = metricsv1beta1.AddToScheme(runtimeScheme)
}

func controllerRuntimeLogger(logger logr.Logger) logr.Logger {
	return logr.New(controllerRuntimeLogSink{sink: logger.GetSink()})
}

type controllerRuntimeLogSink struct {
	sink logr.LogSink
}

func (l controllerRuntimeLogSink) Init(info logr.RuntimeInfo) {
	l.sink.Init(info)
}

func (l controllerRuntimeLogSink) Enabled(level int) bool {
	return klog.V(2).Enabled() && l.sink.Enabled(level)
}

func (l controllerRuntimeLogSink) Info(level int, msg string, keysAndValues ...any) {
	if !klog.V(2).Enabled() {
		return
	}
	l.sink.Info(level, msg, keysAndValues...)
}

func (l controllerRuntimeLogSink) Error(err error, msg string, keysAndValues ...any) {
	if !klog.V(2).Enabled() {
		return
	}
	l.sink.Error(err, msg, keysAndValues...)
}

func (l controllerRuntimeLogSink) WithValues(keysAndValues ...any) logr.LogSink {
	l.sink = l.sink.WithValues(keysAndValues...)
	return l
}

func (l controllerRuntimeLogSink) WithName(name string) logr.LogSink {
	l.sink = l.sink.WithName(name)
	return l
}

func (l controllerRuntimeLogSink) WithCallDepth(depth int) logr.LogSink {
	if sink, ok := l.sink.(logr.CallDepthLogSink); ok {
		l.sink = sink.WithCallDepth(depth)
	}
	return l
}

// K8sClient holds the Kubernetes client instances
type K8sClient struct {
	client.Client
	APIReader     client.Reader
	ClientSet     kubernetes.Interface
	Configuration *rest.Config
	MetricsClient *metricsclient.Clientset
	CacheEnabled  bool // true when using controller-runtime informer cache

	baseTransport             http.RoundTripper
	done                      <-chan struct{}
	cancel                    context.CancelFunc
	metricsV1UnavailableUntil atomic.Int64
}

// MetricsV1Unavailable reports whether metrics.k8s.io/v1 was recently observed
// as unavailable on this cluster so callers can skip straight to v1beta1.
func (c *K8sClient) MetricsV1Unavailable() bool {
	if c == nil {
		return false
	}
	return time.Now().UnixNano() < c.metricsV1UnavailableUntil.Load()
}

// MarkMetricsV1Unavailable caches metrics.k8s.io/v1 unavailability briefly to
// avoid repeated failing probes on v1beta1-only clusters.
func (c *K8sClient) MarkMetricsV1Unavailable() {
	if c == nil {
		return
	}
	c.metricsV1UnavailableUntil.Store(time.Now().Add(metricsV1FallbackCacheTTL).UnixNano())
}

// DirectReader returns an uncached reader when available so callers that need
// full objects stripped from the informer cache can bypass it.
func (c *K8sClient) DirectReader() client.Reader {
	if c.APIReader != nil {
		return c.APIReader
	}
	return c.Client
}

// ProxyHTTPClient returns an http.Client that reuses the client's shared HTTP
// transport when available, falling back to rest.HTTPClientFor otherwise.
func (c *K8sClient) ProxyHTTPClient() (*http.Client, error) {
	if c == nil || c.Configuration == nil {
		return nil, fmt.Errorf("kubernetes client is not initialized")
	}
	if c.baseTransport != nil && isEmptyImpersonationConfig(c.Configuration.Impersonate) {
		return &http.Client{
			Transport: c.baseTransport,
			Timeout:   c.Configuration.Timeout,
		}, nil
	}
	return rest.HTTPClientFor(rest.CopyConfig(c.Configuration))
}

func isEmptyImpersonationConfig(cfg rest.ImpersonationConfig) bool {
	return cfg.UserName == "" && cfg.UID == "" && len(cfg.Groups) == 0 && len(cfg.Extra) == 0
}

// NewClient creates a K8sClient from a rest.Config
func NewClient(config *rest.Config) (*K8sClient, error) {
	return NewClientWithContext(context.Background(), config)
}

// NewClientWithContext creates a K8sClient from a rest.Config, using initCtx
// to cancel initial discovery and cache sync without affecting the client's
// lifetime after initialization succeeds.
func NewClientWithContext(initCtx context.Context, config *rest.Config) (*K8sClient, error) {
	if initCtx == nil {
		initCtx = context.Background()
	}
	config.UserAgent = fmt.Sprintf("kite/%s (%s/%s)", version.Version, goruntime.GOOS, goruntime.GOARCH)

	// Tune QPS/Burst so the initial cache sync LIST on large/remote clusters is
	// not throttled by the client-go defaults (QPS=5, Burst=10). Values are
	// overridable via KITE_KUBE_API_QPS and KITE_KUBE_API_BURST. A value
	// explicitly set on the rest.Config (e.g. from kubeconfig) is preserved.
	if config.QPS == 0 {
		config.QPS = kubeAPIQPS()
	}
	if config.Burst == 0 {
		config.Burst = kubeAPIBurst()
	}

	baseTransport, err := rest.TransportFor(config)
	if err != nil {
		return nil, err
	}

	clientset, err := kubernetes.NewForConfig(config)
	if err != nil {
		return nil, err
	}

	metricsClient, err := metricsclient.NewForConfig(config)
	if err != nil {
		klog.Warningf("failed to create metrics client: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cacheEnabled := os.Getenv("DISABLE_CACHE") != "true"

	var c client.Client
	var apiReader client.Reader
	if cacheEnabled {
		syncCtx, cancelSync := context.WithCancelCause(initCtx)
		defer cancelSync(nil)
		stripManagedFields := cache.TransformStripManagedFields()
		// Start the cache directly so we can stop it before the initial sync completes.
		runtimeCluster, err := cluster.New(config, func(options *cluster.Options) {
			options.Scheme = runtimeScheme
			options.Client.Cache = &client.CacheOptions{
				DisableFor: []client.Object{
					&metricsv1.PodMetrics{},
					&metricsv1.NodeMetrics{},
					&metricsv1beta1.PodMetrics{},
					&metricsv1beta1.NodeMetrics{},
					&corev1.Event{},
				},
			}
			options.Cache = cache.Options{
				DefaultTransform: stripManagedFields,
				ByObject: map[client.Object]cache.ByObject{
					&apiextensionsv1.CustomResourceDefinition{}: {
						Transform: func(obj any) (any, error) {
							obj, err := stripManagedFields(obj)
							if err != nil {
								return obj, err
							}
							if crd, ok := obj.(*apiextensionsv1.CustomResourceDefinition); ok {
								delete(crd.Annotations, kubectlLastAppliedAnno)
								for i := range crd.Spec.Versions {
									crd.Spec.Versions[i].Schema = nil
								}
							}
							return obj, nil
						},
					},
					&corev1.Secret{}: {
						Transform: func(obj any) (any, error) {
							obj, err := stripManagedFields(obj)
							if err != nil {
								return obj, err
							}
							if secret, ok := obj.(*corev1.Secret); ok {
								delete(secret.Annotations, kubectlLastAppliedAnno)
								for k := range secret.Data {
									secret.Data[k] = nil
								}
							}
							return obj, nil
						},
					},
				},
				DefaultWatchErrorHandler: func(ctx context.Context, r *toolscache.Reflector, err error) {
					if errors.IsForbidden(err) {
						cancelSync(err)
					}
					klog.V(2).Infof("informer watch error: %v", err)
				},
			}
		})
		if err != nil {
			cancel()
			return nil, err
		}

		// Add field indexer for Pod spec.nodeName to enable efficient querying by node
		if err := runtimeCluster.GetFieldIndexer().IndexField(initCtx, &corev1.Pod{}, "spec.nodeName", func(rawObj client.Object) []string {
			pod := rawObj.(*corev1.Pod)
			if pod.Spec.NodeName == "" {
				return nil
			}
			return []string{pod.Spec.NodeName}
		}); err != nil {
			cancel()
			return nil, fmt.Errorf("failed to create field indexer for spec.nodeName: %w", err)
		}
		if err := initCtx.Err(); err != nil {
			cancel()
			return nil, err
		}
		go func(cacheCtx context.Context) {
			if err := runtimeCluster.Start(cacheCtx); err != nil {
				klog.Errorf("Failed to start informer cache: %v", err)
			}
		}(ctx)
		waitCtx, cancelWait := context.WithTimeout(syncCtx, cacheSyncTimeout())
		defer cancelWait()
		if runtimeCluster.GetCache().WaitForCacheSync(waitCtx) {
			c = runtimeCluster.GetClient()
			apiReader = runtimeCluster.GetAPIReader()
		} else {
			cancel()
			if err := initCtx.Err(); err != nil {
				return nil, err
			}
			if !errors.IsForbidden(context.Cause(waitCtx)) {
				return nil, fmt.Errorf("failed to wait for cache sync (timeout: %s); "+
					"the cluster may be too large or the API server too slow. "+
					"Consider increasing KITE_CACHE_SYNC_TIMEOUT or setting DISABLE_CACHE=true", cacheSyncTimeout())
			}
			klog.Warning("Informer access forbidden, disabling cache for this cluster")
			cacheEnabled = false
			ctx, cancel = context.WithCancel(context.Background())
		}
	}
	if !cacheEnabled {
		c, err = client.New(config, client.Options{Scheme: runtimeScheme})
		if err != nil {
			cancel()
			return nil, fmt.Errorf("failed to create client: %w", err)
		}
		apiReader = c
	}

	return &K8sClient{
		Client:        c,
		APIReader:     apiReader,
		ClientSet:     clientset,
		Configuration: config,
		MetricsClient: metricsClient,
		CacheEnabled:  cacheEnabled,
		baseTransport: baseTransport,
		done:          ctx.Done(),
		cancel:        cancel,
	}, nil
}

func (c *K8sClient) Done() <-chan struct{} {
	if c == nil {
		return nil
	}
	return c.done
}

func (c *K8sClient) Stop(name string) {
	klog.Infof("Stopping K8s client for %s", name)
	c.cancel()
}

// GetScheme returns the runtime scheme used by the client
func GetScheme() *runtime.Scheme {
	return runtimeScheme
}

func WaitForResourceDeletion(ctx context.Context, client client.Client, obj client.Object, timeout time.Duration) error {
	uid := obj.GetUID()
	key := types.NamespacedName{
		Namespace: obj.GetNamespace(),
		Name:      obj.GetName(),
	}
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	timeoutCh := time.After(timeout)
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timeoutCh:
			return fmt.Errorf("timed out waiting for resource deletion: %s", key)
		case <-ticker.C:
			if err := client.Get(ctx, key, obj); err != nil {
				if errors.IsNotFound(err) {
					return nil
				}
				return fmt.Errorf("failed to get resource: %w", err)
			} else if obj.GetUID() != uid {
				// A replacement with the same name means the original was deleted.
				return nil
			}
		}
	}
}
