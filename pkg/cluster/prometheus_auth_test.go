package cluster

import (
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/zxh326/kite/pkg/model"
	"k8s.io/client-go/rest"
)

func TestBasicAuthRoundTripperRestrictsOrigin(t *testing.T) {
	var gotAuthorization string
	transport := withPrometheusAuth(roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		gotAuthorization = req.Header.Get("Authorization")
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader("ok")),
			Header:     make(http.Header),
		}, nil
	}), PrometheusAuth{Username: "user", Password: "secret"}, "https://prom.example.com:9443")

	req := httptest.NewRequest(http.MethodGet, "https://prom.example.com:9443/api/v1/query", nil)
	resp, err := transport.RoundTrip(req)
	if err != nil {
		t.Fatalf("RoundTrip() error = %v", err)
	}
	_ = resp.Body.Close()
	want := "Basic " + base64.StdEncoding.EncodeToString([]byte("user:secret"))
	if gotAuthorization != want {
		t.Fatalf("same-origin Authorization = %q, want %q", gotAuthorization, want)
	}
	if req.Header.Get("Authorization") != "" {
		t.Fatal("RoundTrip modified the caller request")
	}

	gotAuthorization = "unset"
	redirectReq := httptest.NewRequest(http.MethodGet, "https://other.example.com/api/v1/query", nil)
	resp, err = transport.RoundTrip(redirectReq)
	if err != nil {
		t.Fatalf("cross-origin RoundTrip() error = %v", err)
	}
	_ = resp.Body.Close()
	if gotAuthorization != "" {
		t.Fatalf("cross-origin Authorization = %q, want empty", gotAuthorization)
	}
}

func TestNextClusterStateTracksPrometheusCredentials(t *testing.T) {
	cm := &ClusterManager{ctx: context.Background()}
	cluster := &model.Cluster{
		Name:               "primary",
		PrometheusUsername: "user",
		PrometheusPassword: model.SecretString("secret"),
		Enable:             true,
	}
	state := cm.nextClusterState(nil, cluster, 0)
	if state.spec.prometheusUsername != "user" || state.spec.prometheusPassword != model.SecretString("secret") {
		t.Fatalf("prometheus spec = %#v", state.spec)
	}

	updated := *cluster
	updated.PrometheusPassword = model.SecretString("new-secret")
	if next := cm.nextClusterState(state, &updated, 0); next == state {
		t.Fatal("credential change reused the existing client state")
	}
}

func TestNewClientSetRejectsRemoteBasicAuthClusterLocalURL(t *testing.T) {
	_, err := newClientSet(
		context.Background(),
		"remote",
		&rest.Config{Host: "https://api.example.com"},
		"http://prometheus.monitoring.svc.cluster.local:9090",
		PrometheusAuth{Username: "user", Password: "secret"},
		false,
	)
	if err == nil || !strings.Contains(err.Error(), "requires an in-cluster or cluster-agent connection") {
		t.Fatalf("newClientSet() error = %v", err)
	}
}

func TestPrometheusAuthRequiresExplicitURL(t *testing.T) {
	auth := PrometheusAuth{Username: "user", Password: "secret"}
	if got := prometheusAuthForConfiguredURL("", auth); got != (PrometheusAuth{}) {
		t.Fatalf("auth for discovered URL = %#v, want empty", got)
	}
	if got := prometheusAuthForConfiguredURL("https://prom.example.com", auth); got != auth {
		t.Fatalf("auth for configured URL = %#v, want %#v", got, auth)
	}
}

func TestForUserRejectsClusterLocalBasicAuth(t *testing.T) {
	cs := &ClientSet{
		Impersonate:    true,
		prometheusURL:  "http://prometheus.monitoring.svc.cluster.local:9090",
		prometheusAuth: PrometheusAuth{Username: "user", Password: "secret"},
	}
	_, err := cs.ForUser(model.User{Username: "alice"})
	if err == nil || !strings.Contains(err.Error(), "not supported with Kubernetes impersonation") {
		t.Fatalf("ForUser() error = %v", err)
	}
}
