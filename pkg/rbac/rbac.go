package rbac

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/zxh326/kite/pkg/common"
	"github.com/zxh326/kite/pkg/model"
	"k8s.io/klog/v2"
)

const maxPatternCacheEntries = 4096

type compiledPattern struct {
	re *regexp.Regexp
}

var (
	patternCache      sync.Map
	patternCacheCount atomic.Int32
)

func clearPatternCache() {
	patternCache.Clear()
	patternCacheCount.Store(0)
}

func compilePattern(pattern string) *regexp.Regexp {
	if cached, ok := patternCache.Load(pattern); ok {
		return cached.(compiledPattern).re
	}
	re, err := regexp.Compile("^(?:" + pattern + ")$")
	if err != nil {
		klog.Error(err)
		re = nil
	}
	if patternCacheCount.Load() >= maxPatternCacheEntries {
		clearPatternCache()
	}
	if _, loaded := patternCache.LoadOrStore(pattern, compiledPattern{re: re}); !loaded {
		patternCacheCount.Add(1)
	}
	return re
}

// CanAccess checks if user/oidcGroup can access resource with verb in cluster/namespace
func CanAccess(user model.User, resource, verb, cluster, namespace string) bool {
	roles := GetUserRoles(user)
	for _, role := range roles {
		if match(role.Clusters, cluster) &&
			match(role.Namespaces, namespace) &&
			matchResource(role.Resources, resource) &&
			match(role.Verbs, verb) {
			klog.V(2).Infof("RBAC Check - User: %s, OIDC Groups: %v, Resource: %s, Verb: %s, Cluster: %s, Namespace: %s, Hit Role: %v",
				user.Key(), user.OIDCGroups, resource, verb, cluster, namespace, role.Name)
			return true
		}
	}
	klog.V(2).Infof("RBAC Check - User: %s, OIDC Groups: %v, Resource: %s, Verb: %s, Cluster: %s, Namespace: %s, No Access",
		user.Key(), user.OIDCGroups, resource, verb, cluster, namespace)
	return false
}

// CanAccessAllNamespaces requires an unrestricted namespace grant in the same role.
func CanAccessAllNamespaces(user model.User, resource, verb, cluster string) bool {
	for _, role := range GetUserRoles(user) {
		if contains(role.Namespaces, "*") &&
			!slices.ContainsFunc(role.Namespaces, func(namespace string) bool { return strings.HasPrefix(namespace, "!") }) &&
			match(role.Clusters, cluster) && matchResource(role.Resources, resource) && match(role.Verbs, verb) {
			return true
		}
	}
	return false
}

// CanAccessCurrent checks the latest role configuration instead of the role
// snapshot attached during authentication. Anonymous access keeps using its
// built-in role.
func CanAccessCurrent(user model.User, resource, verb, cluster, namespace string) bool {
	if user.Username == model.AnonymousUser.Username && user.Provider == model.AnonymousUser.Provider {
		user.Roles = model.AnonymousUser.Roles
	} else {
		user.Roles = nil
	}
	return CanAccess(user, resource, verb, cluster, namespace)
}

// HasResourcePermission reports whether the user holds any role that grants
// `verb` on `resource` in `cluster`, regardless of namespace. It is used by
// the RBAC middleware to decide whether a cross-namespace LIST may pass
// through to the handler — the handler then filters items with the full
// resource permission so the user only sees objects they may access.
// Requiring a matching role here prevents zero-permission users from
// triggering list calls.
func HasResourcePermission(user model.User, resource, verb, cluster string) bool {
	roles := GetUserRoles(user)
	for _, role := range roles {
		if match(role.Clusters, cluster) &&
			matchResource(role.Resources, resource) &&
			match(role.Verbs, verb) {
			return true
		}
	}
	return false
}

func CanAccessCluster(user model.User, name string) bool {
	roles := GetUserRoles(user)
	for _, role := range roles {
		if match(role.Clusters, name) {
			return true
		}
	}
	return false
}

func CanAccessNamespace(user model.User, cluster, name string) bool {
	roles := GetUserRoles(user)
	for _, role := range roles {
		if match(role.Clusters, cluster) && match(role.Namespaces, name) {
			return true
		}
	}
	return false
}

