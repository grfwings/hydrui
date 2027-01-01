package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/hydrui/hydrui/internal/pack"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func writeFakeExecutable(t *testing.T, dir, name, script string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	require.NoError(t, os.WriteFile(path, []byte("#!/bin/sh\n"+script+"\n"), 0o755))
	return path
}

func externalActionMap(id, exe, outDir string) map[string]any {
	args := []string{"{url}"}
	if outDir != "" {
		args = append(args, "--out", outDir)
	}
	action := map[string]any{
		"id":           id,
		"name":         "Download album",
		"description":  "Download an album into Hydrus.",
		"url_hint":     "https://example.test/a/<id>",
		"url_patterns": []string{`^https://example\.test/a/[A-Za-z0-9_-]+$`},
		"executable":   exe,
		"args":         args,
	}
	if outDir != "" {
		action["output_dir"] = outDir
	}
	return action
}

func externalActionsMap(actions ...map[string]any) map[string]any {
	list := make([]any, len(actions))
	for i, action := range actions {
		list[i] = action
	}
	return map[string]any{
		"max_concurrent": 2,
		"actions":        list,
	}
}

func parseExternalActionsMap(t *testing.T, value any) (*ExternalActionsConfig, error) {
	t.Helper()
	data, err := json.Marshal(value)
	require.NoError(t, err)
	return ParseExternalActionsConfig(bytes.NewReader(data))
}

func mustParseExternalActionsMap(t *testing.T, value any) *ExternalActionsConfig {
	t.Helper()
	config, err := parseExternalActionsMap(t, value)
	require.NoError(t, err)
	return config
}

func newExternalActionsTestHandler(t *testing.T, config *ExternalActionsConfig, secret string) http.Handler {
	t.Helper()
	manager := newExternalActionManager(config)
	handler := &externalActionsHandler{manager: manager}
	mux := http.NewServeMux()
	sessionConfig := Config{Secret: secret}
	mux.Handle("/external-actions", requireSession(sessionConfig, http.HandlerFunc(handler.list)))
	mux.Handle("/external-actions/run", requireSession(sessionConfig, http.HandlerFunc(handler.run)))
	return mux
}

func authenticatedRequest(t *testing.T, method, target string, body io.Reader, secret string) *http.Request {
	t.Helper()
	var request *http.Request
	if body == nil {
		request = httptest.NewRequest(method, target, nil)
	} else {
		request = httptest.NewRequest(method, target, body)
	}
	token, err := generateToken("admin", []byte(secret))
	require.NoError(t, err)
	request.AddCookie(&http.Cookie{Name: "hydrui-session", Value: token})
	return request
}

func runActionRequest(t *testing.T, handler http.Handler, secret, actionID, rawURL string) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(map[string]string{
		"action_id": actionID,
		"url":       rawURL,
	})
	require.NoError(t, err)
	request := authenticatedRequest(t, http.MethodPost, "/external-actions/run", bytes.NewReader(body), secret)
	request.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, request)
	return rec
}

func waitForCondition(t *testing.T, timeout time.Duration, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if condition() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("condition not met within %s", timeout)
}

func directoryEntryCount(dir string) int {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return -1
	}
	return len(entries)
}

func TestExternalActionsConfigValidAndDefaults(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	exe := writeFakeExecutable(t, dir, "tool", "exit 0")
	outDir := filepath.Join(dir, "out")
	action := externalActionMap("album-download", exe, outDir)
	action["timeout_seconds"] = 3600

	config := mustParseExternalActionsMap(t, map[string]any{
		"actions": []any{action},
	})

	assert.Equal(t, 2, config.MaxConcurrent)
	require.Len(t, config.Actions, 1)
	loaded := config.Actions[0]
	assert.Equal(t, "album-download", loaded.ID)
	assert.Equal(t, 3600, loaded.TimeoutSeconds)
	assert.Equal(t, time.Hour, loaded.timeout)
	require.Len(t, loaded.patterns, 1)
	assert.True(t, loaded.patterns[0].MatchString("https://example.test/a/id_1"))
	info, err := os.Stat(outDir)
	require.NoError(t, err)
	assert.True(t, info.IsDir())
}

