//go:build !linux

package main

func dropPrivileges(_ string) error {
	return nil
}
