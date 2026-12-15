import { useTranslation } from 'react-i18next'

import { ResourceType } from '@/types/api'
import { useDescribe } from '@/lib/api'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import { TextViewer } from './text-viewer'

export function DescribeDialog({
  resourceType,
  namespace,
  name,
  open,
  onOpenChange,
}: {
  resourceType: ResourceType
  namespace?: string
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const { data: describeText } = useDescribe(resourceType, name, namespace, {
    enabled: open,
    staleTime: 0,
  })
  const title = `kubectl describe ${resourceType} ${namespace ? `-n ${namespace}` : ''} ${name}`
  const description = t('common.messages.describeOutputDescription', {
    resourceType,
    name,
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-dvw">
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <TextViewer title={title} value={describeText?.result || ''} />
      </DialogContent>
    </Dialog>
  )
}
