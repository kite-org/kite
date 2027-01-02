package cluster

import (
	"context"
	"errors"

	"github.com/zxh326/kite/pkg/model"
	"k8s.io/klog/v2"
)

type clusterSpec struct {
	config                    model.SecretString
	prometheusURL             string
	prometheusUsername        string
	prometheusPassword        model.SecretString
	inCluster                 bool
	clusterAgent              bool
	agentGeneration           uint64
	impersonate               bool
	impersonateUsernamePrefix string
	impersonateGroupsPrefix   string
}

type clusterState struct {
	spec            clusterSpec
	client          *ClientSet
	build           *clusterBuild
	err             error
	checkingVersion bool
}

type clusterBuild struct {
	ctx     context.Context
	cancel  context.CancelFunc
	cluster *model.Cluster
}

func (state *clusterState) stop() {
	if state.build != nil {
		state.build.cancel()
	}
	if state.client != nil && state.client.K8sClient != nil {
		state.client.K8sClient.Stop(state.client.Name)
	}
}

func (cm *ClusterManager) syncFromDB() error {
	cm.syncMu.Lock()
	defer cm.syncMu.Unlock()

	clusters, err := model.ListClusters()
	if err != nil {
		return err
	}

	next := make(map[string]*clusterState, len(clusters))
	var builds []*clusterBuild
	var checks []*ClientSet
	var disconnect []uint

	cm.mu.Lock()
	if cm.ctx.Err() != nil {
		cm.mu.Unlock()
		return nil
	}
	previous := cm.clusters
	cm.defaultContext = ""
	for _, cluster := range clusters {
		name := cluster.Name
		if cluster.IsDefault {
			cm.defaultContext = name
		}
		var agentGeneration uint64
		switch {
		case cluster.ClusterAgent && !cluster.Enable:
			disconnect = append(disconnect, cluster.ID)
		case cluster.ClusterAgent:
			if !cm.clusterAgentManager.Connected(cluster.ID) {
				next[name] = &clusterState{err: errors.New("waiting for cluster agent connection")}
				continue
			}
			agentGeneration = cm.clusterAgentManager.Generation(cluster.ID)
		}

		current := previous[name]
		state := cm.nextClusterState(current, cluster, agentGeneration)
		if state == nil {
			continue
		}
		next[name] = state
		if state == current {
			delete(previous, name)
			if state.client != nil && !state.checkingVersion {
				state.checkingVersion = true
				checks = append(checks, state.client)
			}
		} else {
			builds = append(builds, state.build)
		}
	}
	cm.clusters = next
	cm.mu.Unlock()

	for _, id := range disconnect {
		cm.clusterAgentManager.Disconnect(id)
	}
	// Only removed or replaced states remain in previous.
	for _, state := range previous {
		state.stop()
	}
	for _, build := range builds {
		go cm.runClusterBuild(build)
	}
	for _, client := range checks {
		go cm.checkClusterVersion(client)
	}
	return nil
}

func (cm *ClusterManager) nextClusterState(current *clusterState, cluster *model.Cluster, agentGeneration uint64) *clusterState {
	if !cluster.Enable {
		return nil
	}
	spec := clusterSpec{
		config:                    cluster.Config,
		prometheusURL:             cluster.PrometheusURL,
		prometheusUsername:        cluster.PrometheusUsername,
		prometheusPassword:        cluster.PrometheusPassword,
		inCluster:                 cluster.InCluster,
		clusterAgent:              cluster.ClusterAgent,
		agentGeneration:           agentGeneration,
		impersonate:               cluster.Impersonate,
		impersonateUsernamePrefix: cluster.ImpersonateUsernamePrefix,
		impersonateGroupsPrefix:   cluster.ImpersonateGroupsPrefix,
	}
	var lastErr error
	if current != nil && current.spec == spec {
		client := current.client
		if current.build != nil || (client != nil && client.K8sClient != nil && client.K8sClient.ClientSet != nil) {
			return current
		}
		lastErr = current.err
	}
	ctx, cancel := context.WithCancel(cm.ctx)
	return &clusterState{
		spec:  spec,
		err:   lastErr,
		build: &clusterBuild{ctx: ctx, cancel: cancel, cluster: cluster},
	}
}

func (cm *ClusterManager) runClusterBuild(build *clusterBuild) {
	defer build.cancel()
	name := build.cluster.Name
	client, err := cm.buildClientSet(build.ctx, build.cluster)

	cm.mu.Lock()
	state := cm.clusters[name]
	if state == nil || state.build != build {
		cm.mu.Unlock()
		if client != nil {
			client.K8sClient.Stop(name)
		}
		return
	}
	state.build = nil
	state.client = client
	state.err = err
	cm.mu.Unlock()

	if err != nil && build.ctx.Err() == nil {
		klog.Errorf("Failed to build k8s client for cluster %s, in cluster: %t, err: %v", name, build.cluster.InCluster, err)
	}
}

func (cm *ClusterManager) checkClusterVersion(client *ClientSet) {
	version, err := getServerVersionWithTimeout(cm.ctx, client.K8sClient.ClientSet, serverVersionTimeout)
	cm.mu.Lock()
	state := cm.clusters[client.Name]
	if state == nil || state.client != client {
		cm.mu.Unlock()
		return
	}
	state.checkingVersion = false
	if err != nil || version.String() == client.Version {
		cm.mu.Unlock()
		if err != nil && cm.ctx.Err() == nil {
			klog.Warningf("Failed to get server version for cluster %s: %v", client.Name, err)
		}
		return
	}
	delete(cm.clusters, client.Name)
	cm.mu.Unlock()

	klog.Infof("Server version changed for cluster %s, updating, old: %s, new: %s", client.Name, client.Version, version.String())
	state.stop()
	cm.TriggerSync()
}
