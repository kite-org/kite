import { PackageX, RotateCcw, ShieldX, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  cn,
  isCRDNotInstalledError,
  isRBACError,
  translateError,
} from '@/lib/utils'

import { Button } from './ui/button'

interface ErrorMessageProps {
  resourceName: string
  error: Error | unknown
  fallbackKey?: string
  className?: string
  refetch: () => void
}

export function ErrorMessage({
  resourceName,
  refetch,
  error,
  className,
  fallbackKey = 'common.messages.error',
}: ErrorMessageProps) {
  const { t } = useTranslation()

  if (!error) {
    return null
  }

  const isRBAC = error instanceof Error && isRBACError(error.message)
  const isCRDMissing =
    error instanceof Error && isCRDNotInstalledError(error.message)
  const message =
    error instanceof Error ? translateError(error, t) : t(fallbackKey)

  return (
    <div
      className={cn(
        'flex h-72 flex-col items-center justify-center gap-3 px-4 text-center',
        className
      )}
    >
      <div>
        {isRBAC ? (
          <ShieldX className="h-16 w-16 text-amber-500" />
        ) : isCRDMissing ? (
          <PackageX className="h-16 w-16 text-muted-foreground" />
        ) : (
          <XCircle className="h-16 w-16 text-destructive" />
        )}
      </div>
      <div className="space-y-1">
        <h3
          className={cn(
            'text-lg font-medium',
            isRBAC
              ? 'text-amber-600 dark:text-amber-500'
              : isCRDMissing
                ? 'text-muted-foreground'
                : 'text-destructive'
          )}
        >
          {isCRDMissing
            ? t('errors.crdNotInstalledTitle')
            : t('resourceTable.errorLoading', { resourceName })}
        </h3>
        <p className="max-w-md text-sm text-pretty text-muted-foreground">
          {message}
        </p>
      </div>
      {!isCRDMissing && (
        <Button variant="outline" onClick={() => refetch()}>
          <RotateCcw className="h-4 w-4" />
          {t('resourceTable.tryAgain')}
        </Button>
      )}
    </div>
  )
}
