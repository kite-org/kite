package helmutil

import (
	"bytes"
	"fmt"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/zxh326/kite/pkg/model"
	chart "helm.sh/helm/v4/pkg/chart/v2"
	"helm.sh/helm/v4/pkg/chart/v2/loader"
	"helm.sh/helm/v4/pkg/getter"
	"helm.sh/helm/v4/pkg/registry"
	repo "helm.sh/helm/v4/pkg/repo/v1"
	"oras.land/oras-go/v2/registry/remote/auth"
	"sigs.k8s.io/yaml"
)

const archiveCacheTTL = 10 * time.Minute

var (
	archiveCacheMu sync.Mutex
	archiveCache   = map[RepositoryCacheKey]cachedArchive{}
)

type RepositoryCacheKey struct {
	URL       string
	PlainHTTP bool
}

type cachedArchive struct {
	data      []byte
	expiresAt time.Time
}

func LoadRepositoryArchive(repository model.HelmRepository, entry *repo.ChartVersion) (*chart.Chart, error) {
	if len(entry.URLs) == 0 {
		return nil, nil
	}
	chartURL, err := repo.ResolveReferenceURL(repository.URL, entry.URLs[0])
	if err != nil {
		return nil, err
	}
	return LoadArchive(chartURL, &repository)
}

func LoadArchive(chartURL string, repository *model.HelmRepository) (*chart.Chart, error) {
	chartURL = strings.TrimSpace(chartURL)
	parsedURL, err := url.Parse(chartURL)
	if err != nil || parsedURL.Scheme == "" {
		return nil, fmt.Errorf("chartUrl must be an absolute URL")
	}
	if parsedURL.Scheme != "http" && parsedURL.Scheme != "https" && parsedURL.Scheme != registry.OCIScheme {
		return nil, fmt.Errorf("unsupported chartUrl scheme")
	}

	var registryClient *registry.Client
	if parsedURL.Scheme == registry.OCIScheme && !OCIRefHasTagOrDigest(parsedURL) {
		// Cache the resolved version instead of a mutable tag-less reference.
		registryClient, err = newRegistryClient(repository, chartURL)
		if err != nil {
			return nil, err
		}
		tags, err := registryClient.Tags(ociReference(chartURL))
		if err != nil {
			return nil, err
		}
		tag, err := registry.GetTagMatchingVersionOrConstraint(tags, "")
		if err != nil {
			return nil, err
		}
		chartURL = chartURL + ":" + tag
	}

	cacheKey := archiveCacheKey(chartURL, repository)
	now := time.Now()
	archiveCacheMu.Lock()
	cached, ok := archiveCache[cacheKey]
	if ok && now.Before(cached.expiresAt) {
		data := append([]byte(nil), cached.data...)
		archiveCacheMu.Unlock()
		return loader.LoadArchive(bytes.NewReader(data))
	}
	archiveCacheMu.Unlock()

	client, err := getter.Getters().ByScheme(parsedURL.Scheme)
	if err != nil {
		return nil, err
	}

	options := []getter.Option{
		getter.WithAcceptHeader("application/gzip,application/octet-stream"),
	}
	useRepositoryCredentials := repositoryCredentialsApply(repository, chartURL)
	if useRepositoryCredentials {
		options = append(options, getter.WithBasicAuth(repository.Username, string(repository.Password)))
	}
	if parsedURL.Scheme == registry.OCIScheme {
		if registryClient == nil {
			registryClient, err = newRegistryClient(repository, chartURL)
			if err != nil {
				return nil, err
			}
		}
		options = append(options, getter.WithRegistryClient(registryClient))
	}

	baseURL := chartURL
	if repository != nil {
		baseURL = repository.URL
	}
	options = append(options, getter.WithURL(baseURL))

	data, err := client.Get(chartURL, options...)
	if err != nil {
		return nil, err
	}
	archiveData := data.Bytes()
	loadedChart, err := loader.LoadArchive(bytes.NewReader(archiveData))
	if err != nil {
		return nil, err
	}

	archiveCacheMu.Lock()
	archiveCache[cacheKey] = cachedArchive{
		data:      append([]byte(nil), archiveData...),
		expiresAt: time.Now().Add(archiveCacheTTL),
	}
	archiveCacheMu.Unlock()

	return loadedChart, nil
}

var (
	registryHTTPClient = &http.Client{
		Transport: registry.NewTransport(false),
		Timeout:   time.Duration(getter.DefaultHTTPTimeout) * time.Second,
	}
	anonymousAuthorizer = newAnonymousAuthorizer()
)

func newAnonymousAuthorizer() auth.Client {
	authorizer := auth.Client{
		Client: registryHTTPClient,
		Cache:  auth.NewCache(),
	}
	authorizer.SetUserAgent("kite")
	return authorizer
}

