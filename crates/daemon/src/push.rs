//! Web push: a paired phone hears about sessions that need the user, even with
//! its page closed. The daemon signs with its own VAPID key (kept in remote.json)
//! and posts encrypted messages to each subscribed device's push service.

use agentshub_protocol::{notice::Notice, SessionInfo};
use base64ct::{Base64UrlUnpadded, Encoding as _};
use serde::Serialize;
use std::time::Duration;
use web_push_native::{
    jwt_simple::algorithms::{ECDSAP256PublicKeyLike as _, ES256KeyPair},
    WebPushBuilder,
};

/// Who sends (VAPID `sub`): push services want a contact; the project's page.
const SUBJECT: &str = "https://github.com/julesazema/AgentsHub";
/// A notification older than this is no longer worth showing.
const TTL: Duration = Duration::from_secs(60 * 60);
/// How long a VAPID signature is valid: Apple's push service turns long ones
/// down (the library's default is 12 hours; one hour suits every service).
const SIGNATURE_VALID: Duration = Duration::from_secs(60 * 60);

/// A new private VAPID key, base64url.
pub fn new_key() -> String {
    Base64UrlUnpadded::encode_string(&ES256KeyPair::generate().to_bytes())
}

fn key_pair(private: &str) -> Result<ES256KeyPair, String> {
    let bytes = Base64UrlUnpadded::decode_vec(private).map_err(|e| format!("bad push key: {e}"))?;
    ES256KeyPair::from_bytes(&bytes).map_err(|e| format!("bad push key: {e}"))
}

/// The public half, as browsers take it (`applicationServerKey`): an uncompressed point, base64url.
pub fn public_key(private: &str) -> Result<String, String> {
    let point = key_pair(private)?.public_key().public_key().to_bytes_uncompressed();
    Ok(Base64UrlUnpadded::encode_string(&point))
}

/// Checks a subscription from a browser before keeping it.
pub fn check_subscription(subscription: &str) -> Result<(), String> {
    serde_json::from_str::<WebPushBuilder>(subscription).map(drop).map_err(|e| format!("bad push subscription: {e}"))
}

/// What the service worker gets (see apps/desktop/public/sw.js).
#[derive(Debug, Serialize, PartialEq)]
pub struct Message {
    pub title: String,
    pub body: String,
    pub session: String,
    /// waiting, finished, crashed or test.
    pub kind: &'static str,
}

impl Message {
    pub fn new(notice: &Notice, info: &SessionInfo) -> Self {
        let (title, body) = agentshub_protocol::notice::text(notice, info);
        let kind = match notice {
            Notice::Waiting => "waiting",
            Notice::Finished => "finished",
            Notice::Crashed(_) => "crashed",
        };
        Message { title, body, session: info.id.to_string(), kind }
    }
}

pub enum Sent {
    Delivered,
    /// The subscription is gone (unsubscribed, app removed): forget it.
    Gone,
}

/// Sends `message` to one subscription.
pub async fn send(http: &reqwest::Client, private: &str, subscription: &str, message: &Message) -> Result<Sent, String> {
    let key = key_pair(private)?;
    let builder: WebPushBuilder = serde_json::from_str(subscription).map_err(|e| e.to_string())?;
    let builder = builder.with_valid_duration(SIGNATURE_VALID);
    let body = serde_json::to_vec(message).map_err(|e| e.to_string())?;
    let mut request = builder.with_vapid(&key, SUBJECT).build(body).map_err(|e| e.to_string())?;
    let headers = request.headers_mut();
    headers.insert("ttl", TTL.as_secs().into());
    // Waiting on the user: wake the phone now. The rest can wait for it.
    let urgency = if message.kind == "finished" { "normal" } else { "high" };
    headers.insert("urgency", reqwest::header::HeaderValue::from_static(urgency));
    let request = reqwest::Request::try_from(request).map_err(|e| e.to_string())?;
    let response = http.execute(request).await.map_err(|e| e.to_string())?;
    match response.status().as_u16() {
        200..=299 => Ok(Sent::Delivered),
        404 | 410 => Ok(Sent::Gone),
        code => {
            let text = response.text().await.unwrap_or_default();
            Err(format!("push service answered {code}: {}", text.chars().take(200).collect::<String>()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use web_push_native::p256::{elliptic_curve::Generate as _, SecretKey};

    #[test]
    fn keys_round_trip() {
        let private = new_key();
        let public = Base64UrlUnpadded::decode_vec(&public_key(&private).unwrap()).unwrap();
        assert_eq!(public.len(), 65, "uncompressed P-256 point");
        assert_eq!(public[0], 4);
        assert!(public_key("not a key").is_err());
    }

    #[test]
    fn builds_an_encrypted_request() {
        // A browser's subscription, with keys of our own making.
        let ua = SecretKey::generate();
        let p256dh = Base64UrlUnpadded::encode_string(&ua.public_key().to_sec1_bytes());
        let subscription = serde_json::json!({
            "endpoint": "https://push.example.com/send/abc",
            "expirationTime": null,
            "keys": { "p256dh": p256dh, "auth": Base64UrlUnpadded::encode_string(&[7u8; 16]) },
        })
        .to_string();
        check_subscription(&subscription).unwrap();
        assert!(check_subscription("{}").is_err());

        let builder: WebPushBuilder = serde_json::from_str(&subscription).unwrap();
        let key = key_pair(&new_key()).unwrap();
        let request = builder.with_vapid(&key, SUBJECT).build(b"hello".to_vec()).unwrap();
        assert_eq!(request.uri(), "https://push.example.com/send/abc");
        assert_eq!(request.headers()["content-encoding"], "aes128gcm");
        assert!(request.headers()["authorization"].to_str().unwrap().starts_with("vapid t="));
        assert!(request.body().len() > 5, "encrypted, with its header");
    }
}
