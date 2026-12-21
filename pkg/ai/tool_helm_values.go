package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/zxh326/kite/pkg/helmutil"
	"github.com/zxh326/kite/pkg/model"
	yamlv3 "gopkg.in/yaml.v3"
	"helm.sh/helm/v4/pkg/registry"
	repo "helm.sh/helm/v4/pkg/repo/v1"
)

const (
	helmInlineValuesMaxChars     = 3500
	helmValuesOutlineMaxChildren = 6
	helmValuesErrorMaxKeys       = 30
	helmValuesSearchBeforeLines  = 2
	helmValuesSearchAfterLines   = 3
	helmValuesSearchMaxLineChars = 240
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

	body, isErr := formatHelmDefaultValues(res.RawValues, pathQuery, searchQuery, helmMaxOutputChars-header.Len()-64)
	return truncateHelmOutput(header.String() + "\n" + body), isErr
}

func loadRepositoryChartValues(repositoryName, chartName, version string) (helmChartValuesResult, error) {
	var repository model.HelmRepository
	if err := model.DB.Where("name = ?", repositoryName).First(&repository).Error; err != nil {
		return helmChartValuesResult{}, fmt.Errorf("repository %q not found", repositoryName)
	}

	// For a pinned OCI version, pull the requested tag directly without hydrating the latest archive.
	if registry.IsOCI(repository.URL) && version != "" {
		chartURL := strings.TrimRight(repository.URL, "/") + ":" + version
		loadedChart, err := helmutil.LoadArchive(chartURL, &repository)
		if err != nil {
			return helmChartValuesResult{}, err
		}
		if loadedChart == nil {
			return helmChartValuesResult{}, fmt.Errorf("chart archive unavailable for %s/%s version %s", repositoryName, chartName, version)
		}
		effectiveName, _ := helmutil.OCIChartName(repository.URL)
		if loadedChart.Metadata != nil && loadedChart.Metadata.Name != "" {
			effectiveName = loadedChart.Metadata.Name
		}
		if effectiveName != "" && effectiveName != chartName {
			return helmChartValuesResult{}, fmt.Errorf("chart %q not found in repository %q (repository contains %q)", chartName, repositoryName, effectiveName)
		}
		rawValues, err := helmutil.ChartValues(loadedChart)
		if err != nil {
			return helmChartValuesResult{}, err
		}
		return helmChartValuesResult{
			RawValues: rawValues,
			Version:   version,
			ChartURL:  chartURL,
			HasSchema: len(loadedChart.Schema) > 0,
		}, nil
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

	if len(selected.URLs) == 0 {
		return helmChartValuesResult{}, fmt.Errorf("chart %s/%s version %s has no archive URL", repositoryName, chartName, selected.Version)
	}
	loadedChart, err := helmutil.LoadRepositoryArchive(repository, selected)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	if loadedChart == nil {
		return helmChartValuesResult{}, fmt.Errorf("chart archive unavailable for %s/%s version %s", repositoryName, chartName, selected.Version)
	}
	rawValues, err := helmutil.ChartValues(loadedChart)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	return helmChartValuesResult{
		RawValues: rawValues,
		Version:   selected.Version,
		ChartURL:  helmutil.ResolveURL(repository.URL, selected.URLs[0]),
		HasSchema: len(loadedChart.Schema) > 0,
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
		return helmChartValuesResult{}, fmt.Errorf("ArtifactHub package metadata is unavailable for %s/%s", repositoryName, chartName)
	}

	valuesURL := artifactHubValuesAPIURL + url.PathEscape(detail.PackageID) + "/" + url.PathEscape(detail.Version) + "/values"
	valuesData, statusCode, err := fetchArtifactHubRaw(ctx, valuesURL)
	if err != nil {
		return helmChartValuesResult{}, err
	}
	if statusCode == http.StatusNotFound {
		return helmChartValuesResult{}, fmt.Errorf("default values are unavailable on ArtifactHub for %s/%s version %s (HTTP 404)", repositoryName, chartName, detail.Version)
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
func formatHelmDefaultValues(rawValues, pathQuery, searchQuery string, maxChars int) (string, bool) {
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
		parentNode, keyNode, valNode, matchedPrefix, availableKeys := lookupYAMLPath(root, pathQuery)
		if keyNode == nil {
			var sb strings.Builder
			fmt.Fprintf(&sb, "Error: path %q not found in default values.", pathQuery)
			if len(availableKeys) > 0 {
				shownKeys := availableKeys
				suffix := ""
				if len(shownKeys) > helmValuesErrorMaxKeys {
					suffix = fmt.Sprintf(", ... (+%d more)", len(shownKeys)-helmValuesErrorMaxKeys)
					shownKeys = shownKeys[:helmValuesErrorMaxKeys]
				}
				if matchedPrefix != "" {
					fmt.Fprintf(&sb, " Available keys under %q: %s%s", matchedPrefix, strings.Join(shownKeys, ", "), suffix)
				} else {
					fmt.Fprintf(&sb, " Available top-level keys: %s%s", strings.Join(shownKeys, ", "), suffix)
				}
			}
			return sb.String(), true
		}

		sectionLines, startLine, endLine, serialized := extractYAMLSectionLines(lines, parentNode, keyNode, valNode)
		if searchQuery != "" {
			return formatYAMLSearchResult(sectionLines, startLine, !serialized, nil, searchQuery, pathQuery, maxChars), false
		}

		sectionText := strings.Join(sectionLines, "\n")
		rangeLabel := fmt.Sprintf("lines %d-%d", startLine, endLine)
		if serialized {
			rangeLabel = fmt.Sprintf("formatted from source line %d", startLine)
		}
		if len(sectionText) <= maxChars {
			return fmt.Sprintf("Default Values at `%s` (%s):\n```yaml\n%s\n```", pathQuery, rangeLabel, sectionText), false
		}

		resolvedVal := resolveYAMLAlias(valNode)
		if resolvedVal != nil && resolvedVal.Kind == yamlv3.MappingNode && len(resolvedVal.Content) > 0 {
			outline := buildYAMLOutline(resolvedVal, pathQuery, maxChars-300)
			return fmt.Sprintf(
				"Default Values at `%s` (%s, %d lines / %d chars — too large to show in full).\nShowing child keys under `%s`. Narrow further with `path` (e.g. `%s.<key>`) or `search`:\n\n%s",
				pathQuery, rangeLabel, len(sectionLines), len(sectionText), pathQuery, pathQuery, outline,
			), false
		}

		return fmt.Sprintf(
			"Default Values at `%s` (%s, truncated; use `search` to filter):\n```yaml\n%s\n# ... (truncated)\n```",
			pathQuery, rangeLabel, sectionText[:alignUTF8Boundary(sectionText, maxChars-120)],
		), false
	}

	if searchQuery != "" {
		return formatYAMLSearchResult(lines, 1, true, root, searchQuery, "", maxChars), false
	}

	if len(normalized) <= helmInlineValuesMaxChars && len(normalized) <= maxChars-100 {
		return fmt.Sprintf("Default Values (%d lines):\n```yaml\n%s\n```", len(lines), strings.TrimRight(normalized, "\n")), false
	}

	if root != nil && len(root.Content) > 0 {
		outline := buildYAMLOutline(root, "", maxChars-350)
		return fmt.Sprintf(
			"Default Values (%d lines, %d chars — showing top-level outline to keep context compact).\nPass `path` (e.g. `ingress`, `controller.service`) or `search` (e.g. `storageClass`) to inspect specific sections:\n\n%s",
			len(lines), len(normalized), outline,
		), false
	}

	snippet := strings.TrimRight(normalized, "\n")
	if len(snippet) > maxChars-120 {
		snippet = snippet[:alignUTF8Boundary(snippet, maxChars-120)] + "\n# ... (truncated; use search to inspect specific keys)"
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

func resolveYAMLAlias(node *yamlv3.Node) *yamlv3.Node {
	for depth := 0; node != nil && node.Kind == yamlv3.AliasNode && depth < 16; depth++ {
		node = node.Alias
	}
	return node
}

func lookupYAMLPath(root *yamlv3.Node, path string) (*yamlv3.Node, *yamlv3.Node, *yamlv3.Node, string, []string) {
	current := root
	remaining := path
	matchedPrefix := ""

	for remaining != "" {
		current = resolveYAMLAlias(current)
		if current == nil || current.Kind != yamlv3.MappingNode {
			return nil, nil, nil, matchedPrefix, nil
		}

		// Prefer an exact match on the full remaining path for keys containing dots.
		for i := 0; i+1 < len(current.Content); i += 2 {
			if current.Content[i].Value == remaining {
				return current, current.Content[i], current.Content[i+1], matchedPrefix, nil
			}
		}

		// Resolve the longest mapping key matching a dot-bounded prefix of remaining
		// so dotted keys (e.g. "a.b" when looking up "a.b.c") traverse properly.
		var matchedKey, matchedVal *yamlv3.Node
		matchedLen := 0
		for i := 0; i+1 < len(current.Content); i += 2 {
			key := current.Content[i].Value
			if len(key) > matchedLen && strings.HasPrefix(remaining, key+".") {
				matchedKey = current.Content[i]
				matchedVal = current.Content[i+1]
				matchedLen = len(key)
			}
		}
		if matchedKey == nil {
			keys := make([]string, 0, len(current.Content)/2)
			for i := 0; i+1 < len(current.Content); i += 2 {
				keys = append(keys, current.Content[i].Value)
			}
			return nil, nil, nil, matchedPrefix, keys
		}
		if matchedPrefix == "" {
			matchedPrefix = matchedKey.Value
		} else {
			matchedPrefix += "." + matchedKey.Value
		}
		current = matchedVal
		remaining = remaining[matchedLen+1:]
	}
	return nil, nil, nil, matchedPrefix, nil
}

// extractYAMLSectionLines returns source lines for the matched node, falling back to
// structured serialization for flow-style or aliased nodes so sibling lines are excluded
// and collections remain complete.
func extractYAMLSectionLines(lines []string, parentNode, keyNode, valNode *yamlv3.Node) ([]string, int, int, bool) {
	useSerialized := (parentNode != nil && parentNode.Style&yamlv3.FlowStyle != 0) ||
		(valNode != nil && (valNode.Style&yamlv3.FlowStyle != 0 || valNode.Kind == yamlv3.AliasNode))
	if useSerialized {
		if rendered := serializeYAMLKeyValue(keyNode, valNode); rendered != "" {
			renderedLines := strings.Split(strings.TrimRight(rendered, "\n"), "\n")
			line := keyNode.Line
			if line < 1 {
				line = 1
			}
			return renderedLines, line, line + len(renderedLines) - 1, true
		}
	}

	startLine, endLine := extractYAMLNodeLineRange(lines, keyNode, valNode)
	return lines[startLine-1 : endLine], startLine, endLine, false
}

func serializeYAMLKeyValue(keyNode, valNode *yamlv3.Node) string {
	keyCopy := *keyNode
	keyCopy.Style = 0
	valCopy := cloneYAMLNodeBlock(valNode, 0)
	mapping := &yamlv3.Node{
		Kind:    yamlv3.MappingNode,
		Tag:     "!!map",
		Content: []*yamlv3.Node{&keyCopy, valCopy},
	}
	var buf bytes.Buffer
	enc := yamlv3.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(mapping); err != nil {
		return ""
	}
	_ = enc.Close()
	return buf.String()
}

func cloneYAMLNodeBlock(node *yamlv3.Node, depth int) *yamlv3.Node {
	if node == nil {
		return nil
	}
	if node.Kind == yamlv3.AliasNode && node.Alias != nil && depth < 16 {
		return cloneYAMLNodeBlock(node.Alias, depth+1)
	}
	cp := *node
	cp.Anchor = ""
	if cp.Kind == yamlv3.MappingNode || cp.Kind == yamlv3.SequenceNode {
		cp.Style &^= yamlv3.FlowStyle
	}
	if len(node.Content) > 0 {
		cp.Content = make([]*yamlv3.Node, len(node.Content))
		for i, child := range node.Content {
			cp.Content[i] = cloneYAMLNodeBlock(child, depth+1)
		}
	}
	return &cp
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
	if node.Kind == yamlv3.ScalarNode && node.Style&(yamlv3.LiteralStyle|yamlv3.FoldedStyle) != 0 && strings.Contains(node.Value, "\n") {
		maxLine += strings.Count(node.Value, "\n")
	}
	for _, child := range node.Content {
		if childMax := maxYAMLNodeLine(child); childMax > maxLine {
			maxLine = childMax
		}
	}
	return maxLine
}

func buildYAMLOutline(mapping *yamlv3.Node, prefix string, maxChars int) string {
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
			fmt.Fprintf(&sb, "... (%d more keys omitted; use `search` to find specific keys)\n", totalKeys-shown)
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
				val = val[:alignUTF8Boundary(val, 40)] + "..."
			}
			return fmt.Sprintf("%q", val)
		}
		if len(val) > 40 {
			val = val[:alignUTF8Boundary(val, 40)] + "..."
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
				return trimmed[:alignUTF8Boundary(trimmed, 80)] + "..."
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

type yamlLineWindow struct {
	start int
	end   int
}

func findYAMLSearchWindows(lines []string, pattern *regexp.Regexp) ([]yamlLineWindow, [][]int, int) {
	var windows []yamlLineWindow
	matchLocs := make([][]int, len(lines))
	matchCount := 0
	for i, line := range lines {
		loc := pattern.FindStringIndex(line)
		if loc == nil {
			continue
		}
		matchLocs[i] = loc
		matchCount++
		start := max(0, i-helmValuesSearchBeforeLines)
		end := min(len(lines)-1, i+helmValuesSearchAfterLines)
		if len(windows) > 0 && start <= windows[len(windows)-1].end+1 {
			windows[len(windows)-1].end = max(windows[len(windows)-1].end, end)
		} else {
			windows = append(windows, yamlLineWindow{start: start, end: end})
		}
	}
	return windows, matchLocs, matchCount
}

func formatYAMLSearchResult(lines []string, baseLine int, withSourceLines bool, root *yamlv3.Node, query, scopePath string, maxChars int) string {
	pattern, err := regexp.Compile("(?i)" + regexp.QuoteMeta(query))
	if err != nil {
		return fmt.Sprintf("Error: invalid search query %q: %v", query, err)
	}
	windows, matchLocs, matchCount := findYAMLSearchWindows(lines, pattern)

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
			suffix := ""
			if len(keys) > helmValuesErrorMaxKeys {
				suffix = fmt.Sprintf(", ... (+%d more)", len(keys)-helmValuesErrorMaxKeys)
				keys = keys[:helmValuesErrorMaxKeys]
			}
			fmt.Fprintf(&sb, "\nTop-level keys: %s%s", strings.Join(keys, ", "), suffix)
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
	switch {
	case scopePath != "" && !withSourceLines:
		fmt.Fprintf(&sb, "Found %d matching line(s) for %q under `%s` (formatted YAML from source line %d, %d section(s)):\n\n", matchCount, query, scopePath, baseLine, len(windows))
	case scopePath != "":
		fmt.Fprintf(&sb, "Found %d matching line(s) for %q under `%s` (%d section(s)):\n\n", matchCount, query, scopePath, len(windows))
	default:
		fmt.Fprintf(&sb, "Found %d matching line(s) for %q (%d section(s)):\n\n", matchCount, query, len(windows))
	}

	const footerReserve = 120
	budgetLimit := maxChars - footerReserve
	shownWindows := 0
	for wIdx, w := range windows {
		var blockHeader string
		if withSourceLines {
			absStart := baseLine + w.start
			absEnd := baseLine + w.end
			if section := enclosingSectionName(sections, absStart); section != "" {
				blockHeader = fmt.Sprintf("# lines %d-%d (under %s)\n```yaml\n", absStart, absEnd, section)
			} else {
				blockHeader = fmt.Sprintf("# lines %d-%d\n```yaml\n", absStart, absEnd)
			}
		} else {
			blockHeader = fmt.Sprintf("# snippet %d (formatted lines %d-%d)\n```yaml\n", wIdx+1, w.start+1, w.end+1)
		}

		// Reserve space for header, closing fence, and at least one rendered line.
		if shownWindows > 0 && sb.Len()+len(blockHeader)+64 > budgetLimit {
			fmt.Fprintf(&sb, "... (%d more matching section(s) omitted; narrow `search` or pass `path`)\n", len(windows)-shownWindows)
			break
		}

		var block strings.Builder
		block.WriteString(blockHeader)
		linesInBlock := 0
		truncatedInWindow := false
		for idx := w.start; idx <= w.end; idx++ {
			clipped := clipSearchLine(lines[idx], matchLocs[idx], helmValuesSearchMaxLineChars)
			var entry string
			if withSourceLines {
				entry = fmt.Sprintf("%d | %s\n", baseLine+idx, clipped)
			} else {
				entry = clipped + "\n"
			}
			if sb.Len()+block.Len()+len(entry)+16 > budgetLimit {
				if linesInBlock == 0 && shownWindows > 0 {
					break
				}
				if linesInBlock > 0 {
					truncatedInWindow = true
					break
				}
			}
			block.WriteString(entry)
			linesInBlock++
		}
		if linesInBlock == 0 {
			fmt.Fprintf(&sb, "... (%d more matching section(s) omitted; narrow `search` or pass `path`)\n", len(windows)-shownWindows)
			break
		}
		if truncatedInWindow {
			block.WriteString("# ... (section truncated; narrow `search` or pass `path`)\n")
		}
		block.WriteString("```\n\n")
		sb.WriteString(block.String())
		shownWindows++

		if truncatedInWindow {
			if remaining := len(windows) - wIdx - 1; remaining > 0 {
				fmt.Fprintf(&sb, "... (%d more matching section(s) omitted; narrow `search` or pass `path`)\n", remaining)
			}
			break
		}
	}
	return strings.TrimRight(sb.String(), "\n")
}

func clipSearchLine(line string, matchLoc []int, limit int) string {
	if len(line) <= limit {
		return line
	}
	if len(matchLoc) != 2 {
		end := alignUTF8Boundary(line, limit)
		return line[:end] + "..."
	}
	start := matchLoc[0] - limit/3
	if start < 0 {
		start = 0
	}
	end := start + limit
	if end < matchLoc[1] {
		end = matchLoc[1]
		start = max(0, end-limit)
	}
	if end > len(line) {
		end = len(line)
		start = max(0, end-limit)
	}
	start = alignUTF8Boundary(line, start)
	end = alignUTF8Boundary(line, end)
	if start > end {
		start = alignUTF8Boundary(line, matchLoc[0])
		end = alignUTF8Boundary(line, min(len(line), matchLoc[1]))
	}
	prefix := ""
	suffix := ""
	if start > 0 {
		prefix = "..."
	}
	if end < len(line) {
		suffix = "..."
	}
	return prefix + line[start:end] + suffix
}

func alignUTF8Boundary(s string, idx int) int {
	if idx <= 0 {
		return 0
	}
	if idx >= len(s) {
		return len(s)
	}
	for idx > 0 && !utf8.RuneStart(s[idx]) {
		idx--
	}
	return idx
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
