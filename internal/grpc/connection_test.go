package grpc

import "testing"

func TestTLSRequiresAPairedClientCertificateAndKey(t *testing.T) {
	for _, cfg := range []TLSConfig{{UseTLS: true, CertPath: "only-cert"}, {UseTLS: true, KeyPath: "only-key"}} {
		if _, err := CreateDialOptions(cfg); err == nil {
			t.Fatal("incomplete mTLS pair silently ignored")
		}
	}
	for _, cfg := range []TLSConfig{{UseTLS: true}, {UseTLS: false, KeyPath: "unused"}} {
		if _, err := CreateDialOptions(cfg); err != nil {
			t.Fatal(err)
		}
	}
}
