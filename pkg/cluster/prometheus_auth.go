package cluster

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/zxh326/kite/pkg/model"
)

type PrometheusAuth struct {
	Username string
	Password string
}

type basicAuthRoundTripper struct {
	next           http.RoundTripper
	username       string
	password       string
	expectedScheme string
	expectedHost   string
}

func (rt *basicAuthRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	cloned := req.Clone(req.Context())
	if strings.EqualFold(cloned.URL.Scheme, rt.expectedScheme) && strings.EqualFold(cloned.URL.Host, rt.expectedHost) {
		cloned.SetBasicAuth(rt.username, rt.password)
	}
	return rt.next.RoundTrip(cloned)
}

func withPrometheusAuth(rt http.RoundTripper, auth PrometheusAuth, prometheusURL string) http.RoundTripper {
	if auth.Username == "" {
		return rt
	}
	origin, err := url.Parse(prometheusURL)
	if err != nil || origin.Host == "" {
		return rt
	}
	return &basicAuthRoundTripper{
		next:           rt,
		username:       auth.Username,
		password:       auth.Password,
		expectedScheme: origin.Scheme,
		expectedHost:   origin.Host,
	}
}

func prometheusAuthForConfiguredURL(configuredURL string, auth PrometheusAuth) PrometheusAuth {
	if strings.TrimSpace(configuredURL) == "" {
		return PrometheusAuth{}
	}
	return auth
}

func prometheusAuthFromCluster(cluster *model.Cluster) PrometheusAuth {
	if cluster == nil {
		return PrometheusAuth{}
	}
	return PrometheusAuth{
		Username: cluster.PrometheusUsername,
		Password: string(cluster.PrometheusPassword),
	}
}
