package wsutil

import (
	"context"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/zxh326/kite/pkg/common"
	"k8s.io/klog/v2"
)

const (
	protocolPingInterval = 30 * time.Second
	protocolPongTimeout  = 10 * time.Minute
	protocolWriteTimeout = 5 * time.Second
)

type Message struct {
	Type string `json:"type"`
	Data string `json:"data"`
}

type Conn struct {
	*websocket.Conn
	writeMu   sync.Mutex
	closeOnce sync.Once
	closeErr  error
}

type Session struct {
	Context context.Context
	Conn    *Conn
}

var upgrader = websocket.Upgrader{
	CheckOrigin: checkOrigin,
}

func checkOrigin(r *http.Request) bool {
	rawOrigin := strings.TrimSpace(r.Header.Get("Origin"))
	if rawOrigin == "" {
		// Non-browser clients do not send an Origin header.
		return true
	}

	origin, ok := parseCanonicalOrigin(rawOrigin)
	if !ok {
		return false
	}

	for _, allowed := range common.CORSAllowedOrigins {
		if allowedOrigin, ok := parseCanonicalOrigin(allowed); ok && origin == allowedOrigin {
			return true
		}
	}

	trustedProxy := isTrustedProxyAddr(r.RemoteAddr)
	scheme := requestScheme(r, trustedProxy)

	if configuredHost := strings.TrimSpace(common.Host); configuredHost != "" {
		configuredOrigin := configuredHost
		if !strings.Contains(configuredOrigin, "://") {
			configuredOrigin = scheme + "://" + configuredOrigin
		}
		if expected, ok := parseCanonicalOrigin(configuredOrigin); ok && origin == expected {
			return true
		}
	}

	host := r.Host
	if trustedProxy {
		if forwardedHost := firstHeaderValue(r.Header.Get("X-Forwarded-Host")); forwardedHost != "" {
			host = forwardedHost
		}
	}

	expected, ok := canonicalOrigin(scheme, host)
	return ok && origin == expected
}

func parseCanonicalOrigin(raw string) (string, bool) {
	trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
	if trimmed == "" {
		return "", false
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	return canonicalOrigin(u.Scheme, u.Host)
}

func canonicalOrigin(scheme, host string) (string, bool) {
	scheme = strings.ToLower(strings.TrimSpace(scheme))
	if scheme != "http" && scheme != "https" {
		return "", false
	}
	host = strings.ToLower(strings.TrimSpace(host))
	if host == "" {
		return "", false
	}

	hostname := host
	port := ""
	if h, p, err := net.SplitHostPort(host); err == nil {
		hostname = h
		port = p
	} else if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
		hostname = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	}

	if hostname == "" {
		return "", false
	}
	if (scheme == "http" && port == "80") || (scheme == "https" && port == "443") {
		port = ""
	}
	if port != "" {
		return scheme + "://" + net.JoinHostPort(hostname, port), true
	}
	if strings.Contains(hostname, ":") {
		return scheme + "://[" + hostname + "]", true
	}
	return scheme + "://" + hostname, true
}

func requestScheme(r *http.Request, trustedProxy bool) string {
	if trustedProxy {
		proto := strings.ToLower(firstHeaderValue(r.Header.Get("X-Forwarded-Proto")))
		if proto == "http" || proto == "https" {
			return proto
		}
	}
	if r.TLS != nil {
		return "https"
	}
	return "http"
}

func firstHeaderValue(val string) string {
	if idx := strings.Index(val, ","); idx >= 0 {
		val = val[:idx]
	}
	return strings.TrimSpace(val)
}

func isTrustedProxyAddr(remoteAddr string) bool {
	if len(common.TrustedProxies) == 0 {
		return false
	}
	host := strings.TrimSpace(remoteAddr)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	addr = addr.Unmap()

	for _, entry := range common.TrustedProxies {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if prefix, err := netip.ParsePrefix(entry); err == nil {
			if prefix.Contains(addr) {
				return true
			}
			continue
		}
		if trustedIP, err := netip.ParseAddr(entry); err == nil {
			if trustedIP.Unmap() == addr {
				return true
			}
		}
	}
	return false
}

func Serve(w http.ResponseWriter, r *http.Request, handle func(*Session)) {
	rawConn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		klog.Errorf("WebSocket upgrade error: %v", err)
		return
	}

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	conn := &Conn{Conn: rawConn}
	defer func() {
		if err := conn.Close(); err != nil {
			klog.Errorf("WebSocket close error %s: %v", conn.RemoteAddr(), err)
		}
	}()
	conn.startProtocolHeartbeat(ctx)

	handle(&Session{
		Context: ctx,
		Conn:    conn,
	})
}

func (c *Conn) WriteJSON(v any) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	return c.Conn.WriteJSON(v)
}

func (c *Conn) WriteControl(messageType int, data []byte, deadline time.Time) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	return c.Conn.WriteControl(messageType, data, deadline)
}

func (c *Conn) Close() error {
	c.closeOnce.Do(func() {
		c.closeErr = c.Conn.Close()
	})
	return c.closeErr
}

func (c *Conn) startProtocolHeartbeat(ctx context.Context) {
	_ = c.SetReadDeadline(time.Now().Add(protocolPongTimeout))
	c.SetPongHandler(func(string) error {
		return c.SetReadDeadline(time.Now().Add(protocolPongTimeout))
	})

	ticker := time.NewTicker(protocolPingInterval)
	go func() {
		defer ticker.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := c.WriteControl(websocket.PingMessage, nil, time.Now().Add(protocolWriteTimeout)); err != nil {
					klog.V(1).Infof("WebSocket protocol ping failed: %v", err)
					_ = c.Close()
					return
				}
			}
		}
	}()
}

func SendMessage(conn *Conn, msgType, data string) error {
	return conn.WriteJSON(Message{Type: msgType, Data: data})
}

func SendError(conn *Conn, message string) error {
	return SendMessage(conn, "error", message)
}

func SendErrorMessage(conn *Conn, message string) {
	if err := SendError(conn, message); err != nil {
		klog.Errorf("Failed to send error message: %v", err)
	}
}

func (s *Session) SendMessage(msgType, data string) error {
	return SendMessage(s.Conn, msgType, data)
}

func (s *Session) SendErrorMessage(message string) {
	SendErrorMessage(s.Conn, message)
}
