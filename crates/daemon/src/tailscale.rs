//! Tailscale, which carries remote access: is it here and connected, and does
//! `tailscale serve` publish our port on the tailnet (HTTPS, real certificate)?
//!
//! Everything goes through the `tailscale` CLI and its JSON output, read
//! leniently: a field it lacks only hides the matching hint in the app.

use agentshub_protocol::TailscaleInfo;
use serde_json::Value;
use std::process::{Command, Stdio};

/// HTTPS ports `tailscale serve` accepts: we take the first one free.
const HTTPS_PORTS: [u16; 3] = [443, 8443, 10000];

fn run(args: &[&str]) -> Result<String, String> {
    let out = Command::new("tailscale").args(args).stdin(Stdio::null()).output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "Tailscale isn't installed.".to_string()
        } else {
            format!("cannot run tailscale: {e}")
        }
    })?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        let err = err.trim();
        Err(if err.is_empty() { format!("tailscale {} failed", args.join(" ")) } else { err.to_string() })
    }
}

fn json(args: &[&str]) -> Option<Value> {
    run(args).ok().and_then(|text| serde_json::from_str(&text).ok())
}

/// What the app shows about Tailscale for remote access on `port`.
pub fn info(port: u16) -> TailscaleInfo {
    let installed = Command::new("tailscale")
        .arg("version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    if !installed {
        return TailscaleInfo::default();
    }
    let mut info = json(&["status", "--json"]).map(|s| from_status(&s)).unwrap_or_default();
    info.installed = true;
    if info.running {
        info.url = json(&["serve", "status", "--json"]).and_then(|serve| served_url(&serve, port));
    }
    info
}

fn from_status(status: &Value) -> TailscaleInfo {
    let dns_name = status["Self"]["DNSName"].as_str().map(|n| n.trim_end_matches('.').to_string()).filter(|n| !n.is_empty());
    TailscaleInfo {
        installed: true,
        running: status["BackendState"].as_str() == Some("Running"),
        https: status["CertDomains"].as_array().is_some_and(|d| !d.is_empty()),
        dns_name,
        ..Default::default()
    }
}

/// The address at which `tailscale serve` proxies to our port, if it does.
fn served_url(serve: &Value, port: u16) -> Option<String> {
    let targets = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    serve["Web"].as_object()?.iter().find_map(|(host_port, web)| {
        let proxy = web["Handlers"]["/"]["Proxy"].as_str()?;
        let target = proxy.trim_start_matches("http://").trim_end_matches('/');
        if !targets.iter().any(|t| t == target) {
            return None;
        }
        let (host, https) = host_port.rsplit_once(':')?;
        Some(if https == "443" { format!("https://{host}") } else { format!("https://{host}:{https}") })
    })
}

/// The HTTPS port to publish on: one already ours, else the first free one.
fn free_https_port(serve: &Value, port: u16) -> Option<u16> {
    if let Some(url) = served_url(serve, port) {
        return Some(https_port(&url));
    }
    let used: Vec<u16> = serve["TCP"].as_object().map(|tcp| tcp.keys().filter_map(|k| k.parse().ok()).collect()).unwrap_or_default();
    HTTPS_PORTS.into_iter().find(|p| !used.contains(p))
}

/// Publishes our port on the tailnet; returns its address.
pub fn publish(port: u16) -> Result<String, String> {
    let serve = json(&["serve", "status", "--json"]).unwrap_or(Value::Null);
    if let Some(url) = served_url(&serve, port) {
        return Ok(url);
    }
    let https = free_https_port(&serve, port).ok_or("Tailscale already serves other things on 443, 8443 and 10000.")?;
    let target = format!("http://127.0.0.1:{port}");
    run(&["serve", "--bg", &format!("--https={https}"), &target]).map_err(explain)?;
    let serve = json(&["serve", "status", "--json"]).unwrap_or(Value::Null);
    served_url(&serve, port).ok_or_else(|| "tailscale serve did not take the setting.".to_string())
}

