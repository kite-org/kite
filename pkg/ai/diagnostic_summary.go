package ai

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
)

const (
	diagnosticSeverityOK      = "ok"
	diagnosticSeverityWarning = "warning"
	diagnosticSeverityError   = "error"
)

var (
	reExitCode      = regexp.MustCompile(`(?i)exit\s*code[:=]\s*(\d+)`)
	reRestartCount  = regexp.MustCompile(`(?i)restart(?:s|\s*count)[:=]\s*(\d+)`)
	reFoundCount    = regexp.MustCompile(`^Found\s+(\d+)\s+([^\n(]+)`)
	reEventReason   = regexp.MustCompile(`(?i)reason=([^\s|,]+)`)
	rePromSeries    = regexp.MustCompile(`(?i)Results\s*\((\d+)\s+series\)`)
	rePromSampleVal = regexp.MustCompile(`^-\s+.+:\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*$`)
	rePromMaxVal    = regexp.MustCompile(`(?i)max=([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)`)
	reNodesOverview = regexp.MustCompile(`Nodes:\s*(\d+)\s+total,\s*(\d+)\s+ready`)
	rePodsOverview  = regexp.MustCompile(`Pods:\s*(\d+)\s+total\s*\((\d+)\s+running,\s*(\d+)\s+pending,\s*(\d+)\s+failed`)
	reStatusPhase   = regexp.MustCompile(`(?m)^(?:\s*Status|\s*phase):\s*([A-Za-z]+)`)
)

var knownAnomalySignals = []string{
	"OOMKilled",
	"CrashLoopBackOff",
	"ImagePullBackOff",
	"ErrImagePull",
	"CreateContainerConfigError",
	"CreateContainerError",
	"FailedScheduling",
	"Unschedulable",
	"Evicted",
	"NodeNotReady",
	"BackOff",
}

func summarizeToolResult(toolName string, args map[string]interface{}, content string, isError bool) (string, string) {
	if isError {
		return summarizeToolError(content), diagnosticSeverityError
	}

	switch toolName {
	case "get_resource", "describe_resource":
		return summarizeSingleResource(content)
	case "list_resources":
		kind, _ := args["kind"].(string)
		return summarizeListResources(kind, content)
	case "get_pod_logs":
		return summarizePodLogs(content)
	case "get_cluster_overview":
		return summarizeClusterOverview(content)
	case "query_prometheus":
		return summarizePrometheusResult(content)
	default:
		return "", diagnosticSeverityOK
	}
}

func summarizeToolError(content string) string {
	lower := strings.ToLower(content)
	switch {
	case strings.Contains(lower, "forbidden") || strings.Contains(lower, "permission") || strings.Contains(lower, "not allowed"):
		return "Permission denied"
	case strings.Contains(lower, "not found"):
		return "Not found"
	case strings.Contains(lower, "prometheus is not configured"):
		return "Prometheus not configured"
	case strings.Contains(lower, "user denied"):
		return "Denied by user"
	}

	line := strings.TrimSpace(strings.Split(content, "\n")[0])
	line = strings.TrimPrefix(line, "Error: ")
	if len(line) > 72 {
		return line[:72] + "…"
	}
	return line
}

func summarizeSingleResource(content string) (string, string) {
	signals := extractAnomalySignals(content, 2)
	var findings []string
	findings = append(findings, signals...)

	if m := reExitCode.FindStringSubmatch(content); len(m) == 2 && m[1] != "0" {
		findings = append(findings, "Exit Code "+m[1])
	}
	if m := reRestartCount.FindStringSubmatch(content); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			findings = append(findings, fmt.Sprintf("%d restarts", n))
		}
	}

	if len(findings) > 0 {
		return strings.Join(findings, ", "), diagnosticSeverityWarning
	}

	if m := reStatusPhase.FindStringSubmatch(content); len(m) == 2 {
		return m[1], diagnosticSeverityOK
	}
	return "", diagnosticSeverityOK
}

func summarizeListResources(kind, content string) (string, string) {
	kindLower := strings.ToLower(strings.TrimSpace(kind))
	if kindLower == "event" || kindLower == "events" {
		return summarizeEventList(content)
	}

	total := -1
	if m := reFoundCount.FindStringSubmatch(content); len(m) == 3 {
		if n, err := strconv.Atoi(m[1]); err == nil {
			total = n
		}
	}

	if kindLower == "pod" || kindLower == "pods" {
		return summarizePodList(total, content)
	}

	if total >= 0 {
		return fmt.Sprintf("%d items", total), diagnosticSeverityOK
	}
	return "", diagnosticSeverityOK
}

func summarizeEventList(content string) (string, string) {
	warningCount := 0
	reasons := make([]string, 0, 3)
	seen := make(map[string]struct{})

	for _, line := range strings.Split(content, "\n") {
		if !strings.HasPrefix(line, "- ") {
			continue
		}
		if !strings.Contains(line, "type=Warning") && !strings.Contains(line, "Warning") {
			continue
		}
		warningCount++
		if m := reEventReason.FindStringSubmatch(line); len(m) == 2 {
			r := m[1]
			if _, ok := seen[r]; !ok && len(reasons) < 3 {
				seen[r] = struct{}{}
				reasons = append(reasons, r)
			}
		}
	}

	if warningCount > 0 {
		if len(reasons) > 0 {
			return fmt.Sprintf("%d warnings (%s)", warningCount, strings.Join(reasons, ", ")), diagnosticSeverityWarning
		}
		return fmt.Sprintf("%d warnings", warningCount), diagnosticSeverityWarning
	}
	return "No warnings", diagnosticSeverityOK
}

