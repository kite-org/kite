package cluster

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/zxh326/kite/pkg/clusteragent"
	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/model"
	"gorm.io/gorm"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
	"k8s.io/klog/v2"
)

type ClusterManager struct {
	mu                  sync.RWMutex
	syncMu              sync.Mutex
	ctx                 context.Context
	syncNow             chan struct{}
	clusters            map[string]*clusterState
	defaultContext      string
	clusterAgentManager *clusteragent.Manager
}

func NewClusterManager(ctx context.Context) (*ClusterManager, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	cm := &ClusterManager{ctx: ctx, syncNow: make(chan struct{}, 1)}
	cm.clusterAgentManager = clusteragent.NewManager(cm.TriggerSync)
	cm.Sync()
	go cm.run()
	return cm, nil
}

func (cm *ClusterManager) run() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-cm.ctx.Done():
			cm.mu.Lock()
			clusters := cm.clusters
			cm.clusters = nil
			cm.mu.Unlock()
			for _, state := range clusters {
				state.stop()
			}
			return
		case <-ticker.C:
		case <-cm.syncNow:
		}
		if err := cm.syncFromDB(); err != nil {
			klog.Warningf("Failed to sync clusters: %v", err)
		}
	}
}

// Sync publishes the latest cluster configuration before returning. Client builds run asynchronously.
func (cm *ClusterManager) Sync() {
	if err := cm.syncFromDB(); err != nil {
		klog.Warningf("Failed to sync clusters, scheduling retry: %v", err)
		cm.TriggerSync()
	}
}

func (cm *ClusterManager) TriggerSync() {
	select {
	case cm.syncNow <- struct{}{}:
	default:
	}
}

func (cm *ClusterManager) GetClientSet(clusterName string) (*ClientSet, error) {
	cm.mu.RLock()
	defer cm.mu.RUnlock()

	if clusterName == "" {
		clusterName = cm.defaultContext
	}
	if state := cm.clusters[clusterName]; state != nil && state.client != nil {
		return state.client, nil
	}
	var first *ClientSet
	for name, state := range cm.clusters {
		if state.client != nil && (first == nil || name < first.Name) {
			first = state.client
		}
	}
	if first == nil {
		return nil, fmt.Errorf("no clusters available")
	}
	if clusterName == "" {
		return first, nil
	}
	return nil, fmt.Errorf("cluster not found: %s", clusterName)
}

func (cm *ClusterManager) snapshotState() map[string]common.ClusterInfo {
	cm.mu.RLock()
	defer cm.mu.RUnlock()

	result := make(map[string]common.ClusterInfo, len(cm.clusters))
	for name, state := range cm.clusters {
		info := common.ClusterInfo{Name: name, IsDefault: name == cm.defaultContext}
		switch {
		case state.client != nil:
			info.Version = state.client.Version
			info.Impersonate = state.client.Impersonate
		case state.err != nil:
			info.IsDefault = false
			info.Error = state.err.Error()
		case state.build != nil:
			info.Syncing = true
			info.Impersonate = state.spec.impersonate
		}
		result[name] = info
	}
	return result
}

func ImportClustersFromKubeconfig(kubeconfig *clientcmdapi.Config, setDefault bool) int64 {
	if len(kubeconfig.Contexts) == 0 {
		return 0
	}

	importedCount := 0
	for contextName, context := range kubeconfig.Contexts {
		config := clientcmdapi.NewConfig()
		config.Contexts = map[string]*clientcmdapi.Context{
			contextName: context,
		}
		config.CurrentContext = contextName
		config.Clusters = map[string]*clientcmdapi.Cluster{
			context.Cluster: kubeconfig.Clusters[context.Cluster],
		}
		config.AuthInfos = map[string]*clientcmdapi.AuthInfo{
			context.AuthInfo: kubeconfig.AuthInfos[context.AuthInfo],
		}
		configStr, err := clientcmd.Write(*config)
		if err != nil {
			continue
		}
		cluster := model.Cluster{
			Name:      contextName,
			Config:    model.SecretString(configStr),
			IsDefault: setDefault && contextName == kubeconfig.CurrentContext,
		}
		existingCluster, err := model.GetClusterByName(contextName)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				if err := model.AddCluster(&cluster); err != nil {
					continue
				}
				importedCount++
				klog.Infof("Imported cluster success: %s", contextName)
			}
			continue
		}
		if existingCluster.ClusterAgent {
			continue
		}
		if err := model.UpdateCluster(existingCluster, map[string]interface{}{
			"config": model.SecretString(configStr),
		}); err != nil {
			continue
		}
		importedCount++
		klog.Infof("Updated cluster config success: %s", contextName)
	}
	return int64(importedCount)
}
