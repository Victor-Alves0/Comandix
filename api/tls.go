package main

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// HTTPS na rede local: o celular só instala o app como PWA em HTTPS. O servidor mantém uma
// autoridade própria e emite o certificado do IP acessado, na mesma porta do HTTP.

// certStore guarda a autoridade e os certificados em disco: certificado novo a cada início
// faria o aparelho desconfiar de novo.
type certStore struct {
	dir string
	ca  *x509.Certificate
	key *ecdsa.PrivateKey
	mu  sync.Mutex
	got map[netip.Addr]*tls.Certificate
}

func newSerial() (*big.Int, error) {
	return rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
}

func writePair(certPath, keyPath string, der []byte, key *ecdsa.PrivateKey) error {
	k, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return err
	}
	if err := os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: k}), 0o600); err != nil {
		return err
	}
	return os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o644)
}

func openCertStore(dir string) (*certStore, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &certStore{dir: dir, got: map[netip.Addr]*tls.Certificate{}}
	certPath, keyPath := filepath.Join(dir, "ca.crt"), filepath.Join(dir, "ca.key")
	if pair, err := tls.LoadX509KeyPair(certPath, keyPath); err == nil {
		key, ok := pair.PrivateKey.(*ecdsa.PrivateKey)
		ca, perr := x509.ParseCertificate(pair.Certificate[0])
		if ok && perr == nil && time.Until(ca.NotAfter) > 0 {
			s.ca, s.key = ca, key
			return s, nil
		}
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	serial, err := newSerial()
	if err != nil {
		return nil, err
	}
	// Só vale para endereços de rede local: se a chave vazar, não serve para imitar site nenhum.
	var ranges []*net.IPNet
	for _, c := range []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "::1/128", "fc00::/7", "fe80::/10"} {
		_, n, _ := net.ParseCIDR(c)
		ranges = append(ranges, n)
	}
	tpl := &x509.Certificate{
		SerialNumber:                serial,
		Subject:                     pkix.Name{CommonName: "Comandix (rede local)", Organization: []string{"Comandix"}},
		NotBefore:                   time.Now().Add(-time.Hour),
		NotAfter:                    time.Now().AddDate(20, 0, 0),
		IsCA:                        true,
		BasicConstraintsValid:       true,
		MaxPathLenZero:              true,
		KeyUsage:                    x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		PermittedDNSDomainsCritical: true,
		PermittedDNSDomains:         []string{"localhost"},
		PermittedIPRanges:           ranges,
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		return nil, err
	}
	if err := writePair(certPath, keyPath, der, key); err != nil {
		return nil, err
	}
	if s.ca, err = x509.ParseCertificate(der); err != nil {
		return nil, err
	}
	s.key = key
	return s, nil
}

func (s *certStore) caPEM() []byte {
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: s.ca.Raw})
}

// forConn entrega o certificado do IP em que o aparelho chegou; o IP pode mudar sem reiniciar.
func (s *certStore) forConn(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
	ap, err := netip.ParseAddrPort(hello.Conn.LocalAddr().String())
	if err != nil {
		return nil, err
	}
	ip := ap.Addr().Unmap().WithZone("")
	s.mu.Lock()
	defer s.mu.Unlock()
	if c := s.got[ip]; c != nil && time.Until(c.Leaf.NotAfter) > 30*24*time.Hour {
		return c, nil
	}
	name := strings.ReplaceAll(ip.String(), ":", "_")
	certPath, keyPath := filepath.Join(s.dir, name+".crt"), filepath.Join(s.dir, name+".key")
	c, err := tls.LoadX509KeyPair(certPath, keyPath)
	if err == nil && time.Until(c.Leaf.NotAfter) > 30*24*time.Hour && c.Leaf.CheckSignatureFrom(s.ca) == nil {
		s.got[ip] = &c
		return &c, nil
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	serial, err := newSerial()
	if err != nil {
		return nil, err
	}
	tpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "Comandix " + ip.String()},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().AddDate(0, 0, 825),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses:  []net.IP{ip.AsSlice()},
		DNSNames:     []string{"localhost"},
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, s.ca, &key.PublicKey, s.key)
	if err != nil {
		return nil, err
	}
	if err := writePair(certPath, keyPath, der, key); err != nil {
		return nil, err
	}
	if c, err = tls.LoadX509KeyPair(certPath, keyPath); err != nil {
		return nil, err
	}
	s.got[ip] = &c
	return &c, nil
}

// caHandler permite instalar a autoridade no aparelho, abrindo /comandix-ca.crt no navegador.
func (s *certStore) caHandler(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/x-x509-ca-cert")
	w.Header().Set("Content-Disposition", `attachment; filename="comandix-ca.crt"`)
	w.Write(s.caPEM())
}

// chanListener entrega ao http.Server as conexões já separadas por protocolo.
type chanListener struct {
	addr net.Addr
	in   chan net.Conn
	done <-chan struct{}
	stop func()
}

func (l *chanListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.in:
		return c, nil
	case <-l.done:
		return nil, net.ErrClosed
	}
}
func (l *chanListener) Close() error   { l.stop(); return nil }
func (l *chanListener) Addr() net.Addr { return l.addr }

type peekedConn struct {
	net.Conn
	r *bufio.Reader
}

func (c *peekedConn) Read(p []byte) (int, error) { return c.r.Read(p) }

// serveBoth atende HTTP e HTTPS na mesma porta: o primeiro byte diz qual dos dois chegou.
// Assim nada muda para quem já usa http:// e não há outra porta para liberar no firewall.
func serveBoth(srv *http.Server, ln net.Listener, certs *certStore) error {
	done := make(chan struct{})
	var once sync.Once
	stop := func() { once.Do(func() { close(done); ln.Close() }) }
	plain := &chanListener{ln.Addr(), make(chan net.Conn), done, stop}
	secured := &chanListener{ln.Addr(), make(chan net.Conn), done, stop}

	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				if !errors.Is(err, net.ErrClosed) {
					log.Printf("aceitar conexão: %v", err)
					time.Sleep(50 * time.Millisecond)
					continue
				}
				stop()
				return
			}
			go func() {
				// Aparelho que conecta e não manda nada não fica preso aqui para sempre.
				c.SetReadDeadline(time.Now().Add(10 * time.Second))
				r := bufio.NewReader(c)
				first, err := r.Peek(1)
				if err != nil {
					c.Close()
					return
				}
				c.SetReadDeadline(time.Time{})
				to := plain
				if first[0] == 0x16 { // início do handshake TLS
					to = secured
				}
				select {
				case to.in <- &peekedConn{c, r}:
				case <-done:
					c.Close()
				}
			}()
		}
	}()

	cfg := &tls.Config{GetCertificate: certs.forConn, MinVersion: tls.VersionTLS12, NextProtos: []string{"http/1.1"}}
	errs := make(chan error, 2)
	go func() { errs <- srv.Serve(plain) }()
	go func() { errs <- srv.Serve(tls.NewListener(secured, cfg)) }()
	if err := <-errs; !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, net.ErrClosed) {
		return fmt.Errorf("servir: %w", err)
	}
	return http.ErrServerClosed
}