// GetUserRoles returns all roles for a user/oidcGroups
func GetUserRoles(user model.User) []common.Role {
	if user.Roles != nil {
		return user.Roles
	}
	rolesMap := make(map[string]common.Role)
	rwlock.RLock()
	defer rwlock.RUnlock()
	if RBACConfig == nil {
		return nil
	}
	for _, mapping := range RBACConfig.RoleMapping {
		if contains(mapping.Users, "*") || contains(mapping.Users, user.Key()) {
			if r := findRoleLocked(mapping.Name); r != nil {
				rolesMap[r.Name] = *r
			}
		}
		for _, group := range user.OIDCGroups {
			if contains(mapping.OIDCGroups, group) {
				if r := findRoleLocked(mapping.Name); r != nil {
					rolesMap[r.Name] = *r
				}
			}
		}
	}
	roles := make([]common.Role, 0, len(rolesMap))
	for _, role := range rolesMap {
		roles = append(roles, role)
	}
	return roles
}

func findRoleLocked(name string) *common.Role {
	for _, r := range RBACConfig.Roles {
		if r.Name == name {
			return &r
		}
	}
	return nil
}

func matchResource(list []string, resource string) bool {
	for _, pattern := range list {
		if len(pattern) > 1 && strings.HasPrefix(pattern, "!") && matchResourcePattern(pattern[1:], resource) {
			return false
		}
	}
	for _, pattern := range list {
		if strings.HasPrefix(pattern, "!") {
			continue
		}
		if matchResourcePattern(pattern, resource) {
			return true
		}
	}
	return false
}

func matchResourcePattern(pattern, resource string) bool {
	if matchPattern(pattern, resource) {
		return true
	}
	if strings.ContainsAny(pattern, `\^$*+?()[]{}|`) {
		return false
	}
	patternMeta := common.LookupResource(pattern)
	if patternMeta == nil {
		return false
	}
	resourceMeta := common.LookupResource(resource)
	return resourceMeta != nil && patternMeta == resourceMeta
}

// WarnUnrecognizedDenyResources logs a warning when a negated literal resource
// entry does not resolve to any known built-in resource, CRD, or regex.
func WarnUnrecognizedDenyResources(roleName string, resources []string) {
	for _, r := range resources {
		if !strings.HasPrefix(r, "!") {
			continue
		}
		sub := strings.TrimSpace(r[1:])
		if sub == "" {
			klog.Warningf("RBAC role %q has empty deny resource entry %q", roleName, r)
			continue
		}
		if strings.ContainsAny(sub, `\^$*+?()[]{}|`) || strings.Contains(sub, ".") || strings.EqualFold(sub, "prometheus") {
			continue
		}
		if common.LookupResource(sub) == nil {
			klog.Warningf("RBAC role %q has unrecognized deny resource %q; verify spelling or group-qualified CRD name", roleName, r)
		}
	}
}

func match(list []string, val string) bool {
	for _, pattern := range list {
		if len(pattern) > 1 && strings.HasPrefix(pattern, "!") && matchPattern(pattern[1:], val) {
			return false
		}
	}
	for _, pattern := range list {
		if strings.HasPrefix(pattern, "!") {
			continue
		}
		if matchPattern(pattern, val) {
			return true
		}
	}
	return false
}

func matchPattern(pattern, val string) bool {
	if pattern == "*" || pattern == val {
		return true
	}
	// Plain values are literals; dots are common in Kubernetes API group names.
	if !strings.ContainsAny(pattern, `\^$*+?()[]{}|`) {
		return false
	}
	re := compilePattern(pattern)
	if re == nil {
		return false
	}
	return re.MatchString(val)
}

func contains(list []string, val string) bool {
	return slices.Contains(list, val)
}

func NoAccess(user, verb, resource, ns, cluster string) string {
	if ns == "" {
		return fmt.Sprintf("user %s does not have permission to %s %s on cluster %s",
			user, verb, resource, cluster)
	}
	if ns == common.AllNamespaces {
		ns = "All"
	}
	return fmt.Sprintf("user %s does not have permission to %s %s in namespace %s on cluster %s",
		user, verb, resource, ns, cluster)
}

func UserHasRole(user model.User, roleName string) bool {
	roles := GetUserRoles(user)
	for _, role := range roles {
		if role.Name == roleName {
			return true
		}
	}
	return false
}