/// Publishes a preview gateway (on 127.0.0.1:`gateway`) on the tailnet, on the
/// HTTPS port `wanted` (the dev server's own) or the next free one; returns its address.
pub fn publish_preview(wanted: u16, gateway: u16) -> Result<String, String> {
    let serve = json(&["serve", "status", "--json"]).ok_or("Tailscale isn't running.")?;
    if let Some(url) = served_url(&serve, gateway) {
        return Ok(url);
    }
    let used: Vec<u16> = serve["TCP"].as_object().map(|tcp| tcp.keys().filter_map(|k| k.parse().ok()).collect()).unwrap_or_default();
    let https = (wanted..=wanted.saturating_add(20))
        .find(|p| !used.contains(p))
        .ok_or_else(|| format!("Tailscale already serves other things on ports {wanted} to {}.", wanted.saturating_add(20)))?;
    run(&["serve", "--bg", &format!("--https={https}"), &format!("http://127.0.0.1:{gateway}")]).map_err(explain)?;
    let serve = json(&["serve", "status", "--json"]).unwrap_or(Value::Null);
    served_url(&serve, gateway).ok_or_else(|| "tailscale serve did not take the setting.".to_string())
}

/// Stops publishing a preview gateway, if `https` still leads to it.
pub fn unpublish_preview(https: u16, gateway: u16) -> Result<(), String> {
    let Some(serve) = json(&["serve", "status", "--json"]) else { return Ok(()) };
    let Some(url) = served_url(&serve, gateway) else { return Ok(()) };
    if https_port(&url) != https {
        return Ok(());
    }
    run(&["serve", &format!("--https={https}"), "off"]).map(drop).map_err(explain)
}

/// The port of an address `served_url` made.
pub fn https_port(url: &str) -> u16 {
    url.trim_start_matches("https://").rsplit_once(':').and_then(|(_, p)| p.parse().ok()).unwrap_or(443)
}

/// Stops publishing our port (other `tailscale serve` settings are left alone).
pub fn unpublish(port: u16) -> Result<(), String> {
    let Some(serve) = json(&["serve", "status", "--json"]) else { return Ok(()) };
    let Some(url) = served_url(&serve, port) else { return Ok(()) };
    let https = https_port(&url);
    run(&["serve", &format!("--https={https}"), "off"]).map(drop).map_err(explain)
}

/// Turns the CLI's usual refusals into what to do about them.
fn explain(error: String) -> String {
    let lower = error.to_lowercase();
    if lower.contains("access denied") || lower.contains("permission") || lower.contains("operator") {
        format!("Tailscale needs you as its operator first: run `sudo tailscale set --operator=$USER`, then try again. ({error})")
    } else if lower.contains("https") && (lower.contains("not enabled") || lower.contains("enable")) {
        format!("Turn on HTTPS certificates for your tailnet (admin console → DNS), then try again. ({error})")
    } else {
        error
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_status() {
        let status = json!({
            "BackendState": "Running",
            "Self": { "DNSName": "laptop.tail1234.ts.net.", "HostName": "laptop" },
            "CertDomains": ["laptop.tail1234.ts.net"],
        });
        let info = from_status(&status);
        assert!(info.running && info.https);
        assert_eq!(info.dns_name.as_deref(), Some("laptop.tail1234.ts.net"));

        let stopped = from_status(&json!({ "BackendState": "Stopped", "Self": { "DNSName": "" } }));
        assert!(!stopped.running && !stopped.https && stopped.dns_name.is_none());
    }

    #[test]
    fn finds_our_port_among_served_ones() {
        let serve = json!({
            "TCP": { "443": { "HTTPS": true }, "8443": { "HTTPS": true } },
            "Web": {
                "laptop.tail1234.ts.net:443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:3000" } } },
                "laptop.tail1234.ts.net:8443": { "Handlers": { "/": { "Proxy": "http://127.0.0.1:7458" } } },
            },
        });
        assert_eq!(served_url(&serve, 7458).as_deref(), Some("https://laptop.tail1234.ts.net:8443"));
        assert_eq!(served_url(&serve, 3000).as_deref(), Some("https://laptop.tail1234.ts.net"));
        assert_eq!(served_url(&serve, 9999), None);
        assert_eq!(free_https_port(&serve, 7458), Some(8443), "ours already");
        assert_eq!(free_https_port(&serve, 9999), Some(10000), "443 and 8443 are taken");
        assert_eq!(free_https_port(&json!({}), 7458), Some(443));
        assert_eq!(served_url(&json!({}), 7458), None);
        assert_eq!(https_port("https://laptop.tail1234.ts.net:5173"), 5173);
        assert_eq!(https_port("https://laptop.tail1234.ts.net"), 443);
    }

    #[test]
    fn explains_the_operator_refusal() {
        assert!(explain("Access denied: serve config denied".into()).contains("--operator=$USER"));
        assert_eq!(explain("something else".into()), "something else");
    }
}
