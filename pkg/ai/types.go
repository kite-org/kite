package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

const (
	messageRoleUser      = "user"
	messageRoleAssistant = "assistant"
	messageRoleTool      = "tool"

	contentBlockText             = "text"
	contentBlockThinking         = "thinking"
	contentBlockRedactedThinking = "redacted_thinking"
	contentBlockToolCall         = "tool_call"
	contentBlockToolResult       = "tool_result"
)

type AgentMessage struct {
	Role       string         `json:"role"`
	Content    []ContentBlock `json:"content"`
	StopReason string         `json:"stop_reason,omitempty"`
}

type ContentBlock struct {
	Type          string                 `json:"type"`
	Text          string                 `json:"text,omitempty"`
	Signature     string                 `json:"signature,omitempty"`
	Data          string                 `json:"data,omitempty"`
	ToolCallID    string                 `json:"tool_call_id,omitempty"`
	ToolName      string                 `json:"tool_name,omitempty"`
	Arguments     map[string]interface{} `json:"arguments,omitempty"`
	RawArguments  string                 `json:"raw_arguments,omitempty"`
	ArgumentError string                 `json:"argument_error,omitempty"`
	IsError       bool                   `json:"is_error,omitempty"`
}

type ToolCall struct {
	ID            string                 `json:"id"`
	Name          string                 `json:"name"`
	Arguments     map[string]interface{} `json:"arguments,omitempty"`
	RawArguments  string                 `json:"raw_arguments,omitempty"`
	ArgumentError string                 `json:"argument_error,omitempty"`
	Index         int64                  `json:"-"`
}

type ToolResult struct {
	ToolCallID string `json:"tool_call_id"`
	ToolName   string `json:"tool_name"`
	Content    string `json:"content"`
	IsError    bool   `json:"is_error"`
	Summary    string `json:"summary,omitempty"`
	Severity   string `json:"severity,omitempty"`
	DurationMs int64  `json:"duration_ms,omitempty"`
}

type ThreadMessagePartInput struct {
	Type       string                 `json:"type"`
	Text       string                 `json:"text,omitempty"`
	ToolCallID string                 `json:"toolCallId,omitempty"`
	ToolName   string                 `json:"toolName,omitempty"`
	Args       map[string]interface{} `json:"args,omitempty"`
	Result     interface{}            `json:"result,omitempty"`
	IsError    bool                   `json:"isError,omitempty"`
}

type ThreadMessageInput struct {
	ID      string                   `json:"id,omitempty"`
	Role    string                   `json:"role"`
	Content []ThreadMessagePartInput `json:"content"`
}

type ChatRequest struct {
	Messages    []ThreadMessageInput `json:"messages"`
	Mode        string               `json:"mode,omitempty"`
	Model       string               `json:"model,omitempty"`
	Effort      string               `json:"effort,omitempty"`
	Language    string               `json:"language,omitempty"`
	PageContext *PageContext         `json:"page_context"`
}