func TestExternalActionsConfigBoundsAccepted(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	exe := writeFakeExecutable(t, dir, "tool", "exit 0")
	for _, tc := range []struct {
		name          string
		maxConcurrent int
		timeout       int
	}{
		{name: "minimum", maxConcurrent: 1, timeout: 1},
		{name: "maximum", maxConcurrent: 32, timeout: 86400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			action := externalActionMap("album-download", exe, "")
			delete(action, "output_dir")
			action["timeout_seconds"] = tc.timeout
			config := mustParseExternalActionsMap(t, map[string]any{
				"max_concurrent": tc.maxConcurrent,
				"actions":        []any{action},
			})
			assert.Equal(t, tc.maxConcurrent, config.MaxConcurrent)
			assert.Equal(t, tc.timeout, config.Actions[0].TimeoutSeconds)
		})
	}
}

func TestExternalActionsConfigRejectsInvalid(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	exe := writeFakeExecutable(t, dir, "tool", "exit 0")
	nonExecutable := filepath.Join(dir, "not-executable")
	require.NoError(t, os.WriteFile(nonExecutable, []byte("plain"), 0o644))
	outputFile := filepath.Join(dir, "output-file")
	require.NoError(t, os.WriteFile(outputFile, []byte("x"), 0o644))

	base := func() map[string]any {
		action := externalActionMap("album-download", exe, "")
		delete(action, "output_dir")
		return map[string]any{"actions": []any{action}}
	}
	actionOf := func(cfg map[string]any) map[string]any {
		return cfg["actions"].([]any)[0].(map[string]any)
	}

	tests := []struct {
		name   string
		mutate func(map[string]any)
	}{
		{name: "unknown top level field", mutate: func(cfg map[string]any) { cfg["extra"] = true }},
		{name: "unknown action field", mutate: func(cfg map[string]any) { actionOf(cfg)["extra"] = true }},
		{name: "no actions", mutate: func(cfg map[string]any) { cfg["actions"] = []any{} }},
		{name: "duplicate ids", mutate: func(cfg map[string]any) {
			action := actionOf(cfg)
			copyAction := map[string]any{}
			for key, value := range action {
				copyAction[key] = value
			}
			cfg["actions"] = []any{action, copyAction}
		}},
		{name: "bad id", mutate: func(cfg map[string]any) { actionOf(cfg)["id"] = "bad id" }},
		{name: "empty id", mutate: func(cfg map[string]any) { actionOf(cfg)["id"] = "" }},
		{name: "empty name", mutate: func(cfg map[string]any) { actionOf(cfg)["name"] = "  " }},
		{name: "no patterns", mutate: func(cfg map[string]any) { actionOf(cfg)["url_patterns"] = []string{} }},
		{name: "empty pattern", mutate: func(cfg map[string]any) { actionOf(cfg)["url_patterns"] = []string{""} }},
		{name: "bad regex", mutate: func(cfg map[string]any) { actionOf(cfg)["url_patterns"] = []string{"("} }},
		{name: "relative executable", mutate: func(cfg map[string]any) { actionOf(cfg)["executable"] = "tool" }},
		{name: "missing executable", mutate: func(cfg map[string]any) {
			actionOf(cfg)["executable"] = filepath.Join(dir, "missing")
		}},
		{name: "directory executable", mutate: func(cfg map[string]any) { actionOf(cfg)["executable"] = dir }},
		{name: "non-executable file", mutate: func(cfg map[string]any) {
			actionOf(cfg)["executable"] = nonExecutable
		}},
		{name: "empty args", mutate: func(cfg map[string]any) { actionOf(cfg)["args"] = []string{} }},
		{name: "empty arg", mutate: func(cfg map[string]any) { actionOf(cfg)["args"] = []string{"{url}", ""} }},
		{name: "missing url placeholder", mutate: func(cfg map[string]any) {
			actionOf(cfg)["args"] = []string{"--out", dir}
		}},
		{name: "unknown placeholder", mutate: func(cfg map[string]any) {
			actionOf(cfg)["args"] = []string{"{file}", "{url}"}
		}},
		{name: "relative output dir", mutate: func(cfg map[string]any) { actionOf(cfg)["output_dir"] = "relative/out" }},
		{name: "output dir is file", mutate: func(cfg map[string]any) { actionOf(cfg)["output_dir"] = outputFile }},
		{name: "timeout too low", mutate: func(cfg map[string]any) { actionOf(cfg)["timeout_seconds"] = -1 }},
		{name: "timeout too high", mutate: func(cfg map[string]any) { actionOf(cfg)["timeout_seconds"] = 86401 }},
		{name: "max concurrent too low", mutate: func(cfg map[string]any) { cfg["max_concurrent"] = -1 }},
		{name: "max concurrent too high", mutate: func(cfg map[string]any) { cfg["max_concurrent"] = 33 }},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			config := base()
			tc.mutate(config)
			_, err := parseExternalActionsMap(t, config)
			assert.Error(t, err)
		})
	}

	_, err := ParseExternalActionsConfig(strings.NewReader(`{"actions":[]} {}`))
	assert.Error(t, err)
	_, err = ParseExternalActionsConfig(strings.NewReader(`not json`))
	assert.Error(t, err)
}

