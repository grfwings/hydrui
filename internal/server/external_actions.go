package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode"
)

const (
	defaultExternalActionTimeoutSeconds = 3600
	defaultExternalActionMaxConcurrent  = 2
	minExternalActionTimeoutSeconds     = 1
	maxExternalActionTimeoutSeconds     = 86400
	minExternalActionMaxConcurrent      = 1
	maxExternalActionMaxConcurrent      = 32
	maxExternalActionURLBytes           = 2048
	maxExternalActionBodyBytes          = 4 << 10
	maxExternalActionsConfigBytes       = 1 << 20
	externalActionEnvPath               = "PATH=/usr/local/bin:/usr/bin:/bin"
)

var externalActionIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

var (
	errExternalActionInFlight      = errors.New("external action already running")
	errExternalActionConcurrency   = errors.New("external action concurrency limit reached")
	errExternalActionOutputDir     = errors.New("external action output directory unavailable")
	errExternalActionUnknownAction = errors.New("external action not found")
)

// ExternalAction describes a server-configured executable that accepts a URL.
// Paths, arguments, and URL patterns are never exposed to clients.
type ExternalAction struct {
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Description    string   `json:"description"`
	URLHint        string   `json:"url_hint"`
	URLPatterns    []string `json:"url_patterns"`
	Executable     string   `json:"executable"`
	Args           []string `json:"args"`
	OutputDir      string   `json:"output_dir,omitempty"`
	TimeoutSeconds int      `json:"timeout_seconds,omitempty"`

	patterns []*regexp.Regexp
	timeout  time.Duration
}

// ExternalActionsConfig is the strict on-disk schema for external URL actions.
type ExternalActionsConfig struct {
	MaxConcurrent int              `json:"max_concurrent,omitempty"`
	Actions       []ExternalAction `json:"actions"`

	actionsByID map[string]*ExternalAction
}

// LoadExternalActionsConfig reads and strictly validates an external actions JSON file.
func LoadExternalActionsConfig(filename string) (*ExternalActionsConfig, error) {
	file, err := os.Open(filename)
	if err != nil {
		return nil, fmt.Errorf("open external actions config %q: %w", filename, err)
	}
	defer func() {
		_ = file.Close()
	}()
	return ParseExternalActionsConfig(file)
}

