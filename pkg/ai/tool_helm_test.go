package ai

import (
	"reflect"
	"testing"

	release "helm.sh/helm/v4/pkg/release/v1"
)

func TestRedactHelmValues(t *testing.T) {
	values := map[string]interface{}{
		"replicaCount": 2,
		"image":        map[string]interface{}{"tag": "1.2.3"},
		"auth": map[string]interface{}{
			"postgresPassword": "hunter2",
			"username":         "admin",
		},
		"credentials": map[string]interface{}{
			"user": "svc",
			"pass": "hunter2",
		},
		"api_key":    "abc123",
		"access-key": "AKIAEXAMPLE",
		"dbPwd":      123456,
		"tokens":     []interface{}{"t1", "t2"},
		"smtp":       map[string]interface{}{"pass": "hunter2"},
		"ingress": map[string]interface{}{
			"tls": []interface{}{map[string]interface{}{"secretName": "tls-cert"}},
		},
		"existingSecret":   "db-secret",
		"imagePullSecrets": []interface{}{map[string]interface{}{"name": "regcred"}},
		"databaseURL":      "postgres://app:hunter2@db:5432/app",
		"serviceAccount":   map[string]interface{}{"automountServiceAccountToken": false},
	}

	got := redactHelmValues(values, false)
	want := map[string]interface{}{
		"replicaCount": 2,
		"image":        map[string]interface{}{"tag": "1.2.3"},
		"auth": map[string]interface{}{
			"postgresPassword": redactedHelmValue,
			"username":         "admin",
		},
		"credentials": map[string]interface{}{
			"user": redactedHelmValue,
			"pass": redactedHelmValue,
		},
		"api_key":    redactedHelmValue,
		"access-key": redactedHelmValue,
		"dbPwd":      redactedHelmValue,
		"tokens":     []interface{}{redactedHelmValue, redactedHelmValue},
		"smtp":       map[string]interface{}{"pass": redactedHelmValue},
		"ingress": map[string]interface{}{
			"tls": []interface{}{map[string]interface{}{"secretName": "tls-cert"}},
		},
		"existingSecret":   "db-secret",
		"imagePullSecrets": []interface{}{map[string]interface{}{"name": "regcred"}},
		"databaseURL":      "postgres://app:" + redactedHelmValue + "@db:5432/app",
		"serviceAccount":   map[string]interface{}{"automountServiceAccountToken": false},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected redaction:\nwant: %#v\ngot:  %#v", want, got)
	}

	if values["api_key"] != "abc123" {
		t.Fatalf("redactHelmValues must not mutate the input values")
	}
}

func TestRedactHelmValuesMasksURLPasswords(t *testing.T) {
	tests := []struct {
		name  string
		value string
		want  string
	}{
		{name: "percent in password", value: "postgres://app:hun%ter2@db:5432/app", want: "postgres://app:KITE_REDACTED@db:5432/app"},
		{name: "space in password", value: "postgres://app:hunter 2@db:5432/app", want: "postgres://app:KITE_REDACTED@db:5432/app"},
		{name: "slash in password", value: "postgres://app:hun/ter2@db:5432/app", want: "postgres://app:KITE_REDACTED@db:5432/app"},
		{name: "at sign in password", value: "postgres://app:h@un%ter2@db:5432/app", want: "postgres://app:KITE_REDACTED@db:5432/app"},
		{name: "space in username", value: "postgres://my app:hunter2@db:5432/app", want: "postgres://my app:KITE_REDACTED@db:5432/app"},
		{name: "empty username", value: "redis://:hun%ter2@cache:6379/0", want: "redis://:KITE_REDACTED@cache:6379/0"},
		{name: "non-numeric port", value: "postgres://app:hunter2@db:port/app", want: "postgres://app:KITE_REDACTED@db:port/app"},
		{name: "embedded in a flag", value: "--database-url=postgres://app:hunter2@db/app", want: "--database-url=postgres://app:KITE_REDACTED@db/app"},
		{name: "embedded in a config file", value: "a: x@y\nurl: redis://u:p1@c1\nalt: redis://u:p2@c2\n", want: "a: x@y\nurl: redis://u:KITE_REDACTED@c1\nalt: redis://u:KITE_REDACTED@c2\n"},
		{name: "jdbc", value: "jdbc:mysql://app:hunter2@db:3306/app", want: "jdbc:mysql://app:KITE_REDACTED@db:3306/app"},
		{name: "embedded in text that parses as a path", value: "cfg/a redis://u:p@h", want: "cfg/a redis://u:KITE_REDACTED@h"},
		{name: "embedded in a query", value: "https://proxy:8080/?target=redis://u:p@h", want: "https://proxy:8080/?target=redis://u:KITE_REDACTED@h"},
		{name: "list with a later password", value: "http://es1,http://u:p@es2", want: "http://es1,http://u:KITE_REDACTED@es2"},
		{name: "list of passwords", value: "http://u:p1@es1,http://u:p2@es2", want: "http://u:KITE_REDACTED@es1,http://u:KITE_REDACTED@es2"},
		{name: "unparsable list masks what is between", value: "http://u:p1@es1:9200,http://u:p2@es2:9200", want: "http://u:KITE_REDACTED@es2:9200"},
		{name: "no host", value: "postgres://app:hunter2@/app", want: "postgres://app:KITE_REDACTED@/app"},
		{name: "newline in password", value: "postgres://app:hun\nter2@db:5432/app", want: "postgres://app:KITE_REDACTED@db:5432/app"},
		{name: "newline after password", value: "postgres://app:hunter2\n@db:5432/app", want: "postgres://app:KITE_REDACTED@db:5432/app"},
		{name: "later line with an address", value: "url: redis://h:6379\nowner: a@example.com\n", want: "url: redis://h:6379\nowner: a@example.com\n"},
		{name: "scoped package on a registry", value: "https://registry:4873/@scope/pkg", want: "https://registry:4873/@scope/pkg"},
		{name: "jdbc without credentials", value: "jdbc:postgresql://db:5432/app", want: "jdbc:postgresql://db:5432/app"},
		{name: "image reference", value: "registry:5000/app@sha256:abc", want: "registry:5000/app@sha256:abc"},
		{name: "no password", value: "postgres://app@db:port/app", want: "postgres://app@db:port/app"},
		{name: "not a URL", value: "50% of admin@example.com", want: "50% of admin@example.com"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := redactHelmValues(tc.value, false); got != tc.want {
				t.Fatalf("redactHelmValues(%q) = %q, want %q", tc.value, got, tc.want)
			}
		})
	}
}

