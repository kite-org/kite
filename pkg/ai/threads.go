package ai

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/model"
	"gorm.io/gorm"
)

const (
	AIModeReadOnly           = "readonly"
	AIModeReadWrite          = "readwrite"
	AIModeAuto               = "auto"
	maxAIThreadMessagesBytes = 10 << 20 // 10 MiB
)

func normalizeAIMode(mode string) string {
	switch strings.ToLower(strings.TrimSpace(mode)) {
	case AIModeReadOnly:
		return AIModeReadOnly
	case AIModeAuto:
		return AIModeAuto
	default:
		return AIModeReadWrite
	}
}

func newAIThreadID() string {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err == nil {
		return "thr_" + hex.EncodeToString(buf)
	}
	return fmt.Sprintf("thr_%d", time.Now().UnixNano())
}

type threadUpsertRequest struct {
	ID       string          `json:"id,omitempty"`
	Title    *string         `json:"title,omitempty"`
	Mode     *string         `json:"mode,omitempty"`
	Messages json.RawMessage `json:"messages,omitempty"`
}

type threadResponse struct {
	ID          string          `json:"id"`
	ClusterName string          `json:"clusterName"`
	Title       string          `json:"title"`
	Mode        string          `json:"mode"`
	Messages    json.RawMessage `json:"messages,omitempty"`
	CreatedAt   time.Time       `json:"createdAt"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

func toThreadResponse(thread *model.AIThread, includeMessages bool) threadResponse {
	resp := threadResponse{
		ID:          thread.ID,
		ClusterName: thread.ClusterName,
		Title:       thread.Title,
		Mode:        thread.Mode,
		CreatedAt:   thread.CreatedAt,
		UpdatedAt:   thread.UpdatedAt,
	}
	if includeMessages {
		if len(thread.Messages) > 0 && json.Valid(thread.Messages) {
			resp.Messages = json.RawMessage(thread.Messages)
		} else {
			resp.Messages = json.RawMessage("[]")
		}
	}
	return resp
}

func HandleListThreads(c *gin.Context) {
	user, ok := currentUserFromGin(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}
	cs, ok := getClusterClientSet(c)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cluster selected"})
		return
	}

	threads, err := model.ListAIThreads(user.ID, cs.Name)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to list threads: %v", err)})
		return
	}
	items := make([]threadResponse, 0, len(threads))
	for i := range threads {
		items = append(items, toThreadResponse(&threads[i], false))
	}
	c.JSON(http.StatusOK, gin.H{"threads": items})
}

func HandleCreateThread(c *gin.Context) {
	user, ok := currentUserFromGin(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}
	cs, ok := getClusterClientSet(c)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cluster selected"})
		return
	}

	var req threadUpsertRequest
	_ = c.ShouldBindJSON(&req)
	if len(req.Messages) > maxAIThreadMessagesBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "Thread messages payload exceeds maximum allowed size"})
		return
	}

	id := strings.TrimSpace(req.ID)
	if id == "" {
		id = newAIThreadID()
	}
	title := ""
	if req.Title != nil {
		title = strings.TrimSpace(*req.Title)
	}
	mode := AIModeReadWrite
	if req.Mode != nil {
		mode = normalizeAIMode(*req.Mode)
	}

	messages := model.JSONField("[]")
	if len(req.Messages) > 0 && json.Valid(req.Messages) {
		messages = model.JSONField(req.Messages)
	}

	thread := &model.AIThread{
		ID:          id,
		UserID:      user.ID,
		ClusterName: cs.Name,
		Title:       title,
		Mode:        mode,
		Messages:    messages,
	}
	if err := model.CreateAIThread(thread); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to create thread: %v", err)})
		return
	}
	c.JSON(http.StatusCreated, toThreadResponse(thread, true))
}

func HandleGetThread(c *gin.Context) {
	user, ok := currentUserFromGin(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}
	cs, ok := getClusterClientSet(c)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cluster selected"})
		return
	}

	id := strings.TrimSpace(c.Param("id"))
	thread, err := model.GetAIThread(id, user.ID, cs.Name)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "Thread not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to get thread: %v", err)})
		return
	}
	c.JSON(http.StatusOK, toThreadResponse(thread, true))
}

func HandleUpdateThread(c *gin.Context) {
	user, ok := currentUserFromGin(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}
	cs, ok := getClusterClientSet(c)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cluster selected"})
		return
	}

	id := strings.TrimSpace(c.Param("id"))
	var req threadUpsertRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid request: %v", err)})
		return
	}
	if len(req.Messages) > maxAIThreadMessagesBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "Thread messages payload exceeds maximum allowed size"})
		return
	}

	updates := map[string]interface{}{}
	if req.Title != nil {
		updates["title"] = strings.TrimSpace(*req.Title)
	}
	if req.Mode != nil {
		updates["mode"] = normalizeAIMode(*req.Mode)
	}
	if len(req.Messages) > 0 && json.Valid(req.Messages) {
		updates["messages"] = model.JSONField(req.Messages)
	}

	updated, err := model.UpdateAIThreadFields(id, user.ID, cs.Name, updates)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to update thread: %v", err)})
		return
	}
	if !updated {
		title := ""
		if req.Title != nil {
			title = strings.TrimSpace(*req.Title)
		}
		mode := AIModeReadWrite
		if req.Mode != nil {
			mode = normalizeAIMode(*req.Mode)
		}
		messages := model.JSONField("[]")
		if len(req.Messages) > 0 && json.Valid(req.Messages) {
			messages = model.JSONField(req.Messages)
		}
		thread := &model.AIThread{
			ID:          id,
			UserID:      user.ID,
			ClusterName: cs.Name,
			Title:       title,
			Mode:        mode,
			Messages:    messages,
		}
		if createErr := model.CreateAIThread(thread); createErr != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to save thread: %v", createErr)})
			return
		}
		c.JSON(http.StatusOK, toThreadResponse(thread, false))
		return
	}

	thread, err := model.GetAIThread(id, user.ID, cs.Name)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to reload thread: %v", err)})
		return
	}
	c.JSON(http.StatusOK, toThreadResponse(thread, false))
}

func HandleDeleteThread(c *gin.Context) {
	user, ok := currentUserFromGin(c)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}
	cs, ok := getClusterClientSet(c)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cluster selected"})
		return
	}

	id := strings.TrimSpace(c.Param("id"))
	deleted, err := model.DeleteAIThread(id, user.ID, cs.Name)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to delete thread: %v", err)})
		return
	}
	if !deleted {
		c.JSON(http.StatusNotFound, gin.H{"error": "Thread not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}
