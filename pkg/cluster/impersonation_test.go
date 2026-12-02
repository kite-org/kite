package cluster

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
	"time"

	expirable "github.com/hashicorp/golang-lru/v2/expirable"
	"github.com/zxh326/kite/pkg/kube"
	"github.com/zxh326/kite/pkg/model"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/rest"
)

func TestClientSetForUserImpersonatesAndCaches(t *testing.T) {
	var mu sync.Mutex
	type recorded struct {
		path   string
		user   string
		groups []string
		auth   string
	}
	var requests []recorded

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		groups := append([]string(nil), r.Header.Values("Impersonate-Group")...)
		slices.Sort(groups)
		requests = append(requests, recorded{
			path:   r.URL.Path,
			user:   r.Header.Get("Impersonate-User"),
			groups: groups,
			auth:   r.Header.Get("Authorization"),
		})
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/v1/namespaces/monitoring/services/http:prometheus:9090/proxy/api/v1/query" {
			_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[]}}`))
			return
		}
		_, _ = w.Write([]byte(`{"kind":"PodList","apiVersion":"v1","items":[]}`))
	}))
	defer server.Close()

	baseK8s, err := kube.NewClientWithOptions(&rest.Config{
		Host:        server.URL,
		BearerToken: "kite-token",
	}, kube.ClientOptions{DisableCache: true})
	if err != nil {
		t.Fatalf("NewClientWithOptions() error = %v", err)
	}
	cs := &ClientSet{
		Name:                      "prod",
		Impersonate:               true,
		ImpersonateUsernamePrefix: "oidc:",
		ImpersonateGroupsPrefix:   "oidc:",
		K8sClient:                 baseK8s,
		prometheusURL:             "http://prometheus.monitoring.svc.cluster.local:9090",
		impersonatedClients:       expirable.NewLRU[string, impersonatedClientEntry](16, nil, time.Minute),
	}

	alice := model.User{
		Username:   "alice",
		OIDCGroups: model.SliceString{"devs", "system:masters", "kubeadm:cluster-admins", "devs"},
	}
	aliceCS1, err := cs.ForUser(alice)
	if err != nil {
		t.Fatalf("ForUser(alice) error = %v", err)
	}
	aliceCS2, err := cs.ForUser(alice)
	if err != nil {
		t.Fatalf("ForUser(alice) second call error = %v", err)
	}
	if aliceCS1.K8sClient != aliceCS2.K8sClient {
		t.Fatal("expected LRU cache to reuse impersonated K8sClient for identical user identity")
	}

	if _, err := aliceCS1.K8sClient.ClientSet.CoreV1().Pods("default").List(context.Background(), metav1.ListOptions{}); err != nil {
		t.Fatalf("Pods.List() error = %v", err)
	}
	if _, _, err := aliceCS1.PromClient.Query(context.Background(), "up", time.Now()); err != nil {
		t.Fatalf("PromClient.Query() error = %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(requests) != 2 {
		t.Fatalf("captured %d requests, want 2: %#v", len(requests), requests)
	}
	wantGroups := []string{"kite:authenticated", "oidc:devs"}
	for i, req := range requests {
		if req.user != "oidc:alice" {
			t.Fatalf("request %d Impersonate-User = %q, want %q", i, req.user, "oidc:alice")
		}
		if !slices.Equal(req.groups, wantGroups) {
			t.Fatalf("request %d Impersonate-Group = %v, want %v", i, req.groups, wantGroups)
		}
		if req.auth != "Bearer kite-token" {
			t.Fatalf("request %d Authorization = %q, want %q", i, req.auth, "Bearer kite-token")
		}
	}
}

func TestClientSetForUserGuardrailsAndAnonymous(t *testing.T) {
	cs := &ClientSet{
		Name:        "prod",
		Impersonate: true,
		K8sClient:   &kube.K8sClient{Configuration: &rest.Config{Host: "https://example.com"}},
	}

	for _, badUser := range []model.User{
		{Username: ""},
		{Username: "system:admin"},
		{Username: "system:serviceaccount:kube-system:default"},
		{Username: "kubeadm:admin"},
		{Username: "kubernetes-admin"},
		{Username: "bad\nuser"},
	} {
		if _, err := cs.ForUser(badUser); err == nil {
			t.Fatalf("ForUser(%q) succeeded, want error", badUser.Username)
		}
	}

	impCfg, _, err := cs.buildImpersonationConfig(model.AnonymousUser)
	if err != nil {
		t.Fatalf("buildImpersonationConfig(anonymous) error = %v", err)
	}
	if impCfg.UserName != "system:anonymous" {
		t.Fatalf("anonymous UserName = %q, want %q", impCfg.UserName, "system:anonymous")
	}
	if !slices.Equal(impCfg.Groups, []string{"system:unauthenticated"}) {
		t.Fatalf("anonymous Groups = %v, want [system:unauthenticated]", impCfg.Groups)
	}

	disabled := &ClientSet{Name: "dev", Impersonate: false}
	got, err := disabled.ForUser(model.User{Username: "alice"})
	if err != nil {
		t.Fatalf("ForUser(disabled) error = %v", err)
	}
	if got != disabled {
		t.Fatal("ForUser() on non-impersonating cluster did not return original ClientSet")
	}
}