// ParseExternalActionsConfig decodes and validates external actions configuration.
func ParseExternalActionsConfig(r io.Reader) (*ExternalActionsConfig, error) {
	decoder := json.NewDecoder(io.LimitReader(r, maxExternalActionsConfigBytes))
	decoder.DisallowUnknownFields()

	var config ExternalActionsConfig
	if err := decoder.Decode(&config); err != nil {
		return nil, fmt.Errorf("decode external actions config: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		return nil, errors.New("decode external actions config: expected a single JSON object")
	}
	if err := config.validate(); err != nil {
		return nil, err
	}
	return &config, nil
}

func (c *ExternalActionsConfig) validate() error {
	if c.MaxConcurrent == 0 {
		c.MaxConcurrent = defaultExternalActionMaxConcurrent
	}
	if c.MaxConcurrent < minExternalActionMaxConcurrent || c.MaxConcurrent > maxExternalActionMaxConcurrent {
		return fmt.Errorf(
			"max_concurrent must be between %d and %d",
			minExternalActionMaxConcurrent,
			maxExternalActionMaxConcurrent,
		)
	}
	if len(c.Actions) == 0 {
		return errors.New("external actions config must contain at least one action")
	}

	c.actionsByID = make(map[string]*ExternalAction, len(c.Actions))
	for i := range c.Actions {
		action := &c.Actions[i]
		if err := validateExternalAction(action); err != nil {
			return err
		}
		if _, exists := c.actionsByID[action.ID]; exists {
			return fmt.Errorf("duplicate external action id %q", action.ID)
		}
		c.actionsByID[action.ID] = action
	}
	return nil
}

func validateExternalAction(action *ExternalAction) error {
	if action.ID == "" || !externalActionIDPattern.MatchString(action.ID) {
		return fmt.Errorf("external action id %q must match %s", action.ID, externalActionIDPattern.String())
	}
	if strings.TrimSpace(action.Name) == "" {
		return fmt.Errorf("external action %q must have a non-empty name", action.ID)
	}

	if len(action.URLPatterns) == 0 {
		return fmt.Errorf("external action %q must define at least one url_patterns entry", action.ID)
	}
	action.patterns = make([]*regexp.Regexp, 0, len(action.URLPatterns))
	for _, pattern := range action.URLPatterns {
		if pattern == "" {
			return fmt.Errorf("external action %q has an empty url_patterns entry", action.ID)
		}
		compiled, err := regexp.Compile(pattern)
		if err != nil {
			return fmt.Errorf("external action %q has invalid url pattern %q: %w", action.ID, pattern, err)
		}
		action.patterns = append(action.patterns, compiled)
	}

	if !filepath.IsAbs(action.Executable) {
		return fmt.Errorf("external action %q executable %q must be an absolute path", action.ID, action.Executable)
	}
	info, err := os.Stat(action.Executable)
	if err != nil {
		return fmt.Errorf("external action %q executable %q: %w", action.ID, action.Executable, err)
	}
	if info.IsDir() {
		return fmt.Errorf("external action %q executable %q is a directory", action.ID, action.Executable)
	}
	if runtime.GOOS != "windows" && info.Mode()&0o111 == 0 {
		return fmt.Errorf("external action %q executable %q is not executable", action.ID, action.Executable)
	}

	if len(action.Args) == 0 {
		return fmt.Errorf("external action %q must define at least one argument", action.ID)
	}
	placeholderCount := 0
	for _, arg := range action.Args {
		if arg == "" {
			return fmt.Errorf("external action %q contains an empty argument", action.ID)
		}
		stripped := strings.ReplaceAll(arg, "{url}", "")
		if strings.ContainsAny(stripped, "{}") {
			return fmt.Errorf("external action %q argument %q contains an unsupported placeholder or brace", action.ID, arg)
		}
		placeholderCount += strings.Count(arg, "{url}")
	}
	if placeholderCount == 0 {
		return fmt.Errorf("external action %q arguments must include a {url} placeholder", action.ID)
	}

	if action.OutputDir != "" {
		if !filepath.IsAbs(action.OutputDir) {
			return fmt.Errorf("external action %q output_dir %q must be an absolute path", action.ID, action.OutputDir)
		}
		if err := ensureWritableDirectory(action.OutputDir); err != nil {
			return fmt.Errorf("external action %q output_dir: %w", action.ID, err)
		}
	}

	if action.TimeoutSeconds == 0 {
		action.TimeoutSeconds = defaultExternalActionTimeoutSeconds
	}
	if action.TimeoutSeconds < minExternalActionTimeoutSeconds || action.TimeoutSeconds > maxExternalActionTimeoutSeconds {
		return fmt.Errorf(
			"external action %q timeout_seconds must be between %d and %d",
			action.ID,
			minExternalActionTimeoutSeconds,
			maxExternalActionTimeoutSeconds,
		)
	}
	action.timeout = time.Duration(action.TimeoutSeconds) * time.Second
	return nil
}

func ensureWritableDirectory(dir string) error {
	if !filepath.IsAbs(dir) {
		return fmt.Errorf("%q must be an absolute path", dir)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("create %q: %w", dir, err)
	}
	info, err := os.Stat(dir)
	if err != nil {
		return fmt.Errorf("stat %q: %w", dir, err)
	}
	if !info.IsDir() {
		return fmt.Errorf("%q is not a directory", dir)
	}
	file, err := os.CreateTemp(dir, ".hydrui-write-check-*")
	if err != nil {
		return fmt.Errorf("%q is not writable: %w", dir, err)
	}
	name := file.Name()
	if err := file.Close(); err != nil {
		_ = os.Remove(name)
		return fmt.Errorf("%q write check: %w", dir, err)
	}
	if err := os.Remove(name); err != nil {
		return fmt.Errorf("%q cleanup write check: %w", dir, err)
	}
	return nil
}

// ExternalActionMetadata is the client-visible description of a configured action.
type ExternalActionMetadata struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	URLHint     string `json:"url_hint"`
}

// ExternalActionManager runs configured actions with a shared concurrency limit
// and duplicate suppression.
type ExternalActionManager struct {
	config   *ExternalActionsConfig
	sem      chan struct{}
	mu       sync.Mutex
	inFlight map[string]struct{}
}

func newExternalActionManager(config *ExternalActionsConfig) *ExternalActionManager {
	return &ExternalActionManager{
		config:   config,
		sem:      make(chan struct{}, config.MaxConcurrent),
		inFlight: make(map[string]struct{}),
	}
}

func (m *ExternalActionManager) metadata() []ExternalActionMetadata {
	result := make([]ExternalActionMetadata, 0, len(m.config.Actions))
	for i := range m.config.Actions {
		action := &m.config.Actions[i]
		result = append(result, ExternalActionMetadata{
			ID:          action.ID,
			Name:        action.Name,
			Description: action.Description,
			URLHint:     action.URLHint,
		})
	}
	return result
}

func (m *ExternalActionManager) lookup(id string) (*ExternalAction, bool) {
	if id == "" {
		return nil, false
	}
	action, ok := m.config.actionsByID[id]
	return action, ok
}

