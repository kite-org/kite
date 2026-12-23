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