func newRegistryClient(repository *model.HelmRepository, targetURL string) (*registry.Client, error) {
	options := []registry.ClientOption{registry.ClientOptHTTPClient(registryHTTPClient)}
	if repositoryUsesPlainHTTP(repository, targetURL) {
		options = append(options, registry.ClientOptPlainHTTP())
	}
	if repositoryCredentialsApply(repository, targetURL) {
		parsedTarget, err := url.Parse(targetURL)
		if err != nil || parsedTarget.Host == "" {
			return nil, fmt.Errorf("invalid registry target URL %q", targetURL)
		}
		options = append(options, registry.ClientOptBasicAuthForHost(parsedTarget.Host, repository.Username, string(repository.Password)))
	} else {
		options = append(options, registry.ClientOptAuthorizer(anonymousAuthorizer))
	}
	return registry.NewClient(options...)
}

func repositoryUsesPlainHTTP(repository *model.HelmRepository, targetURL string) bool {
	if repository == nil || !repository.PlainHTTP || !registry.IsOCI(repository.URL) || !registry.IsOCI(targetURL) {
		return false
	}
	return sameURLHost(repository.URL, targetURL, true)
}

func repositoryCredentialsApply(repository *model.HelmRepository, targetURL string) bool {
	return repository != nil && repository.Username != "" && sameURLHost(repository.URL, targetURL, repository.PlainHTTP)
}

// OCIChartName returns the last path segment of an OCI repository URL.
func OCIChartName(repositoryURL string) (string, error) {
	parsedURL, err := url.Parse(repositoryURL)
	if err != nil {
		return "", err
	}
	name := path.Base(strings.Trim(parsedURL.Path, "/"))
	if name == "" || name == "." {
		return "", fmt.Errorf("oci repository URL must include a chart path, e.g. oci://registry.example.com/charts/app")
	}
	return name, nil
}

func OCIRefHasTagOrDigest(parsedURL *url.URL) bool {
	return strings.Contains(path.Base(parsedURL.Path), ":") || strings.Contains(parsedURL.Path, "@")
}

func ociReference(chartURL string) string {
	return strings.TrimPrefix(chartURL, registry.OCIScheme+"://")
}

func ResolveURL(baseURL, refURL string) string {
	if refURL == "" {
		return ""
	}
	resolved, err := repo.ResolveReferenceURL(baseURL, refURL)
	if err != nil {
		return refURL
	}
	return resolved
}

func effectiveURLPort(u *url.URL, ociPlainHTTP bool) string {
	if port := u.Port(); port != "" {
		return port
	}
	switch strings.ToLower(u.Scheme) {
	case "http":
		return "80"
	case "https":
		return "443"
	case registry.OCIScheme:
		if ociPlainHTTP {
			return "80"
		}
		return "443"
	default:
		return ""
	}
}

func sameURLHost(baseURL, targetURL string, ociPlainHTTP bool) bool {
	base, err := url.Parse(baseURL)
	if err != nil {
		return false
	}
	target, err := url.Parse(targetURL)
	if err != nil {
		return false
	}
	return base.Hostname() != "" &&
		strings.EqualFold(base.Scheme, target.Scheme) &&
		strings.EqualFold(base.Hostname(), target.Hostname()) &&
		effectiveURLPort(base, ociPlainHTTP) == effectiveURLPort(target, ociPlainHTTP)
}

func archiveCacheKey(chartURL string, repository *model.HelmRepository) RepositoryCacheKey {
	return RepositoryCacheKey{URL: chartURL, PlainHTTP: repositoryUsesPlainHTTP(repository, chartURL)}
}

// MatchesRepositoryCacheKey matches paths and OCI tag references under a repository URL.
func MatchesRepositoryCacheKey(repositoryKey, key RepositoryCacheKey) bool {
	if repositoryKey.PlainHTTP != key.PlainHTTP {
		return false
	}
	if key.URL == repositoryKey.URL {
		return true
	}
	trimmed := strings.TrimRight(repositoryKey.URL, "/")
	if strings.HasPrefix(key.URL, trimmed+"/") {
		return true
	}
	return registry.IsOCI(repositoryKey.URL) && strings.HasPrefix(key.URL, trimmed+":")
}

func ClearRepositoryArchiveCache(repository model.HelmRepository) {
	repositoryKey := archiveCacheKey(repository.URL, &repository)
	archiveCacheMu.Lock()
	for key := range archiveCache {
		if MatchesRepositoryCacheKey(repositoryKey, key) {
			delete(archiveCache, key)
		}
	}
	archiveCacheMu.Unlock()
}

// ChartValues returns the raw values.yaml from a chart archive (preserving comments)
// or falls back to marshaling loadedChart.Values when raw files are absent.
func ChartValues(loadedChart *chart.Chart) (string, error) {
	if loadedChart == nil {
		return "", nil
	}
	for _, file := range loadedChart.Raw {
		if file == nil {
			continue
		}
		name := strings.ToLower(file.Name)
		if name == "values.yaml" || name == "values.yml" {
			return string(file.Data), nil
		}
	}
	if len(loadedChart.Values) == 0 {
		return "", nil
	}
	values, err := yaml.Marshal(loadedChart.Values)
	if err != nil {
		return "", err
	}
	return string(values), nil
}
