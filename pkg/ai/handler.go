package ai

import (
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/zxh326/kite/pkg/cluster"
)

func HandleChat(c *gin.Context) {
	cfg, err := LoadRuntimeConfig()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to load AI config: %v", err)})
		return
	}
	if !cfg.Enabled {
		c.JSON(http.StatusBadRequest, gin.H{"error": "AI is not enabled"})
		return
	}

	var req ChatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid request: %v", err)})
		return
	}
	req.Language = detectRequestLanguage(req.Language, c.GetHeader("Accept-Language"))
	if len(req.Messages) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No messages provided"})
		return
	}

	clientSet, ok := getClusterClientSet(c)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cluster selected"})
		return
	}
	if modelOverride := strings.TrimSpace(req.Model); modelOverride != "" {
		cfg.Model = modelOverride
	}
	agent, err := NewAgent(clientSet, cfg)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to create AI agent: %v", err)})
		return
	}
	agent.effort = normalizeEffort(req.Effort)

	sendEvent, stopKeepalive := prepareSSE(c)
	defer stopKeepalive()

	agent.ProcessChat(c, &req, sendEvent)

	stopKeepalive()
	sendEvent(AgentEvent{Type: "done", Data: struct{}{}})
}

type ContinueRequest struct {
	SessionID string                 `json:"sessionId"`
	Action    string                 `json:"action"`
	Model     string                 `json:"model,omitempty"`
	Effort    string                 `json:"effort,omitempty"`
	Values    map[string]interface{} `json:"values,omitempty"`
}

func HandleContinue(c *gin.Context) {
	cfg, err := LoadRuntimeConfig()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to load AI config: %v", err)})
		return
	}
	if !cfg.Enabled {
		c.JSON(http.StatusBadRequest, gin.H{"error": "AI is not enabled"})
		return
	}

	var req ContinueRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": fmt.Sprintf("Invalid request: %v", err)})
		return
	}
	req.SessionID = strings.TrimSpace(req.SessionID)
	req.Action = strings.TrimSpace(req.Action)
	if req.SessionID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "sessionId is required"})
		return
	}
	if req.Action != continuationConfirm && req.Action != continuationConfirmAll && req.Action != continuationSubmit && req.Action != continuationDeny {
		c.JSON(http.StatusBadRequest, gin.H{"error": "action must be confirm, confirm_all, submit, or deny"})
		return
	}

	clientSet, ok := getClusterClientSet(c)
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cluster selected"})
		return
	}
	if modelOverride := strings.TrimSpace(req.Model); modelOverride != "" {
		cfg.Model = modelOverride
	}
	agent, err := NewAgent(clientSet, cfg)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": fmt.Sprintf("Failed to create AI agent: %v", err)})
		return
	}
	agent.effort = normalizeEffort(req.Effort)

	sendEvent, stopKeepalive := prepareSSE(c)
	defer stopKeepalive()

	if err := agent.ContinuePending(c, req.SessionID, req.Action, req.Values, sendEvent); err != nil {
		sendEvent(AgentEvent{Type: "error", Data: ErrorEvent{Message: err.Error()}})
	}

	stopKeepalive()
	sendEvent(AgentEvent{Type: "done", Data: struct{}{}})
}

const sseKeepaliveInterval = 20 * time.Second

func prepareSSE(c *gin.Context) (send func(AgentEvent), stop func()) {
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")

	w := c.Writer
	ctxDone := c.Request.Context().Done()

	var mu sync.Mutex
	send = func(event AgentEvent) {
		data := MarshalSSEEvent(event)
		mu.Lock()
		defer mu.Unlock()
		_, _ = fmt.Fprint(w, data)
		w.Flush()
	}

	done := make(chan struct{})
	var once sync.Once
	ticker := time.NewTicker(sseKeepaliveInterval)
	go func() {
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ctxDone:
				return
			case <-ticker.C:
				mu.Lock()
				select {
				case <-done:
					mu.Unlock()
					return
				default:
				}
				_, err := fmt.Fprint(w, ": keepalive\n\n")
				w.Flush()
				mu.Unlock()
				if err != nil {
					return
				}
			}
		}
	}()

	return send, func() {
		once.Do(func() {
			mu.Lock()
			close(done)
			mu.Unlock()
		})
	}
}

func getClusterClientSet(c *gin.Context) (*cluster.ClientSet, bool) {
	cs, exists := c.Get("cluster")
	if !exists {
		return nil, false
	}
	clientSet, ok := cs.(*cluster.ClientSet)
	return clientSet, ok
}
