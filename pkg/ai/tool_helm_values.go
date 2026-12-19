package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/zxh326/kite/pkg/helmutil"
	"github.com/zxh326/kite/pkg/model"
	yamlv3 "gopkg.in/yaml.v3"
	repo "helm.sh/helm/v4/pkg/repo/v1"
)

const (
	helmInlineValuesMaxChars     = 3500
	helmValuesOutlineMaxChildren = 6
	helmValuesSearchBeforeLines  = 2
	helmValuesSearchAfterLines   = 3
	artifactHubPackageAPIURL     = "https://artifacthub.io/api/v1/packages/helm/"
	artifactHubValuesAPIURL      = "https://artifacthub.io/api/v1/packages/"
)

type helmChartValuesResult struct {
	RawValues string
	Version   string
	ChartURL  string
	HasSchema bool
}

func executeGetHelmChartValues(ctx context.Context, args map[string]interface{}) (string, bool) {
	repositoryName, err := getRequiredString(args, "repository")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	chartName, err := getRequiredString(args, "chart")
	if err != nil {
		return "Error: " + err.Error(), true
	}
	source, _ := args["source"].(string)
	source = strings.ToLower(strings.TrimSpace(source))
	if source == "" {
		source = helmutil.ChartSourceRepository
	}
	version, _ := args["version"].(string)
	version = strings.TrimSpace(version)
	pathQuery, _ := args["path"].(string)
	pathQuery = strings.TrimSpace(pathQuery)
	searchQuery, _ := args["search"].(string)
	searchQuery = strings.TrimSpace(searchQuery)

	var res helmChartValuesResult
	switch source {
	case helmutil.ChartSourceRepository:
		res, err = loadRepositoryChartValues(repositoryName, chartName, version)
	case helmutil.ChartSourceArtifactHub:
		res, err = loadArtifactHubChartValues(ctx, repositoryName, chartName, version)
	default:
		return fmt.Sprintf("Error: unsupported source %q; use %q or %q", source, helmutil.ChartSourceRepository, helmutil.ChartSourceArtifactHub), true
	}
	if err != nil {
		return fmt.Sprintf("Error loading default values for %s/%s: %v", repositoryName, chartName, err), true
	}

	var header strings.Builder
	fmt.Fprintf(&header, "Chart: %s/%s (version: %s, source: %s)\n", repositoryName, chartName, res.Version, source)
	if res.ChartURL != "" {
		fmt.Fprintf(&header, "Chart URL: `%s`\n", res.ChartURL)
	}
	if res.HasSchema {
		header.WriteString("Schema: values.schema.json is present (Helm validates values against it on install/upgrade)\n")
	}

	body, isErr := formatHelmDefaultValues(res.RawValues, pathQuery, searchQuery, helmMaxOutputChars-header.Len()-64, "path", "search")
	if isErr {
		return header.String() + "\n" + body, true
	}
	return truncateHelmOutput(header.String() + "\n" + body), false
}

func loadRepositoryChartValues(repositoryName, chartName, version string) (helmChartValuesResult, error) {
	var repository model.HelmRepository
	if err := model.DB.Where("name = ?", repositoryName).First(&repository).Error; err != nil {
		return helmChartValuesResult{}, fmt.Errorf("repository %q not found", repositoryName)
	}
	indexFile, err := helmutil.LoadRepositoryCatalog(repository)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	versions := indexFile.Entries[chartName]
	if len(versions) == 0 {
		return helmChartValuesResult{}, fmt.Errorf("chart %q not found in repository %q", chartName, repositoryName)
	}

	var selected *repo.ChartVersion
	if version != "" {
		for _, v := range versions {
			if v.Version == version {
				selected = v
				break
			}
		}
		if selected == nil {
			recent := make([]string, 0, min(5, len(versions)))
			for i := 0; i < len(versions) && i < 5; i++ {
				recent = append(recent, versions[i].Version)
			}
			return helmChartValuesResult{}, fmt.Errorf("version %q not found for chart %s/%s (available: %s)", version, repositoryName, chartName, strings.Join(recent, ", "))
		}
	} else {
		selected = versions[0]
		for _, v := range versions[1:] {
			if helmutil.CompareChartVersions(v.Version, selected.Version) > 0 {
				selected = v
			}
		}
	}

	loadedChart, err := helmutil.LoadRepositoryArchive(repository, selected)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	rawValues, err := helmutil.ChartValues(loadedChart)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	chartURL := ""
	if len(selected.URLs) > 0 {
		chartURL = helmutil.ResolveURL(repository.URL, selected.URLs[0])
	}
	return helmChartValuesResult{
		RawValues: rawValues,
		Version:   selected.Version,
		ChartURL:  chartURL,
		HasSchema: loadedChart != nil && len(loadedChart.Schema) > 0,
	}, nil
}

