package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRequireAuthClearsCookieOnUnauthorized(t *testing.T) {
	gin.SetMode(gin.TestMode)

	h := &AuthHandler{manager: &OAuthManager{jwtSecret: "test-secret"}}
	router := gin.New()
	router.Use(h.RequireAuth())
	router.GET("/protected", func(c *gin.Context) {
		c.Status(http.StatusOK)
	})

	// A real server, not httptest.NewRecorder: the recorder keeps accepting header
	// writes after WriteHeader, so it cannot observe a Set-Cookie that net/http dropped.
	server := httptest.NewServer(router)
	defer server.Close()

	req, err := http.NewRequest(http.MethodGet, server.URL+"/protected", nil)
	if err != nil {
		t.Fatalf("NewRequest() error = %v", err)
	}
	req.AddCookie(&http.Cookie{Name: "auth_token", Value: "not-a-jwt"})

	resp, err := server.Client().Do(req)
	if err != nil {
		t.Fatalf("request error = %v", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusUnauthorized)
	}

	var clearing *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == "auth_token" {
			clearing = c
		}
	}
	if clearing == nil {
		t.Fatalf("401 response carries no auth_token cookie, so a rejected token stays in the browser; Set-Cookie = %q", resp.Header.Values("Set-Cookie"))
	}
	if clearing.Value != "" {
		t.Fatalf("auth_token cookie value = %q, want empty", clearing.Value)
	}
	if clearing.MaxAge >= 0 {
		t.Fatalf("auth_token cookie MaxAge = %d, want a negative (expire now) value", clearing.MaxAge)
	}
}
