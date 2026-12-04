import { getResourceSingular } from '@/lib/resource-metadata'

export function toSingularResource(resource: string) {
  return getResourceSingular(resource) || resource.toLowerCase()
}

export function describeAction(
  tool: string,
  args: Record<string, unknown>
): string {
  const kind = (args.kind as string) || ''
  const name = (args.name as string) || ''
  const ns = (args.namespace as string) || ''
  const target = ns ? `${kind} ${ns}/${name}` : `${kind} ${name}`

  switch (tool) {
    case 'exec_in_pod': {
      const command = Array.isArray(args.command)
        ? args.command.filter(
            (value): value is string => typeof value === 'string'
          )
        : []
      const container = (args.container as string) || ''
      const pod = ns ? `${ns}/${name}` : name
      const timeout = Number(args.timeout_seconds)
      return `Exec ${JSON.stringify(command)} in Pod ${pod}${container ? ` (${container})` : ''}${timeout > 0 ? `, timeout ${timeout}s` : ''}`
    }
    case 'delete_resource':
      return `Delete ${target}`
    case 'patch_resource': {
      const patch = args.patch as string | undefined
      if (patch) {
        try {
          const obj = JSON.parse(patch)
          if (obj?.spec?.replicas !== undefined) {
            return `Scale ${target} to ${obj.spec.replicas} replicas`
          }
          const anno =
            obj?.spec?.template?.metadata?.annotations?.[
              'kubectl.kubernetes.io/restartedAt'
            ]
          if (anno) {
            return `Restart ${target}`
          }
        } catch {
          // ignore
        }
        return `Patch ${target}: ${patch.length > 80 ? `${patch.slice(0, 80)}...` : patch}`
      }
      return `Patch ${target}`
    }
    case 'create_resource': {
      const yaml = (args.yaml as string) || ''
      const kindMatch = yaml.match(/^kind:\s*(.+)$/m)
      const nameMatch = yaml.match(/^\s*name:\s*(.+)$/m)
      if (kindMatch && nameMatch) {
        return `Create ${kindMatch[1].trim()} ${nameMatch[1].trim()}`
      }
      return 'Create resource'
    }
    case 'apply_resource': {
      const yaml = (args.yaml as string) || ''
      const kindMatch = yaml.match(/^kind:\s*(.+)$/m)
      const nameMatch = yaml.match(/^\s*name:\s*(.+)$/m)
      if (kindMatch && nameMatch) {
        return `Apply ${kindMatch[1].trim()} ${nameMatch[1].trim()}`
      }
      return 'Apply resource'
    }
    case 'update_resource': {
      const yaml = (args.yaml as string) || ''
      const kindMatch = yaml.match(/^kind:\s*(.+)$/m)
      const nameMatch = yaml.match(/^\s*name:\s*(.+)$/m)
      if (kindMatch && nameMatch) {
        return `Update ${kindMatch[1].trim()} ${nameMatch[1].trim()}`
      }
      return 'Update resource'
    }
    case 'install_helm_release': {
      const releaseTarget = ns ? `${ns}/${name}` : name
      return `Install HelmRelease ${releaseTarget}`
    }
    case 'upgrade_helm_release': {
      const releaseTarget = ns ? `${ns}/${name}` : name
      return `Upgrade HelmRelease ${releaseTarget}`
    }
    case 'rollback_helm_release': {
      const releaseTarget = ns ? `${ns}/${name}` : name
      const revision = Number(args.revision)
      return revision > 0
        ? `Rollback HelmRelease ${releaseTarget} to revision ${revision}`
        : `Rollback HelmRelease ${releaseTarget}`
    }
    case 'uninstall_helm_release': {
      const releaseTarget = ns ? `${ns}/${name}` : name
      return `Uninstall HelmRelease ${releaseTarget}`
    }
    default:
      return tool
  }
}
