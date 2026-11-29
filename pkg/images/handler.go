package images

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/utils"
	"k8s.io/klog/v2"
)

const (
	registryRequestTimeout   = 10 * time.Second
	maxRegistryResponseBytes = 2 << 20 // 2 MiB
	maxRegistryRedirects     = 5
)

var (
	errInvalidImageReference  = errors.New("invalid image reference")
	errBlockedRegistryAddress = errors.New("registry address is not allowed")

	extraBlockedPrefixes = []netip.Prefix{
		netip.MustParsePrefix("0.0.0.0/8"),
		netip.MustParsePrefix("100.64.0.0/10"),
		netip.MustParsePrefix("192.0.0.0/24"),
		netip.MustParsePrefix("192.0.2.0/24"),
		netip.MustParsePrefix("198.51.100.0/24"),
		netip.MustParsePrefix("203.0.113.0/24"),
		netip.MustParsePrefix("240.0.0.0/4"),
		netip.MustParsePrefix("100::/64"),
		netip.MustParsePrefix("2001:db8::/32"),
	}
)

type ImageTagInfo struct {
	Name      string     `json:"name"`
	Timestamp *time.Time `json:"timestamp,omitempty"`
}

type registry interface {
	GetTags(ctx context.Context) ([]ImageTagInfo, error)
}

type dockerRegistry struct {
	repo string
}

func (d dockerRegistry) GetTags(ctx context.Context) ([]ImageTagInfo, error) {
	if err := validateRepoPath(d.repo); err != nil {
		return nil, err
	}
	targetURL := fmt.Sprintf("https://hub.docker.com/v2/repositories/%s/tags?page_size=10&ordering=last_updated", d.repo)
	klog.V(1).Infof("fetching tags from Docker Hub: %s", targetURL)
	resp, err := doRegistryRequest(ctx, targetURL)
	if err != nil {
		if errors.Is(err, errBlockedRegistryAddress) {
			return nil, err
		}
		klog.Errorf("failed to get tags from Docker Hub: %v", err)
		return nil, nil
	}
	defer func() {
		_ = resp.Body.Close()
	}()
	if resp.StatusCode != http.StatusOK {
		klog.Errorf("docker hub api error: %s, status: %s", d.repo, resp.Status)
		return nil, nil
	}
	var data struct {
		Results []struct {
			Name        string    `json:"name"`
			LastUpdated time.Time `json:"last_updated"`
		}
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxRegistryResponseBytes)).Decode(&data); err != nil {
		return nil, err
	}
	tags := make([]ImageTagInfo, 0, len(data.Results))
	for _, t := range data.Results {
		tags = append(tags, ImageTagInfo{Name: t.Name, Timestamp: &t.LastUpdated})
	}
	return tags, nil
}

type containerRegistryV2 struct {
	baseURL string
	repo    string
}

