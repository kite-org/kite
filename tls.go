package main

import (
	"crypto/tls"
	"os"
	"sync"
	"time"

	"k8s.io/klog/v2"
)

type tlsCertReloader struct {
	certFile string
	keyFile  string

	mu          sync.RWMutex
	cert        *tls.Certificate
	certModTime time.Time
	keyModTime  time.Time
}

func newTLSCertReloader(certFile, keyFile string) (*tlsCertReloader, error) {
	r := &tlsCertReloader{
		certFile: certFile,
		keyFile:  keyFile,
	}
	if err := r.reload(); err != nil {
		return nil, err
	}
	return r, nil
}

func (r *tlsCertReloader) reload() error {
	certStat, err := os.Stat(r.certFile)
	if err != nil {
		return err
	}
	keyStat, err := os.Stat(r.keyFile)
	if err != nil {
		return err
	}
	cert, err := tls.LoadX509KeyPair(r.certFile, r.keyFile)
	if err != nil {
		return err
	}
	r.cert = &cert
	r.certModTime = certStat.ModTime()
	r.keyModTime = keyStat.ModTime()
	return nil
}

func (r *tlsCertReloader) GetCertificate(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	certStat, certErr := os.Stat(r.certFile)
	keyStat, keyErr := os.Stat(r.keyFile)

	r.mu.RLock()
	if certErr != nil || keyErr != nil {
		cert := r.cert
		r.mu.RUnlock()
		if certErr != nil {
			klog.Warningf("Failed to stat TLS cert file, keeping previous certificate: %v", certErr)
		} else {
			klog.Warningf("Failed to stat TLS key file, keeping previous certificate: %v", keyErr)
		}
		return cert, nil
	}
	if certStat.ModTime().Equal(r.certModTime) && keyStat.ModTime().Equal(r.keyModTime) {
		cert := r.cert
		r.mu.RUnlock()
		return cert, nil
	}
	r.mu.RUnlock()

	r.mu.Lock()
	defer r.mu.Unlock()
	if certStat.ModTime().Equal(r.certModTime) && keyStat.ModTime().Equal(r.keyModTime) {
		return r.cert, nil
	}
	if err := r.reload(); err != nil {
		klog.Warningf("Failed to reload TLS certificate, keeping previous certificate: %v", err)
		return r.cert, nil
	}
	klog.Infof("Reloaded TLS certificate")
	return r.cert, nil
}