func loadArtifactHubChartValues(ctx context.Context, repositoryName, chartName, version string) (helmChartValuesResult, error) {
	packageURL := artifactHubPackageAPIURL + url.PathEscape(repositoryName) + "/" + url.PathEscape(chartName)
	if version != "" {
		packageURL += "/" + url.PathEscape(version)
	}
	detailData, statusCode, err := fetchArtifactHubRaw(ctx, packageURL)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	if statusCode != http.StatusOK {
		return helmChartValuesResult{}, fmt.Errorf("ArtifactHub package lookup failed: HTTP %d", statusCode)
	}

	var detail struct {
		PackageID  string `json:"package_id"`
		Version    string `json:"version"`
		ContentURL string `json:"content_url"`
	}
	if err := json.Unmarshal(detailData, &detail); err != nil {
		return helmChartValuesResult{}, err
	}
	if detail.PackageID == "" || detail.Version == "" {
		return helmChartValuesResult{Version: detail.Version, ChartURL: detail.ContentURL}, nil
	}

	valuesURL := artifactHubValuesAPIURL + url.PathEscape(detail.PackageID) + "/" + url.PathEscape(detail.Version) + "/values"
	valuesData, statusCode, err := fetchArtifactHubRaw(ctx, valuesURL)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	if statusCode == http.StatusNotFound {
		return helmChartValuesResult{Version: detail.Version, ChartURL: detail.ContentURL}, nil
	}
	if statusCode != http.StatusOK {
		return helmChartValuesResult{}, fmt.Errorf("ArtifactHub values fetch failed: HTTP %d", statusCode)
	}

	return helmChartValuesResult{
		RawValues: string(valuesData),
		Version:   detail.Version,
		ChartURL:  detail.ContentURL,
	}, nil
}

func fetchArtifactHubRaw(ctx context.Context, targetURL string) ([]byte, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("User-Agent", "kite")
	client := http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, resp.StatusCode, err
	}
	return body, resp.StatusCode, nil
}

// formatHelmDefaultValues formats raw values.yaml with progressive disclosure:
// small files return in full; large files return an outline unless narrowed by path or search.
func formatHelmDefaultValues(rawValues, pathQuery, searchQuery string, maxChars int, pathParam, searchParam string) (string, bool) {
	if maxChars < 1000 {
		maxChars = 1000
	}
	normalized := strings.ReplaceAll(rawValues, "\r\n", "\n")
	if strings.TrimSpace(normalized) == "" {
		return "Default Values: (none)", false
	}

	lines := strings.Split(strings.TrimRight(normalized, "\n"), "\n")
	root := parseYAMLRootMapping(normalized)

	pathQuery = strings.Trim(strings.TrimSpace(pathQuery), ".")
	searchQuery = strings.TrimSpace(searchQuery)

	if pathQuery != "" {
		if root == nil {
			return "Error: unable to parse default values as a YAML mapping for path lookup; try using search instead.", true
		}
		keyNode, valNode, matchedPrefix, availableKeys := lookupYAMLPath(root, pathQuery)
		if keyNode == nil {
			var sb strings.Builder
			fmt.Fprintf(&sb, "Error: path %q not found in default values.", pathQuery)
			if len(availableKeys) > 0 {
				if matchedPrefix != "" {
					fmt.Fprintf(&sb, " Available keys under %q: %s", matchedPrefix, strings.Join(availableKeys, ", "))
				} else {
					fmt.Fprintf(&sb, " Available top-level keys: %s", strings.Join(availableKeys, ", "))
				}
			}
			return sb.String(), true
		}

		startLine, endLine := extractYAMLNodeLineRange(lines, keyNode, valNode)
		sectionLines := lines[startLine-1 : endLine]
		if searchQuery != "" {
			return formatYAMLSearchResult(sectionLines, startLine, nil, searchQuery, pathQuery, maxChars, pathParam, searchParam), false
		}

		sectionText := strings.Join(sectionLines, "\n")
		if len(sectionText) <= maxChars {
			return fmt.Sprintf("Default Values at `%s` (lines %d-%d):\n```yaml\n%s\n```", pathQuery, startLine, endLine, sectionText), false
		}

		if valNode.Kind == yamlv3.MappingNode && len(valNode.Content) > 0 {
			outline := buildYAMLOutline(valNode, pathQuery, maxChars-300, searchParam)
			return fmt.Sprintf(
				"Default Values at `%s` (lines %d-%d, %d lines / %d chars — too large to show in full).\nShowing child keys under `%s`. Narrow further with `%s` (e.g. `%s.<key>`) or `%s`:\n\n%s",
				pathQuery, startLine, endLine, len(sectionLines), len(sectionText), pathQuery, pathParam, pathQuery, searchParam, outline,
			), false
		}

		return fmt.Sprintf(
			"Default Values at `%s` (lines %d-%d, truncated; use `%s` to filter):\n```yaml\n%s\n# ... (truncated)\n```",
			pathQuery, startLine, endLine, searchParam, sectionText[:maxChars-120],
		), false
	}

	if searchQuery != "" {
		return formatYAMLSearchResult(lines, 1, root, searchQuery, "", maxChars, pathParam, searchParam), false
	}

	if len(normalized) <= helmInlineValuesMaxChars && len(normalized) <= maxChars-100 {
		return fmt.Sprintf("Default Values (%d lines):\n```yaml\n%s\n```", len(lines), strings.TrimRight(normalized, "\n")), false
	}

	if root != nil && len(root.Content) > 0 {
		outline := buildYAMLOutline(root, "", maxChars-350, searchParam)
		return fmt.Sprintf(
			"Default Values (%d lines, %d chars — showing top-level outline to keep context compact).\nPass `%s` (e.g. `ingress`, `controller.service`) or `%s` (e.g. `storageClass`) to inspect specific sections:\n\n%s",
			len(lines), len(normalized), pathParam, searchParam, outline,
		), false
	}

	snippet := strings.TrimRight(normalized, "\n")
	if len(snippet) > maxChars-120 {
		snippet = snippet[:maxChars-120] + fmt.Sprintf("\n# ... (truncated; use %s to inspect specific keys)", searchParam)
	}
	return fmt.Sprintf("Default Values (%d lines):\n```yaml\n%s\n```", len(lines), snippet), false
}

