package common

import (
	"fmt"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"sync"
)

var (
	allowedImageRegistries   []string
	allowedImageRegistriesMu sync.RWMutex
)

func GetAllowedImageRegistries() []string {
	allowedImageRegistriesMu.RLock()
	defer allowedImageRegistriesMu.RUnlock()

	if len(allowedImageRegistries) == 0 {
		return nil
	}
	res := make([]string, len(allowedImageRegistries))
	copy(res, allowedImageRegistries)
	return res
}

func SetAllowedImageRegistries(registries []string) {
	allowedImageRegistriesMu.Lock()
	defer allowedImageRegistriesMu.Unlock()

	if len(registries) == 0 {
		allowedImageRegistries = nil
		return
	}
	copied := make([]string, len(registries))
	copy(copied, registries)
	allowedImageRegistries = copied
}

// NormalizeAllowedImageRegistries validates, normalizes, and deduplicates
// allowlist entries (host, host:port, *.domain, or *.domain:port).
func NormalizeAllowedImageRegistries(entries []string) ([]string, error) {
	if len(entries) == 0 {
		return []string{}, nil
	}
	result := make([]string, 0, len(entries))
	seen := make(map[string]struct{}, len(entries))
	for _, raw := range entries {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		normalized, err := NormalizeAllowedImageRegistry(trimmed)
		if err != nil {
			return nil, err
		}
		if _, exists := seen[normalized]; exists {
			continue
		}
		seen[normalized] = struct{}{}
		result = append(result, normalized)
	}
	return result, nil
}

func NormalizeAllowedImageRegistry(entry string) (string, error) {
	trimmed := strings.ToLower(strings.TrimSpace(entry))
	if trimmed == "" {
		return "", fmt.Errorf("registry entry cannot be empty")
	}
	if strings.ContainsAny(trimmed, " \t\r\n/?#@\\") {
		return "", fmt.Errorf("invalid image registry %q: must be a host, host:port, or *.domain pattern without scheme or path", entry)
	}

	wildcard := false
	candidate := trimmed
	if strings.HasPrefix(candidate, "*.") {
		wildcard = true
		candidate = strings.TrimPrefix(candidate, "*.")
	}
	if strings.Contains(candidate, "*") {
		return "", fmt.Errorf("invalid image registry %q: wildcard is only supported as a leading '*.' prefix", entry)
	}

	host, port, err := splitRegistryHostPort(candidate)
	if err != nil {
		return "", fmt.Errorf("invalid image registry %q: %w", entry, err)
	}

	if wildcard {
		if _, err := netip.ParseAddr(host); err == nil {
			return "", fmt.Errorf("invalid image registry %q: wildcard cannot be used with IP addresses", entry)
		}
		if !isValidRegistryHostname(host) {
			return "", fmt.Errorf("invalid image registry %q: invalid domain", entry)
		}
		if port != "" {
			return "*." + host + ":" + port, nil
		}
		return "*." + host, nil
	}

	if addr, err := netip.ParseAddr(host); err == nil {
		canonicalHost := addr.Unmap().String()
		if port != "" {
			return net.JoinHostPort(canonicalHost, port), nil
		}
		if addr.Unmap().Is6() {
			return "[" + canonicalHost + "]", nil
		}
		return canonicalHost, nil
	}

	if !isValidRegistryHostname(host) {
		return "", fmt.Errorf("invalid image registry %q: invalid hostname", entry)
	}
	if port != "" {
		return host + ":" + port, nil
	}
	return host, nil
}

func IsAllowedImageRegistry(registry string, allowlist []string) bool {
	if len(allowlist) == 0 {
		return false
	}
	reqHost, reqPort, err := splitRegistryHostPort(strings.ToLower(strings.TrimSpace(registry)))
	if err != nil {
		return false
	}
	if addr, err := netip.ParseAddr(reqHost); err == nil {
		reqHost = addr.Unmap().String()
	}

	for _, rawEntry := range allowlist {
		entry := strings.ToLower(strings.TrimSpace(rawEntry))
		if entry == "" {
			continue
		}
		wildcard := false
		if strings.HasPrefix(entry, "*.") {
			wildcard = true
			entry = strings.TrimPrefix(entry, "*.")
		}
		entryHost, entryPort, err := splitRegistryHostPort(entry)
		if err != nil {
			continue
		}
		if addr, err := netip.ParseAddr(entryHost); err == nil {
			entryHost = addr.Unmap().String()
		}

		if entryPort != "" {
			effectiveReqPort := reqPort
			if effectiveReqPort == "" {
				effectiveReqPort = "443"
			}
			if effectiveReqPort != entryPort {
				continue
			}
		}

		if wildcard {
			if strings.HasSuffix(reqHost, "."+entryHost) && len(reqHost) > len(entryHost)+1 {
				return true
			}
			continue
		}
		if reqHost == entryHost {
			return true
		}
	}
	return false
}

func splitRegistryHostPort(raw string) (string, string, error) {
	if raw == "" {
		return "", "", fmt.Errorf("empty host")
	}
	if strings.HasPrefix(raw, "[") {
		if strings.HasSuffix(raw, "]") {
			host := strings.TrimSuffix(strings.TrimPrefix(raw, "["), "]")
			if _, err := netip.ParseAddr(host); err != nil {
				return "", "", fmt.Errorf("invalid IPv6 address")
			}
			return host, "", nil
		}
		host, port, err := net.SplitHostPort(raw)
		if err != nil {
			return "", "", fmt.Errorf("invalid host:port")
		}
		if err := validatePort(port); err != nil {
			return "", "", err
		}
		return host, port, nil
	}

	if strings.Count(raw, ":") == 1 {
		host, port, err := net.SplitHostPort(raw)
		if err != nil {
			return "", "", fmt.Errorf("invalid host:port")
		}
		if err := validatePort(port); err != nil {
			return "", "", err
		}
		return host, port, nil
	}

	return raw, "", nil
}

func validatePort(port string) error {
	p, err := strconv.Atoi(port)
	if err != nil || p < 1 || p > 65535 {
		return fmt.Errorf("invalid port %q", port)
	}
	return nil
}

func isValidRegistryHostname(host string) bool {
	if host == "" || len(host) > 253 {
		return false
	}
	if strings.HasPrefix(host, ".") || strings.HasSuffix(host, ".") || strings.Contains(host, "..") {
		return false
	}
	for _, label := range strings.Split(host, ".") {
		if len(label) == 0 || len(label) > 63 {
			return false
		}
		if label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for i := 0; i < len(label); i++ {
			c := label[i]
			if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '-' {
				return false
			}
		}
	}
	return true
}
