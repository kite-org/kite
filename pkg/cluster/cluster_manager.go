package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	expirable "github.com/hashicorp/golang-lru/v2/expirable"
	"github.com/zxh326/kite/pkg/clusteragent"
	"github.com/zxh326/kite/pkg/kube"
	"github.com/zxh326/kite/pkg/model"
	"github.com/zxh326/kite/pkg/prometheus"
	"gorm.io/gorm"
	"k8s.io/apimachinery/pkg/version"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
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
	config                  string
	prometheusURL           string
	prometheusAuth          PrometheusAuth
	clusterAgentGeneration  uint64
	impersonatedClients     *expirable.LRU[string, impersonatedClientEntry]
}

type ClusterManager struct {
	mu                  sync.RWMutex
	syncMu              sync.Mutex
	clusters            map[string]*ClientSet
	errors              map[string]string
	defaultContext      string
	clusterAgentManager *clusteragent.Manager
}

const (
	clusterStartupSyncTimeout = 10 * time.Second
	serverVersionTimeout      = 5 * time.Second
)

func getServerVersionWithTimeout(clientSet kubernetes.Interface, timeout time.Duration) (*version.Info, error) {
	discoveryClient := clientSet.Discovery()
	if restClient := discoveryClient.RESTClient(); restClient != nil {
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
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

func createClientSetInCluster(name, prometheusURL string, auth PrometheusAuth) (*ClientSet, error) {
	config, err := rest.InClusterConfig()
	if err != nil {
		return nil, err
	}

	return newClientSet(name, config, prometheusURL, auth)
}

func createClientSetFromConfig(name, content, prometheusURL string, auth PrometheusAuth) (*ClientSet, error) {
	restConfig, err := clientcmd.RESTConfigFromKubeConfig([]byte(content))
	if err != nil {
		klog.Warningf("Failed to create REST config for cluster %s: %v", name, err)
		return nil, err
	}
	cs, err := newClientSet(name, restConfig, prometheusURL, auth)
	if err != nil {
		return nil, err
	}
	cs.config = content

	return cs, nil
}

func newClientSet(name string, k8sConfig *rest.Config, prometheusURL string, auth PrometheusAuth) (*ClientSet, error) {
	return newClientSetWithOptions(name, k8sConfig, prometheusURL, auth, kube.ClientOptions{})
}

func newClientSetWithOptions(name string, k8sConfig *rest.Config, prometheusURL string, auth PrometheusAuth, opts kube.ClientOptions) (*ClientSet, error) {
	cs := &ClientSet{
		Name:           name,
		prometheusURL:  prometheusURL,
		prometheusAuth: auth,
	}
	var err error
	cs.K8sClient, err = kube.NewClientWithOptions(k8sConfig, opts)
	if err != nil {
		klog.Warningf("Failed to create k8s client for cluster %s: %v", name, err)
		return nil, err
	}
	if prometheusURL == "" {
		prometheusURL = discoveryPrometheusURL(cs.K8sClient)
		if prometheusURL != "" {
			cs.DiscoveredPrometheusURL = prometheusURL
			klog.Infof("Discovered Prometheus URL for cluster %s: %s", name, cs.DiscoveredPrometheusURL)
		}
	}
	if prometheusURL != "" {
		var rt = http.DefaultTransport
		var err error
		if isClusterLocalURL(prometheusURL) {
			proxyTransport, err := createK8sProxyTransport(k8sConfig, prometheusURL)
			if err != nil {
				klog.Warningf("Failed to create k8s proxy transport for cluster %s: %v, using direct connection", name, err)
			} else {
				rt = proxyTransport
				klog.Infof("Using k8s API proxy for Prometheus in cluster %s", name)
			}
		} else if k8sConfig.Dial != nil {
			transport := http.DefaultTransport.(*http.Transport).Clone()
			transport.Proxy = nil
			transport.DialContext = k8sConfig.Dial
			rt = transport
			klog.Infof("Using cluster agent TCP proxy for Prometheus in cluster %s", name)
		}
		cs.PromClient, err = prometheus.NewClientWithRoundTripper(prometheusURL, withPrometheusAuth(rt, auth))
		if err != nil {
			klog.Warningf("Failed to create Prometheus client for cluster %s, some features may not work as expected, err: %v", name, err)
		}
	}
	v, err := getServerVersionWithTimeout(cs.K8sClient.ClientSet, serverVersionTimeout)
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

func (cm *ClusterManager) GetClientSet(clusterName string) (*ClientSet, error) {
	cm.mu.RLock()
	defer cm.mu.RUnlock()

	if len(cm.clusters) == 0 {
		return nil, fmt.Errorf("no clusters available")
	}
	if clusterName == "" {
		clusterName = cm.defaultContext
		if clusterName == "" {
			// If no default context is set, pick the lexicographically smallest cluster name.
			for name := range cm.clusters {
				if clusterName == "" || name < clusterName {
					clusterName = name
				}
			}
		}
	}
	if cluster, ok := cm.clusters[clusterName]; ok {
		return cluster, nil
	}
	return nil, fmt.Errorf("cluster not found: %s", clusterName)
}

func ImportClustersFromKubeconfig(kubeconfig *clientcmdapi.Config, setDefault bool) int64 {
	if len(kubeconfig.Contexts) == 0 {
		return 0
	}

	importedCount := 0
	for contextName, context := range kubeconfig.Contexts {
		config := clientcmdapi.NewConfig()
		config.Contexts = map[string]*clientcmdapi.Context{
			contextName: context,
		}
		config.CurrentContext = contextName
		config.Clusters = map[string]*clientcmdapi.Cluster{
			context.Cluster: kubeconfig.Clusters[context.Cluster],
		}
		config.AuthInfos = map[string]*clientcmdapi.AuthInfo{
			context.AuthInfo: kubeconfig.AuthInfos[context.AuthInfo],
		}
		configStr, err := clientcmd.Write(*config)
		if err != nil {
			continue
		}
		cluster := model.Cluster{
			Name:      contextName,
			Config:    model.SecretString(configStr),
			IsDefault: setDefault && contextName == kubeconfig.CurrentContext,
		}
		existingCluster, err := model.GetClusterByName(contextName)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				if err := model.AddCluster(&cluster); err != nil {
					continue
				}
				importedCount++
				klog.Infof("Imported cluster success: %s", contextName)
			}
			continue
		}
		if existingCluster.ClusterAgent {
			continue
		}
		if err := model.UpdateCluster(existingCluster, map[string]interface{}{
			"config": model.SecretString(configStr),
		}); err != nil {
			continue
		}
		importedCount++
		klog.Infof("Updated cluster config success: %s", contextName)
	}
	return int64(importedCount)
}

var (
	syncNow = make(chan struct{}, 1)
)

func TriggerClusterSync() {
	select {
	case syncNow <- struct{}{}:
	default:
	}
}

func syncClusters(cm *ClusterManager, readyCh chan<- struct{}) error {
	if readyCh != nil {
		defer func() {
			select {
			case readyCh <- struct{}{}:
			default:
			}
		}()
	}

	clusters, err := model.ListClusters()
	if err != nil {
		klog.Warningf("list cluster err: %v", err)
		time.Sleep(5 * time.Second)
		return err
	}
	dbClusterMap := make(map[string]interface{})
	type buildResult struct {
		cluster   *model.Cluster
		clientSet *ClientSet
		err       error
	}
	buildQueue := make([]*model.Cluster, 0)
	defaultContext := ""
	for _, cluster := range clusters {
		dbClusterMap[cluster.Name] = cluster
		if cluster.IsDefault {
			defaultContext = cluster.Name
		}
		cm.mu.RLock()
		current, currentExist := cm.clusters[cluster.Name]
		cm.mu.RUnlock()
		if cluster.ClusterAgent && !cluster.Enable {
			cm.clusterAgentManager.Disconnect(cluster.ID)
		}
		if cluster.ClusterAgent && !cm.clusterAgentManager.Connected(cluster.ID) {
			if currentExist {
				cm.mu.Lock()
				delete(cm.clusters, cluster.Name)
				cm.mu.Unlock()
				current.K8sClient.Stop(cluster.Name)
			}
			cm.mu.Lock()
			if cluster.Enable {
				cm.errors[cluster.Name] = "waiting for cluster agent connection"
			} else {
				delete(cm.errors, cluster.Name)
			}
			cm.mu.Unlock()
			continue
		}
		clusterAgentConfigChanged := cluster.ClusterAgent && currentExist && current.clusterAgentGeneration != cm.clusterAgentManager.Generation(cluster.ID)
		if clusterAgentConfigChanged {
			klog.Infof("Cluster Agent transport configuration changed for cluster %s, updating", cluster.Name)
		}
		if clusterAgentConfigChanged || shouldUpdateCluster(current, cluster) {
			if currentExist {
				cm.mu.Lock()
				delete(cm.clusters, cluster.Name)
				cm.mu.Unlock()
				current.K8sClient.Stop(cluster.Name)
			}
			if cluster.Enable {
				buildQueue = append(buildQueue, cluster)
			} else {
				cm.mu.Lock()
				delete(cm.errors, cluster.Name)
				cm.mu.Unlock()
			}
		}
	}
	results := make(chan buildResult, len(buildQueue))
	var wg sync.WaitGroup
	for _, cluster := range buildQueue {
		wg.Add(1)
		go func(cluster *model.Cluster) {
			defer wg.Done()
			clientSet, err := cm.buildClientSet(cluster)
			results <- buildResult{
				cluster:   cluster,
				clientSet: clientSet,
				err:       err,
			}
		}(cluster)
	}
	go func() {
		wg.Wait()
		close(results)
	}()
	for result := range results {
		if result.err != nil {
			klog.Errorf("Failed to build k8s client for cluster %s, in cluster: %t, err: %v", result.cluster.Name, result.cluster.InCluster, result.err)
			cm.mu.Lock()
			cm.errors[result.cluster.Name] = result.err.Error()
			cm.mu.Unlock()
			continue
		}
		cm.mu.Lock()
		delete(cm.errors, result.cluster.Name)
		cm.clusters[result.cluster.Name] = result.clientSet
		cm.mu.Unlock()
	}
	cm.mu.Lock()
	cm.defaultContext = defaultContext
	for name, clientSet := range cm.clusters {
		if _, ok := dbClusterMap[name]; !ok {
			delete(cm.clusters, name)
			clientSet.K8sClient.Stop(name)
		}
	}
	for name := range cm.errors {
		if _, ok := dbClusterMap[name]; !ok {
			delete(cm.errors, name)
		}
	}
	cm.mu.Unlock()

	return nil
}

// shouldUpdateCluster decides whether the cached ClientSet needs to be updated
// based on the desired state from the database.
func shouldUpdateCluster(cs *ClientSet, cluster *model.Cluster) bool {
	// enable/disable toggle
	if (cs == nil && cluster.Enable) || (cs != nil && !cluster.Enable) {
		klog.Infof("Cluster %s status changed, updating, enabled -> %v", cluster.Name, cluster.Enable)
		return true
	}
	if cs == nil && !cluster.Enable {
		return false
	}

	if cs == nil || cs.K8sClient == nil || cs.K8sClient.ClientSet == nil {
		return true
	}

	// kubeconfig change
	if cs.config != string(cluster.Config) {
		klog.Infof("Kubeconfig changed for cluster %s, updating", cluster.Name)
		return true
	}

	// prometheus URL or authentication change
	if cs.prometheusURL != cluster.PrometheusURL ||
		cs.prometheusAuth.Username != cluster.PrometheusUsername ||
		cs.prometheusAuth.Password != string(cluster.PrometheusPassword) {
		klog.Infof("Prometheus configuration changed for cluster %s, updating", cluster.Name)
		return true
	}

	// impersonation settings change
	if cs.Impersonate != cluster.Impersonate ||
		cs.ImpersonateUsernamePrefix != cluster.ImpersonateUsernamePrefix ||
		cs.ImpersonateGroupsPrefix != cluster.ImpersonateGroupsPrefix {
		klog.Infof("Impersonation settings changed for cluster %s, updating", cluster.Name)
		return true
	}

	// k8s version change
	// TODO: Replace direct ClientSet.Discovery() call with a small DiscoveryInterface.
	// current code depends on *kubernetes.Clientset, which is hard to mock in tests.
	version, err := getServerVersionWithTimeout(cs.K8sClient.ClientSet, serverVersionTimeout)
	if err != nil {
		klog.Warningf("Failed to get server version for cluster %s: %v", cluster.Name, err)
	} else if version.String() != cs.Version {
		klog.Infof("Server version changed for cluster %s, updating, old: %s, new: %s", cluster.Name, cs.Version, version.String())
		return true
	}

	return false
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
		promURL := cs.prometheusURL
		if promURL == "" {
			promURL = cs.DiscoveredPrometheusURL
		}
		if promURL != "" && isClusterLocalURL(promURL) {
			proxyTransport, err := createK8sProxyTransportWithRoundTripper(k8sClient.Configuration.Host, promURL, k8sClient.HTTPTransport())
			if err != nil {
				return nil, err
			}
			promClient, err = prometheus.NewClientWithRoundTripper(promURL, withPrometheusAuth(proxyTransport, cs.prometheusAuth))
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

func buildClientSet(cluster *model.Cluster) (*ClientSet, error) {
	auth := prometheusAuthFromCluster(cluster)
	if !cluster.Impersonate {
		var cs *ClientSet
		var err error
		if cluster.InCluster {
			cs, err = createClientSetInCluster(cluster.Name, cluster.PrometheusURL, auth)
		} else {
			cs, err = createClientSetFromConfig(cluster.Name, string(cluster.Config), cluster.PrometheusURL, auth)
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
	cs, err := newClientSetWithOptions(cluster.Name, restConfig, cluster.PrometheusURL, auth, kube.ClientOptions{DisableCache: true})
	if err != nil {
		return nil, err
	}
	if !cluster.InCluster {
		cs.config = string(cluster.Config)
	}
	applyImpersonationConfig(cs, cluster)
	return cs, nil
}

func (cm *ClusterManager) buildClientSet(cluster *model.Cluster) (*ClientSet, error) {
	if !cluster.ClusterAgent {
		return buildClientSet(cluster)
	}
	config, generation, err := cm.clusterAgentManager.RESTConfig(cluster.ID)
	if err != nil {
		return nil, err
	}
	clientSet, err := newClientSetWithOptions(cluster.Name, config, cluster.PrometheusURL, prometheusAuthFromCluster(cluster), kube.ClientOptions{DisableCache: cluster.Impersonate})
	if err != nil {
		return nil, err
	}
	clientSet.clusterAgentGeneration = generation
	applyImpersonationConfig(clientSet, cluster)
	return clientSet, nil
}

func (cm *ClusterManager) syncClusters() error {
	cm.syncMu.Lock()
	defer cm.syncMu.Unlock()

	return syncClusters(cm, nil)
}

func (cm *ClusterManager) syncClustersUntilReady(readyCh chan<- struct{}) error {
	cm.syncMu.Lock()
	defer cm.syncMu.Unlock()

	return syncClusters(cm, readyCh)
}

func (cm *ClusterManager) snapshotState() (map[string]*ClientSet, map[string]string, string) {
	cm.mu.RLock()
	defer cm.mu.RUnlock()

	clusters := make(map[string]*ClientSet, len(cm.clusters))
	maps.Copy(clusters, cm.clusters)

	errors := make(map[string]string, len(cm.errors))
	maps.Copy(errors, cm.errors)

	return clusters, errors, cm.defaultContext
}

func NewClusterManager() (*ClusterManager, error) {
	cm := new(ClusterManager)
	cm.clusters = make(map[string]*ClientSet)
	cm.errors = make(map[string]string)
	cm.clusterAgentManager = clusteragent.NewManager(TriggerClusterSync)

	initialReady := make(chan struct{}, 1)
	go func() {
		if err := cm.syncClustersUntilReady(initialReady); err != nil {
			klog.Warningf("Failed to sync clusters: %v", err)
		}
	}()

	go func() {
		ticker := time.NewTicker(1 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
			case <-syncNow:
			}
			if err := cm.syncClusters(); err != nil {
				klog.Warningf("Failed to sync clusters: %v", err)
			}
		}
	}()

	timer := time.NewTimer(clusterStartupSyncTimeout)
	defer timer.Stop()

	select {
	case <-initialReady:
	case <-timer.C:
		klog.Warningf("Timed out waiting for cluster readiness after %s, continuing startup", clusterStartupSyncTimeout)
	}
	return cm, nil
}