func parseYAMLRootMapping(raw string) *yamlv3.Node {
	var doc yamlv3.Node
	if err := yamlv3.Unmarshal([]byte(raw), &doc); err != nil {
		return nil
	}
	if doc.Kind != yamlv3.DocumentNode || len(doc.Content) == 0 {
		return nil
	}
	root := doc.Content[0]
	if root.Kind != yamlv3.MappingNode {
		return nil
	}
	return root
}

func lookupYAMLPath(root *yamlv3.Node, path string) (*yamlv3.Node, *yamlv3.Node, string, []string) {
	current := root
	remaining := path
	matchedPrefix := ""

	for remaining != "" {
		if current == nil || current.Kind != yamlv3.MappingNode {
			return nil, nil, matchedPrefix, nil
		}

		// Prefer an exact match on the full remaining path for keys containing dots.
		for i := 0; i+1 < len(current.Content); i += 2 {
			if current.Content[i].Value == remaining {
				return current.Content[i], current.Content[i+1], matchedPrefix, nil
			}
		}

		segment, rest, hasDot := strings.Cut(remaining, ".")
		var matchedKey, matchedVal *yamlv3.Node
		for i := 0; i+1 < len(current.Content); i += 2 {
			if current.Content[i].Value == segment {
				matchedKey = current.Content[i]
				matchedVal = current.Content[i+1]
				break
			}
		}
		if matchedKey == nil {
			keys := make([]string, 0, len(current.Content)/2)
			for i := 0; i+1 < len(current.Content); i += 2 {
				keys = append(keys, current.Content[i].Value)
			}
			return nil, nil, matchedPrefix, keys
		}
		if !hasDot {
			return matchedKey, matchedVal, matchedPrefix, nil
		}
		if matchedPrefix == "" {
			matchedPrefix = segment
		} else {
			matchedPrefix += "." + segment
		}
		current = matchedVal
		remaining = rest
	}
	return nil, nil, matchedPrefix, nil
}

