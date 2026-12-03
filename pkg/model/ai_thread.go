package model

import (
	"time"
)

type AIThread struct {
	ID          string    `json:"id" gorm:"type:varchar(64);primaryKey"`
	UserID      uint      `json:"-" gorm:"index:idx_ai_threads_user_cluster;not null"`
	ClusterName string    `json:"clusterName" gorm:"type:varchar(255);index:idx_ai_threads_user_cluster;not null;default:''"`
	Title       string    `json:"title" gorm:"type:varchar(255);not null;default:''"`
	Mode        string    `json:"mode" gorm:"type:varchar(32);not null;default:'readwrite'"`
	Messages    JSONField `json:"messages,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

func ListAIThreads(userID uint, clusterName string) ([]AIThread, error) {
	var threads []AIThread
	err := DB.Select("id", "user_id", "cluster_name", "title", "mode", "created_at", "updated_at").
		Where("user_id = ? AND cluster_name = ?", userID, clusterName).
		Order("updated_at DESC").
		Limit(100).
		Find(&threads).Error
	return threads, err
}

func GetAIThread(id string, userID uint, clusterName string) (*AIThread, error) {
	var thread AIThread
	err := DB.Where("id = ? AND user_id = ? AND cluster_name = ?", id, userID, clusterName).
		First(&thread).Error
	if err != nil {
		return nil, err
	}
	return &thread, nil
}

func CreateAIThread(thread *AIThread) error {
	return DB.Create(thread).Error
}

func UpdateAIThreadFields(id string, userID uint, clusterName string, updates map[string]interface{}) (bool, error) {
	if len(updates) == 0 {
		return true, nil
	}
	res := DB.Model(&AIThread{}).
		Where("id = ? AND user_id = ? AND cluster_name = ?", id, userID, clusterName).
		Updates(updates)
	return res.RowsAffected > 0, res.Error
}

func DeleteAIThread(id string, userID uint, clusterName string) (bool, error) {
	res := DB.Where("id = ? AND user_id = ? AND cluster_name = ?", id, userID, clusterName).
		Delete(&AIThread{})
	return res.RowsAffected > 0, res.Error
}