func summarizePodList(total int, content string) (string, string) {
	pods := fmt.Sprintf("%d pods", total)
	truncated := total > maxListedResourceItems
	if truncated {
		pods = fmt.Sprintf("%d pods (first %d checked)", total, maxListedResourceItems)
	}
	unhealthy := 0
	signals := make([]string, 0, 2)
	seen := make(map[string]struct{})

	for _, line := range strings.Split(content, "\n") {
		if !strings.HasPrefix(line, "- ") {
			continue
		}
		lineSignals := extractAnomalySignals(line, 1)
		isPendingOrFailed := strings.Contains(line, "phase=Pending") || strings.Contains(line, "phase=Failed")
		if len(lineSignals) > 0 || isPendingOrFailed {
			unhealthy++
			for _, s := range lineSignals {
				if _, ok := seen[s]; !ok && len(signals) < 2 {
					seen[s] = struct{}{}
					signals = append(signals, s)
				}
			}
		}
	}

	if unhealthy > 0 {
		if len(signals) > 0 {
			return fmt.Sprintf("%s, %d unhealthy (%s)", pods, unhealthy, strings.Join(signals, ", ")), diagnosticSeverityWarning
		}
		return fmt.Sprintf("%s, %d unhealthy", pods, unhealthy), diagnosticSeverityWarning
	}
	if truncated {
		// The unchecked pods may be the unhealthy ones.
		return pods, diagnosticSeverityWarning
	}
	if total >= 0 {
		return pods, diagnosticSeverityOK
	}
	return "", diagnosticSeverityOK
}

func summarizePodLogs(content string) (string, string) {
	if strings.HasPrefix(content, "No logs available") {
		return "No logs", diagnosticSeverityOK
	}

	body := content
	if start := strings.Index(content, "```\n"); start >= 0 {
		body = content[start+4:]
		if end := strings.LastIndex(body, "\n```"); end >= 0 {
			body = body[:end]
		}
	}

	lineCount := 0
	errorLines := 0
	for _, line := range strings.Split(body, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		lineCount++
		lower := strings.ToLower(trimmed)
		if strings.Contains(lower, "error") ||
			strings.Contains(lower, "panic") ||
			strings.Contains(lower, "fatal") ||
			strings.Contains(lower, "oom") ||
			strings.Contains(lower, "exception") {
			errorLines++
		}
	}

	if errorLines > 0 {
		return fmt.Sprintf("%d lines, %d errors", lineCount, errorLines), diagnosticSeverityWarning
	}
	if lineCount > 0 {
		return fmt.Sprintf("%d lines", lineCount), diagnosticSeverityOK
	}
	return "No logs", diagnosticSeverityOK
}

func summarizeClusterOverview(content string) (string, string) {
	var parts []string
	severity := diagnosticSeverityOK

	if m := reNodesOverview.FindStringSubmatch(content); len(m) == 3 {
		parts = append(parts, fmt.Sprintf("%s/%s nodes ready", m[2], m[1]))
		if m[1] != m[2] {
			severity = diagnosticSeverityWarning
		}
	}
	if m := rePodsOverview.FindStringSubmatch(content); len(m) == 5 {
		parts = append(parts, fmt.Sprintf("%s pods", m[1]))
		if m[3] != "0" || m[4] != "0" {
			severity = diagnosticSeverityWarning
			parts = append(parts, fmt.Sprintf("%s pending, %s failed", m[3], m[4]))
		}
	}

	return strings.Join(parts, ", "), severity
}

func summarizePrometheusResult(content string) (string, string) {
	if strings.Contains(content, "No data returned") {
		return "No data", diagnosticSeverityOK
	}

	seriesCount := 0
	if m := rePromSeries.FindStringSubmatch(content); len(m) == 2 {
		if n, err := strconv.Atoi(m[1]); err == nil {
			seriesCount = n
		}
	}

	hasPeak := false
	peak := math.Inf(-1)
	for _, line := range strings.Split(content, "\n") {
		if m := rePromMaxVal.FindStringSubmatch(line); len(m) == 2 {
			if v, err := strconv.ParseFloat(m[1], 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v > peak {
				peak = v
				hasPeak = true
			}
			continue
		}
		if m := rePromSampleVal.FindStringSubmatch(line); len(m) == 2 {
			if v, err := strconv.ParseFloat(m[1], 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) && v > peak {
				peak = v
				hasPeak = true
			}
		}
	}

	var parts []string
	if seriesCount > 0 {
		parts = append(parts, fmt.Sprintf("%d series", seriesCount))
	}
	if hasPeak {
		parts = append(parts, fmt.Sprintf("peak %s", formatCompactNumber(peak)))
	}
	return strings.Join(parts, ", "), diagnosticSeverityOK
}

func extractAnomalySignals(text string, limit int) []string {
	found := make([]string, 0, limit)
	for _, sig := range knownAnomalySignals {
		if strings.Contains(text, sig) {
			found = append(found, sig)
			if len(found) >= limit {
				break
			}
		}
	}
	return found
}

func formatCompactNumber(v float64) string {
	abs := math.Abs(v)
	switch {
	case abs >= 1e9:
		return fmt.Sprintf("%.2fG", v/1e9)
	case abs >= 1e6:
		return fmt.Sprintf("%.2fM", v/1e6)
	case abs >= 1e3:
		return fmt.Sprintf("%.1fk", v/1e3)
	case abs == math.Trunc(abs):
		return fmt.Sprintf("%.0f", v)
	default:
		return fmt.Sprintf("%.2f", v)
	}
}
