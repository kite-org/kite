package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/cluster"
	"github.com/zxh326/kite/pkg/kube"
	"github.com/zxh326/kite/pkg/model"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/rest"
)

type staticClusterProvider struct {
	cs *cluster.ClientSet
}

func (p *staticClusterProvider) GetClientSet(string) (*cluster.ClientSet, error) {
	return p.cs, nil
}

func TestClusterMiddlewareImpersonation(t *testing.T) {
	gin.SetMode(gin.TestMode)

	var mu sync.Mutex
	var gotUser string
	var gotGroups []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		gotUser = r.Header.Get("Impersonate-User")
		gotGroups = append([]string(nil), r.Header.Values("Impersonate-Group")...)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"kind":"PodList","apiVersion":"v1","items":[]}`))
	}))
	defer server.Close()

	baseK8s, err := kube.NewClientWithOptions(&rest.Config{Host: server.URL}, kube.ClientOptions{DisableCache: true})
	if err != nil {
		t.Fatalf("NewClientWithOptions() error = %v", err)
	}
	baseCS := &cluster.ClientSet{
		Name:        "prod",
		Impersonate: true,
		K8sClient:   baseK8s,
	}

	t.Run("injects impersonated client for authenticated user", func(t *testing.T) {
		var injected *cluster.ClientSet
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set("user", model.User{Username: "alice", OIDCGroups: model.SliceString{"dev"}})
			c.Next()
		})
		r.Use(ClusterMiddleware(&staticClusterProvider{cs: baseCS}))
		r.GET("/api/v1/pods", func(c *gin.Context) {
			injected = c.MustGet("cluster").(*cluster.ClientSet)
			c.Status(http.StatusOK)
		})

		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/pods", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		if injected == nil || injected == baseCS {
			t.Fatal("expected middleware to inject a per-user impersonated ClientSet")
		}
		if _, err := injected.K8sClient.ClientSet.CoreV1().Pods("default").List(context.Background(), metav1.ListOptions{}); err != nil {
			t.Fatalf("Pods.List() error = %v", err)
		}

		mu.Lock()
		defer mu.Unlock()
		if gotUser != "alice" {
			t.Fatalf("Impersonate-User = %q, want %q", gotUser, "alice")
		}
		if len(gotGroups) != 2 {
			t.Fatalf("Impersonate-Group = %v, want 2 groups", gotGroups)
		}
	})

	t.Run("rejects request without authenticated user", func(t *testing.T) {
		r := gin.New()
		r.Use(ClusterMiddleware(&staticClusterProvider{cs: baseCS}))
		r.GET("/api/v1/pods", func(c *gin.Context) {
			c.Status(http.StatusOK)
		})

		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/pods", nil))
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})

	t.Run("rejects reserved Kubernetes identity", func(t *testing.T) {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set("user", model.User{Username: "system:admin"})
			c.Next()
		})
		r.Use(ClusterMiddleware(&staticClusterProvider{cs: baseCS}))
		r.GET("/api/v1/pods", func(c *gin.Context) {
			c.Status(http.StatusOK)
		})

		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/pods", nil))
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusForbidden)
		}
	})
}
