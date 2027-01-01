package wisp

import (
	"net"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestDialer(t *testing.T) {
	t.Parallel()

	t.Run("Default Safe", func(t *testing.T) {
		t.Parallel()

		assert.Panics(t, func() {
			NewBuiltinDialer(nil)
		})
	})

	t.Run("Whitelist Wildcard", func(t *testing.T) {
		t.Parallel()

		allow := Whitelist([]string{"*"})
		assert.True(t, allow("example.test"))
		assert.True(t, allow("google.com"))
	})

	t.Run("Whitelist Exact", func(t *testing.T) {
		t.Parallel()

		allow := Whitelist([]string{"example.test"})
		assert.True(t, allow("example.test"))
		assert.False(t, allow("a.example.test"))
	})

	t.Run("Whitelist Suffix", func(t *testing.T) {
		t.Parallel()

		allow := Whitelist([]string{"*.example.test"})
		assert.True(t, allow("a.example.test"))
		assert.True(t, allow("b.a.example.test"))
		assert.False(t, allow("example.test"))
	})

	t.Run("Dialer Split Error", func(t *testing.T) {
		t.Parallel()

		d := NewBuiltinDialer(AllowAll)
		_, err := d.Dial("tcp", "missing-port")
		assert.Error(t, err)
		assert.IsType(t, &net.AddrError{}, err)
	})
}