func extractYAMLNodeLineRange(lines []string, keyNode, valNode *yamlv3.Node) (int, int) {
	keyLine := keyNode.Line
	if keyLine < 1 {
		keyLine = 1
	}
	if keyLine > len(lines) {
		keyLine = len(lines)
	}
	keyIndent := keyNode.Column - 1
	if keyIndent < 0 {
		keyIndent = 0
	}

	// Include immediately preceding doc comments attached to this key.
	start := keyLine
	for start > 1 {
		prev := lines[start-2]
		trimmed := strings.TrimSpace(prev)
		if trimmed == "" || !strings.HasPrefix(trimmed, "#") || leadingSpaces(prev) < keyIndent {
			break
		}
		start--
	}

	minEnd := maxYAMLNodeLine(valNode)
	if minEnd < keyLine {
		minEnd = keyLine
	}
	if minEnd > len(lines) {
		minEnd = len(lines)
	}

	// Walk forward until a non-comment line at or outside keyIndent starts the next sibling/block.
	end := minEnd
	for end < len(lines) {
		next := lines[end]
		trimmed := strings.TrimSpace(next)
		if trimmed != "" && !strings.HasPrefix(trimmed, "#") && leadingSpaces(next) <= keyIndent {
			break
		}
		end++
	}

	// Trim trailing blank lines and comments belonging to the following sibling.
	for end > minEnd {
		cur := lines[end-1]
		trimmed := strings.TrimSpace(cur)
		if trimmed == "" || (strings.HasPrefix(trimmed, "#") && leadingSpaces(cur) <= keyIndent) {
			end--
			continue
		}
		break
	}

	return start, end
}

func maxYAMLNodeLine(node *yamlv3.Node) int {
	if node == nil {
		return 0
	}
	maxLine := node.Line
	if node.Kind == yamlv3.ScalarNode && strings.Contains(node.Value, "\n") {
		maxLine += strings.Count(node.Value, "\n")
	}
	for _, child := range node.Content {
		if childMax := maxYAMLNodeLine(child); childMax > maxLine {
			maxLine = childMax
		}
	}
	return maxLine
}

func buildYAMLOutline(mapping *yamlv3.Node, prefix string, maxChars int, searchParam string) string {
	var sb strings.Builder
	totalKeys := len(mapping.Content) / 2
	shown := 0
	for i := 0; i+1 < len(mapping.Content); i += 2 {
		keyNode := mapping.Content[i]
		valNode := mapping.Content[i+1]
		fullKey := keyNode.Value
		if prefix != "" {
			fullKey = prefix + "." + keyNode.Value
		}

		var line strings.Builder
		fmt.Fprintf(&line, "- `%s` (L%d, %s)", fullKey, keyNode.Line, summarizeYAMLNodeValue(valNode))
		if comment := briefYAMLComment(keyNode.HeadComment, valNode.LineComment, keyNode.LineComment); comment != "" {
			fmt.Fprintf(&line, " — %s", comment)
		}
		line.WriteString("\n")

		if sb.Len()+line.Len() > maxChars-80 && shown > 0 {
			fmt.Fprintf(&sb, "... (%d more keys omitted; use `%s` to find specific keys)\n", totalKeys-shown, searchParam)
			break
		}
		sb.WriteString(line.String())
		shown++
	}
	return strings.TrimRight(sb.String(), "\n")
}

func summarizeYAMLNodeValue(node *yamlv3.Node) string {
	if node == nil {
		return "null"
	}
	switch node.Kind {
	case yamlv3.MappingNode:
		n := len(node.Content) / 2
		if n == 0 {
			return "map {}"
		}
		childKeys := make([]string, 0, min(n, helmValuesOutlineMaxChildren))
		for i := 0; i+1 < len(node.Content) && len(childKeys) < helmValuesOutlineMaxChildren; i += 2 {
			childKeys = append(childKeys, node.Content[i].Value)
		}
		suffix := ""
		if n > helmValuesOutlineMaxChildren {
			suffix = ", ..."
		}
		return fmt.Sprintf("map[%d]: %s%s", n, strings.Join(childKeys, ", "), suffix)
	case yamlv3.SequenceNode:
		if len(node.Content) == 0 {
			return "list []"
		}
		return fmt.Sprintf("list[%d]", len(node.Content))
	case yamlv3.ScalarNode:
		if node.Tag == "!!null" {
			return "null"
		}
		val := strings.ReplaceAll(strings.TrimSpace(node.Value), "\n", " ")
		if node.Tag == "!!str" {
			if len(val) > 40 {
				val = val[:40] + "..."
			}
			return fmt.Sprintf("%q", val)
		}
		if len(val) > 40 {
			val = val[:40] + "..."
		}
		return val
	case yamlv3.AliasNode:
		if node.Alias != nil {
			return summarizeYAMLNodeValue(node.Alias)
		}
		return "alias"
	default:
		return "value"
	}
}

