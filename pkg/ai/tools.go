package ai

import (
	anthropic "github.com/anthropics/anthropic-sdk-go"
	"github.com/openai/openai-go"
	"github.com/openai/openai-go/shared"
	"github.com/zxh326/kite/pkg/cluster"
)

type agentToolDefinition struct {
	Name        string
	Description string
	Properties  map[string]any
	Required    []string
}

func toolDefinitions(cs *cluster.ClientSet, mode ...string) []agentToolDefinition {
	readOnly := len(mode) > 0 && normalizeAIMode(mode[0]) == AIModeReadOnly
	tools := []agentToolDefinition{
		{
			Name:        requestChoiceTool,
			Description: "Pause the conversation and ask the user to pick one option by clicking. Use this instead of a free-form follow-up question when the next step is a short list of known choices. Do not use this for the final confirmation of create/update/patch/delete actions; mutation tools already trigger their own confirmation UI.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "The field name for the selected value, e.g. resourceType or namespace.",
				},
				"title": map[string]any{
					"type":        "string",
					"description": "Short prompt shown above the options.",
				},
				"description": map[string]any{
					"type":        "string",
					"description": "Optional extra context to help the user choose.",
				},
				"options": interactionOptionsSchema("The clickable options."),
			},
			Required: []string{"name", "title", "options"},
		},
		{
			Name:        requestFormTool,
			Description: "Pause the conversation and ask the user to fill a small structured form. Use this for resource creation or updates when a few predictable inputs are needed. Do not use this as a final confirmation step before create/update/patch/delete; collect inputs, then call the mutation tool directly.",
			Properties: map[string]any{
				"title": map[string]any{
					"type":        "string",
					"description": "Short form title shown to the user.",
				},
				"description": map[string]any{
					"type":        "string",
					"description": "Optional context describing why these fields are needed.",
				},
				"submit_label": map[string]any{
					"type":        "string",
					"description": "Optional custom submit button label.",
				},
				"fields": map[string]any{
					"type":        "array",
					"description": "Form fields to collect. Keep the form short and ask only for the minimum required inputs.",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"name": map[string]any{
								"type":        "string",
								"description": "Field key returned in the submitted values object.",
							},
							"label": map[string]any{
								"type":        "string",
								"description": "Field label shown to the user.",
							},
							"type": map[string]any{
								"type":        "string",
								"description": "Field type.",
								"enum":        []string{"text", "number", "textarea", "select", "switch"},
							},
							"required": map[string]any{
								"type":        "boolean",
								"description": "Whether the field must be provided.",
							},
							"placeholder": map[string]any{
								"type":        "string",
								"description": "Optional placeholder text.",
							},
							"description": map[string]any{
								"type":        "string",
								"description": "Optional short helper text.",
							},
							"default_value": map[string]any{
								"type":        "string",
								"description": "Optional default value as a string. For switch use 'true' or 'false'.",
							},
							"options": interactionOptionsSchema("Options for select fields."),
						},
						"required": []string{"name", "label", "type"},
					},
				},
			},
			Required: []string{"title", "fields"},
		},
		{
			Name:        "get_resource",
			Description: "Get one Kubernetes resource as YAML. Pass kind, name, and namespace as separate fields; never put namespace in name.",
			Properties: map[string]any{
				"kind": map[string]any{
					"type":        "string",
					"description": "Resource kind, such as Pod, Deployment, Service, Node, or widgets.example.com.",
				},
				"name": map[string]any{
					"type":        "string",
					"description": "Resource name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace for a namespaced resource. Omit for cluster-scoped resources.",
				},
			},
			Required: []string{"kind", "name"},
		},
		{
			Name:        "list_resources",
			Description: "List Kubernetes resources and return a compact diagnostic summary. Use get_resource when the full YAML of one resource is needed.",
			Properties: map[string]any{
				"kind": map[string]any{
					"type":        "string",
					"description": "Resource kind, such as Pod, Deployment, Service, Node, Event, or widgets.example.com.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace to list. Omit to list all namespaces or for cluster-scoped resources.",
				},
				"label_selector": map[string]any{
					"type":        "string",
					"description": "Optional Kubernetes label selector, such as app=nginx.",
				},
			},
			Required: []string{"kind"},
		},
		{
			Name:        "describe_resource",
			Description: "Describe one Kubernetes resource, including related events when supported. Pass kind, name, and namespace as separate fields; never put namespace in name.",
			Properties: map[string]any{
				"kind": map[string]any{
					"type":        "string",
					"description": "Resource kind, such as Pod, Deployment, Service, or Node.",
				},
				"name": map[string]any{
					"type":        "string",
					"description": "Resource name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace for a namespaced resource. Omit for cluster-scoped resources.",
				},
			},
			Required: []string{"kind", "name"},
		},
		{
			Name:        "get_pod_logs",
			Description: "Get recent logs from one Pod. The pod name and namespace are separate required fields.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Pod name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Pod namespace.",
				},
				"container": map[string]any{
					"type":        "string",
					"description": "Optional container name.",
				},
				"tail_lines": map[string]any{
					"type":        "integer",
					"description": "Number of recent lines. Defaults to 100.",
				},
				"previous": map[string]any{
					"type":        "boolean",
					"description": "Return logs from the previous terminated container instance.",
				},
			},
			Required: []string{"name", "namespace"},
		},
		{
			Name:        "exec_in_pod",
			Description: "Run one non-interactive command in a Pod container and return stdout and stderr. Pass the executable and arguments as an array. Shell syntax is not interpreted unless the command explicitly invokes a shell. The command has no stdin or TTY and requires user confirmation.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Pod name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Pod namespace.",
				},
				"container": map[string]any{
					"type":        "string",
					"description": "Optional container name.",
				},
				"command": map[string]any{
					"type":        "array",
					"description": "Executable and arguments, one item per argument. Example: [\"cat\", \"/etc/os-release\"].",
					"items":       map[string]any{"type": "string"},
				},
				"timeout_seconds": map[string]any{
					"type":        "integer",
					"description": "Positive command timeout in seconds. Choose a duration appropriate for the command.",
				},
			},
			Required: []string{"name", "namespace", "command", "timeout_seconds"},
		},
		{
			Name:        "get_cluster_overview",
			Description: "Get a compact overview of cluster nodes, pods, namespaces, and services. Use this as the first step for a broad cluster health check.",
			Properties:  map[string]any{},
		},
		{
			Name:        "apply_resource",
			Description: "Create or update one Kubernetes resource with Server-Side Apply. Pass one complete YAML document. This is a mutation and requires user confirmation.",
			Properties: map[string]any{
				"yaml": map[string]any{
					"type":        "string",
					"description": "One complete Kubernetes YAML document containing apiVersion, kind, metadata.name, and metadata.namespace when namespaced.",
				},
			},
			Required: []string{"yaml"},
		},
		{
			Name:        "patch_resource",
			Description: "Patch one Kubernetes resource. Use this for focused changes such as scaling, restarting a workload, or changing an image. This is a mutation and requires user confirmation.",
			Properties: map[string]any{
				"kind": map[string]any{
					"type":        "string",
					"description": "Resource kind, such as Deployment, StatefulSet, or Service.",
				},
				"name": map[string]any{
					"type":        "string",
					"description": "Resource name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace for a namespaced resource. Omit for cluster-scoped resources.",
				},
				"patch": map[string]any{
					"type":        "string",
					"description": "JSON-encoded patch document.",
				},
				"patch_type": map[string]any{
					"type":        "string",
					"description": "Patch format. Defaults to strategic.",
					"enum":        []string{"strategic", "merge", "json"},
				},
			},
			Required: []string{"kind", "name", "patch"},
		},
		{
			Name:        "delete_resource",
			Description: "Delete one Kubernetes resource. This is a mutation and requires user confirmation.",
			Properties: map[string]any{
				"kind": map[string]any{
					"type":        "string",
					"description": "Resource kind.",
				},
				"name": map[string]any{
					"type":        "string",
					"description": "Resource name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace for a namespaced resource. Omit for cluster-scoped resources.",
				},
			},
			Required: []string{"kind", "name"},
		},
		{
			Name:        "list_helm_releases",
			Description: "List Helm releases installed in the cluster. Omit namespace to list across all accessible namespaces.",
			Properties: map[string]any{
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace to list releases in. Omit to list across all namespaces.",
				},
				"label_selector": map[string]any{
					"type":        "string",
					"description": "Optional Kubernetes label selector for Helm releases.",
				},
			},
		},
		{
			Name:        "get_helm_release",
			Description: "Get details of one Helm release, including chart info, status, managed resources, and optionally user-supplied values, chart default values, notes, or rendered manifest.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Helm release name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace of the Helm release.",
				},
				"include_values": map[string]any{
					"type":        "boolean",
					"description": "Include user-supplied values YAML with sensitive values redacted. Defaults to true.",
				},
				"include_default_values": map[string]any{
					"type":        "boolean",
					"description": "Include the installed chart's default values (returns a compact outline for large charts; pair with default_values_path or default_values_search to inspect specific sections). Defaults to false.",
				},
				"default_values_path": map[string]any{
					"type":        "string",
					"description": "Optional dot-separated key path in the installed chart's default values (e.g. 'ingress' or 'controller.service'). Implies include_default_values.",
				},
				"default_values_search": map[string]any{
					"type":        "string",
					"description": "Optional case-insensitive keyword search in the installed chart's default values. Implies include_default_values.",
				},
				"include_manifest": map[string]any{
					"type":        "boolean",
					"description": "Include rendered Kubernetes manifest with Secrets/ConfigMaps redacted. Defaults to false.",
				},
				"include_notes": map[string]any{
					"type":        "boolean",
					"description": "Include Helm release NOTES output. Defaults to false.",
				},
			},
			Required: []string{"name", "namespace"},
		},
		{
			Name:        "get_helm_release_history",
			Description: "Get the revision history of one Helm release to inspect past upgrades or choose a rollback target.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Helm release name without a namespace prefix.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace of the Helm release.",
				},
			},
			Required: []string{"name", "namespace"},
		},
		{
			Name:        "list_helm_repositories",
			Description: "List Helm chart repositories configured in Kite.",
			Properties:  map[string]any{},
		},
		{
			Name:        "search_helm_charts",
			Description: "Search Helm charts from Kite's configured repositories or ArtifactHub, returning latest versions and chart URLs for installation or upgrade.",
			Properties: map[string]any{
				"query": map[string]any{
					"type":        "string",
					"description": "Search keyword matching chart name or description.",
				},
				"repository": map[string]any{
					"type":        "string",
					"description": "Optional repository name filter.",
				},
				"source": map[string]any{
					"type":        "string",
					"description": "Chart source: 'repository' for configured Kite repositories, or 'artifacthub' for ArtifactHub. Defaults to 'repository'.",
					"enum":        []string{"repository", "artifacthub"},
				},
				"limit": map[string]any{
					"type":        "integer",
					"description": "Maximum number of results to return (1-50). Defaults to 20.",
				},
			},
		},
		{
			Name:        "get_helm_chart_values",
			Description: "Inspect the default values.yaml of a Helm chart from a configured Kite repository or ArtifactHub before installing or upgrading. Returns the full commented values.yaml for small charts, or a compact top-level outline for large charts; use path or search to fetch specific sections without bloating context.",
			Properties: map[string]any{
				"repository": map[string]any{
					"type":        "string",
					"description": "Helm repository name (configured Kite repository name or ArtifactHub repository name, as returned by search_helm_charts).",
				},
				"chart": map[string]any{
					"type":        "string",
					"description": "Chart name (as returned by search_helm_charts).",
				},
				"source": map[string]any{
					"type":        "string",
					"description": "Chart source: 'repository' for configured Kite repositories, or 'artifacthub' for ArtifactHub. Defaults to 'repository'.",
					"enum":        []string{"repository", "artifacthub"},
				},
				"version": map[string]any{
					"type":        "string",
					"description": "Optional chart version. Omit to inspect the latest version.",
				},
				"path": map[string]any{
					"type":        "string",
					"description": "Optional dot-separated YAML key path (e.g. 'ingress' or 'controller.service') to extract only that section with its comments.",
				},
				"search": map[string]any{
					"type":        "string",
					"description": "Optional case-insensitive keyword to search keys, values, and comments in values.yaml and return matching snippets with context.",
				},
			},
			Required: []string{"repository", "chart"},
		},
		{
			Name:        "install_helm_release",
			Description: "Install a Helm chart as a new release in a namespace. This is a mutation and requires user confirmation.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Release name to install.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Target namespace for the release.",
				},
				"chart_url": map[string]any{
					"type":        "string",
					"description": "Chart archive URL or OCI reference (e.g. from search_helm_charts).",
				},
				"repository_name": map[string]any{
					"type":        "string",
					"description": "Optional configured repository name used for credentials or TLS settings.",
				},
				"source": map[string]any{
					"type":        "string",
					"description": "Chart source: 'repository' or 'artifacthub'.",
					"enum":        []string{"repository", "artifacthub"},
				},
				"values": map[string]any{
					"type":        "string",
					"description": "Optional YAML string of only the Helm values to override (do not copy unchanged chart defaults). Call get_helm_chart_values first to verify exact key names and defaults.",
				},
				"description": map[string]any{
					"type":        "string",
					"description": "Optional install description.",
				},
				"create_namespace": map[string]any{
					"type":        "boolean",
					"description": "Create the target namespace if it does not exist.",
				},
				"wait": map[string]any{
					"type":        "boolean",
					"description": "Wait until resources are ready before returning.",
				},
			},
			Required: []string{"name", "namespace", "chart_url"},
		},
		{
			Name:        "upgrade_helm_release",
			Description: "Upgrade an existing Helm release with a new chart version and/or updated values. Omit chart_url to upgrade values using the currently installed chart. This is a mutation and requires user confirmation.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Existing Helm release name.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace of the Helm release.",
				},
				"chart_url": map[string]any{
					"type":        "string",
					"description": "Optional chart archive URL or OCI reference. Omit to reuse the current release's chart.",
				},
				"repository_name": map[string]any{
					"type":        "string",
					"description": "Optional configured repository name used for credentials or TLS settings.",
				},
				"source": map[string]any{
					"type":        "string",
					"description": "Chart source: 'repository' or 'artifacthub'.",
					"enum":        []string{"repository", "artifacthub"},
				},
				"values": map[string]any{
					"type":        "string",
					"description": "Optional YAML string of only the Helm values to change; omitted keys keep their previous values. Set a key to null to remove a previously set value and fall back to the chart default. Verify key names first with get_helm_chart_values (for a new chart) or get_helm_release with default_values_path/default_values_search (for the installed chart).",
				},
				"values_strategy": map[string]any{
					"type":        "string",
					"enum":        []string{"reset_then_reuse", "reset", "reuse"},
					"description": "How to combine values during upgrade. 'reset_then_reuse' (default): apply the target chart's defaults, keep the last release's user-supplied values, and merge overrides from values (--reset-then-reuse-values). 'reset': apply the target chart's defaults and discard all previous user-supplied values (--reset-values). 'reuse': reuse the last release's coalesced values instead of the new chart's defaults and merge overrides from values (--reuse-values).",
				},
				"description": map[string]any{
					"type":        "string",
					"description": "Optional upgrade description.",
				},
				"force_conflicts": map[string]any{
					"type":        "boolean",
					"description": "Force field manager conflicts during Server-Side Apply.",
				},
				"rollback_on_failure": map[string]any{
					"type":        "boolean",
					"description": "Roll back changes if the upgrade fails.",
				},
				"wait": map[string]any{
					"type":        "boolean",
					"description": "Wait until resources are ready before returning.",
				},
			},
			Required: []string{"name", "namespace"},
		},
		{
			Name:        "rollback_helm_release",
			Description: "Roll back a Helm release to a previous revision. Omit revision to roll back to the immediately preceding revision. This is a mutation and requires user confirmation.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Helm release name.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace of the Helm release.",
				},
				"revision": map[string]any{
					"type":        "integer",
					"description": "Target revision number. Omit or pass 0 to roll back to the previous revision.",
				},
			},
			Required: []string{"name", "namespace"},
		},
		{
			Name:        "uninstall_helm_release",
			Description: "Uninstall a Helm release from a namespace. This is a destructive mutation and requires user confirmation.",
			Properties: map[string]any{
				"name": map[string]any{
					"type":        "string",
					"description": "Helm release name.",
				},
				"namespace": map[string]any{
					"type":        "string",
					"description": "Namespace of the Helm release.",
				},
				"description": map[string]any{
					"type":        "string",
					"description": "Optional uninstall description.",
				},
			},
			Required: []string{"name", "namespace"},
		},
	}

	// Only add Prometheus tool if Prometheus client is available
	if cs != nil && cs.PromClient != nil {
		tools = append(tools, queryPrometheusToolDefinition())
	}

	if readOnly {
		filtered := make([]agentToolDefinition, 0, len(tools))
		for _, tool := range tools {
			if MutationTools[tool.Name] {
				continue
			}
			filtered = append(filtered, tool)
		}
		return filtered
	}

	return tools
}

