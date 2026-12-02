# Kubernetes 身份模拟（Impersonation）

默认情况下，Kite 使用集群配置的凭据（集群内 ServiceAccount、Kubeconfig 或 Cluster Agent 的 ServiceAccount）连接目标集群：在 Kite 内部通过 [RBAC 配置](./rbac-config) 完成多租户鉴权，而目标集群 `kube-apiserver` 看到的请求发起人始终是 Kite 的 ServiceAccount。

开启 **Kubernetes 身份模拟（Impersonation）** 后，Kite 会在发往 `kube-apiserver` 的请求中自动附带 `Impersonate-User` 与 `Impersonate-Group` 请求头，将请求切换为当前登录的 Kite 用户身份。

## 工作原理（为什么会影响集群侧 RBAC？）

理解 Kubernetes Impersonation 的关键在于：**它在 `kube-apiserver` 内部等价于 `sudo -u <当前用户>`（切换身份），而不只是修改审计日志里的名字。**

1. `kube-apiserver` 先验证 Kite 的连接凭据（如 Kite ServiceAccount），并检查该凭据是否拥有 `impersonate`（模拟他人）的权限。
2. 验证通过后，**`kube-apiserver` 会直接丢弃 Kite ServiceAccount 自身的权限（即使 Kite ServiceAccount 绑定了 `cluster-admin`）**，彻底切换为被模拟的 `User` 和 `Group` 去查询集群内的 `RoleBinding` / `ClusterRoleBinding`。
3. 如果目标集群内没有任何匹配该用户或用户组的 RBAC 绑定，`kube-apiserver` 会认为这是一个无权限的陌生用户，直接返回 `403 Forbidden`。

对于每一位已登录的非匿名用户，Kite 发起模拟请求时会携带：

- **`Impersonate-User`**：`<用户名前缀> + user.Username`
- **`Impersonate-Group`**：用户所属的每个 OAuth/OIDC 或 LDAP 组（`<用户组前缀> + group`），**以及固定附带的 `kite:authenticated` 组**

