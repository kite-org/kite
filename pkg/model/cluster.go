package model

import (
	"errors"
	"fmt"
	"strings"
)

type Cluster struct {
	Model
	Name                      string       `json:"name" gorm:"type:varchar(100);uniqueIndex;not null"`
	Description               string       `json:"description" gorm:"type:text"`
	Config                    SecretString `json:"config" gorm:"type:text"`
	PrometheusURL             string       `json:"prometheus_url,omitempty" gorm:"type:text"`
	PrometheusUsername        string       `json:"prometheus_username,omitempty" gorm:"type:varchar(255)"`
	PrometheusPassword        SecretString `json:"-" gorm:"type:text"`
	InCluster                 bool         `json:"in_cluster" gorm:"type:boolean;default:false"`
	ClusterAgent              bool         `json:"clusterAgent" gorm:"type:boolean;default:false"`
	ClusterAgentTokenHash     string       `json:"-" gorm:"type:varchar(64);index"`
	ClusterAgentPublicKey     string       `json:"-" gorm:"type:varchar(64)"`
	ClusterAgentPrivateKey    SecretString `json:"-" gorm:"type:text"`
	Impersonate               bool         `json:"impersonate" gorm:"type:boolean;default:false"`
	ImpersonateUsernamePrefix string       `json:"impersonateUsernamePrefix,omitempty" gorm:"type:varchar(100)"`
	ImpersonateGroupsPrefix   string       `json:"impersonateGroupsPrefix,omitempty" gorm:"type:varchar(100)"`
	IsDefault                 bool         `json:"is_default" gorm:"type:boolean;default:false"`
	Enable                    bool         `json:"enable" gorm:"type:boolean;default:true"`
}

// ValidateImpersonationIdentity rejects values that cannot be sent as impersonation
// headers or that name reserved Kubernetes identities.
func ValidateImpersonationIdentity(s string) error {
	if strings.ContainsFunc(s, func(r rune) bool { return r < 0x20 || r == 0x7f }) {
		return errors.New("impersonation identity must not contain control characters")
	}
	lower := strings.ToLower(strings.TrimSpace(s))
	if strings.HasPrefix(lower, "system:") || strings.HasPrefix(lower, "kubeadm:") || lower == "kubernetes-admin" {
		return fmt.Errorf("reserved Kubernetes identity %q is not allowed", s)
	}
	return nil
}

func ValidateImpersonationPrefixes(usernamePrefix, groupsPrefix string) error {
	for _, prefix := range []string{usernamePrefix, groupsPrefix} {
		if err := ValidateImpersonationIdentity(prefix); err != nil {
			return fmt.Errorf("invalid impersonation prefix: %w", err)
		}
	}
	return nil
}

func NormalizePrometheusCredentials(username, password string) (string, string, error) {
	username = strings.TrimSpace(username)
	if username == "" {
		if password != "" {
			return "", "", errors.New("prometheus username is required when password is set")
		}
		return "", "", nil
	}
	if password == "" {
		return "", "", errors.New("prometheus password is required when username is set")
	}
	return username, password, nil
}

func IsClusterLocalPrometheusURL(urlStr string) bool {
	return strings.Contains(urlStr, ".svc.cluster.local") || strings.Contains(urlStr, ".svc:")
}

func ValidatePrometheusAuth(username, prometheusURL string, impersonate, inCluster, clusterAgent bool) error {
	if username == "" {
		return nil
	}
	if strings.TrimSpace(prometheusURL) == "" {
		return errors.New("prometheusURL is required when Prometheus credentials are set")
	}
	if !IsClusterLocalPrometheusURL(prometheusURL) {
		return nil
	}
	if impersonate {
		return errors.New("prometheus basic auth for cluster-local URLs is not supported with Kubernetes impersonation")
	}
	if !inCluster && !clusterAgent {
		return errors.New("prometheus basic auth for cluster-local URLs requires an in-cluster or cluster-agent connection")
	}
	return nil
}

func AddCluster(cluster *Cluster) error {
	return DB.Create(cluster).Error
}

func GetClusterByName(name string) (*Cluster, error) {
	var cluster Cluster
	if err := DB.Where("name = ?", name).First(&cluster).Error; err != nil {
		return nil, err
	}
	return &cluster, nil
}

func GetClusterByID(id uint) (*Cluster, error) {
	var cluster Cluster
	if err := DB.First(&cluster, id).Error; err != nil {
		return nil, err
	}
	return &cluster, nil
}

func GetClusterByClusterAgentTokenHash(hash string) (*Cluster, error) {
	var cluster Cluster
	if err := DB.Where("cluster_agent_token_hash = ?", hash).First(&cluster).Error; err != nil {
		return nil, err
	}
	return &cluster, nil
}

func UpdateCluster(cluster *Cluster, updates map[string]interface{}) error {
	return DB.Model(cluster).Updates(updates).Error
}

func DeleteCluster(cluster *Cluster) error {
	return DB.Delete(cluster).Error
}

func ClearDefaultCluster() error {
	return DB.Model(&Cluster{}).Where("is_default = ?", true).Update("is_default", false).Error
}

func ListClusters() ([]*Cluster, error) {
	var clusters []*Cluster
	if err := DB.Find(&clusters).Error; err != nil {
		return nil, err
	}
	return clusters, nil
}

func CountClusters() (count int64, err error) {
	return count, DB.Model(&Cluster{}).Count(&count).Error
}
