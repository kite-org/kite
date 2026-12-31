package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	expirable "github.com/hashicorp/golang-lru/v2/expirable"
	"github.com/zxh326/kite/pkg/kube"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/prometheus"
	"k8s.io/apimachinery/pkg/version"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	"k8s.io/klog/v2"
)

const (
	impersonatedClientCacheSize = 256
	impersonatedClientCacheTTL  = 10 * time.Minute
	kiteAuthenticatedGroup      = "kite:authenticated"
)

type impersonatedClientEntry struct {
	k8sClient  *kube.K8sClient
	promClient *prometheus.Client
}

type ClientSet struct {
	Name                      string
	Version                   string // Kubernetes version
	Impersonate               bool
	ImpersonateUsernamePrefix string
	ImpersonateGroupsPrefix   string
	K8sClient                 *kube.K8sClient
	PromClient                *prometheus.Client

	DiscoveredPrometheusURL string
	prometheusURL           string
	prometheusAuth          PrometheusAuth
	impersonatedClients     *expirable.LRU[string, impersonatedClientEntry]
}

const serverVersionTimeout = 5 * time.Second

func getServerVersionWithTimeout(ctx context.Context, clientSet kubernetes.Interface, timeout time.Duration) (*version.Info, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	discoveryClient := clientSet.Discovery()
	if restClient := discoveryClient.RESTClient(); restClient != nil {
		ctx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		body, err := restClient.Get().AbsPath("/version").Timeout(timeout).Do(ctx).Raw()
		if err != nil {
			return nil, err
		}
		var info version.Info
		if err := json.Unmarshal(body, &info); err != nil {
			return nil, fmt.Errorf("unable to parse the server version: %w", err)
		}
		return &info, nil
	}
	return discoveryClient.ServerVersion()
}

func createClientSetInCluster(ctx context.Context, name, prometheusURL string, auth PrometheusAuth) (*ClientSet, error) {
	config, err := rest.InClusterConfig()
	if err != nil {
		return nil, err
	}

	return newClientSet(ctx, name, config, prometheusURL, auth, true)
}

func createClientSetFromConfig(ctx context.Context, name, content, prometheusURL string, auth PrometheusAuth) (*ClientSet, error) {
	restConfig, err := clientcmd.RESTConfigFromKubeConfig([]byte(content))
	if err != nil {
		klog.Warningf("Failed to create REST config for cluster %s: %v", name, err)
		return nil, err
	}
	return newClientSet(ctx, name, restConfig, prometheusURL, auth, false)
}

func newClientSet(ctx context.Context, name string, k8sConfig *rest.Config, prometheusURL string, auth PrometheusAuth, inCluster bool) (*ClientSet, error) {
	return newClientSetWithOptions(ctx, name, k8sConfig, prometheusURL, auth, inCluster, kube.ClientOptions{})
}

func newClientSetWithOptions(ctx context.Context, name string, k8sConfig *rest.Config, prometheusURL string, auth PrometheusAuth, inCluster bool, opts kube.ClientOptions) (*ClientSet, error) {
	if auth.Username != "" && isClusterLocalURL(prometheusURL) && k8sConfig.Dial == nil && !inCluster {
		return nil, fmt.Errorf("prometheus basic auth for cluster-local URLs requires an in-cluster or cluster-agent connection")
	}
	configuredPrometheusURL := prometheusURL
	cs := &ClientSet{
		Name:          name,
		prometheusURL: prometheusURL,
	}
	var err error
	cs.K8sClient, err = kube.NewClientWithContext(ctx, k8sConfig, opts)
	if err != nil {
		klog.Warningf("Failed to create k8s client for cluster %s: %v", name, err)
		return nil, err
	}
	if prometheusURL == "" {
		prometheusURL = discoveryPrometheusURL(ctx, cs.K8sClient)
		if prometheusURL != "" {
			cs.DiscoveredPrometheusURL = prometheusURL
			klog.Infof("Discovered Prometheus URL for cluster %s: %s", name, cs.DiscoveredPrometheusURL)
		}
	}
	if prometheusURL != "" {
		auth = prometheusAuthForConfiguredURL(configuredPrometheusURL, auth)
		cs.prometheusAuth = auth
		var rt http.RoundTripper
		rt = http.DefaultTransport
		var err error
		directForBasicAuth := auth.Username != "" && isClusterLocalURL(prometheusURL)
		if k8sConfig.Dial != nil || directForBasicAuth {
			transport := http.DefaultTransport.(*http.Transport).Clone()
			transport.Proxy = nil
			if k8sConfig.Dial != nil {
				transport.DialContext = k8sConfig.Dial
			}
			rt = transport
			klog.Infof("Using direct Prometheus connection for cluster %s", name)
		} else if isClusterLocalURL(prometheusURL) {
			proxyTransport, err := createK8sProxyTransport(k8sConfig, prometheusURL)
			if err != nil {
				klog.Warningf("Failed to create k8s proxy transport for cluster %s: %v, using direct connection", name, err)
			} else {
				rt = proxyTransport
				klog.Infof("Using k8s API proxy for Prometheus in cluster %s", name)
			}
		}
		cs.PromClient, err = prometheus.NewClientWithRoundTripper(prometheusURL, withPrometheusAuth(rt, auth, prometheusURL))
		if err != nil {
			klog.Warningf("Failed to create Prometheus client for cluster %s, some features may not work as expected, err: %v", name, err)
		}
	}
	v, err := getServerVersionWithTimeout(ctx, cs.K8sClient.ClientSet, serverVersionTimeout)
	if err != nil {
		klog.Warningf("Failed to get server version for cluster %s: %v", name, err)
	} else {
		cs.Version = v.String()
	}
	klog.Infof("Loaded K8s client for cluster: %s, version: %s", name, cs.Version)
	return cs, nil
}

