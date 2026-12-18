package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

const (
	defaultPUID = 1000
	defaultGUID = 1000
)

func parseNonNegativeID(name, raw string) (int, error) {
	v := strings.TrimSpace(raw)
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("invalid %s=%q (must be a non-negative integer)", name, raw)
	}
	return n, nil
}

// resolvePrivilegeIDs resolves PUID and GUID/PGID from environment variables.
// Precedence:
//   - UID: PUID > 1000
//   - GID: GUID > PGID > 1000
func resolvePrivilegeIDs() (int, int, error) {
	uid := defaultPUID
	if raw, ok := os.LookupEnv("PUID"); ok && strings.TrimSpace(raw) != "" {
		parsed, err := parseNonNegativeID("PUID", raw)
		if err != nil {
			return 0, 0, err
		}
		uid = parsed
	}

	gid := defaultGUID
	if raw, ok := os.LookupEnv("GUID"); ok && strings.TrimSpace(raw) != "" {
		parsed, err := parseNonNegativeID("GUID", raw)
		if err != nil {
			return 0, 0, err
		}
		gid = parsed
	} else if raw, ok := os.LookupEnv("PGID"); ok && strings.TrimSpace(raw) != "" {
		parsed, err := parseNonNegativeID("PGID", raw)
		if err != nil {
			return 0, 0, err
		}
		gid = parsed
	}

	return uid, gid, nil
}