func threadMessagesToAgentMessages(inputs []ThreadMessageInput, limits conversationLimits) []AgentMessage {
	out := make([]AgentMessage, 0, len(inputs))
	for _, msg := range inputs {
		switch msg.Role {
		case messageRoleUser:
			blocks := make([]ContentBlock, 0, len(msg.Content))
			for _, part := range msg.Content {
				if part.Type == "text" && strings.TrimSpace(part.Text) != "" {
					blocks = append(blocks, ContentBlock{Type: contentBlockText, Text: part.Text})
				}
			}
			if len(blocks) > 0 {
				out = append(out, AgentMessage{Role: messageRoleUser, Content: blocks})
			}
		case messageRoleAssistant:
			var assistantBlocks []ContentBlock
			var pendingResults []ContentBlock
			flush := func() {
				if len(assistantBlocks) > 0 {
					out = append(out, AgentMessage{Role: messageRoleAssistant, Content: assistantBlocks})
					assistantBlocks = nil
				}
				if len(pendingResults) > 0 {
					out = append(out, AgentMessage{Role: messageRoleTool, Content: pendingResults})
					pendingResults = nil
				}
			}
			for _, part := range msg.Content {
				switch part.Type {
				case "text":
					if len(pendingResults) > 0 {
						flush()
					}
					if strings.TrimSpace(part.Text) != "" {
						assistantBlocks = append(assistantBlocks, ContentBlock{Type: contentBlockText, Text: part.Text})
					}
				case "reasoning":
					if len(pendingResults) > 0 {
						flush()
					}
					if strings.TrimSpace(part.Text) != "" {
						assistantBlocks = append(assistantBlocks, ContentBlock{Type: contentBlockThinking, Text: part.Text})
					}
				case "tool-call":
					if part.ToolCallID == "" || part.ToolName == "" || part.Result == nil {
						continue
					}
					var resultText string
					switch v := part.Result.(type) {
					case string:
						resultText = v
					default:
						raw, err := json.Marshal(v)
						if err == nil {
							resultText = string(raw)
						}
					}
					args := part.Args
					if args == nil {
						args = map[string]interface{}{}
					}
					assistantBlocks = append(assistantBlocks, ContentBlock{
						Type:       contentBlockToolCall,
						ToolCallID: part.ToolCallID,
						ToolName:   part.ToolName,
						Arguments:  args,
					})
					pendingResults = append(pendingResults, ContentBlock{
						Type:       contentBlockToolResult,
						ToolCallID: part.ToolCallID,
						ToolName:   part.ToolName,
						Text:       resultText,
						IsError:    part.IsError,
					})
				}
			}
			flush()
		}
	}
	return normalizeAgentMessages(out, limits)
}

type AgentEvent struct {
	Type string      `json:"-"`
	Data interface{} `json:"-"`
}

type MessageDeltaEvent struct {
	BlockType string `json:"block_type"`
	Content   string `json:"content"`
}

type MessageEndEvent struct {
	Message AgentMessage `json:"message"`
}

type ToolCallEvent struct {
	ToolCall ToolCall `json:"tool_call"`
}

type ToolResultEvent struct {
	ToolResult ToolResult `json:"tool_result"`
}

type ConfirmationRequiredEvent struct {
	SessionID string        `json:"session_id"`
	ToolCall  ToolCall      `json:"tool_call"`
	Artifact  *ToolArtifact `json:"artifact,omitempty"`
}

type InputRequiredEvent struct {
	SessionID string             `json:"session_id"`
	ToolCall  ToolCall           `json:"tool_call"`
	Input     interactionRequest `json:"input"`
}

type ErrorEvent struct {
	Message string `json:"message"`
}

type providerRequest struct {
	SystemPrompt string
	Messages     []AgentMessage
	Tools        []agentToolDefinition
	Model        string
	Effort       string
	MaxTokens    int
}

type modelProvider interface {
	Stream(context.Context, providerRequest, func(AgentEvent)) (AgentMessage, error)
}

func (m AgentMessage) toolCalls() []ToolCall {
	calls := make([]ToolCall, 0)
	for _, block := range m.Content {
		if block.Type != contentBlockToolCall {
			continue
		}
		calls = append(calls, ToolCall{
			ID:            block.ToolCallID,
			Name:          block.ToolName,
			Arguments:     block.Arguments,
			RawArguments:  block.RawArguments,
			ArgumentError: block.ArgumentError,
		})
	}
	return calls
}

func (m AgentMessage) hasContent() bool {
	for _, block := range m.Content {
		switch block.Type {
		case contentBlockText, contentBlockThinking:
			if strings.TrimSpace(block.Text) != "" {
				return true
			}
		case contentBlockRedactedThinking, contentBlockToolCall, contentBlockToolResult:
			return true
		}
	}
	return false
}

