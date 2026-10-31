//go:build !windows

package main

import "net"

// desktopSetup só tem o que fazer no Windows; no Linux, quem cuida disso é o comando "comandix".
func desktopSetup() (dbPath string, ln net.Listener, ready func()) { return "", nil, func() {} }
