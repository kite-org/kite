package cluster

import (
	"net/http"

	"github.com/zxh326/kite/pkg/model"
)

type PrometheusAuth struct {
	Username string
	Password string
}

type basicAuthRoundTripper struct {
	next     http.RoundTripper
	username string
	password string
}

func (rt *basicAuthRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	cloned := req.Clone(req.Context())
	cloned.SetBasicAuth(rt.username, rt.password)
	return rt.next.RoundTrip(cloned)
}

func withPrometheusAuth(rt http.RoundTripper, auth PrometheusAuth) http.RoundTripper {
	if auth.Username == "" {
		return rt
	}
	return &basicAuthRoundTripper{
		next:     rt,
		username: auth.Username,
		password: auth.Password,
	}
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