func TestExternalActionsListMetadataAndAuth(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	exe := writeFakeExecutable(t, dir, "secret-tool-path", "exit 0")
	config := mustParseExternalActionsMap(t, externalActionsMap(
		externalActionMap("album-download", exe, ""),
	))
	// Remove output_dir from the maps isn't needed for listing; recreate without it.
	action := externalActionMap("album-download", exe, "")
	delete(action, "output_dir")
	config = mustParseExternalActionsMap(t, externalActionsMap(action))
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)

	unauthReq := httptest.NewRequest(http.MethodGet, "/external-actions", nil)
	unauthRec := httptest.NewRecorder()
	handler.ServeHTTP(unauthRec, unauthReq)
	assert.Equal(t, http.StatusUnauthorized, unauthRec.Code)

	badCookieReq := httptest.NewRequest(http.MethodGet, "/external-actions", nil)
	badCookieReq.AddCookie(&http.Cookie{Name: "hydrui-session", Value: "bad"})
	badCookieRec := httptest.NewRecorder()
	handler.ServeHTTP(badCookieRec, badCookieReq)
	assert.Equal(t, http.StatusUnauthorized, badCookieRec.Code)

	request := authenticatedRequest(t, http.MethodGet, "/external-actions", nil, secret)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, request)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, "application/json", rec.Header().Get("Content-Type"))

	var payload []map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &payload))
	require.Len(t, payload, 1)
	assert.Equal(t, "album-download", payload[0]["id"])
	assert.Equal(t, "Download album", payload[0]["name"])
	assert.Equal(t, "Download an album into Hydrus.", payload[0]["description"])
	assert.Equal(t, "https://example.test/a/<id>", payload[0]["url_hint"])
	assert.Len(t, payload[0], 4)
	assert.NotContains(t, rec.Body.String(), exe)
	assert.NotContains(t, rec.Body.String(), "url_patterns")
	assert.NotContains(t, rec.Body.String(), "executable")

	postUnauthReq := httptest.NewRequest(http.MethodPost, "/external-actions/run", strings.NewReader(`{}`))
	postUnauthRec := httptest.NewRecorder()
	handler.ServeHTTP(postUnauthRec, postUnauthReq)
	assert.Equal(t, http.StatusUnauthorized, postUnauthRec.Code)
}

