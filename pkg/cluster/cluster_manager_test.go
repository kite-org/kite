package cluster

import (
	"testing"

	"github.com/bytedance/mockey"
	"github.com/stretchr/testify/assert"
	"github.com/zxh326/kite/pkg/kube"
	"github.com/zxh326/kite/pkg/model"
	"k8s.io/apimachinery/pkg/version"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/kubernetes"
)

func Test_nextClusterState(t *testing.T) {
	type args struct {
		cs       *ClientSet
		spec     clusterSpec
		cluster  *model.Cluster
		agentGen uint64
	}
	tests := []struct {
		name string
		args args
		want bool
	}{
		{
			name: "enable/disable toggle, disable -> enable",
			args: args{
				cs:      nil,
				cluster: &model.Cluster{Name: "test", Enable: true},
			},
			want: true,
		},
		{
			name: "enable/disable toggle, enable -> disable",
			args: args{
				cs: &ClientSet{
					Name: "test",
				},
				cluster: &model.Cluster{Name: "test", Enable: false},
			},
			want: true,
		},
		{
			name: "disable cluster, keep disable",
			args: args{
				cs:      nil,
				cluster: &model.Cluster{Name: "test", Enable: false},
			},
			want: false,
		},
		{
			name: "invalid ClientSet(nil k8sClient), need update",
			args: args{
				cs: &ClientSet{
					Name:      "test",
					Version:   "v1.34.0",
					K8sClient: nil,
				},
				cluster: &model.Cluster{Name: "test", Enable: true},
			},
			want: true,
		},
		{
			name: "invalid ClientSet(nil k8sClient.ClientSet), need update",
			args: args{
				cs: &ClientSet{
					Name:    "test",
					Version: "v1.34.0",
					K8sClient: &kube.K8sClient{
						ClientSet: nil,
					},
				},
				cluster: &model.Cluster{Name: "test", Enable: true},
			},
			want: true,
		},
		{
			name: "k8s config change, need update",
			args: args{
				cs: &ClientSet{
					Name:    "test",
					Version: "v1.34.0",
					K8sClient: &kube.K8sClient{
						ClientSet: &kubernetes.Clientset{},
					},
				},
				spec:    clusterSpec{config: "test-config"},
				cluster: &model.Cluster{Name: "test", Enable: true, Config: model.SecretString("test-config-new")},
			},
			want: true,
		},
		{
			name: "prometheus url change, need update",
			args: args{
				cs: &ClientSet{
					Name:    "test",
					Version: "v1.34.0",
					K8sClient: &kube.K8sClient{
						ClientSet: &kubernetes.Clientset{},
					},
				},
				spec:    clusterSpec{prometheusURL: "test-prometheus-url"},
				cluster: &model.Cluster{Name: "test", Enable: true, PrometheusURL: "test-prometheus-url-new"},
			},
			want: true,
		},
		{
			name: "cluster agent generation change, need update",
			args: args{
				cs: &ClientSet{
					Name:    "test",
					Version: "v1.34.0",
					K8sClient: &kube.K8sClient{
						ClientSet: &kubernetes.Clientset{},
					},
				},
				spec:     clusterSpec{clusterAgent: true, agentGeneration: 1},
				cluster:  &model.Cluster{Name: "test", Enable: true, ClusterAgent: true},
				agentGen: 2,
			},
			want: true,
		},
		{
			name: "same config, skip update",
			args: args{
				cs: &ClientSet{
					Name:    "test",
					Version: "v1.34.0",
					K8sClient: &kube.K8sClient{
						ClientSet: &kubernetes.Clientset{},
					},
				},
				spec: clusterSpec{config: "test-config", prometheusURL: "test-prometheus-url"},
				cluster: &model.Cluster{
					Name:          "test",
					Enable:        true,
					Config:        model.SecretString("test-config"),
					PrometheusURL: "test-prometheus-url",
				},
			},
			want: false,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cm := &ClusterManager{ctx: t.Context()}
			var current *clusterState
			if tt.args.cs != nil {
				current = &clusterState{client: tt.args.cs, spec: tt.args.spec}
			}
			next := cm.nextClusterState(current, tt.args.cluster, tt.args.agentGen)
			if got := next != current; got != tt.want {
				t.Errorf("state changed = %v, want %v", got, tt.want)
			}
		})
	}

	t.Run("k8s version change removes cached client", func(t *testing.T) {
		mockey.PatchConvey("mock ServerVersion change", t, func() {
			stopped := false
			mockey.Mock((*discovery.DiscoveryClient).ServerVersion).
				Return(&version.Info{GitVersion: "v1.34.0"}, nil).Build()
			mockey.Mock((*kube.K8sClient).Stop).To(func(_ *kube.K8sClient, _ string) {
				stopped = true
			}).Build()
			cs := &ClientSet{
				Name:    "test",
				Version: "v1.33.0",
				K8sClient: &kube.K8sClient{
					ClientSet: &kubernetes.Clientset{DiscoveryClient: &discovery.DiscoveryClient{}},
				},
			}
			cm := &ClusterManager{
				ctx:      t.Context(),
				syncNow:  make(chan struct{}, 1),
				clusters: map[string]*clusterState{"test": {client: cs, checkingVersion: true}},
			}
			cm.checkClusterVersion(cs)
			assert.True(t, stopped, "expected old client to be stopped on k8s version change")
			assert.NotContains(t, cm.clusters, "test", "expected cached client to be evicted on k8s version change")
		})
	})
}
