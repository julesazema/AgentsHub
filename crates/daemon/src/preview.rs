//! Previews: what a session serves on a local port (a dev server), opened from a
//! paired phone. Each previewed port gets a gateway, an HTTP server on 127.0.0.1
//! that Tailscale publishes on the tailnet (HTTPS) and that forwards everything to
//! the port, WebSockets included (hot reload).
//!
//! A gateway only serves browsers holding the preview cookie, which a device gets
//! by opening the one-time address `Request::Preview` gave it (`OPEN_PATH`). The
//! dev server sees a plain request to `localhost`: Host and Origin are rewritten
//! (dev servers refuse other hosts) and the cookie is taken out.

use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode, Uri},
    response::{IntoResponse, Response},
    Router,
};
use hyper_util::rt::TokioIo;
use std::{net::SocketAddr, sync::Arc};
use tokio::task::JoinHandle;
use tracing::{debug, warn};

/// Opened with `?ticket=…`: sets the cookie, then shows the page.
pub const OPEN_PATH: &str = "/.pastre/open";
const COOKIE: &str = "pastre_preview";
/// The cookie under AgentsHub, Pastre's name before 0.2: phones keep it 30 days.
const LEGACY_COOKIE: &str = "agentshub_preview";
const COOKIE_MAX_AGE_S: u64 = 30 * 24 * 3600;

/// Who may see previews (remote access, in the daemon).
pub trait Keys: Send + Sync + 'static {
    /// Trades a one-time ticket for the cookie's secret.
    fn redeem(&self, ticket: &str) -> Option<String>;
    fn allowed(&self, secret: &str) -> bool;
}

#[derive(Clone)]
struct Gateway {
    keys: Arc<dyn Keys>,
    target: SocketAddr,
}

/// Serves the gateway for `target` on `listener` until aborted.
pub fn serve(listener: tokio::net::TcpListener, keys: Arc<dyn Keys>, target: SocketAddr) -> JoinHandle<()> {
    let app = Router::new().fallback(handle).with_state(Gateway { keys, target });
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            warn!("preview gateway stopped: {e}");
        }
    })
}

async fn handle(State(g): State<Gateway>, req: Request) -> Response {
    let secret = cookie(req.headers(), COOKIE).or_else(|| cookie(req.headers(), LEGACY_COOKIE));
    let allowed = secret.as_deref().is_some_and(|s| g.keys.allowed(s));
    if req.uri().path() == OPEN_PATH {
        let ticket = req.uri().query().and_then(|q| q.split('&').find_map(|kv| kv.strip_prefix("ticket=")));
        return match ticket.and_then(|t| g.keys.redeem(t)) {
            Some(secret) => {
                let cookie = format!("{COOKIE}={secret}; Path=/; Max-Age={COOKIE_MAX_AGE_S}; Secure; HttpOnly; SameSite=Lax");
                to_page(Some(cookie))
            }
            // An old link opened again, from a browser that already has the cookie.
            None if allowed => to_page(None),
            None => page(StatusCode::FORBIDDEN, "This link has expired", "Open the preview again from Pastre."),
        };
    }
    if !allowed {
        return page(
            StatusCode::UNAUTHORIZED,
            "This preview is private",
            "Open it from Pastre on your phone: in the session, tap its port.",
        );
    }
    let port = g.target.port();
    match forward(g.target, req).await {
        Ok(response) => response,
        Err(e) => {
            debug!(port, "preview: {e}");
            page(
                StatusCode::BAD_GATEWAY,
                &format!("Nothing answers on port {port}"),
                "Is the server still running? Reload this page once it is.",
            )
        }
    }
}

fn to_page(cookie: Option<String>) -> Response {
    let mut response = (StatusCode::SEE_OTHER, [(header::LOCATION, "/"), (header::CACHE_CONTROL, "no-store")]).into_response();
    if let Some(cookie) = cookie.and_then(|c| HeaderValue::from_str(&c).ok()) {
        response.headers_mut().insert(header::SET_COOKIE, cookie);
    }
    response
}