func TestExternalActionsURLValidation(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	markers := filepath.Join(dir, "markers")
	require.NoError(t, os.Mkdir(markers, 0o755))
	exe := writeFakeExecutable(t, dir, "tool", `
marker="$1"
: > "$marker"
`)
	action := externalActionMap("album-download", exe, "")
	delete(action, "output_dir")
	action["args"] = []string{filepath.Join(markers, "ran"), "{url}"}
	config := mustParseExternalActionsMap(t, externalActionsMap(action))
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)
	marker := filepath.Join(markers, "ran")

	deniedURLs := []string{
		"",
		"https://other.test/a/id",
		"https://example.test/b/id",
		"https://example.test/a/id with space",
		"https://example.test/a/id\nnext",
		"https://example.test/a/id\x01next",
		"http://example.test/a/id",
		"https:///a/id",
		"https://example.test/a/" + strings.Repeat("a", maxExternalActionURLBytes),
	}
	for _, rawURL := range deniedURLs {
		rec := runActionRequest(t, handler, secret, "album-download", rawURL)
		assert.Equal(t, http.StatusBadRequest, rec.Code, "url %q", rawURL)
	}

	rec := runActionRequest(t, handler, secret, "missing-action", "https://example.test/a/id")
	assert.Equal(t, http.StatusNotFound, rec.Code)
	rec = runActionRequest(t, handler, secret, "", "https://example.test/a/id")
	assert.Equal(t, http.StatusBadRequest, rec.Code)

	body := bytes.NewReader([]byte(`{"action_id":"album-download","url":"https://example.test/a/id","extra":true}`))
	badFieldReq := authenticatedRequest(t, http.MethodPost, "/external-actions/run", body, secret)
	badFieldReq.Header.Set("Content-Type", "application/json")
	badFieldRec := httptest.NewRecorder()
	handler.ServeHTTP(badFieldRec, badFieldReq)
	assert.Equal(t, http.StatusBadRequest, badFieldRec.Code)

	wrongTypeReq := authenticatedRequest(t, http.MethodPost, "/external-actions/run", strings.NewReader(`{"action_id":"album-download","url":"https://example.test/a/id"}`), secret)
	wrongTypeReq.Header.Set("Content-Type", "text/plain")
	wrongTypeRec := httptest.NewRecorder()
	handler.ServeHTTP(wrongTypeRec, wrongTypeReq)
	assert.Equal(t, http.StatusUnsupportedMediaType, wrongTypeRec.Code)

	oversizedBody := fmt.Sprintf(`{"action_id":"album-download","url":"https://example.test/a/%s"}`, strings.Repeat("a", maxExternalActionBodyBytes))
	oversizedReq := authenticatedRequest(t, http.MethodPost, "/external-actions/run", strings.NewReader(oversizedBody), secret)
	oversizedReq.Header.Set("Content-Type", "application/json")
	oversizedRec := httptest.NewRecorder()
	handler.ServeHTTP(oversizedRec, oversizedReq)
	assert.Equal(t, http.StatusRequestEntityTooLarge, oversizedRec.Code)

	malformedReq := authenticatedRequest(t, http.MethodPost, "/external-actions/run", strings.NewReader(`{`), secret)
	malformedReq.Header.Set("Content-Type", "application/json")
	malformedRec := httptest.NewRecorder()
	handler.ServeHTTP(malformedRec, malformedReq)
	assert.Equal(t, http.StatusBadRequest, malformedRec.Code)

	_, err := os.Stat(marker)
	assert.True(t, os.IsNotExist(err), "denied requests must not start the executable")

	validRec := runActionRequest(t, handler, secret, "album-download", "https://example.test/a/abc_123-X")
	require.Equal(t, http.StatusAccepted, validRec.Code)
	assert.JSONEq(t, `{"status":"started"}`, validRec.Body.String())
	waitForCondition(t, 2*time.Second, func() bool {
		_, err := os.Stat(marker)
		return err == nil
	})
}

