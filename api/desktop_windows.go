package main

import (
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

// No Windows o Comandix roda sem janela de terminal. Sem argumentos, liga o servidor (se preciso)
// e abre a tela; --servidor só liga; --parar desliga; --enderecos mostra o endereço para os celulares.

const (
	firstPort = 8080
	lastPort  = 8099
)

func dataDir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base, _ = os.UserConfigDir()
	}
	return filepath.Join(base, "Comandix", "dados")
}

func desktopSetup() (string, net.Listener, func()) {
	dir := dataDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		showMessage("Não deu para criar a pasta de dados:\n" + err.Error())
		os.Exit(1)
	}
	if f, err := os.OpenFile(filepath.Join(dir, "comandix.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
		log.SetOutput(f)
	}
	portFile := filepath.Join(dir, "porta.txt")
	pidFile := filepath.Join(dir, "comandix.pid")
	saved := savedPort(portFile)

	arg := ""
	if len(os.Args) > 1 {
		arg = os.Args[1]
	}
	switch arg {
	case "--parar":
		stopRunning(saved, pidFile)
		os.Exit(0)
	case "--enderecos":
		if !isComandix(saved) {
			showMessage("O Comandix está desligado.")
		} else {
			showMessage("Nos celulares (mesmo Wi-Fi):\n\n" + strings.Join(lanURLs(saved), "\n"))
		}
		os.Exit(0)
	}
	open := arg != "--servidor"

	ln, port, moved := choosePort(saved)
	if ln == nil { // já está ligado: só abre a tela
		if open {
			openScreen(port)
		}
		os.Exit(0)
	}
	os.WriteFile(portFile, []byte(strconv.Itoa(port)), 0o644)
	os.WriteFile(pidFile, []byte(strconv.Itoa(os.Getpid())), 0o644)
	if moved {
		msg := fmt.Sprintf("A porta %d está em uso por outro programa.\nO Comandix passou a usar a porta %d.\n\nNos celulares:\n%s",
			saved, port, strings.Join(lanURLs(port), "\n"))
		log.Print(strings.ReplaceAll(msg, "\n", " "))
		go showMessage(msg) // o aviso não segura o servidor
	}
	return filepath.Join(dir, "comandix.db"), ln, func() {
		if open {
			openScreen(port)
		}
	}
}

func savedPort(file string) int {
	data, err := os.ReadFile(file)
	if err != nil {
		return firstPort
	}
	if p, err := strconv.Atoi(strings.TrimSpace(string(data))); err == nil && p > 0 && p < 65536 {
		return p
	}
	return firstPort
}

// choosePort fica com a porta de sempre; ocupada por outro programa, passa para a próxima livre.
// Devolve ln nulo quando o próprio Comandix já está ligado naquela porta.
func choosePort(saved int) (net.Listener, int, bool) {
	candidates := []int{saved}
	for p := firstPort; p <= lastPort; p++ {
		if p != saved {
			candidates = append(candidates, p)
		}
	}
	for _, p := range candidates {
		if isComandix(p) {
			return nil, p, false
		}
		if conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", p), 300*time.Millisecond); err == nil {
			conn.Close() // alguém responde aqui, e não é o Comandix
			continue
		}
		if ln, err := net.Listen("tcp", fmt.Sprintf(":%d", p)); err == nil {
			return ln, p, p != saved
		}
	}
	showMessage(fmt.Sprintf("Nenhuma porta livre entre %d e %d: feche o programa que está usando.", firstPort, lastPort))
	os.Exit(1)
	return nil, 0, false
}

func isComandix(port int) bool {
	c := http.Client{Timeout: time.Second}
	res, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/health", port))
	if err != nil {
		return false
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 200))
	return strings.Contains(string(body), `"comandix"`)
}

// stopRunning encerra o servidor. Parar assim é seguro: pedido confirmado já está no disco.
func stopRunning(port int, pidFile string) {
	if !isComandix(port) {
		return
	}
	data, err := os.ReadFile(pidFile)
	if err != nil {
		return
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(data)))
	if err != nil {
		return
	}
	if p, err := os.FindProcess(pid); err == nil {
		p.Kill()
		p.Wait()
	}
	os.Remove(pidFile)
}

// lanURLs lista os endereços da rede local, sem adaptadores virtuais nem VPN.
func lanURLs(port int) []string {
	urls := []string{}
	ifaces, _ := net.Interfaces()
	for _, i := range ifaces {
		name := strings.ToLower(i.Name)
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 || strings.Contains(name, "vethernet") ||
			strings.Contains(name, "virtual") || strings.Contains(name, "vmware") || strings.Contains(name, "tailscale") {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil && n.IP.IsPrivate() {
				urls = append(urls, fmt.Sprintf("http://%s:%d", n.IP, port))
			}
		}
	}
	if len(urls) == 0 {
		return []string{"Sem rede local no momento."}
	}
	return urls
}

// openScreen abre a tela numa janela própria com o Edge ou o Chrome; sem eles, no navegador padrão.
func openScreen(port int) {
	url := fmt.Sprintf("http://localhost:%d", port)
	for _, p := range []string{
		filepath.Join(os.Getenv("ProgramFiles(x86)"), `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(os.Getenv("ProgramFiles"), `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(os.Getenv("ProgramFiles"), `Google\Chrome\Application\chrome.exe`),
		filepath.Join(os.Getenv("LOCALAPPDATA"), `Google\Chrome\Application\chrome.exe`),
	} {
		if _, err := os.Stat(p); err == nil && exec.Command(p, "--app="+url).Start() == nil {
			return
		}
	}
	exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

func showMessage(text string) {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("Comandix")
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x40)
}
