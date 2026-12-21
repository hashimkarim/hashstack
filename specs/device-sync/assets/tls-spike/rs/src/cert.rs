// Self-signed ECDSA P-256 certificate, built by hand in DER: the same layout as ts/cert.ts.
use aws_lc_rs::encoding::AsDer;
use aws_lc_rs::rand::SystemRandom;
use aws_lc_rs::signature::{ECDSA_P256_SHA256_ASN1_SIGNING, EcdsaKeyPair, KeyPair};
use sha2::{Digest, Sha256};

fn tlv(tag: u8, body: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    let n = body.len();
    if n < 0x80 {
        out.push(n as u8);
    } else {
        let b: Vec<u8> = n.to_be_bytes().into_iter().skip_while(|&x| x == 0).collect();
        out.push(0x80 | b.len() as u8);
        out.extend(b);
    }
    out.extend_from_slice(body);
    out
}
fn seq(parts: &[&[u8]]) -> Vec<u8> { tlv(0x30, &parts.concat()) }

fn utc_time(unix: u64) -> Vec<u8> {
    // civil-from-days (Howard Hinnant), enough for a notBefore in 1950..2049
    let (days, secs) = ((unix / 86_400) as i64, unix % 86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    let s = format!("{:02}{:02}{:02}{:02}{:02}{:02}Z", y % 100, m, d, secs / 3600, secs / 60 % 60, secs % 60);
    tlv(0x17, s.as_bytes())
}

pub struct Identity { pub key_pkcs8: Vec<u8>, pub cert_der: Vec<u8>, pub pin: String }

pub fn make_identity() -> Identity {
    let rng = SystemRandom::new();
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
    let kp = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref()).unwrap();
    let spki = kp.public_key().as_der().unwrap();
    let alg = seq(&[&hex("06082a8648ce3d040302")]);
    let name = seq(&[&tlv(0x31, &seq(&[&hex("0603550403"), &tlv(0x0c, b"hashstack hub")]))]);
    let mut serial = [0u8; 16];
    getrandom::fill(&mut serial).unwrap();
    serial[0] = (serial[0] & 0x7f) | 0x40;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let san_ext = seq(&[&hex("0603551d11"), &tlv(0x04, &seq(&[&hex("87047f000001"), &tlv(0x82, b"localhost")]))]);
    let tbs = seq(&[
        &tlv(0xa0, &hex("020102")),
        &tlv(0x02, &serial),
        &alg,
        &name,
        &seq(&[&utc_time(now - 86_400), &tlv(0x18, b"99991231235959Z")]),
        &name,
        spki.as_ref(),
        &tlv(0xa3, &seq(&[&san_ext])),
    ]);
    let sig = kp.sign(&rng, &tbs).unwrap();
    let cert_der = seq(&[&tbs, &alg, &tlv(0x03, &[&[0u8][..], sig.as_ref()].concat())]);
    let pin = Sha256::digest(&cert_der).iter().map(|b| format!("{b:02x}")).collect();
    Identity { key_pkcs8: pkcs8.as_ref().to_vec(), cert_der, pin }
}

fn hex(s: &str) -> Vec<u8> { (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect() }