func isClusterLocalURL(urlStr string) bool {
	return strings.Contains(urlStr, ".svc.cluster.local") || strings.Contains(urlStr, ".svc:")
}

func createK8sProxyTransport(k8sConfig *rest.Config, prometheusURL string) (*k8sProxyTransport, error) {
	transport, err := rest.TransportFor(k8sConfig)
	if err != nil {
		return nil, err
	}
	return createK8sProxyTransportWithRoundTripper(k8sConfig.Host, prometheusURL, transport)
}

func createK8sProxyTransportWithRoundTripper(apiServerURL, prometheusURL string, rt http.RoundTripper) (*k8sProxyTransport, error) {
	parsedURL, err := url.Parse(prometheusURL)
	if err != nil {
		return nil, err
	}

	parts := strings.Split(parsedURL.Host, ".")
	if len(parts) < 2 {
		return nil, fmt.Errorf("invalid cluster local URL format")
	}
	svcName := parts[0]
	namespace := parts[1]

	transportWrapper := &k8sProxyTransport{
		transport:    rt,
		apiServerURL: apiServerURL,
		namespace:    namespace,
		svcName:      svcName,
		scheme:       parsedURL.Scheme,
	}
	transportWrapper.port = parsedURL.Port()
	if transportWrapper.port == "" {
		if parsedURL.Scheme == "https" {
			transportWrapper.port = "443"
		} else {
			transportWrapper.port = "80"
		}
	}

	return transportWrapper, nil
}

type k8sProxyTransport struct {
	transport    http.RoundTripper
	apiServerURL string
	namespace    string
	svcName      string
	scheme       string
	port         string
}

func (t *k8sProxyTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	proxyURL, err := url.Parse(t.apiServerURL)
	if err != nil {
		return nil, err
	}
	req.URL.Scheme = proxyURL.Scheme
	req.URL.Host = proxyURL.Host

	servicePath := fmt.Sprintf("/api/v1/namespaces/%s/services/%s:%s:%s/proxy", t.namespace, t.scheme, t.svcName, t.port)
	req.URL.Path = servicePath + req.URL.Path

	return t.transport.RoundTrip(req)
}

func applyImpersonationConfig(cs *ClientSet, cluster *model.Cluster) {
	if cs == nil || cluster == nil {
		return
	}
	cs.Impersonate = cluster.Impersonate
	cs.ImpersonateUsernamePrefix = cluster.ImpersonateUsernamePrefix
	cs.ImpersonateGroupsPrefix = cluster.ImpersonateGroupsPrefix
	if cluster.Impersonate {
		cs.impersonatedClients = expirable.NewLRU[string, impersonatedClientEntry](impersonatedClientCacheSize, nil, impersonatedClientCacheTTL)
	}
}

func (cs *ClientSet) buildImpersonationConfig(user model.User) (rest.ImpersonationConfig, string, error) {
	if user.Provider == model.AnonymousUser.Provider && user.Username == model.AnonymousUser.Username {
		return rest.ImpersonationConfig{
			UserName: "system:anonymous",
			Groups:   []string{"system:unauthenticated"},
		}, "anonymous", nil
	}

	rawUsername := strings.TrimSpace(user.Username)
	if rawUsername == "" {
		return rest.ImpersonationConfig{}, "", errors.New("impersonation requires a non-empty username")
	}
	impersonatedUsername := cs.ImpersonateUsernamePrefix + rawUsername
	for _, name := range []string{rawUsername, impersonatedUsername} {
		if err := model.ValidateImpersonationIdentity(name); err != nil {
			return rest.ImpersonationConfig{}, "", err
		}
	}

	seenGroups := make(map[string]struct{}, len(user.OIDCGroups)+1)
	groups := make([]string, 0, len(user.OIDCGroups)+1)
	seenGroups[kiteAuthenticatedGroup] = struct{}{}
	groups = append(groups, kiteAuthenticatedGroup)
	for _, rawGroup := range user.OIDCGroups {
		trimmed := strings.TrimSpace(rawGroup)
		if trimmed == "" {
			continue
		}
		prefixed := cs.ImpersonateGroupsPrefix + trimmed
		if model.ValidateImpersonationIdentity(trimmed) != nil || model.ValidateImpersonationIdentity(prefixed) != nil {
			klog.Warningf("Skipping disallowed impersonation group %q for user %q on cluster %q", prefixed, user.Key(), cs.Name)
			continue
		}
		if _, exists := seenGroups[prefixed]; exists {
			continue
		}
		seenGroups[prefixed] = struct{}{}
		groups = append(groups, prefixed)
	}
	sort.Strings(groups)

	cacheKey := impersonatedUsername + "\x00" + strings.Join(groups, "\x00")
	return rest.ImpersonationConfig{
		UserName: impersonatedUsername,
		Groups:   groups,
	}, cacheKey, nil
}

