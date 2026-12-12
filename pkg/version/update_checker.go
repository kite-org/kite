package version

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	semver "github.com/blang/semver/v4"
	"k8s.io/klog/v2"
)

const (
	githubLatestReleaseAPI = "https://api.github.com/repos/kite-org/kite/releases/latest"
	versionCheckTimeout    = 3 * time.Second
	versionCacheTTL        = time.Hour
	versionErrorRetryTTL   = 10 * time.Minute
)

var (
	updateInfoMu       sync.Mutex
	cachedUpdateResult = updateCheckResult{}
	nextUpdateFetch    time.Time
)

type githubRelease struct {
	TagName string `json:"tag_name"`
	HTMLURL string `json:"html_url"`
}

type updateCheckResult struct {
	hasNew     bool
	releaseURL string
}

func checkForUpdate(ctx context.Context, currentVersion string) updateCheckResult {
	result := updateCheckResult{}

	sanitized := strings.TrimSpace(currentVersion)
	if sanitized == "" || strings.EqualFold(sanitized, "dev") {
		return result
	}

	updateInfoMu.Lock()
	if time.Now().Before(nextUpdateFetch) {
		cached := cachedUpdateResult
		updateInfoMu.Unlock()
		return cached
	}
	updateInfoMu.Unlock()

	requestCtx, cancel := context.WithTimeout(ctx, versionCheckTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(requestCtx, http.MethodGet, githubLatestReleaseAPI, nil)
	if err != nil {
		klog.Warningf("version check request creation failed: %v", err)
		return backoffUpdateCheck()
	}

	req.Header.Set("User-Agent", "kite-version-checker/"+currentVersion)
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			updateInfoMu.Lock()
			cached := cachedUpdateResult
			updateInfoMu.Unlock()
			return cached
		}
		klog.Warningf("version check request failed: %v", err)
		return backoffUpdateCheck()
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		klog.Warningf("version check unexpected status: %s", resp.Status)
		return backoffUpdateCheck()
	}

	var release githubRelease
	if err := json.NewDecoder(resp.Body).Decode(&release); err != nil {
		klog.Warningf("version check decode failed: %v", err)
		return backoffUpdateCheck()
	}

	latestVersion, err := parseSemver(release.TagName)
	if err != nil {
		klog.Warningf("latest version parse failed: %v", err)
		return backoffUpdateCheck()
	}

	currentSemver, err := parseSemver(sanitized)
	if err != nil {
		klog.Warningf("current version parse failed: %v", err)
		return backoffUpdateCheck()
	}

	if latestVersion.GT(currentSemver) {
		result.hasNew = true
		result.releaseURL = release.HTMLURL
	}

	cacheUpdateResult(result)
	return result
}

func cacheUpdateResult(result updateCheckResult) {
	updateInfoMu.Lock()
	cachedUpdateResult = result
	nextUpdateFetch = time.Now().Add(versionCacheTTL)
	updateInfoMu.Unlock()
}

func backoffUpdateCheck() updateCheckResult {
	updateInfoMu.Lock()
	nextUpdateFetch = time.Now().Add(versionErrorRetryTTL)
	cached := cachedUpdateResult
	updateInfoMu.Unlock()
	return cached
}

func parseSemver(version string) (semver.Version, error) {
	trimmed := strings.TrimSpace(version)
	trimmed = strings.TrimPrefix(trimmed, "v")
	if trimmed == "" {
		return semver.Version{}, errors.New("empty version")
	}

	parsed, err := semver.Parse(trimmed)
	if err != nil {
		return semver.Version{}, fmt.Errorf("invalid semver %q: %w", version, err)
	}
	return parsed, nil
}
