use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit, Nonce,
};
use anyhow::{bail, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use pbkdf2::pbkdf2_hmac;
use rand::{rngs::OsRng, RngCore};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{cell::RefCell, collections::BTreeMap};

const ITERATIONS: u32 = 210_000;
pub struct Codec {
    passphrase: String,
    salt: [u8; 16],
    keys: RefCell<BTreeMap<Vec<u8>, [u8; 32]>>,
}
impl Codec {
    pub fn new(passphrase: &str) -> Self {
        let mut salt = [0u8; 16];
        OsRng.fill_bytes(&mut salt);
        Self {
            passphrase: passphrase.to_string(),
            salt,
            keys: RefCell::new(BTreeMap::new()),
        }
    }
    fn key(&self, salt: &[u8]) -> [u8; 32] {
        if let Some(key) = self.keys.borrow().get(salt) {
            return *key;
        }
        let mut derived = [0u8; 32];
        pbkdf2_hmac::<Sha256>(self.passphrase.as_bytes(), salt, ITERATIONS, &mut derived);
        let mut cache = self.keys.borrow_mut();
        if cache.len() >= 256 {
            cache.pop_first();
        }
        cache.insert(salt.to_vec(), derived);
        derived
    }
    pub fn encode(&self, key: &str, bytes: &[u8]) -> Result<Vec<u8>> {
        let mut envelope = json!({"schemaVersion":1,"encoding":"base64","sha256":hex::encode(Sha256::digest(bytes))});
        if self.passphrase.is_empty() {
            envelope["encryption"] = json!("none");
            envelope["payload"] = json!(STANDARD.encode(bytes));
        } else {
            let salt = self.salt;
            let mut nonce = [0u8; 12];
            OsRng.fill_bytes(&mut nonce);
            let derived = self.key(&salt);
            let cipher = Aes256Gcm::new_from_slice(&derived)
                .map_err(|_| anyhow::anyhow!("Encryption initialization failed"))?;
            let aad = format!("classmemo-sync-v1:{key}");
            let encrypted = cipher
                .encrypt(
                    Nonce::from_slice(&nonce),
                    Payload {
                        msg: bytes,
                        aad: aad.as_bytes(),
                    },
                )
                .map_err(|_| anyhow::anyhow!("Encryption failed"))?;
            envelope["encryption"] = json!("aes-256-gcm");
            envelope["kdf"] = json!("pbkdf2-sha256");
            envelope["iterations"] = json!(ITERATIONS);
            envelope["salt"] = json!(STANDARD.encode(salt));
            envelope["nonce"] = json!(STANDARD.encode(nonce));
            envelope["payload"] = json!(STANDARD.encode(encrypted));
        }
        Ok(serde_json::to_vec(&envelope)?)
    }
    pub fn decode(&self, key: &str, bytes: &[u8]) -> Result<Vec<u8>> {
        let envelope: Value = serde_json::from_slice(bytes)
            .map_err(|_| anyhow::anyhow!("Remote object is not a ClassMemo sync envelope"))?;
        if envelope["schemaVersion"] != 1 || envelope["encoding"] != "base64" {
            bail!("Unsupported remote sync envelope version");
        }
        let field = |name: &str| -> Result<Vec<u8>> {
            let raw = envelope[name]
                .as_str()
                .ok_or_else(|| anyhow::anyhow!("Invalid remote envelope field"))?;
            STANDARD
                .decode(raw)
                .map_err(|_| anyhow::anyhow!("Invalid base64 in remote envelope"))
        };
        let payload = field("payload")?;
        let plain = match envelope["encryption"].as_str() {
            Some("none") => {
                if !self.passphrase.is_empty() {
                    bail!("This remote workspace is unencrypted; choose a new empty prefix to enable encryption");
                }
                payload
            }
            Some("aes-256-gcm") => {
                if self.passphrase.is_empty() {
                    bail!("This remote workspace requires its encryption passphrase");
                }
                if envelope["kdf"] != "pbkdf2-sha256"
                    || envelope["iterations"].as_u64() != Some(ITERATIONS as u64)
                {
                    bail!("Unsupported encryption key derivation parameters");
                }
                let salt = field("salt")?;
                let nonce = field("nonce")?;
                if salt.len() != 16 || nonce.len() != 12 {
                    bail!("Invalid encrypted object parameters");
                }
                let derived = self.key(&salt);
                let cipher = Aes256Gcm::new_from_slice(&derived)
                    .map_err(|_| anyhow::anyhow!("Decryption initialization failed"))?;
                let aad = format!("classmemo-sync-v1:{key}");
                cipher
                    .decrypt(
                        Nonce::from_slice(&nonce),
                        Payload {
                            msg: &payload,
                            aad: aad.as_bytes(),
                        },
                    )
                    .map_err(|_| {
                        anyhow::anyhow!(
                            "Cannot decrypt remote data: wrong passphrase or damaged ciphertext"
                        )
                    })?
            }
            _ => bail!("Unsupported remote encryption mode"),
        };
        if envelope["sha256"].as_str() != Some(hex::encode(Sha256::digest(&plain)).as_str()) {
            bail!("Remote object integrity check failed");
        }
        Ok(plain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_reuses_kdf_salt_but_never_gcm_nonce() {
        let codec = Codec::new("passphrase for test");
        let first = codec
            .encode("changes/first.json", b"same plaintext")
            .unwrap();
        let second = codec
            .encode("changes/second.json", b"same plaintext")
            .unwrap();
        let a: Value = serde_json::from_slice(&first).unwrap();
        let b: Value = serde_json::from_slice(&second).unwrap();
        assert_eq!(
            a["salt"], b["salt"],
            "one sync session should amortize the expensive passphrase KDF"
        );
        assert_ne!(a["nonce"], b["nonce"]);
        assert_eq!(
            codec.decode("changes/first.json", &first).unwrap(),
            b"same plaintext"
        );
        assert!(
            codec.decode("changes/second.json", &first).is_err(),
            "object paths must be authenticated"
        );
        let mut corrupt = a;
        let mut ciphertext = STANDARD
            .decode(corrupt["payload"].as_str().unwrap())
            .unwrap();
        ciphertext[0] ^= 1;
        corrupt["payload"] = json!(STANDARD.encode(ciphertext));
        assert!(codec
            .decode("changes/first.json", &serde_json::to_vec(&corrupt).unwrap())
            .is_err());
    }
}
