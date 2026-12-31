import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { JobDetail } from './job-detail'

const mocks = vi.hoisted(() => ({
  refetchJob: vi.fn(),
  refetchEvents: vi.fn(),
  refetchPods: vi.fn(),
  onRefresh: null as (() => Promise<unknown>) | null,
}))

vi.mock('@/lib/api', () => ({
  updateResourceFromYaml: vi.fn(),
  useResource: () => ({
    data: { metadata: { name: 'example', namespace: 'default' } },
    isLoading: false,
    isError: false,
    error: null,
    refetch: mocks.refetchJob,
  }),
  useResourcesWatch: () => ({
    data: [],
    isLoading: false,
    refetch: mocks.refetchPods,
  }),
  useResourcesEvents: () => ({
    data: [],
    isLoading: false,
    refetch: mocks.refetchEvents,
  }),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('./resource-detail-shell', () => ({
  ResourceDetailShell: (props: { onRefresh: () => Promise<unknown> }) => {
    mocks.onRefresh = props.onRefresh
    return null
  },
}))

describe('JobDetail refresh', () => {
  beforeEach(() => {
    mocks.onRefresh = null
    mocks.refetchPods.mockResolvedValue({ isError: false })
  })

  it('returns the Job refetch result when the Job fails and events succeed', async () => {
    const jobResult = { isError: true, error: new Error('job refresh failed') }
    const eventsResult = { isError: false }
    mocks.refetchJob.mockResolvedValue(jobResult)
    mocks.refetchEvents.mockResolvedValue(eventsResult)

    render(<JobDetail namespace="default" name="example" />)

    await waitFor(() => expect(mocks.onRefresh).toBeTypeOf('function'))
    const result = await mocks.onRefresh!()

    expect(mocks.refetchJob).toHaveBeenCalledTimes(1)
    expect(mocks.refetchEvents).toHaveBeenCalledTimes(1)
    expect(mocks.refetchPods).toHaveBeenCalledTimes(1)
    expect(result).toBe(jobResult)
  })
})