func TestContainsRedactedHelmValue(t *testing.T) {
	if !containsRedactedHelmValue(map[string]interface{}{"auth": map[string]interface{}{"password": redactedHelmValue}}) {
		t.Fatalf("expected nested placeholder to be detected")
	}
	if !containsRedactedHelmValue(map[string]interface{}{"tokens": []interface{}{redactedHelmValue}}) {
		t.Fatalf("expected placeholder in list to be detected")
	}
	if containsRedactedHelmValue(map[string]interface{}{"auth": map[string]interface{}{"password": "hunter2"}}) {
		t.Fatalf("expected real values to pass")
	}
}

func TestHelmRevisionFromArgs(t *testing.T) {
	tests := []struct {
		name    string
		args    map[string]interface{}
		want    int
		wantErr bool
	}{
		{name: "absent defaults to zero", args: map[string]interface{}{}, want: 0},
		{name: "nil defaults to zero", args: map[string]interface{}{"revision": nil}, want: 0},
		{name: "integer number", args: map[string]interface{}{"revision": float64(3)}, want: 3},
		{name: "int value", args: map[string]interface{}{"revision": 3}, want: 3},
		{name: "int64 value", args: map[string]interface{}{"revision": int64(3)}, want: 3},
		{name: "negative int64 is rejected", args: map[string]interface{}{"revision": int64(-1)}, wantErr: true},
		{name: "string is rejected", args: map[string]interface{}{"revision": "3"}, wantErr: true},
		{name: "fractional is rejected", args: map[string]interface{}{"revision": 3.7}, wantErr: true},
		{name: "zero means the previous revision", args: map[string]interface{}{"revision": float64(0)}, want: 0},
		{name: "negative is rejected", args: map[string]interface{}{"revision": float64(-1)}, wantErr: true},
		{name: "overflowing number is rejected", args: map[string]interface{}{"revision": 1e308}, wantErr: true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := helmRevisionFromArgs(tc.args)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected an error, got revision %d", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("unexpected revision: want %d, got %d", tc.want, got)
			}
		})
	}
}

func TestReleaseMayRenderSubcharts(t *testing.T) {
	tests := []struct {
		name string
		rel  *release.Release
		want bool
	}{
		{
			name: "standalone chart manifest",
			rel: &release.Release{
				Manifest: "---\n# Source: nginx/templates/deployment.yaml\napiVersion: apps/v1\nkind: Deployment\n",
				Hooks:    []*release.Hook{{Path: "nginx/templates/tests/test-connection.yaml"}},
			},
			want: false,
		},
		{
			name: "subchart in manifest source",
			rel: &release.Release{
				Manifest: "---\n# Source: kube-prometheus-stack/templates/prometheus.yaml\napiVersion: v1\n---\n# Source: kube-prometheus-stack/charts/grafana/templates/deployment.yaml\napiVersion: apps/v1\n",
			},
			want: true,
		},
		{
			name: "subchart in hook path",
			rel: &release.Release{
				Manifest: "---\n# Source: app/templates/deployment.yaml\napiVersion: apps/v1\n",
				Hooks:    []*release.Hook{{Path: "app/charts/redis/templates/post-install-job.yaml"}},
			},
			want: true,
		},
		{
			name: "post-rendered manifest without source headers",
			rel: &release.Release{
				Manifest: "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cm\n",
			},
			want: true,
		},
		{
			name: "helm 4 post-rendered source header without chart path",
			rel: &release.Release{
				Manifest: "---\n# Source: generated-by-postrender-0.yaml\napiVersion: v1\nkind: ConfigMap\n",
			},
			want: true,
		},
		{
			name: "empty manifest with no hooks",
			rel:  &release.Release{},
			want: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := releaseMayRenderSubcharts(tc.rel); got != tc.want {
				t.Fatalf("releaseMayRenderSubcharts() = %v, want %v", got, tc.want)
			}
		})
	}
}