func queryPrometheusToolDefinition() agentToolDefinition {
	return agentToolDefinition{
		Name:        "query_prometheus",
		Description: "Execute a PromQL query against Prometheus to retrieve metrics data. Use this to get monitoring information like CPU usage, memory usage, network traffic, custom application metrics, etc. Returns time series data or instant values. Note: Requires cluster-wide read access as metrics can span multiple namespaces.",
		Properties: map[string]any{
			"query": map[string]any{
				"type":        "string",
				"description": "The PromQL query expression. Examples: 'up', 'rate(container_cpu_usage_seconds_total[5m])', 'node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes * 100'",
			},
			"query_type": map[string]any{
				"type":        "string",
				"description": "Type of query: 'instant' for current values or 'range' for time series data over a period. Defaults to 'instant'.",
				"enum":        []string{"instant", "range"},
			},
			"duration": map[string]any{
				"type":        "string",
				"description": "Positive Prometheus duration for range queries, such as '30m', '6h', '24h', or '7d'. Defaults to '1h'.",
			},
		},
		Required: []string{"query"},
	}
}

func interactionOptionsSchema(description string) map[string]any {
	return map[string]any{
		"type":        "array",
		"description": description,
		"items": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"label": map[string]any{
					"type":        "string",
					"description": "User-facing label.",
				},
				"value": map[string]any{
					"type":        "string",
					"description": "Submitted value.",
				},
				"description": map[string]any{
					"type":        "string",
					"description": "Optional short helper text.",
				},
			},
			"required": []string{"label", "value"},
		},
	}
}

func OpenAIToolDefs(defs []agentToolDefinition) []openai.ChatCompletionToolParam {
	tools := make([]openai.ChatCompletionToolParam, 0, len(defs))

	for _, def := range defs {
		parameters := shared.FunctionParameters{
			"type":       "object",
			"properties": def.Properties,
		}
		if len(def.Required) > 0 {
			parameters["required"] = def.Required
		}

		tools = append(tools, openai.ChatCompletionToolParam{
			Function: shared.FunctionDefinitionParam{
				Name:        def.Name,
				Description: openai.String(def.Description),
				Parameters:  parameters,
			},
		})
	}

	return tools
}

func AnthropicToolDefs(defs []agentToolDefinition) []anthropic.ToolUnionParam {
	tools := make([]anthropic.ToolUnionParam, 0, len(defs))

	for _, def := range defs {
		tool := anthropic.ToolParam{
			Name:        def.Name,
			Description: anthropic.String(def.Description),
			InputSchema: anthropic.ToolInputSchemaParam{
				Type:       "object",
				Properties: def.Properties,
				Required:   def.Required,
			},
		}
		tools = append(tools, anthropic.ToolUnionParam{OfTool: &tool})
	}

	return tools
}