func TestExternalActionsArgvAndMinimalEnv(t *testing.T) {
	dir := t.TempDir()
	outDir := filepath.Join(dir, "out")
	require.NoError(t, os.Mkdir(outDir, 0o755))
	t.Setenv("HYDRUI_SECRET", "top-secret-should-not-leak")
	t.Setenv("UNRELATED_SECRET", "other-secret-should-not-leak")

	exe := writeFakeExecutable(t, dir, "tool", `
dir="$1"; shift
printf '%s\n' "$@" > "$dir/argv.txt"
printf '%s\n' "$PATH" > "$dir/path.txt"
env > "$dir/env.txt"
`)
	action := map[string]any{
		"id":           "album-download",
		"name":         "Download album",
		"description":  "Download an album.",
		"url_hint":     "https://example.test/a/<id>",
		"url_patterns": []string{`^https://example\.test/a/[A-Za-z0-9_;$-]+$`},
		"executable":   exe,
		"args":         []string{outDir, "{url}", "--pair", "{url}:tail"},
	}
	config := mustParseExternalActionsMap(t, externalActionsMap(action))
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)

	rawURL := "https://example.test/a/x;y$z"
	rec := runActionRequest(t, handler, secret, "album-download", rawURL)
	require.Equal(t, http.StatusAccepted, rec.Code)

	waitForCondition(t, 2*time.Second, func() bool {
		_, err := os.Stat(filepath.Join(outDir, "env.txt"))
		return err == nil
	})

	argvData, err := os.ReadFile(filepath.Join(outDir, "argv.txt"))
	require.NoError(t, err)
	argv := strings.Split(strings.TrimSuffix(string(argvData), "\n"), "\n")
	assert.Equal(t, []string{rawURL, "--pair", rawURL + ":tail"}, argv)

	pathData, err := os.ReadFile(filepath.Join(outDir, "path.txt"))
	require.NoError(t, err)
	assert.Equal(t, "/usr/local/bin:/usr/bin:/bin", strings.TrimSpace(string(pathData)))

	envData, err := os.ReadFile(filepath.Join(outDir, "env.txt"))
	require.NoError(t, err)
	envText := string(envData)
	assert.NotContains(t, envText, "HYDRUI_SECRET")
	assert.NotContains(t, envText, "top-secret-should-not-leak")
	assert.NotContains(t, envText, "UNRELATED_SECRET")
	assert.NotContains(t, envText, "other-secret-should-not-leak")
}

func TestExternalActionsDuplicateAndConcurrencyCleanup(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	markers := filepath.Join(dir, "markers")
	require.NoError(t, os.Mkdir(markers, 0o755))
	exe := writeFakeExecutable(t, dir, "tool", `
dir="$1"
name=$(printf '%s' "$2" | tr -c 'A-Za-z0-9_-' '_')
marker="$dir/$name"
: > "$marker"
sleep 0.4
rm -f "$marker"
`)
	action := externalActionMap("album-download", exe, "")
	delete(action, "output_dir")
	action["args"] = []string{markers, "{url}"}
	config := mustParseExternalActionsMap(t, map[string]any{
		"max_concurrent": 1,
		"actions":        []any{action},
	})
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)
	urlA := "https://example.test/a/one"
	urlB := "https://example.test/a/two"

	rec := runActionRequest(t, handler, secret, "album-download", urlA)
	require.Equal(t, http.StatusAccepted, rec.Code)
	waitForCondition(t, 2*time.Second, func() bool {
		return directoryEntryCount(markers) == 1
	})

	duplicateRec := runActionRequest(t, handler, secret, "album-download", urlA)
	assert.Equal(t, http.StatusConflict, duplicateRec.Code)
	assert.Contains(t, duplicateRec.Body.String(), "already running")

	busyRec := runActionRequest(t, handler, secret, "album-download", urlB)
	require.Equal(t, http.StatusTooManyRequests, busyRec.Code)
	assert.NotEmpty(t, busyRec.Header().Get("Retry-After"))
	assert.Contains(t, busyRec.Header().Get("Content-Type"), "application/json")
	assert.Contains(t, busyRec.Body.String(), "error")

	waitForCondition(t, 3*time.Second, func() bool {
		return directoryEntryCount(markers) == 0
	})

	var retryRec *httptest.ResponseRecorder
	waitForCondition(t, 2*time.Second, func() bool {
		retryRec = runActionRequest(t, handler, secret, "album-download", urlB)
		return retryRec.Code == http.StatusAccepted
	})
	assert.Equal(t, http.StatusAccepted, retryRec.Code)
	waitForCondition(t, 2*time.Second, func() bool {
		return directoryEntryCount(markers) == 0
	})
}

