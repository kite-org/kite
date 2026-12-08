export type AIMode = 'readonly' | 'readwrite' | 'auto'
export type AIEffort = '' | 'low' | 'medium' | 'high'

export interface PageContext {
  page: string
  namespace: string
  resourceName: string
  resourceKind: string
}

export type DiagnosticSeverity = 'ok' | 'warning' | 'error'

export interface K8sToolArtifact {
  kind: 'k8s-diff' | 'k8s-exec' | 'k8s-trace'
  operation?: string
  resourceKind?: string
  resourceName?: string
  namespace?: string
  beforeYAML?: string
  afterYAML?: string
  dryRunError?: string
  command?: string[]
  container?: string
  summary?: string
  severity?: DiagnosticSeverity
  durationMs?: number
}

export interface ChatInputOption {
  label: string
  value: string
  description?: string
}

export interface ChatInputField {
  name: string
  label: string
  type: 'text' | 'number' | 'textarea' | 'select' | 'switch'
  required?: boolean
  placeholder?: string
  description?: string
  defaultValue?: string
  options?: ChatInputOption[]
}

export type K8sInterruptPayload =
  | {
      kind: 'confirmation'
      sessionId: string
      artifact?: K8sToolArtifact
    }
  | {
      kind: 'choice' | 'form'
      sessionId: string
      name?: string
      title: string
      description?: string
      submitLabel?: string
      options?: ChatInputOption[]
      fields?: ChatInputField[]
    }

export interface AIThreadSummary {
  id: string
  clusterName: string
  title: string
  mode: AIMode
  createdAt: string
  updatedAt: string
}

export interface InspectorSelection {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  result?: unknown
  isError?: boolean
  artifact?: K8sToolArtifact
  interrupt?: K8sInterruptPayload
}