func briefYAMLComment(candidates ...string) string {
	for _, raw := range candidates {
		if raw == "" {
			continue
		}
		for _, line := range strings.Split(raw, "\n") {
			trimmed := strings.TrimSpace(line)
			trimmed = strings.TrimLeft(trimmed, "#")
			trimmed = strings.TrimSpace(trimmed)
			trimmed = strings.TrimPrefix(trimmed, "--")
			trimmed = strings.TrimSpace(trimmed)
			if trimmed == "" || strings.Trim(trimmed, "-=*_# ") == "" {
				continue
			}
			if strings.HasPrefix(trimmed, "@section") || strings.HasPrefix(trimmed, "@param") || strings.HasPrefix(trimmed, "@extra") {
				continue
			}
			if len(trimmed) > 80 {
				return trimmed[:80] + "..."
			}
			return trimmed
		}
	}
	return ""
}

type yamlSectionMark struct {
	line int
	name string
}

func formatYAMLSearchResult(lines []string, baseLine int, root *yamlv3.Node, query, scopePath string, maxChars int, pathParam, searchParam string) string {
	lowerQuery := strings.ToLower(query)
	type lineWindow struct {
		start int
		end   int
	}
	var windows []lineWindow
	matchCount := 0
	for i, line := range lines {
		if !strings.Contains(strings.ToLower(line), lowerQuery) {
			continue
		}
		matchCount++
		start := i - helmValuesSearchBeforeLines
		if start < 0 {
			start = 0
		}
		end := i + helmValuesSearchAfterLines
		if end >= len(lines) {
			end = len(lines) - 1
		}
		if len(windows) > 0 && start <= windows[len(windows)-1].end+1 {
			if end > windows[len(windows)-1].end {
				windows[len(windows)-1].end = end
			}
		} else {
			windows = append(windows, lineWindow{start: start, end: end})
		}
	}

	if matchCount == 0 {
		var sb strings.Builder
		if scopePath != "" {
			fmt.Fprintf(&sb, "No matches for %q under `%s`.", query, scopePath)
		} else {
			fmt.Fprintf(&sb, "No matches for %q in default values.", query)
		}
		if root != nil && len(root.Content) > 0 {
			keys := make([]string, 0, len(root.Content)/2)
			for i := 0; i+1 < len(root.Content); i += 2 {
				keys = append(keys, root.Content[i].Value)
			}
			fmt.Fprintf(&sb, "\nTop-level keys: %s", strings.Join(keys, ", "))
		}
		return sb.String()
	}

	var sections []yamlSectionMark
	if root != nil {
		for i := 0; i+1 < len(root.Content); i += 2 {
			sections = append(sections, yamlSectionMark{
				line: root.Content[i].Line,
				name: root.Content[i].Value,
			})
		}
	}

	var sb strings.Builder
	if scopePath != "" {
		fmt.Fprintf(&sb, "Found %d matching line(s) for %q under `%s` (%d section(s)):\n\n", matchCount, query, scopePath, len(windows))
	} else {
		fmt.Fprintf(&sb, "Found %d matching line(s) for %q (%d section(s)):\n\n", matchCount, query, len(windows))
	}

	shownWindows := 0
	for _, w := range windows {
		var block strings.Builder
		absStart := baseLine + w.start
		absEnd := baseLine + w.end
		if section := enclosingSectionName(sections, absStart); section != "" {
			fmt.Fprintf(&block, "# lines %d-%d (under %s)\n", absStart, absEnd, section)
		} else {
			fmt.Fprintf(&block, "# lines %d-%d\n", absStart, absEnd)
		}
		block.WriteString("```yaml\n")
		for idx := w.start; idx <= w.end; idx++ {
			fmt.Fprintf(&block, "%d | %s\n", baseLine+idx, lines[idx])
		}
		block.WriteString("```\n\n")

		if sb.Len()+block.Len() > maxChars-120 && shownWindows > 0 {
			fmt.Fprintf(&sb, "... (%d more matching section(s) omitted; narrow `%s` or pass `%s`)\n", len(windows)-shownWindows, searchParam, pathParam)
			break
		}
		sb.WriteString(block.String())
		shownWindows++
	}
	return strings.TrimRight(sb.String(), "\n")
}

func enclosingSectionName(sections []yamlSectionMark, line int) string {
	name := ""
	for _, s := range sections {
		if s.line <= line {
			name = s.name
		} else {
			break
		}
	}
	return name
}
