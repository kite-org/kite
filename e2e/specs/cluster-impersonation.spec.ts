import { readFileSync } from 'node:fs'
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Page,
} from '@playwright/test'

import { kindClusterName } from '../env'

interface ClusterSummary {
  name: string
  version?: string
  isDefault: boolean
  impersonate: boolean
  error?: string
}

interface AdminCluster {
  id: number
  name: string
  impersonate: boolean
  impersonateUsernamePrefix?: string
  impersonateGroupsPrefix?: string
}

async function expectStatus(response: APIResponse, status: number) {
  const text = await response.text()
  expect(response.status(), text).toBe(status)
}

async function expectJSON<T>(response: APIResponse, status: number) {
  const text = await response.text()
  expect(response.status(), text).toBe(status)
  return JSON.parse(text) as T
}

async function expectForbidden(response: APIResponse, expected: string[]) {
  const body = await expectJSON<{ error: string }>(response, 403)
  for (const value of expected) {
    expect(body.error).toContain(value)
  }
}

async function switchCluster(
  page: Page,
  currentCluster: string,
  targetCluster: string
) {
  await page.getByRole('button', { name: currentCluster }).click()
  await page.getByRole('menuitem', { name: targetCluster }).click()
  await expect(page.getByRole('button', { name: targetCluster })).toBeVisible()
}

