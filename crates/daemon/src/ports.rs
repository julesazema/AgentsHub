//! Ports the sessions' programs listen on: a dev server started in a shell or by an
//! agent shows in the apps (`SessionInfo::ports`), and a phone can open it
//! (`remote`'s previews).
//!
//! Linux: listening sockets come from `/proc/net/tcp` and `tcp6`; a session owns
//! those whose inode one of its processes holds open (`/proc/<pid>/fd`).

use crate::{hub::Hub, session::child_processes};
use agentshub_protocol::AgentKind;
use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    sync::Arc,
    time::Duration,
};

const EVERY: Duration = Duration::from_secs(2);
/// Ports listed per session, lowest first.
const MAX_PORTS: usize = 8;
/// Processes followed per session, so a runaway tree stays cheap to scan.
const MAX_PROCESSES: usize = 500;

pub async fn run(hub: Arc<Hub>) {
    let mut interval = tokio::time::interval(EVERY);
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        interval.tick().await;
        let hub = hub.clone();
        let _ = tokio::task::spawn_blocking(move || scan(&hub)).await;
    }
}

/// Updates each session's ports, and tells remote access which ports are open
/// (and where to reach them).
fn scan(hub: &Arc<Hub>) {
    let sessions = hub.all();
    let sockets = if sessions.iter().any(|s| !s.is_exited()) { listening() } else { HashMap::new() };
    let mut open: HashMap<u16, Vec<IpAddr>> = HashMap::new();
    for s in &sessions {
        let info = s.info();
        let pid = info.pid.filter(|_| !s.is_exited());
        let mut ports = Vec::new();
        if let Some(pid) = pid.filter(|_| !sockets.is_empty()) {
            let mut tree = process_tree(pid as libc::pid_t);
            // An agent listens itself, for its own use (claude: a local server that
            // answers 404): only what it starts counts.
            if info.agent != AgentKind::Custom {
                tree.remove(0);
            }
            for inode in socket_inodes(&tree) {
                if let Some(&(ip, port)) = sockets.get(&inode) {
                    ports.push(port);
                    open.entry(port).or_default().push(ip);
                }
            }
        }
        ports.sort_unstable();
        ports.dedup();
        ports.truncate(MAX_PORTS);
        s.update(|i| i.ports = ports);
    }
    let open = open.into_iter().map(|(port, ips)| (port, reach(&ips))).collect();
    hub.remote.ports_changed(open);
}

/// The address to connect to for a port listened on at `ips`: IPv4 loopback when
/// it answers there, else IPv6 loopback, else the address itself.
fn reach(ips: &[IpAddr]) -> IpAddr {
    let local = |ip: &IpAddr| ip.is_loopback() || ip.is_unspecified();
    let v4 = ips.iter().any(|ip| match ip {
        IpAddr::V4(_) => local(ip),
        IpAddr::V6(v6) => v6.to_ipv4_mapped().is_some_and(|m| local(&IpAddr::V4(m))),
    });
    if v4 {
        IpAddr::V4(Ipv4Addr::LOCALHOST)
    } else if ips.iter().any(local) {
        IpAddr::V6(Ipv6Addr::LOCALHOST)
    } else {
        ips[0]
    }
}

/// `pid` and the processes it started, theirs and so on.
fn process_tree(pid: libc::pid_t) -> Vec<libc::pid_t> {
    let mut seen = HashSet::from([pid]);
    let mut todo = vec![pid];
    let mut all = vec![pid];
    while let Some(p) = todo.pop() {
        for child in child_processes(p) {
            if all.len() >= MAX_PROCESSES {
                return all;
            }
            if seen.insert(child) {
                all.push(child);
                todo.push(child);
            }
        }
    }
    all
}