func toolResultBlock(result ToolResult) ContentBlock {
	return ContentBlock{
		Type:       contentBlockToolResult,
		Text:       result.Content,
		ToolCallID: result.ToolCallID,
		ToolName:   result.ToolName,
		IsError:    result.IsError,
	}
}

// normalizeAgentMessages bounds a replayed transcript before it is handed to a
// provider. Limits are per-provider: an Anthropic-class context window absorbs
// a far longer history than the smaller windows the OpenAI path is realistically
// pointed at, and collapsing both onto one budget would silently truncate long
// agent conversations on the provider that can afford them.
func normalizeAgentMessages(messages []AgentMessage, limits conversationLimits) []AgentMessage {
	if len(messages) > limits.maxMessages {
		messages = messages[len(messages)-limits.maxMessages:]
	}

	normalized := make([]AgentMessage, 0, len(messages))
	for _, message := range messages {
		if message.Role != messageRoleAssistant && message.Role != messageRoleTool {
			message.Role = messageRoleUser
		}

		blocks := make([]ContentBlock, 0, len(message.Content))
		for _, block := range message.Content {
			switch block.Type {
			case contentBlockText:
				if message.Role == messageRoleTool {
					continue
				}
				block.Text = strings.TrimSpace(block.Text)
				if message.Role == messageRoleAssistant {
					// Defensive rescue: strip tool calls a previous (broken)
					// turn leaked as text/XML, so a poisoned history does not
					// re-poison the model into emitting textual calls again.
					block.Text = strings.TrimSpace(stripLeakedToolCalls(block.Text))
				}
				if block.Text == "" {
					continue
				}
				block.Text = truncateWithNotice(block.Text, limits.maxChars, message.Role+" message")
			case contentBlockThinking:
				if message.Role != messageRoleAssistant {
					continue
				}
				if block.Signature == "" {
					// An unsigned thinking block cannot be replayed to the
					// provider verbatim, so it is safe to cut; a signed one is
					// left byte-identical or its signature stops verifying.
					block.Text = truncateRunes(strings.TrimSpace(block.Text), limits.maxChars)
				}
				if block.Text == "" {
					continue
				}
			case contentBlockRedactedThinking:
				if message.Role != messageRoleAssistant || block.Data == "" {
					continue
				}
			case contentBlockToolCall:
				if message.Role != messageRoleAssistant || block.ToolCallID == "" || block.ToolName == "" {
					continue
				}
			case contentBlockToolResult:
				if message.Role != messageRoleTool || block.ToolCallID == "" || block.ToolName == "" {
					continue
				}
				block.Text = truncateWithNotice(block.Text, limits.maxToolResultChars, "tool result "+block.ToolName)
			default:
				continue
			}
			blocks = append(blocks, block)
		}
		if len(blocks) == 0 {
			continue
		}
		message.Content = blocks
		normalized = append(normalized, message)
	}

	// Per-message caps bound one message; only the aggregate budget bounds the
	// request, which is what the provider's context window actually limits.
	normalized = trimToTotalBudget(normalized, limits.maxTotalChars)

	// Budget trimming can leave the transcript starting mid-exchange; drop up
	// to the first user turn so no tool_result is orphaned from its tool_use.
	for len(normalized) > 0 && normalized[0].Role != messageRoleUser {
		normalized = normalized[1:]
	}
	return normalized
}

func parseToolCallArguments(raw string) (map[string]interface{}, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return map[string]interface{}{}, nil
	}

	args := map[string]interface{}{}
	if err := json.Unmarshal([]byte(raw), &args); err != nil {
		return nil, err
	}
	return args, nil
}

func MarshalSSEEvent(event AgentEvent) string {
	data, err := json.Marshal(event.Data)
	if err != nil {
		return "event: error\ndata: {\"message\":\"marshal error\"}\n\n"
	}
	return fmt.Sprintf("event: %s\ndata: %s\n\n", event.Type, string(data))
}