`kite:authenticated` 是 Kite 自己定义的组名（类似 Kubernetes 内置的 `system:authenticated`，但只代表通过 Kite 登录的用户）。Kubernetes 不会预先知道这个组，只有在 `RoleBinding` / `ClusterRoleBinding` 中引用它时才会生效，详见 [场景二](#scenario-2)。

---

## 两种典型使用场景

请根据团队的权限管理习惯选择以下任一场景进行配置：

### 场景一：复用集群已有的原生 Kubernetes RBAC

**适用情况**：你们的集群本身就已经为员工或 OIDC/LDAP 用户组配置了 `RoleBinding` / `ClusterRoleBinding`（例如平时就通过 OIDC + `kubectl` 访问集群），希望在 Kite 中直接复用这套集群原生权限，不想在 Kite 里重复配置一套资源规则，同时获得集群侧真实用户审计。

#### 1. 目标集群准备

- **确保 Kite 具备 `impersonate` 权限**：若 Kite 连接凭据已是 `cluster-admin` 则无需额外操作；否则请参考下文 [Kite 凭据权限说明](#kite-credential-permissions)。
- **无需为 Kite 新建业务 RBAC**：直接复用集群现有的 `RoleBinding` / `ClusterRoleBinding`。例如集群中已有如下绑定：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: dev-team-edit
  namespace: app-staging
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: edit
subjects:
  - kind: Group
    name: oidc:developers
  - kind: User
    name: oidc:alice@example.com
```

::: tip 命名空间与 CRD 读取权限提示
在纯原生 K8s RBAC 下，页面加载命名空间下拉列表（`GET /api/v1/namespaces`）或访问自定义资源前读取 CRD 定义（`GET /apis/apiextensions.k8s.io/v1/customresourcedefinitions/<name>`）同样以用户模拟身份执行，需确保角色具备相应的只读权限。
:::

#### 2. Kite 侧配置

1. 在该集群上开启 **Kubernetes 身份模拟**，并按集群现有绑定规范填写前缀（如上例填写用户名前缀 `oidc:`、用户组前缀 `oidc:`）。
2. **控制集群可见性并透传资源鉴权**：在 Kite 的 [RBAC 配置](./rbac-config) 中创建一个 **非 `admin` 名称** 的角色（注意：`admin` 角色名拥有 Kite 系统设置管理权限，请勿分配给普通成员），将该集群的资源操作全部放行，交由 `kube-apiserver` 裁决：

```yaml
rbac:
  roles:
    - name: prod-k8s-rbac
      description: "允许进入 production 集群，具体资源权限由集群 K8s RBAC 裁决"
      clusters: ["production"]
      namespaces: ["*"]
      resources: ["*"]
      verbs: ["*"]
  roleMapping:
    - name: prod-k8s-rbac
      oidcGroups: ["developers", "sre"]
      # 或允许所有已登录用户在 Kite 中看到该集群：
      # users: ["*"]
```

> 如果你希望 **双重鉴权（Kite RBAC 与 Kubernetes RBAC 取交集）**，也可以在 Kite 中继续按需配置细粒度角色，请求需同时通过两边校验才会生效。

::: warning Kite 管理员同样会被模拟
身份模拟对所有用户生效，包括 Kite 的 `admin` 用户。在开启身份模拟的集群上，Kite 管理员也只拥有 Kubernetes RBAC 授予其模拟身份的权限。
:::

---

### 场景二：权限全在 Kite 管理，开启身份模拟仅用于集群审计留痕 {#scenario-2}

**适用情况**：你们**不想**在 Kubernetes 集群里去给具体的用户或部门组逐条创建、维护 `RoleBinding`，所有多租户细粒度权限统一在 Kite 页面（或 `config.yaml`）中管理；开启身份模拟只是为了让 `kube-apiserver` 的审计日志（Audit Log）记录真实的 Kite 操作人（如 `alice`），而不是统一显示为 Kite ServiceAccount。

身份模拟还会改变 Kite 的部分行为（关闭本地缓存、禁用 kubectl 终端等）。如果只是为了审计而开启，请先阅读 [开启后的行为变化](#behavior-changes)。

#### 为什么不需要给具体用户/组逐个建规则？

Kite 在模拟任何已登录用户（无论是本地密码账号、OAuth/OIDC、LDAP 还是 API Key）时，都会自动附带 `Impersonate-Group: kite:authenticated`。只需在集群内给这个组创建一条固定的 `ClusterRoleBinding`，所有经 Kite 发出的请求就都有了所需权限，具体谁能做什么由 Kite RBAC 决定。

::: danger 确保没有其他来源能声明 `kite:authenticated`
Kubernetes 中的组只是字符串，`kube-apiserver` 无法分辨某个组是否由 Kite 添加。把 `kite:authenticated` 绑定到 `cluster-admin`，等于把 cluster-admin 交给任何能出示这个组的主体，例如：

- 集群中其他拥有 group impersonate 权限的主体；
- apiserver 配置了 OIDC 但未设置 `--oidc-groups-prefix`，而 IdP 中恰好有名为 `kite:authenticated` 的组；
- 客户端证书中写有 `O=kite:authenticated`。

创建下面的绑定前，请确认目标集群不存在上述情况。
:::

#### 1. 目标集群准备

1. 确保 Kite 连接凭据拥有 `impersonate` 权限（若已是 `cluster-admin` 则自带该权限；另见 [Kite 凭据权限说明](#kite-credential-permissions)）。
2. 在目标集群中**一次性创建一条**绑定给 `Group: kite:authenticated` 的 `ClusterRoleBinding`（可绑定 `cluster-admin`，或收敛为你允许通过 Kite 操作的最大权限 `ClusterRole`）：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: kite-impersonated-users
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: cluster-admin
subjects:
  - kind: Group
    name: kite:authenticated
    apiGroup: rbac.authorization.k8s.io
```

完成后，后续在 Kite 中新增或调整任何用户、团队和角色，**均无需再去集群侧修改任何 Kubernetes RBAC**。

#### 2. Kite 侧配置

1. 在该集群上开启 **Kubernetes 身份模拟**（前缀保持为空即可）。
2. 按常规方式在 Kite 的 [RBAC 配置](./rbac-config) 中为用户或用户组分配细粒度角色（例如只读 `viewer`、指定命名空间读写等）。
   - 未授权操作会在 Kite 侧被直接拦截；
   - 已授权操作会携带 `Impersonate-User: <用户名>` 和 `Impersonate-Group: kite:authenticated` 发往集群，在 K8s 审计日志的 `impersonatedUser` 字段中精确记录真实操作人。

---

## 开启后的行为变化 {#behavior-changes}

在开启身份模拟的集群上：

- **所有用户都会被模拟**，包括 Kite `admin` 用户，其在集群上的实际权限由 Kubernetes RBAC 决定。
- **不使用本地缓存**：`controller-runtime` Informer 缓存会被关闭，所有读请求直接发往 `kube-apiserver`，API 请求量会上升。必要时可通过 `KITE_KUBE_API_QPS` / `KITE_KUBE_API_BURST` 调整客户端限流。未开启身份模拟的集群仍照常使用缓存。
- **禁用 Kubectl 终端**：其辅助 Pod 使用固定的 ServiceAccount Token，无法按用户模拟身份。Pod 终端（`pods/exec`）和日志（`pods/log`）以模拟身份正常使用。
- **总览页统计**：若用户无权列出节点、Pod、命名空间或 Service，总览页对应项显示为 `0`，而不是报错。
- **定时任务**：Helm 自动升级任务以**最后一次保存**该任务的用户身份执行；该用户被禁用或删除后，任务会执行失败。
- **Prometheus 监控**：
  - 集群内地址（`.svc` / `.svc.cluster.local`）：请求以模拟身份经 Kubernetes Service 代理转发，用户需要对该 Prometheus Service 拥有 `services/proxy` 权限。
  - 外部地址：所有用户共用同一个不带 Kubernetes 凭据的 Prometheus 客户端，查询不受 Kubernetes RBAC 限制。
  - 两种情况下，PromQL 查询结果都不会按 Kubernetes 对象过滤。

---

## 如何开启身份模拟

身份模拟按**集群**粒度配置。

### 方式一：通过管理界面开启

1. 以 Kite **管理员** 身份登录，进入 **设置** -> **集群管理**。
2. 点击 **添加集群** 或编辑已有集群。
3. 打开 **Kubernetes 身份模拟** 开关，按需填写 **用户名前缀** 和 **用户组前缀**。
4. 保存。

### 方式二：通过配置文件 / Helm Values 开启

在 [`config.yaml`](./config-file) 或 Helm 内联的 `config.clusters` 中：

```yaml
clusters:
  - name: production
    inCluster: true
    impersonate: true
    impersonateUsernamePrefix: "" # 场景一可填 "oidc:"；场景二留空
    impersonateGroupsPrefix: ""   # 场景一可填 "oidc:"；场景二留空
    default: true
```

---

## Kite 凭据权限说明 {#kite-credential-permissions}

开启身份模拟后，Kite 不再需要绑定 `cluster-admin`。Kite 自身凭据（不经模拟）只用于以下请求：

| 用途 | 请求 | 所需权限 |
| --- | --- | --- |
| 获取集群版本 | `GET /version` | 默认绑定 `system:public-info-viewer` 已允许 |
| API 发现 | `GET /api`、`GET /apis` | 默认绑定 `system:discovery` 已允许 |
| Prometheus 自动发现（仅在未配置 Prometheus 地址时） | 在所有命名空间列出 Service | 可选，失败只会记录日志 |

其余请求均使用模拟身份，因此凭据只需要 `impersonate` 权限：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: kite-impersonator
rules:
  - apiGroups: [""]
    resources: ["users", "groups"]
    verbs: ["impersonate"]
  # 可选：允许 Prometheus 自动发现
  # - apiGroups: [""]
  #   resources: ["services"]
  #   verbs: ["list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: kite-impersonator
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: kite-impersonator
subjects:
  - kind: ServiceAccount
    name: kite
    namespace: kite-system
```

对于 Kite 所在的集群，也可以通过 Helm 的 `rbac.rules` 配置上述规则。只有当使用该 ServiceAccount 的所有集群都开启了身份模拟时才应这样做。

::: warning `impersonate` 依然是等同于 cluster-admin 的权限
能够模拟任意用户和组的凭据，可以模拟 `system:masters` 组，或 `system:kube-controller-manager` 等内置用户。Kite 会拒绝模拟 `system:*` 身份，但这只是应用层的检查：凭据一旦泄露，影响与泄露 `cluster-admin` 相同。身份模拟的价值在于日常请求以真实用户身份执行、由集群鉴权和审计，而不是让 Kite 的凭据变成低权限。
:::

在场景二中，Kite 需要声明的组只有 `kite:authenticated`（开启匿名访问时还有 `system:unauthenticated`），因此可以用 `resourceNames` 限制 `groups`。这样可以阻止模拟 `system:masters`，但用户名是动态的，`users` 无法用同样方式限制：

```yaml
rules:
  - apiGroups: [""]
    resources: ["users"]
    verbs: ["impersonate"]
  - apiGroups: [""]
    resources: ["groups"]
    verbs: ["impersonate"]
    resourceNames: ["kite:authenticated"]
```

---

## 身份映射

- **用户名**：`Impersonate-User` 为 `<用户名前缀> + user.Username`（不会使用可修改的显示名称 `Name`）。API Key 用户以 API Key 的名称作为用户名。
- **用户组**：`Impersonate-Group` 包含 `kite:authenticated`，以及每个 OAuth/OIDC 或 LDAP 组的 `<用户组前缀> + group`。
- **前缀按集群生效，不区分登录方式**：本地密码、LDAP 和 API Key 用户与 OAuth/OIDC 用户使用相同的前缀。
- **匿名模式**：若开启了匿名访问，匿名请求映射为 `system:anonymous`，仅附带 `system:unauthenticated` 组（**不包含** `kite:authenticated`）。
- **OAuth / OIDC 最佳实践**：请将 `usernameClaim` 配置为用户无法在 IdP 中随意修改的稳定标识（例如企业邮箱 `email` 或 `sub`），或优先将 Kubernetes RBAC 权限绑定到 OIDC/LDAP 用户组。

## 安全说明

- **拒绝保留身份（安全失败）**：`system:*`、`kubeadm:*` 与 `kubernetes-admin` 无法被模拟。`system:masters` 等保留组会从用户组中剔除，保留用户名会直接返回 `403 Forbidden`，不会回退到 Kite 自身凭据。
- **忽略客户端传入的模拟请求头**：Kite 总是用当前登录用户的身份替换请求中已有的 `Impersonate-*` 请求头。
- **组名冲突**：绑定 `kite:authenticated` 前，请阅读 [场景二](#scenario-2) 中的警告。
- **凭据权限**：参见 [Kite 凭据权限说明](#kite-credential-permissions)。