/// Inodes of the sockets these processes hold open.
fn socket_inodes(pids: &[libc::pid_t]) -> HashSet<u64> {
    let mut inodes = HashSet::new();
    for pid in pids {
        let Ok(fds) = std::fs::read_dir(format!("/proc/{pid}/fd")) else { continue };
        for fd in fds.flatten() {
            let Ok(link) = std::fs::read_link(fd.path()) else { continue };
            let link = link.to_string_lossy();
            if let Some(inode) = link.strip_prefix("socket:[").and_then(|l| l.strip_suffix(']')) {
                inodes.extend(inode.parse::<u64>().ok());
            }
        }
    }
    inodes
}

/// Listening TCP sockets: inode → (address, port).
fn listening() -> HashMap<u64, (IpAddr, u16)> {
    let mut found = HashMap::new();
    for (file, v6) in [("/proc/net/tcp", false), ("/proc/net/tcp6", true)] {
        let Ok(text) = std::fs::read_to_string(file) else { continue };
        found.extend(text.lines().skip(1).filter_map(|line| parse_line(line, v6)));
    }
    found
}

/// One line of `/proc/net/tcp{,6}`, if it is a listening socket.
fn parse_line(line: &str, v6: bool) -> Option<(u64, (IpAddr, u16))> {
    let fields: Vec<&str> = line.split_whitespace().collect();
    if *fields.get(3)? != "0A" {
        return None; // not TCP_LISTEN
    }
    let (addr, port) = fields.get(1)?.split_once(':')?;
    let port = u16::from_str_radix(port, 16).ok()?;
    let inode = fields.get(9)?.parse::<u64>().ok().filter(|&i| i != 0)?;
    let ip = if v6 { IpAddr::V6(parse_v6(addr)?) } else { IpAddr::V4(parse_v4(addr)?) };
    Some((inode, (ip, port)))
}

/// The kernel prints addresses as 32-bit words in host order (little-endian here).
fn parse_v4(hex: &str) -> Option<Ipv4Addr> {
    Some(Ipv4Addr::from(u32::from_str_radix(hex, 16).ok()?.to_le_bytes()))
}

fn parse_v6(hex: &str) -> Option<Ipv6Addr> {
    if hex.len() != 32 {
        return None;
    }
    let mut bytes = [0u8; 16];
    for (i, chunk) in bytes.chunks_mut(4).enumerate() {
        let word = u32::from_str_radix(hex.get(i * 8..i * 8 + 8)?, 16).ok()?;
        chunk.copy_from_slice(&word.to_le_bytes());
    }
    Some(Ipv6Addr::from(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_listening_sockets() {
        let v4 = "   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 812345 1 0000000000000000 100 0 0 10 0";
        assert_eq!(parse_line(v4, false), Some((812345, ("127.0.0.1".parse().unwrap(), 5173))));
        let connected = v4.replace(" 0A ", " 01 ");
        assert_eq!(parse_line(&connected, false), None);
        let v6 = "   1: 00000000000000000000000001000000:0BB8 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 99 1 0000000000000000 100 0 0 10 0";
        assert_eq!(parse_line(v6, true), Some((99, ("::1".parse().unwrap(), 3000))));
        assert_eq!(parse_line("  sl  local_address rem_address   st", false), None);
    }

    #[test]
    fn prefers_ipv4_loopback() {
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        assert_eq!(reach(&[ip("::1"), ip("0.0.0.0")]), ip("127.0.0.1"));
        assert_eq!(reach(&[ip("::ffff:127.0.0.1")]), ip("127.0.0.1"));
        assert_eq!(reach(&[ip("::")]), ip("::1"));
        assert_eq!(reach(&[ip("192.168.1.20")]), ip("192.168.1.20"));
    }

    #[test]
    fn finds_the_listeners_a_process_holds() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let inodes = socket_inodes(&process_tree(std::process::id() as libc::pid_t));
        let sockets = listening();
        assert!(inodes.iter().any(|i| sockets.get(i).is_some_and(|&(_, p)| p == port)));
    }
}