func (d containerRegistryV2) GetTags(ctx context.Context) ([]ImageTagInfo, error) {
	if err := validateRegistryHost(d.baseURL); err != nil {
		return nil, err
	}
	if err := validateRepoPath(d.repo); err != nil {
		return nil, err
	}
	targetURL := fmt.Sprintf("https://%s/v2/%s/tags/list", d.baseURL, d.repo)
	resp, err := doRegistryRequest(ctx, targetURL)
	if err != nil {
		if errors.Is(err, errBlockedRegistryAddress) {
			return nil, err
		}
		klog.Errorf("failed to get tags from registry %s: %v", d.baseURL, err)
		return nil, nil
	}
	defer func() {
		_ = resp.Body.Close()
	}()
	if resp.StatusCode != http.StatusOK {
		klog.Errorf("registry v2 api error: %s, status: %s", d.baseURL, resp.Status)
		return nil, nil
	}
	var data struct {
		Tags []string `json:"tags"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxRegistryResponseBytes)).Decode(&data); err != nil {
		return nil, err
	}
	tags := make([]ImageTagInfo, 0, len(data.Tags))
	for _, t := range data.Tags {
		if strings.HasPrefix(t, "sha256") {
			// Skip digest tags
			continue
		}
		tags = append(tags, ImageTagInfo{Name: t})
	}
	return tags, nil
}

func doRegistryRequest(ctx context.Context, targetURL string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	client := newRegistryHTTPClient(common.GetAllowedImageRegistries())
	return client.Do(req)
}

type registryRoundTripper struct {
	directTransport *http.Transport
	proxyTransport  *http.Transport
	allowlist       []string
}

func (rt *registryRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	proxyURL, err := http.ProxyFromEnvironment(req)
	if err != nil {
		return nil, err
	}
	if err := validateRegistryRequestURL(req.Context(), req.URL, rt.allowlist, proxyURL != nil); err != nil {
		return nil, err
	}
	if proxyURL != nil {
		return rt.proxyTransport.RoundTrip(req)
	}
	return rt.directTransport.RoundTrip(req)
}

func newRegistryHTTPClient(allowlist []string) *http.Client {
	transport := http.DefaultTransport
	if base, ok := http.DefaultTransport.(*http.Transport); ok {
		directTransport := base.Clone()
		directTransport.Proxy = nil
		directTransport.DialContext = safeRegistryDialContext(allowlist)

		proxyTransport := base.Clone()

		transport = &registryRoundTripper{
			directTransport: directTransport,
			proxyTransport:  proxyTransport,
			allowlist:       allowlist,
		}
	}
	return &http.Client{
		Timeout:   registryRequestTimeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= maxRegistryRedirects {
				return errors.New("stopped after too many redirects")
			}
			proxyURL, err := http.ProxyFromEnvironment(req)
			if err != nil {
				return err
			}
			return validateRegistryRequestURL(req.Context(), req.URL, allowlist, proxyURL != nil)
		},
	}
}

func validateRegistryRequestURL(ctx context.Context, target *url.URL, allowlist []string, viaProxy bool) error {
	if target == nil || !strings.EqualFold(target.Scheme, "https") || target.User != nil {
		return errBlockedRegistryAddress
	}
	if err := validateRegistryHost(target.Host); err != nil {
		return errBlockedRegistryAddress
	}
	if isAllowedRegistryTarget(target.Host, allowlist) {
		return nil
	}

	host := target.Hostname()
	if parsed, err := netip.ParseAddr(host); err == nil {
		if isBlockedIP(parsed) {
			return errBlockedRegistryAddress
		}
		return nil
	}

	// When dialing directly, safeRegistryDialContext performs DNS resolution,
	// IP validation, and IP pinning atomically. When routing through an HTTP
	// proxy, validate any locally resolvable IPs of the target host here so
	// proxy-connected requests cannot reach internal addresses.
	if viaProxy {
		resolved, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err == nil {
			for _, ipAddr := range resolved {
				if parsed, ok := netip.AddrFromSlice(ipAddr.IP); ok && isBlockedIP(parsed) {
					return errBlockedRegistryAddress
				}
			}
		}
	}
	return nil
}

func isAllowedRegistryTarget(hostPort string, allowlist []string) bool {
	if common.IsAllowedImageRegistry(hostPort, allowlist) {
		return true
	}
	host := hostPort
	if h, _, err := net.SplitHostPort(hostPort); err == nil {
		host = h
	}
	if strings.EqualFold(host, "hub.docker.com") && common.IsAllowedImageRegistry("docker.io", allowlist) {
		return true
	}
	return false
}

func safeRegistryDialContext(allowlist []string) func(ctx context.Context, network, addr string) (net.Conn, error) {
	dialer := &net.Dialer{
		Timeout:   5 * time.Second,
		KeepAlive: 30 * time.Second,
	}
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}

		var ips []netip.Addr
		if parsed, err := netip.ParseAddr(host); err == nil {
			ips = []netip.Addr{parsed}
		} else {
			resolved, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			for _, ipAddr := range resolved {
				if parsed, ok := netip.AddrFromSlice(ipAddr.IP); ok {
					ips = append(ips, parsed)
				}
			}
		}
		if len(ips) == 0 {
			return nil, fmt.Errorf("no IP addresses resolved for %s", host)
		}

		if !isAllowedRegistryTarget(addr, allowlist) {
			for _, ip := range ips {
				if isBlockedIP(ip) {
					return nil, errBlockedRegistryAddress
				}
			}
		}

		var lastErr error
		for _, ip := range ips {
			conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), port))
			if err == nil {
				return conn, nil
			}
			lastErr = err
		}
		return nil, lastErr
	}
}

func isBlockedIP(addr netip.Addr) bool {
	if allowPrivateRegistries {
		return false
	}
	addr = addr.Unmap()
	if !addr.IsValid() || !addr.IsGlobalUnicast() || addr.IsPrivate() ||
		addr.IsLoopback() || addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() || addr.IsUnspecified() {
		return true
	}
	for _, prefix := range extraBlockedPrefixes {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

func validateRegistryHost(baseURL string) error {
	if baseURL == "" || strings.Contains(baseURL, "*") {
		return errInvalidImageReference
	}
	if _, err := common.NormalizeAllowedImageRegistry(baseURL); err != nil {
		return errInvalidImageReference
	}
	return nil
}

func validateRepoPath(repo string) error {
	if repo == "" || strings.HasPrefix(repo, "/") || strings.HasSuffix(repo, "/") {
		return errInvalidImageReference
	}
	for _, seg := range strings.Split(repo, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return errInvalidImageReference
		}
		for i := 0; i < len(seg); i++ {
			c := seg[i]
			if (c < 'a' || c > 'z') && (c < 'A' || c > 'Z') && (c < '0' || c > '9') && c != '.' && c != '_' && c != '-' {
				return errInvalidImageReference
			}
		}
	}
	return nil
}

func getRegistry(image string) registry {
	r, repo := utils.GetImageRegistryAndRepo(image)
	if r == "" || r == "docker.io" {
		return dockerRegistry{repo}
	}
	return containerRegistryV2{baseURL: r, repo: repo}
}

func GetImageTags(c *gin.Context) {
	image := c.Query("image")
	if image == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "image param required"})
		return
	}
	reg := getRegistry(image)
	tags, err := reg.GetTags(c.Request.Context())
	if err != nil {
		if errors.Is(err, errInvalidImageReference) {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if errors.Is(err, errBlockedRegistryAddress) {
			c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, tags)
}