func TestExternalActionsConcurrencyLimitAllowsConfiguredSlots(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	markers := filepath.Join(dir, "markers")
	require.NoError(t, os.Mkdir(markers, 0o755))
	exe := writeFakeExecutable(t, dir, "tool", `
dir="$1"
name=$(printf '%s' "$2" | tr -c 'A-Za-z0-9_-' '_')
: > "$dir/$name"
sleep 0.3
rm -f "$dir/$name"
`)
	action := externalActionMap("album-download", exe, "")
	delete(action, "output_dir")
	action["args"] = []string{markers, "{url}"}
	config := mustParseExternalActionsMap(t, map[string]any{
		"max_concurrent": 2,
		"actions":        []any{action},
	})
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)

	require.Equal(t, http.StatusAccepted, runActionRequest(t, handler, secret, "album-download", "https://example.test/a/one").Code)
	require.Equal(t, http.StatusAccepted, runActionRequest(t, handler, secret, "album-download", "https://example.test/a/two").Code)
	require.Equal(t, http.StatusTooManyRequests, runActionRequest(t, handler, secret, "album-download", "https://example.test/a/three").Code)
	waitForCondition(t, 3*time.Second, func() bool {
		return directoryEntryCount(markers) == 0
	})
}

func TestExternalActionsTimeoutKillsProcessAndReleasesSlot(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	pidDir := filepath.Join(dir, "pid")
	require.NoError(t, os.Mkdir(pidDir, 0o755))
	slowExe := writeFakeExecutable(t, dir, "slow-tool", `
echo "$$" > "$1/pid"
sleep 30
`)
	fastMarker := filepath.Join(dir, "fast-ran")
	fastExe := writeFakeExecutable(t, dir, "fast-tool", `
: > "$1"
`)
	slowAction := externalActionMap("slow-action", slowExe, "")
	delete(slowAction, "output_dir")
	slowAction["args"] = []string{pidDir, "{url}"}
	slowAction["timeout_seconds"] = 1
	fastAction := map[string]any{
		"id":           "fast-action",
		"name":         "Fast action",
		"description":  "Fast.",
		"url_hint":     "https://example.test/a/<id>",
		"url_patterns": []string{`^https://example\.test/a/[A-Za-z0-9_-]+$`},
		"executable":   fastExe,
		"args":         []string{fastMarker, "{url}"},
	}
	config := mustParseExternalActionsMap(t, map[string]any{
		"max_concurrent": 1,
		"actions":        []any{slowAction, fastAction},
	})
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)

	rec := runActionRequest(t, handler, secret, "slow-action", "https://example.test/a/one")
	require.Equal(t, http.StatusAccepted, rec.Code)
	pidFile := filepath.Join(pidDir, "pid")
	var pid int
	waitForCondition(t, 2*time.Second, func() bool {
		data, err := os.ReadFile(pidFile)
		if err != nil {
			return false
		}
		parsed, err := strconv.Atoi(strings.TrimSpace(string(data)))
		if err != nil || parsed <= 0 {
			return false
		}
		pid = parsed
		return true
	})

	waitForCondition(t, 5*time.Second, func() bool {
		return syscall.Kill(pid, 0) != nil
	})

	var fastRec *httptest.ResponseRecorder
	waitForCondition(t, 2*time.Second, func() bool {
		fastRec = runActionRequest(t, handler, secret, "fast-action", "https://example.test/a/two")
		return fastRec.Code == http.StatusAccepted
	})
	assert.Equal(t, http.StatusAccepted, fastRec.Code)
	waitForCondition(t, 2*time.Second, func() bool {
		_, err := os.Stat(fastMarker)
		return err == nil
	})
}

