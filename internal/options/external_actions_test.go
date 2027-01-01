package options

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func writeExternalActionsTestConfig(t *testing.T, dir string) string {
	t.Helper()
	executable := filepath.Join(dir, "tool")
	require.NoError(t, os.WriteFile(executable, []byte("#!/bin/sh\nexit 0\n"), 0o755))
	outputDir := filepath.Join(dir, "out")
	config := map[string]any{
		"max_concurrent": 2,
		"actions": []any{
			map[string]any{
				"id":              "album-download",
				"name":            "Download album",
				"description":     "Download an album into Hydrus.",
				"url_hint":        "https://example.test/a/<id>",
				"url_patterns":    []string{`^https://example\.test/a/[A-Za-z0-9_-]+$`},
				"executable":      executable,
				"args":            []string{"{url}", "--out", outputDir},
				"output_dir":      outputDir,
				"timeout_seconds": 3600,
			},
		},
	}
	data, err := json.Marshal(config)
	require.NoError(t, err)
	path := filepath.Join(dir, "external-actions.json")
	require.NoError(t, os.WriteFile(path, data, 0o600))
	return path
}

func TestExternalActionsFileFlagAndEnv(t *testing.T) {
	values := NewDefault()
	t.Setenv("HYDRUI_EXTERNAL_ACTIONS_FILE", "/tmp/env-actions.json")
	values.ParseEnv()
	assert.Equal(t, "/tmp/env-actions.json", values.ExternalActionsFile)

	flags := NewDefault()
	require.NoError(t, flags.ParseFlags([]string{"hydrui", "-external-actions-file", "/tmp/flag-actions.json"}))
	assert.Equal(t, "/tmp/flag-actions.json", flags.ExternalActionsFile)
}

func TestServerConfigLoadsExternalActions(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := writeExternalActionsTestConfig(t, dir)
	values := serverModeValues()
	values.ExternalActionsFile = path

	config, err := values.ServerConfig(
		context.Background(),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	require.NoError(t, err)
	require.NotNil(t, config.ExternalActions)
	assert.Equal(t, 2, config.ExternalActions.MaxConcurrent)
	require.Len(t, config.ExternalActions.Actions, 1)
	assert.Equal(t, "album-download", config.ExternalActions.Actions[0].ID)
}

func TestServerConfigRejectsInvalidExternalActions(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "external-actions.json")
	require.NoError(t, os.WriteFile(path, []byte(`{"actions":[{"id":"bad id"}]}`), 0o600))
	values := serverModeValues()
	values.ExternalActionsFile = path

	_, err := values.ServerConfig(
		context.Background(),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	assert.Error(t, err)
}

func TestServerConfigExternalActionsDisabledWhenUnset(t *testing.T) {
	t.Parallel()
	values := serverModeValues()
	config, err := values.ServerConfig(
		context.Background(),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	require.NoError(t, err)
	assert.Nil(t, config.ExternalActions)
}
