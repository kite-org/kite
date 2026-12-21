package ai

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	anthropic "github.com/anthropics/anthropic-sdk-go"
	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/model"
	"k8s.io/klog/v2"
)

const (
	AIEffortLow    = "low"
	AIEffortMedium = "medium"
	AIEffortHigh   = "high"
)

func normalizeEffort(effort string) string {
	switch strings.ToLower(strings.TrimSpace(effort)) {
	case AIEffortLow:
		return AIEffortLow
	case AIEffortMedium:
		return AIEffortMedium
	case AIEffortHigh:
		return AIEffortHigh
	default:
		return ""
	}
}

type cachedModelsEntry struct {
	models    []string
	expiresAt time.Time
}

var (
	modelsCacheMu sync.RWMutex
	modelsCache   = map[string]cachedModelsEntry{}
)

const modelsCacheTTL = 2 * time.Minute

func HandleListModels(c *gin.Context) {
	cfg, err := LoadRuntimeConfig()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to load AI config: %v", err)})
		return
	}
	if !cfg.Enabled {
		c.JSON(http.StatusOK, gin.H{
			"enabled":      false,
			"provider":     cfg.Provider,
			"defaultModel": cfg.Model,
			"models":       []string{},
		})
		return
	}

	models := listAvailableModels(c.Request.Context(), cfg)
	c.JSON(http.StatusOK, gin.H{
		"enabled":      true,
		"provider":     cfg.Provider,
		"defaultModel": cfg.Model,
		"models":       models,
	})
}

func listAvailableModels(ctx context.Context, cfg *RuntimeConfig) []string {
	cacheKey := fmt.Sprintf("%s|%s|%s", cfg.Provider, cfg.BaseURL, cfg.Model)
	now := time.Now()

	modelsCacheMu.RLock()
	if entry, ok := modelsCache[cacheKey]; ok && now.Before(entry.expiresAt) {
		modelsCacheMu.RUnlock()
		return entry.models
	}
	modelsCacheMu.RUnlock()

	fetchCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	var fetched []string
	var err error
	switch cfg.Provider {
	case model.GeneralAIProviderAnthropic:
		fetched, err = fetchAnthropicModels(fetchCtx, cfg)
	default:
		fetched, err = fetchOpenAIModels(fetchCtx, cfg)
	}
	if err != nil {
		klog.V(2).Infof("Failed to fetch AI models from %s endpoint: %v", cfg.Provider, err)
	}

	seen := map[string]struct{}{}
	rest := make([]string, 0, len(fetched))
	for _, id := range fetched {
		id = strings.TrimSpace(id)
		if id == "" || id == cfg.Model {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		rest = append(rest, id)
	}
	sort.Strings(rest)

	result := make([]string, 0, len(rest)+1)
	if cfg.Model != "" {
		result = append(result, cfg.Model)
	}
	result = append(result, rest...)

	if err == nil {
		modelsCacheMu.Lock()
		modelsCache[cacheKey] = cachedModelsEntry{
			models:    result,
			expiresAt: now.Add(modelsCacheTTL),
		}
		modelsCacheMu.Unlock()
	}
	return result
}

func fetchOpenAIModels(ctx context.Context, cfg *RuntimeConfig) ([]string, error) {
	client, err := NewOpenAIClient(cfg)
	if err != nil {
		return nil, err
	}
	page, err := client.Models.List(ctx)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(page.Data))
	for _, item := range page.Data {
		ids = append(ids, item.ID)
	}
	return ids, nil
}

func fetchAnthropicModels(ctx context.Context, cfg *RuntimeConfig) ([]string, error) {
	client, err := NewAnthropicClient(cfg)
	if err != nil {
		return nil, err
	}
	page, err := client.Models.List(ctx, anthropic.ModelListParams{
		Limit: anthropic.Int(100),
	})
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(page.Data))
	for _, item := range page.Data {
		ids = append(ids, item.ID)
	}
	return ids, nil
}
