package tlsutil

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"time"
)

type CertInfo struct {
	Mode      string    `json:"mode"` // "mounted_certs" | "self_signed"
	Subject   string    `json:"subject"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// LoadOrGenerateTLS loads certificates from read-only /certs (supporting both
// fullchain.pem/privkey.pem and fullchain/prikey naming). If /certs is unmounted,
// empty, or unreadable due to permissions, it generates an in-memory ECDSA P-256
// self-signed certificate so non-root containers start reliably with zero writes to /certs.
func LoadOrGenerateTLS(certsDir string) (*tls.Config, CertInfo, error) {
	pairs := [][2]string{
		{"fullchain.pem", "privkey.pem"},
		{"fullchain", "prikey"},
		{"cert.pem", "key.pem"},
	}

	if certsDir != "" {
		for _, pair := range pairs {
			certPath := filepath.Join(certsDir, pair[0])
			keyPath := filepath.Join(certsDir, pair[1])
			certBytes, errC := os.ReadFile(certPath)
			keyBytes, errK := os.ReadFile(keyPath)
			if errC == nil && errK == nil && len(certBytes) > 0 && len(keyBytes) > 0 {
				cert, err := tls.X509KeyPair(certBytes, keyBytes)
				if err == nil {
					info := CertInfo{Mode: "mounted_certs", Subject: "Mounted TLS Certificate"}
					if len(cert.Certificate) > 0 {
						if parsed, pErr := x509.ParseCertificate(cert.Certificate[0]); pErr == nil {
							info.Subject = parsed.Subject.CommonName
							info.ExpiresAt = parsed.NotAfter
						}
					}
					return &tls.Config{
						MinVersion:   tls.VersionTLS12,
						Certificates: []tls.Certificate{cert},
					}, info, nil
				}
			}
		}
	}

	// Fallback: generate in-memory ECDSA P-256 self-signed certificate
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, CertInfo{}, err
	}

	serialLimit := new(big.Int).Lsh(big.NewInt(1), 128)
	serial, err := rand.Int(rand.Reader, serialLimit)
	if err != nil {
		return nil, CertInfo{}, err
	}

	now := time.Now()
	expiry := now.Add(365 * 24 * time.Hour)
	tmpl := x509.Certificate{
		SerialNumber: serial,
		Subject: pkix.Name{
			CommonName:   "notify.local",
			Organization: []string{"Notify Self-Signed"},
		},
		NotBefore:             now.Add(-5 * time.Minute),
		NotAfter:              expiry,
		KeyUsage:              x509.KeyUsageKeyEncipherment | x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
		DNSNames:              []string{"localhost", "notify.local"},
		IPAddresses:           []net.IP{net.ParseIP("127.0.0.1"), net.ParseIP("::1")},
	}

	derBytes, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &priv.PublicKey, priv)
	if err != nil {
		return nil, CertInfo{}, err
	}

	keyBytes, err := x509.MarshalECPrivateKey(priv)
	if err != nil {
		return nil, CertInfo{}, err
	}

	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: derBytes})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyBytes})
	tlsCert, err := tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		return nil, CertInfo{}, errors.New("failed to build self-signed TLS keypair")
	}

	return &tls.Config{
			MinVersion:   tls.VersionTLS12,
			Certificates: []tls.Certificate{tlsCert},
		}, CertInfo{
			Mode:      "self_signed",
			Subject:   "CN=notify.local (Self-Signed ECDSA P-256 Fallback)",
			ExpiresAt: expiry,
		}, nil
}
