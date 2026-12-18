//go:build linux

package main

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"syscall"
)

// dropPrivileges fixes dataDir ownership and drops process privileges to PUID:GUID
// when started as root on Linux. Uses native Go Linux syscalls (thread-wide in Go 1.16+)
// without touching /etc/passwd, keeping full compatibility with read_only rootfs and
// no-new-privileges.
func dropPrivileges(dataDir string) error {
	if os.Geteuid() != 0 {
		return nil
	}

	uid, gid, err := resolvePrivilegeIDs()
	if err != nil {
		return err
	}

	if dataDir != "" {
		if _, statErr := os.Stat(dataDir); os.IsNotExist(statErr) {
			_ = os.MkdirAll(dataDir, 0o750)
		}
		_ = os.Chown(dataDir, uid, gid)
		_ = filepath.WalkDir(dataDir, func(path string, _ fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return nil
			}
			_ = os.Lchown(path, uid, gid)
			return nil
		})
	}

	_ = os.Setenv("HOME", "/tmp")

	if uid == 0 && gid == 0 {
		return nil
	}

	if err := syscall.Setgroups([]int{}); err != nil && !errors.Is(err, syscall.EPERM) {
		return fmt.Errorf("setgroups: %w", err)
	}
	if err := syscall.Setgid(gid); err != nil {
		return fmt.Errorf("setgid(%d): %w", gid, err)
	}
	if err := syscall.Setuid(uid); err != nil {
		return fmt.Errorf("setuid(%d): %w", uid, err)
	}
	if os.Geteuid() != uid || os.Getegid() != gid {
		return fmt.Errorf("privilege drop verification failed: got %d:%d, want %d:%d", os.Geteuid(), os.Getegid(), uid, gid)
	}

	log.Printf("[notify] Dropped privileges to uid=%d gid=%d", uid, gid)
	return nil
}