func (cs *ClientSet) ForUser(user model.User) (*ClientSet, error) {
	if cs == nil || !cs.Impersonate {
		return cs, nil
	}
	promURL := cs.prometheusURL
	if promURL == "" {
		promURL = cs.DiscoveredPrometheusURL
	}
	if cs.prometheusAuth.Username != "" && isClusterLocalURL(promURL) {
		return nil, errors.New("prometheus basic auth for cluster-local URLs is not supported with Kubernetes impersonation")
	}
	if cs.K8sClient == nil {
		return nil, errors.New("kubernetes client is not initialized")
	}
	impCfg, cacheKey, err := cs.buildImpersonationConfig(user)
	if err != nil {
		return nil, err
	}

	var entry impersonatedClientEntry
	var found bool
	if cs.impersonatedClients != nil {
		entry, found = cs.impersonatedClients.Get(cacheKey)
	}
	if !found {
		k8sClient, err := cs.K8sClient.ForImpersonation(impCfg.UserName, impCfg.Groups)
		if err != nil {
			return nil, err
		}
		promClient := cs.PromClient
		if promURL != "" && isClusterLocalURL(promURL) {
			proxyTransport, err := createK8sProxyTransportWithRoundTripper(k8sClient.Configuration.Host, promURL, k8sClient.HTTPTransport())
			if err != nil {
				return nil, err
			}
			promClient, err = prometheus.NewClientWithRoundTripper(promURL, proxyTransport)
			if err != nil {
				return nil, err
			}
		}
		entry = impersonatedClientEntry{
			k8sClient:  k8sClient,
			promClient: promClient,
		}
		if cs.impersonatedClients != nil {
			cs.impersonatedClients.Add(cacheKey, entry)
		}
	}

	cloned := *cs
	cloned.K8sClient = entry.k8sClient
	cloned.PromClient = entry.promClient
	return &cloned, nil
}

func buildClientSet(ctx context.Context, cluster *model.Cluster) (*ClientSet, error) {
	auth := prometheusAuthFromCluster(cluster)
	if !cluster.Impersonate {
		var cs *ClientSet
		var err error
		if cluster.InCluster {
			cs, err = createClientSetInCluster(ctx, cluster.Name, cluster.PrometheusURL, auth)
		} else {
			cs, err = createClientSetFromConfig(ctx, cluster.Name, string(cluster.Config), cluster.PrometheusURL, auth)
		}
		if err != nil {
			return nil, err
		}
		applyImpersonationConfig(cs, cluster)
		return cs, nil
	}

	var restConfig *rest.Config
	var err error
	if cluster.InCluster {
		restConfig, err = rest.InClusterConfig()
	} else {
		restConfig, err = clientcmd.RESTConfigFromKubeConfig([]byte(cluster.Config))
		if err != nil {
			klog.Warningf("Failed to create REST config for cluster %s: %v", cluster.Name, err)
		}
	}
	if err != nil {
		return nil, err
	}
	cs, err := newClientSetWithOptions(ctx, cluster.Name, restConfig, cluster.PrometheusURL, auth, cluster.InCluster, kube.ClientOptions{DisableCache: true})
	if err != nil {
		return nil, err
	}
	applyImpersonationConfig(cs, cluster)
	return cs, nil
}

func (cm *ClusterManager) buildClientSet(ctx context.Context, cluster *model.Cluster) (*ClientSet, error) {
	if !cluster.ClusterAgent {
		return buildClientSet(ctx, cluster)
	}
	config, _, err := cm.clusterAgentManager.RESTConfig(cluster.ID)
	if err != nil {
		return nil, err
	}
	clientSet, err := newClientSetWithOptions(ctx, cluster.Name, config, cluster.PrometheusURL, prometheusAuthFromCluster(cluster), cluster.InCluster, kube.ClientOptions{DisableCache: cluster.Impersonate})
	if err != nil {
		return nil, err
	}
	applyImpersonationConfig(clientSet, cluster)
	return clientSet, nil
}
