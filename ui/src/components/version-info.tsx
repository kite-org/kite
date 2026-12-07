import { useVersionInfo } from '@/lib/api'

export function VersionInfo() {
  const { data: versionInfo } = useVersionInfo()

  if (!versionInfo) return null

  const handleCommitClick = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // GitHub repository URL - you can modify this to match your repository
    const repoUrl = 'https://github.com/zxh326/kite'
    const commitUrl = `${repoUrl}/commit/${versionInfo.commitId}`
    window.open(commitUrl, '_blank')
  }

  const version = `v${versionInfo.version.replace(/^v/, '')}`
  const shortCommit = versionInfo.commitId.slice(0, 7)
  // Dev builds already embed the commit in the version string.
  const versionHasCommit = !!shortCommit && version.includes(shortCommit)
  const commitButton = (
    <button
      onClick={handleCommitClick}
      className="hover:text-primary/80 hover:underline transition-colors cursor-pointer"
      title={`View commit ${versionInfo.commitId} on GitHub`}
    >
      {versionHasCommit ? version : shortCommit}
    </button>
  )

  return (
    <div className="truncate text-[11px] text-muted-foreground/60 font-mono leading-none">
      {versionHasCommit ? (
        commitButton
      ) : (
        <>
          {version} • {commitButton}
        </>
      )}
    </div>
  )
}