fn page(status: StatusCode, title: &str, text: &str) -> Response {
    let html = format!(
        "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">\
         <title>{title}</title><body style=\"font:16px/1.5 system-ui,sans-serif;max-width:28em;margin:20vh auto;padding:0 1.5em;color:#ccc;background:#111\">\
         <h1 style=\"font-size:1.25em;color:#eee\">{title}</h1><p>{text}</p>"
    );
    (status, [(header::CONTENT_TYPE, "text/html; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], html).into_response()
}

/// Headers that concern one connection, not the request.
const HOP_BY_HOP: [header::HeaderName; 7] = [
    header::CONNECTION,
    header::HeaderName::from_static("keep-alive"),
    header::HeaderName::from_static("proxy-connection"),
    header::TE,
    header::TRAILER,
    header::TRANSFER_ENCODING,
    header::UPGRADE,
];

type Error = Box<dyn std::error::Error + Send + Sync>;

/// Sends the request to `target` as if made there, and its response back. A
/// WebSocket (or any upgrade) is then relayed both ways until either side closes.
async fn forward(target: SocketAddr, mut req: Request) -> Result<Response, Error> {
    let upgrade = req.headers().contains_key(header::UPGRADE);
    let from_client = upgrade.then(|| hyper::upgrade::on(&mut req));
    let (mut parts, body) = req.into_parts();
    let local = format!("localhost:{}", target.port());

    parts.uri = parts.uri.path_and_query().map(|pq| pq.as_str()).unwrap_or("/").parse::<Uri>()?;
    parts.version = axum::http::Version::HTTP_11;
    parts.extensions = Default::default();
    let headers = &mut parts.headers;
    if !upgrade {
        for name in &HOP_BY_HOP {
            headers.remove(name);
        }
    }
    headers.insert(header::HOST, HeaderValue::from_str(&local)?);
    if headers.contains_key(header::ORIGIN) {
        headers.insert(header::ORIGIN, HeaderValue::from_str(&format!("http://{local}"))?);
    }
    for name in ["forwarded", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port"] {
        headers.remove(name);
    }
    remove_cookie(headers, COOKIE);
    remove_cookie(headers, LEGACY_COOKIE);

    let stream = tokio::net::TcpStream::connect(target).await?;
    let _ = stream.set_nodelay(true);
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(stream)).await?;
    tokio::spawn(async move {
        if let Err(e) = conn.with_upgrades().await {
            debug!("preview connection: {e}");
        }
    });
    let mut response = sender.send_request(axum::http::Request::from_parts(parts, body)).await?;

    if response.status() == StatusCode::SWITCHING_PROTOCOLS {
        if let Some(from_client) = from_client {
            let from_server = hyper::upgrade::on(&mut response);
            tokio::spawn(async move {
                if let (Ok(client), Ok(server)) = tokio::join!(from_client, from_server) {
                    let _ = tokio::io::copy_bidirectional(&mut TokioIo::new(client), &mut TokioIo::new(server)).await;
                }
            });
        }
    } else {
        for name in &HOP_BY_HOP {
            response.headers_mut().remove(name);
        }
    }
    // A redirect to the dev server's own address stays on the gateway.
    let location = response.headers().get(header::LOCATION).and_then(|l| l.to_str().ok()).map(str::to_string);
    if let Some(path) = location.and_then(|l| local_path(&l, target.port())) {
        response.headers_mut().insert(header::LOCATION, HeaderValue::from_str(&path)?);
    }
    Ok(response.map(Body::new))
}

/// The path of an absolute address on this computer's `port`.
fn local_path(location: &str, port: u16) -> Option<String> {
    ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].iter().find_map(|host| {
        let rest = ["http://", "https://"]
            .iter()
            .find_map(|scheme| location.strip_prefix(scheme)?.strip_prefix(host)?.strip_prefix(&format!(":{port}")))?;
        match rest.chars().next() {
            None => Some("/".to_string()),
            Some('/' | '?' | '#') => Some(rest.to_string()),
            Some(_) => None,
        }
    })
}

fn cookies(headers: &HeaderMap) -> impl Iterator<Item = &str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .map(str::trim)
        .filter(|c| !c.is_empty())
}

fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    cookies(headers).find_map(|c| c.strip_prefix(name)?.strip_prefix('=')).map(str::to_string)
}