func (m *ExternalActionManager) start(action *ExternalAction, rawURL string) error {
	key := action.ID + "\x00" + rawURL

	m.mu.Lock()
	if _, ok := m.inFlight[key]; ok {
		m.mu.Unlock()
		return errExternalActionInFlight
	}
	select {
	case m.sem <- struct{}{}:
		m.inFlight[key] = struct{}{}
		m.mu.Unlock()
	default:
		m.mu.Unlock()
		return errExternalActionConcurrency
	}

	release := func() {
		m.mu.Lock()
		delete(m.inFlight, key)
		<-m.sem
		m.mu.Unlock()
	}

	if action.OutputDir != "" {
		if err := ensureWritableDirectory(action.OutputDir); err != nil {
			release()
			slog.Error(
				"External action output directory unavailable",
				slog.String("action", action.ID),
				slog.Any("error", err),
			)
			return fmt.Errorf("%w: %v", errExternalActionOutputDir, err)
		}
	}

	argv := make([]string, len(action.Args))
	for i, arg := range action.Args {
		argv[i] = strings.ReplaceAll(arg, "{url}", rawURL)
	}

	ctx, cancel := context.WithTimeout(context.Background(), action.timeout)
	cmd := exec.CommandContext(ctx, action.Executable, argv...)
	// Never inherit Hydrui secrets or other server environment variables.
	cmd.Env = []string{externalActionEnvPath}
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		cancel()
		release()
		slog.Error(
			"Failed to start external action",
			slog.String("action", action.ID),
			slog.Any("error", err),
		)
		return fmt.Errorf("start external action %q: %w", action.ID, err)
	}

	slog.Info(
		"External action started",
		slog.String("action", action.ID),
	)

	go func() {
		err := cmd.Wait()
		ctxErr := ctx.Err()
		cancel()
		release()
		if ctxErr == context.DeadlineExceeded {
			slog.Warn(
				"External action timed out",
				slog.String("action", action.ID),
				slog.Duration("timeout", action.timeout),
			)
			return
		}
		if err != nil {
			slog.Error(
				"External action failed",
				slog.String("action", action.ID),
				slog.Any("error", err),
			)
			return
		}
		slog.Info(
			"External action completed",
			slog.String("action", action.ID),
		)
	}()

	return nil
}

func validateExternalActionURL(rawURL string, action *ExternalAction) error {
	if rawURL == "" {
		return errors.New("url is required")
	}
	if len(rawURL) > maxExternalActionURLBytes {
		return fmt.Errorf("url must be at most %d bytes", maxExternalActionURLBytes)
	}
	for _, r := range rawURL {
		if unicode.IsSpace(r) || unicode.IsControl(r) || r == '\u007f' {
			return errors.New("url must not contain whitespace or control characters")
		}
	}
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return errors.New("url is not valid")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return errors.New("url must use http or https")
	}
	if parsed.Hostname() == "" {
		return errors.New("url must include a host")
	}
	for _, pattern := range action.patterns {
		if pattern.MatchString(rawURL) {
			return nil
		}
	}
	return errors.New("url is not allowed for this action")
}

type externalActionRunRequest struct {
	ActionID string `json:"action_id"`
	URL      string `json:"url"`
}

type externalActionsHandler struct {
	manager *ExternalActionManager
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeJSONError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func (h *externalActionsHandler) list(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	writeJSON(w, http.StatusOK, h.manager.metadata())
}

func (h *externalActionsHandler) run(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeJSONError(w, http.StatusUnsupportedMediaType, "Content-Type must be application/json")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxExternalActionBodyBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var request externalActionRunRequest
	if err := decoder.Decode(&request); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeJSONError(w, http.StatusRequestEntityTooLarge, "request body too large")
			return
		}
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		writeJSONError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	if request.ActionID == "" {
		writeJSONError(w, http.StatusBadRequest, "action_id is required")
		return
	}
	action, ok := h.manager.lookup(request.ActionID)
	if !ok {
		writeJSONError(w, http.StatusNotFound, "external action not found")
		return
	}
	if err := validateExternalActionURL(request.URL, action); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	switch err := h.manager.start(action, request.URL); {
	case err == nil:
		writeJSON(w, http.StatusAccepted, map[string]string{"status": "started"})
	case errors.Is(err, errExternalActionInFlight):
		writeJSONError(w, http.StatusConflict, err.Error())
	case errors.Is(err, errExternalActionConcurrency):
		w.Header().Set("Retry-After", "1")
		writeJSONError(w, http.StatusTooManyRequests, err.Error())
	case errors.Is(err, errExternalActionOutputDir):
		writeJSONError(w, http.StatusServiceUnavailable, err.Error())
	default:
		writeJSONError(w, http.StatusInternalServerError, "failed to start external action")
	}
}