test('cluster impersonation enforces Kubernetes RBAC, built-in group, and UI guardrails', async ({
  browser,
  page,
  request,
}, testInfo) => {
  if (!process.env.KUBECONFIG) {
    throw new Error('KUBECONFIG is required for e2e tests')
  }
  const baseURL = testInfo.project.use.baseURL
  if (typeof baseURL !== 'string') {
    throw new Error('Playwright baseURL is required')
  }

  const kubeconfig = readFileSync(process.env.KUBECONFIG, 'utf8')
  const suffix = Date.now().toString(36)
  const defaultClusterName = kindClusterName.startsWith('kind-')
    ? kindClusterName
    : `kind-${kindClusterName}`
  const impersonatedClusterName = `e2e-imp-${suffix}`
  const usernamePrefix = 'kite-e2e:'
  const groupsPrefix = 'kite-grp:'

  const testNamespace = `e2e-imp-ns-${suffix}`
  const allowedConfigMapName = `e2e-imp-cm-${suffix}`
  const createdConfigMapName = `e2e-imp-cm-new-${suffix}`
  const appliedConfigMapName = `e2e-imp-cm-apply-${suffix}`
  const kubeSystemSecretName = `e2e-imp-secret-${suffix}`
  const k8sRoleName = `e2e-imp-cm-editor-${suffix}`
  const userBindingName = `e2e-imp-user-binding-${suffix}`
  const groupBindingName = `e2e-imp-group-binding-${suffix}`

  const impUser = {
    username: `e2e-imp-user-${suffix}`,
    name: 'E2E Impersonation User',
    password: 'E2EImp!2345',
  }
  const groupUser = {
    username: `e2e-imp-grp-${suffix}`,
    name: 'E2E Impersonation Group User',
    password: 'E2EImp!2345',
  }
  const prefixedImpUsername = `${usernamePrefix}${impUser.username}`
  const prefixedGroupUsername = `${usernamePrefix}${groupUser.username}`

  const defaultClusterPath = `/api/v1/_clusters/${encodeURIComponent(defaultClusterName)}`
  const impClusterPath = `/api/v1/_clusters/${encodeURIComponent(impersonatedClusterName)}`

  let impersonatedClusterId: number | undefined
  let impUserId: number | undefined
  let groupUserId: number | undefined
  let namespaceCreated = false
  let secretCreated = false
  let impUserRequest: APIRequestContext | undefined
  let groupUserRequest: APIRequestContext | undefined
  let userBrowserContext: BrowserContext | undefined

  try {
    // 1. Add an impersonated cluster through the Settings UI and verify persistence.
    await page.goto('/settings?tab=clusters')
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()

    await page.getByRole('button', { name: 'Add Cluster' }).click()
    const addDialog = page.getByRole('dialog', { name: 'Add Cluster' })
    await expect(addDialog).toBeVisible()

    await addDialog.locator('#cluster-name').fill(impersonatedClusterName)
    await addDialog
      .locator('#cluster-description')
      .fill('E2E Kubernetes impersonation cluster')
    await addDialog.locator('#cluster-config').fill(kubeconfig)

    const impersonateSwitch = addDialog.locator('#cluster-impersonate')
    await expect(impersonateSwitch).not.toBeChecked()
    await impersonateSwitch.click()
    await expect(impersonateSwitch).toBeChecked()

    await addDialog.locator('#impersonate-username-prefix').fill(usernamePrefix)
    await addDialog.locator('#impersonate-groups-prefix').fill(groupsPrefix)
    await addDialog.getByRole('button', { name: 'Add Cluster' }).click()
    await expect(addDialog).toBeHidden()

    const impRow = page
      .getByRole('row')
      .filter({ hasText: impersonatedClusterName })
    await expect(impRow).toBeVisible()
    await expect(impRow).toContainText('Impersonate')

    // Record the cluster ID for cleanup and verify API metadata.
    const adminClusters = await expectJSON<AdminCluster[]>(
      await request.get('/api/v1/admin/clusters/'),
      200
    )
    const createdAdminCluster = adminClusters.find(
      (c) => c.name === impersonatedClusterName
    )
    expect(createdAdminCluster).toMatchObject({
      name: impersonatedClusterName,
      impersonate: true,
      impersonateUsernamePrefix: usernamePrefix,
      impersonateGroupsPrefix: groupsPrefix,
    })
    impersonatedClusterId = createdAdminCluster?.id

    // Wait for async ClusterManager sync to initialize the impersonated cluster.
    await expect
      .poll(async () => {
        const res = await request.get('/api/v1/clusters')
        if (res.status() !== 200) return undefined
        const list = (await res.json()) as ClusterSummary[]
        return list.find((c) => c.name === impersonatedClusterName)
      })
      .toMatchObject({
        name: impersonatedClusterName,
        impersonate: true,
        version: expect.stringMatching(/^v\d+/),
      })

    // Re-open Edit dialog and verify impersonation settings persisted in UI.
    await impRow.getByRole('button', { name: 'Actions' }).click()
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    const editDialog = page.getByRole('dialog', { name: 'Edit Cluster' })
    await expect(editDialog).toBeVisible()
    await expect(editDialog.locator('#cluster-impersonate')).toBeChecked()
    await expect(
      editDialog.locator('#impersonate-username-prefix')
    ).toHaveValue(usernamePrefix)
    await expect(editDialog.locator('#impersonate-groups-prefix')).toHaveValue(
      groupsPrefix
    )
    await editDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(editDialog).toBeHidden()

    // Reserved prefixes must be rejected by the cluster admin API.
    const reservedPrefixRes = await request.post('/api/v1/admin/clusters/', {
      data: {
        name: `e2e-imp-invalid-${suffix}`,
        config: kubeconfig,
        impersonate: true,
        impersonateUsernamePrefix: 'system:',
      },
    })
    expect(reservedPrefixRes.status()).toBe(400)

    // 2. Verify Web Kubectl is hidden in UI and rejected on WebSocket for the impersonated cluster.
    await page.goto('/')
    const kubectlButton = page.getByRole('button', {
      name: 'Toggle Kubectl Terminal',
    })
    await expect(kubectlButton).toBeVisible()

    await switchCluster(page, defaultClusterName, impersonatedClusterName)
    await expect(kubectlButton).toHaveCount(0)

    const wsErrorMessage = await page.evaluate(async (clusterPath) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const wsURL = `${protocol}//${window.location.host}${clusterPath}/kubectl-terminal/ws`
      return new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(wsURL)
        const timer = setTimeout(() => {
          ws.close()
          reject(new Error('Timed out waiting for kubectl WS error message'))
        }, 10000)
        ws.onmessage = (event) => {
          clearTimeout(timer)
          ws.close()
          resolve(String(event.data))
        }
        ws.onerror = () => {
          clearTimeout(timer)
          reject(new Error('Unexpected WebSocket transport error'))
        }
      })
    }, impClusterPath)
    expect(JSON.parse(wsErrorMessage)).toMatchObject({
      type: 'error',
      data: expect.stringContaining(
        'disabled when Kubernetes impersonation is enabled'
      ),
    })

    // Switch admin UI back to the default cluster so the UI state stays clean.
    await switchCluster(page, impersonatedClusterName, defaultClusterName)
    await expect(kubectlButton).toBeVisible()

    // 3. Provision Kubernetes fixtures on the non-impersonated default cluster
    //    and two Kite users with Kite's built-in admin role so Kite RBAC allows
    //    everything and Kubernetes RBAC alone governs access.
    await expectStatus(
      await request.post(`${defaultClusterPath}/namespaces/_all`, {
        data: {
          apiVersion: 'v1',
          kind: 'Namespace',
          metadata: { name: testNamespace },
        },
      }),
      201
    )
    namespaceCreated = true

    await expectStatus(
      await request.post(`${defaultClusterPath}/configmaps/${testNamespace}`, {
        data: {
          apiVersion: 'v1',
          kind: 'ConfigMap',
          metadata: { name: allowedConfigMapName, namespace: testNamespace },
          data: { greeting: 'hello-impersonation' },
        },
      }),
      201
    )

    await expectStatus(
      await request.post(`${defaultClusterPath}/secrets/kube-system`, {
        data: {
          apiVersion: 'v1',
          kind: 'Secret',
          metadata: { name: kubeSystemSecretName, namespace: 'kube-system' },
          type: 'Opaque',
          data: { token: Buffer.from('top-secret').toString('base64') },
        },
      }),
      201
    )
    secretCreated = true

    await expectStatus(
      await request.post(`${defaultClusterPath}/roles/${testNamespace}`, {
        data: {
          apiVersion: 'rbac.authorization.k8s.io/v1',
          kind: 'Role',
          metadata: { name: k8sRoleName, namespace: testNamespace },
          rules: [
            {
              apiGroups: [''],
              resources: ['configmaps'],
              verbs: ['get', 'list', 'create', 'update', 'delete'],
            },
          ],
        },
      }),
      201
    )

    const rolesResp = await expectJSON<{
      roles: Array<{ id: number; name: string }>
    }>(await request.get('/api/v1/admin/roles/'), 200)
    const adminRole = rolesResp.roles.find((r) => r.name === 'admin')
    expect(adminRole).toBeDefined()

    const createdImpUser = await expectJSON<{ id: number }>(
      await request.post('/api/v1/admin/users/', { data: impUser }),
      201
    )
    impUserId = createdImpUser.id
    await expectStatus(
      await request.post(`/api/v1/admin/roles/${adminRole!.id}/assign`, {
        data: { subjectType: 'user', subject: impUser.username },
      }),
      201
    )

    const createdGroupUser = await expectJSON<{ id: number }>(
      await request.post('/api/v1/admin/users/', { data: groupUser }),
      201
    )
    groupUserId = createdGroupUser.id
    await expectStatus(
      await request.post(`/api/v1/admin/roles/${adminRole!.id}/assign`, {
        data: { subjectType: 'user', subject: groupUser.username },
      }),
      201
    )

    // 4. Verify real Kubernetes RBAC enforcement for impUser.
    impUserRequest = await playwrightRequest.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    })
    await expectStatus(
      await impUserRequest.post('/api/auth/login/password', {
        data: { username: impUser.username, password: impUser.password },
      }),
      204
    )

    // Without a Kubernetes RoleBinding, even a Kite admin is denied by Kubernetes RBAC.
    await expectForbidden(
      await impUserRequest.get(`${impClusterPath}/configmaps/${testNamespace}`),
      [prefixedImpUsername]
    )
    await expectForbidden(
      await impUserRequest.post(
        `${impClusterPath}/configmaps/${testNamespace}`,
        {
          data: {
            apiVersion: 'v1',
            kind: 'ConfigMap',
            metadata: { name: createdConfigMapName, namespace: testNamespace },
            data: { k: 'v' },
          },
        }
      ),
      [prefixedImpUsername]
    )
    await expectForbidden(
      await impUserRequest.post(`${impClusterPath}/resources/apply`, {
        data: {
          yaml: `apiVersion: v1
kind: ConfigMap
metadata:
  name: ${appliedConfigMapName}
  namespace: ${testNamespace}
data:
  applied: "true"
`,
        },
      }),
      [prefixedImpUsername]
    )
    await expectForbidden(
      await impUserRequest.get(`${impClusterPath}/secrets/kube-system`),
      [prefixedImpUsername]
    )

    // Spoofed Impersonate-* headers from the client must be stripped and ignored.
    const spoofedRes = await impUserRequest.get(
      `${impClusterPath}/secrets/kube-system`,
      {
        headers: {
          'Impersonate-User': 'system:admin',
          'Impersonate-Group': 'system:masters',
        },
      }
    )
    const spoofedBody = await expectJSON<{ error: string }>(spoofedRes, 403)
    expect(spoofedBody.error).toContain(prefixedImpUsername)
    expect(spoofedBody.error).not.toContain('system:admin')

    // Overview must gracefully degrade to 200 even when cluster-wide lists are forbidden.
    await expectStatus(
      await impUserRequest.get(`${impClusterPath}/overview`),
      200
    )

    // Bind the Kubernetes Role to the prefixed user identity.
    await expectStatus(
      await request.post(
        `${defaultClusterPath}/rolebindings/${testNamespace}`,
        {
          data: {
            apiVersion: 'rbac.authorization.k8s.io/v1',
            kind: 'RoleBinding',
            metadata: { name: userBindingName, namespace: testNamespace },
            roleRef: {
              apiGroup: 'rbac.authorization.k8s.io',
              kind: 'Role',
              name: k8sRoleName,
            },
            subjects: [
              {
                kind: 'User',
                apiGroup: 'rbac.authorization.k8s.io',
                name: prefixedImpUsername,
              },
            ],
          },
        }
      ),
      201
    )

    // impUser can now list, get, create, apply, and delete ConfigMaps in testNamespace.
    const cmList = await expectJSON<{
      items: Array<{ metadata: { name: string } }>
    }>(
      await impUserRequest.get(`${impClusterPath}/configmaps/${testNamespace}`),
      200
    )
    expect(cmList.items.map((item) => item.metadata.name)).toContain(
      allowedConfigMapName
    )

    await expectStatus(
      await impUserRequest.get(
        `${impClusterPath}/configmaps/${testNamespace}/${allowedConfigMapName}`
      ),
      200
    )

    await expectStatus(
      await impUserRequest.post(
        `${impClusterPath}/configmaps/${testNamespace}`,
        {
          data: {
            apiVersion: 'v1',
            kind: 'ConfigMap',
            metadata: { name: createdConfigMapName, namespace: testNamespace },
            data: { createdBy: impUser.username },
          },
        }
      ),
      201
    )
    await expectStatus(
      await impUserRequest.delete(
        `${impClusterPath}/configmaps/${testNamespace}/${createdConfigMapName}`
      ),
      200
    )

    await expectStatus(
      await impUserRequest.post(`${impClusterPath}/resources/apply`, {
        data: {
          yaml: `apiVersion: v1
kind: ConfigMap
metadata:
  name: ${appliedConfigMapName}
  namespace: ${testNamespace}
data:
  applied: "true"
`,
        },
      }),
      200
    )

    // Unbound namespaces/resources remain forbidden.
    await expectForbidden(
      await impUserRequest.get(`${impClusterPath}/secrets/kube-system`),
      [prefixedImpUsername]
    )

    // 5. Verify built-in kite:authenticated group impersonation (unprefixed).
    groupUserRequest = await playwrightRequest.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    })
    await expectStatus(
      await groupUserRequest.post('/api/auth/login/password', {
        data: { username: groupUser.username, password: groupUser.password },
      }),
      204
    )

    await expectForbidden(
      await groupUserRequest.get(
        `${impClusterPath}/configmaps/${testNamespace}`
      ),
      [prefixedGroupUsername]
    )

    await expectStatus(
      await request.post(
        `${defaultClusterPath}/rolebindings/${testNamespace}`,
        {
          data: {
            apiVersion: 'rbac.authorization.k8s.io/v1',
            kind: 'RoleBinding',
            metadata: { name: groupBindingName, namespace: testNamespace },
            roleRef: {
              apiGroup: 'rbac.authorization.k8s.io',
              kind: 'Role',
              name: k8sRoleName,
            },
            subjects: [
              {
                kind: 'Group',
                apiGroup: 'rbac.authorization.k8s.io',
                name: 'kite:authenticated',
              },
            ],
          },
        }
      ),
      201
    )

    const groupCmList = await expectJSON<{
      items: Array<{ metadata: { name: string } }>
    }>(
      await groupUserRequest.get(
        `${impClusterPath}/configmaps/${testNamespace}`
      ),
      200
    )
    expect(groupCmList.items.map((item) => item.metadata.name)).toContain(
      allowedConfigMapName
    )
    await expectForbidden(
      await groupUserRequest.get(`${impClusterPath}/secrets/kube-system`),
      [prefixedGroupUsername]
    )

    // 6. Verify the end-to-end UI experience for the impersonated user.
    userBrowserContext = await browser.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    })
    const userPage = await userBrowserContext.newPage()

    await userPage.goto('/login')
    await userPage.getByLabel('Username').fill(impUser.username)
    await userPage
      .getByLabel('Password', { exact: true })
      .fill(impUser.password)
    await userPage.getByRole('button', { name: 'Sign In with Password' }).click()
    await userPage.waitForURL((url) => url.pathname === '/')
    await expect(
      userPage.getByRole('heading', { name: 'Overview' })
    ).toBeVisible()

    await switchCluster(userPage, defaultClusterName, impersonatedClusterName)
    await expect(
      userPage.getByRole('heading', { name: 'Overview' })
    ).toBeVisible()
    await expect(
      userPage.getByRole('button', { name: 'Toggle Kubectl Terminal' })
    ).toHaveCount(0)

    // Authorized resource detail loads cleanly.
    await userPage.goto(`/configmaps/${testNamespace}/${allowedConfigMapName}`)
    await expect(
      userPage.getByText(`Namespace: ${testNamespace}`)
    ).toBeVisible()
    await userPage.getByRole('tab', { name: /^Data/ }).click()
    await expect(userPage.getByText('hello-impersonation')).toBeVisible()

    // Unauthorized resource list displays the Kubernetes RBAC forbidden error.
    await userPage.goto('/nodes')
    await expect(
      userPage.getByRole('heading', { name: 'Error loading nodes' })
    ).toBeVisible()
    await expect(userPage.getByText(prefixedImpUsername)).toBeVisible()
  } finally {
    await userBrowserContext?.close().catch(() => undefined)
    await impUserRequest?.dispose().catch(() => undefined)
    await groupUserRequest?.dispose().catch(() => undefined)
    if (namespaceCreated) {
      await request
        .delete(`${defaultClusterPath}/namespaces/_all/${testNamespace}`)
        .catch(() => undefined)
    }
    if (secretCreated) {
      await request
        .delete(
          `${defaultClusterPath}/secrets/kube-system/${kubeSystemSecretName}`
        )
        .catch(() => undefined)
    }
    if (impersonatedClusterId !== undefined) {
      await request
        .delete(`/api/v1/admin/clusters/${impersonatedClusterId}`)
        .catch(() => undefined)
    }
    if (impUserId !== undefined) {
      await request
        .delete(`/api/v1/admin/users/${impUserId}`)
        .catch(() => undefined)
    }
    if (groupUserId !== undefined) {
      await request
        .delete(`/api/v1/admin/users/${groupUserId}`)
        .catch(() => undefined)
    }
  }
})