func TestExternalActionsStartFailureReleasesLocks(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	failExe := writeFakeExecutable(t, dir, "fail-tool", "exit 0")
	okExe := writeFakeExecutable(t, dir, "ok-tool", "exit 0")
	failAction := externalActionMap("fail-action", failExe, "")
	delete(failAction, "output_dir")
	okAction := externalActionMap("ok-action", okExe, "")
	delete(okAction, "output_dir")
	config := mustParseExternalActionsMap(t, map[string]any{
		"max_concurrent": 1,
		"actions":        []any{failAction, okAction},
	})
	require.NoError(t, os.Remove(failExe))
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)

	failRec := runActionRequest(t, handler, secret, "fail-action", "https://example.test/a/one")
	assert.Equal(t, http.StatusInternalServerError, failRec.Code)
	failAgainRec := runActionRequest(t, handler, secret, "fail-action", "https://example.test/a/one")
	assert.Equal(t, http.StatusInternalServerError, failAgainRec.Code)
	okRec := runActionRequest(t, handler, secret, "ok-action", "https://example.test/a/two")
	assert.Equal(t, http.StatusAccepted, okRec.Code)
}

func TestExternalActionsOutputDirUnavailableAtRuntime(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	exe := writeFakeExecutable(t, dir, "tool", "exit 0")
	outDir := filepath.Join(dir, "out")
	action := externalActionMap("album-download", exe, outDir)
	config := mustParseExternalActionsMap(t, externalActionsMap(action))
	require.NoError(t, os.RemoveAll(outDir))
	require.NoError(t, os.WriteFile(outDir, []byte("not a directory"), 0o644))
	secret := "test-secret"
	handler := newExternalActionsTestHandler(t, config, secret)

	rec := runActionRequest(t, handler, secret, "album-download", "https://example.test/a/id")
	assert.Equal(t, http.StatusServiceUnavailable, rec.Code)
	// The slot must be released even when output directory validation fails.
	require.NoError(t, os.Remove(outDir))
	rec = runActionRequest(t, handler, secret, "album-download", "https://example.test/a/id")
	assert.Equal(t, http.StatusAccepted, rec.Code)
}

func testClientPack() *pack.Pack {
	return &pack.Pack{
		Files: map[string][]byte{
			"assets/index-test.js":  []byte("console.log('test')"),
			"assets/index-test.css": []byte("body {}"),
		},
	}
}

func TestExternalActionsTemplateFlagAndDisabledRoutes(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	exe := writeFakeExecutable(t, dir, "tool", "exit 0")
	action := externalActionMap("album-download", exe, "")
	delete(action, "output_dir")
	enabledActions := mustParseExternalActionsMap(t, externalActionsMap(action))

	baseConfig := Config{
		ServerMode:   true,
		NoAuth:       true,
		Secret:       "test-secret",
		HydrusURL:    "http://hydrus.invalid",
		HydrusAPIKey: "key",
	}

	disabledServer := New(baseConfig, testClientPack())
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rec := httptest.NewRecorder()
	disabledServer.External.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.NotContains(t, rec.Body.String(), "data-external-actions")

	disabledActionsReq := httptest.NewRequest(http.MethodGet, "/external-actions", nil)
	disabledActionsRec := httptest.NewRecorder()
	disabledServer.External.ServeHTTP(disabledActionsRec, disabledActionsReq)
	assert.Equal(t, http.StatusNotFound, disabledActionsRec.Code)

	enabledConfig := baseConfig
	enabledConfig.ExternalActions = enabledActions
	enabledServer := New(enabledConfig, testClientPack())
	enabledRec := httptest.NewRecorder()
	enabledServer.External.ServeHTTP(enabledRec, req)
	require.Equal(t, http.StatusOK, enabledRec.Code)
	assert.Contains(t, enabledRec.Body.String(), `data-external-actions="true"`)

	enabledActionsReq := httptest.NewRequest(http.MethodGet, "/external-actions", nil)
	enabledActionsRec := httptest.NewRecorder()
	enabledServer.External.ServeHTTP(enabledActionsRec, enabledActionsReq)
	assert.Equal(t, http.StatusUnauthorized, enabledActionsRec.Code)
}
