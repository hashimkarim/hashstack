mod cert;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, WebPkiSupportedAlgorithms, verify_tls12_signature, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme, SupportedProtocolVersion};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;

fn versions(v: &str) -> &'static [&'static SupportedProtocolVersion] {
    static V12: [&SupportedProtocolVersion; 1] = [&rustls::version::TLS12];
    static V13: [&SupportedProtocolVersion; 1] = [&rustls::version::TLS13];
    if v == "1.2" { &V12 } else { &V13 }
}
fn provider() -> Arc<CryptoProvider> { Arc::new(rustls::crypto::aws_lc_rs::default_provider()) }

#[derive(Debug)]
struct Pin { pin: String, algs: WebPkiSupportedAlgorithms }
impl ServerCertVerifier for Pin {
    fn verify_server_cert(&self, ee: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime)
        -> Result<ServerCertVerified, rustls::Error> {
        let got: String = Sha256::digest(ee.as_ref()).iter().map(|b| format!("{b:02x}")).collect();
        if got == self.pin { Ok(ServerCertVerified::assertion()) }
        else { Err(rustls::Error::General("pin mismatch".into())) }
    }
    // The handshake signature is still checked against the pinned cert's key: a replayed cert fails here.
    fn verify_tls12_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(m, c, d, &self.algs)
    }
    fn verify_tls13_signature(&self, m: &[u8], c: &CertificateDer<'_>, d: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(m, c, d, &self.algs)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> { self.algs.supported_schemes() }
}

fn server(v: &str) {
    let id = cert::make_identity();
    let cfg = Arc::new(rustls::ServerConfig::builder_with_provider(provider()).with_protocol_versions(versions(v)).unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![CertificateDer::from(id.cert_der.clone())], PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(id.key_pkcs8.clone())))
        .unwrap());
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    println!("{{\"port\":{},\"pin\":\"{}\"}}", l.local_addr().unwrap().port(), id.pin);
    for tcp in l.incoming() {
        let mut tcp = tcp.unwrap();
        let mut conn = rustls::ServerConnection::new(cfg.clone()).unwrap();
        let (mut app, mut err) = (Vec::new(), String::new());
        let mut buf = [0u8; 4096];
        loop {
            let mut s = rustls::Stream::new(&mut conn, &mut tcp);
            match s.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => { app.extend_from_slice(&buf[..n]); if app.windows(4).any(|w| w == b"\r\n\r\n") {
                    let body = format!("ok {}", String::from_utf8_lossy(&app).lines().next().unwrap_or("").split(' ').take(2).collect::<Vec<_>>().join(" "));
                    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
                    conn.send_close_notify(); let _ = conn.complete_io(&mut tcp); break; } }
                Err(e) => { err = e.to_string(); break; }
            }
        }
        let e = if err.is_empty() { String::new() } else { format!(",\"tlsError\":{:?}", err) };
        println!("{{\"event\":\"closed\",\"appBytes\":{}{}}}", app.len(), e);
    }
}

fn client(port: &str, pin: &str, v: &str) -> i32 {
    let p = provider();
    let verifier = Arc::new(Pin { pin: pin.to_string(), algs: p.signature_verification_algorithms });
    let cfg = rustls::ClientConfig::builder_with_provider(p).with_protocol_versions(versions(v)).unwrap()
        .dangerous().with_custom_certificate_verifier(verifier).with_no_client_auth();
    let mut conn = rustls::ClientConnection::new(Arc::new(cfg), ServerName::IpAddress("127.0.0.1".parse::<std::net::IpAddr>().unwrap().into())).unwrap();
    let mut tcp = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
    while conn.is_handshaking() {
        if let Err(e) = conn.complete_io(&mut tcp) {
            if e.to_string().contains("pin mismatch") { println!("PIN_MISMATCH"); return 2; }
            println!("ERROR {e}"); return 3;
        }
    }
    let ver = match conn.protocol_version() { Some(rustls::ProtocolVersion::TLSv1_2) => "TLSv1.2", _ => "TLSv1.3" };
    let mut s = rustls::Stream::new(&mut conn, &mut tcp);
    s.write_all(b"GET /ping HTTP/1.1\r\nHost: hub\r\nConnection: close\r\n\r\n").unwrap();
    let mut resp = Vec::new();
    let _ = s.read_to_end(&mut resp);
    let r = String::from_utf8_lossy(&resp);
    let status = r.split(' ').nth(1).unwrap_or("?");
    let body = r.split("\r\n\r\n").nth(1).unwrap_or("");
    println!("OK {ver} {status} {body}");
    0
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    match a[1].as_str() {
        "server" => server(&a[2]),
        "client" => std::process::exit(client(&a[2], &a[3], &a[4])),
        "cert" => print!("{}", cert::make_identity().cert_der.iter().map(|b| format!("{b:02x}")).collect::<String>()),
        _ => unreachable!(),
    }
}