fn remove_cookie(headers: &mut HeaderMap, name: &str) {
    let kept: Vec<&str> = cookies(headers).filter(|c| c.split('=').next() != Some(name)).collect();
    let kept = kept.join("; ");
    headers.remove(header::COOKIE);
    if let Ok(value) = HeaderValue::from_str(&kept) {
        if !kept.is_empty() {
            headers.insert(header::COOKIE, value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    struct TestKeys(Mutex<Vec<String>>);

    impl Keys for TestKeys {
        fn redeem(&self, ticket: &str) -> Option<String> {
            let mut tickets = self.0.lock().unwrap();
            let at = tickets.iter().position(|t| t == ticket)?;
            tickets.remove(at);
            Some("s3cret".into())
        }
        fn allowed(&self, secret: &str) -> bool {
            secret == "s3cret"
        }
    }

    async fn listener() -> (tokio::net::TcpListener, SocketAddr) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        (l, addr)
    }

    /// A dev server: tells what it received, and echoes WebSocket messages.
    async fn dev_server() -> SocketAddr {
        use axum::{extract::ws::WebSocketUpgrade, routing::get};
        let echo = |headers: HeaderMap| async move {
            let get = |n: header::HeaderName| headers.get(n).and_then(|v| v.to_str().ok()).unwrap_or("-").to_string();
            format!("host={} origin={} cookie={}", get(header::HOST), get(header::ORIGIN), get(header::COOKIE))
        };
        let app = Router::new()
            .route("/echo", get(echo))
            .route(
                "/ws",
                get(|ws: WebSocketUpgrade| async move {
                    ws.on_upgrade(|mut socket| async move {
                        while let Some(Ok(msg)) = socket.recv().await {
                            if socket.send(msg).await.is_err() {
                                break;
                            }
                        }
                    })
                }),
            );
        let (l, addr) = listener().await;
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        addr
    }

    async fn raw(gateway: SocketAddr, request: &str) -> String {
        let mut s = tokio::net::TcpStream::connect(gateway).await.unwrap();
        s.write_all(request.as_bytes()).await.unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).await.unwrap();
        out
    }

    #[tokio::test]
    async fn forwards_only_with_the_cookie_and_as_localhost() {
        let target = dev_server().await;
        let (l, gateway) = listener().await;
        let keys = Arc::new(TestKeys(Mutex::new(vec!["t1".into()])));
        serve(l, keys, target);

        let locked = raw(gateway, "GET /echo HTTP/1.1\r\nHost: laptop.ts.net:5173\r\nConnection: close\r\n\r\n").await;
        assert!(locked.starts_with("HTTP/1.1 401"), "{locked}");

        let opened = raw(gateway, &format!("GET {OPEN_PATH}?ticket=t1 HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")).await;
        assert!(opened.starts_with("HTTP/1.1 303"), "{opened}");
        assert!(opened.contains("set-cookie: pastre_preview=s3cret;"), "{opened}");
        let again = raw(gateway, &format!("GET {OPEN_PATH}?ticket=t1 HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")).await;
        assert!(again.starts_with("HTTP/1.1 403"), "a ticket works once: {again}");

        let echo = raw(
            gateway,
            "GET /echo HTTP/1.1\r\nHost: laptop.ts.net:5173\r\nOrigin: https://laptop.ts.net:5173\r\n\
             Cookie: theme=dark; pastre_preview=s3cret\r\nConnection: close\r\n\r\n",
        )
        .await;
        let port = target.port();
        assert!(echo.starts_with("HTTP/1.1 200"), "{echo}");
        assert!(echo.ends_with(&format!("host=localhost:{port} origin=http://localhost:{port} cookie=theme=dark")), "{echo}");

        let wrong = raw(gateway, "GET /echo HTTP/1.1\r\nHost: x\r\nCookie: pastre_preview=nope\r\nConnection: close\r\n\r\n").await;
        assert!(wrong.starts_with("HTTP/1.1 401"), "{wrong}");
    }

    #[tokio::test]
    async fn relays_websockets_and_rewrites_local_redirects() {
        let target = dev_server().await;
        let (l, gateway) = listener().await;
        serve(l, Arc::new(TestKeys(Mutex::new(Vec::new()))), target);

        let mut request = tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(format!(
            "ws://{gateway}/ws"
        ))
        .unwrap();
        request.headers_mut().insert(header::COOKIE, HeaderValue::from_static("pastre_preview=s3cret"));
        let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
        ws.send("hello".into()).await.unwrap();
        let back = ws.next().await.unwrap().unwrap();
        assert_eq!(back.into_text().unwrap().as_str(), "hello");

        assert_eq!(local_path("http://localhost:1/next", 1).as_deref(), Some("/next"));
        assert_eq!(local_path("http://127.0.0.1:5173", 5173).as_deref(), Some("/"));
        assert_eq!(local_path("http://localhost:51730/x", 5173), None);
        assert_eq!(local_path("https://example.com/", 5173), None);
    }
}
