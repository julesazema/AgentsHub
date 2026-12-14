//! Token usage per agent (today, last 7 days) and Claude's plan limits.
//!
//! - claude writes every reply's `usage` in its transcripts
//!   (`<claude_dir>/projects/**/*.jsonl`). A reply appears on several lines (one per
//!   content block), so replies are counted once per message id + request id. Files
//!   are read incrementally: only what was appended since the last call.
//! - agy keeps one SQLite file per conversation (`<agy_dir>/conversations/*.db`).
//!   Its `gen_metadata` rows are protobuf (no published schema); in the message at
//!   field 1, field 4 holds the counts: 2 = input, 5 = input read from cache,
//!   3 = output (thinking 9 + answer 10). A generation's time is that of the
//!   matching model step (`steps`, type 15, field 1 of its metadata).
//! - Claude's plan limits come from the endpoint behind claude's `/usage`, with the
//!   OAuth token claude stores. The token is only used while valid (never refreshed
//!   here: that would log claude out); otherwise claude's own cached copy is shown.

use crate::Config;
use agentshub_protocol::{AgentKind, AgentUsage, LimitWindow, PlanLimits, TokenCounts};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::File,
    io::{BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const WEEK_MS: u64 = 7 * 24 * 3600 * 1000;
/// Plan limits are fetched at most this often.
const LIMITS_EVERY: Duration = Duration::from_secs(5 * 60);
const USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";

#[derive(Default)]
pub struct Tracker {
    claude: ClaudeScan,
    agy: AgyScan,
    limits: LimitsCache,
}

impl Tracker {
    /// Reads the agents' logs ahead of the first report (no network).
    pub fn warm(&mut self, cfg: &Config) {
        let week_start = now_ms().saturating_sub(WEEK_MS);
        self.claude.scan(&cfg.claude_dir.join("projects"), week_start);
        self.agy.scan(&cfg.agy_dir.join("conversations"), week_start);
    }

    /// Usage of each agent that is installed (found on PATH or has a data folder).
    pub fn report(&mut self, cfg: &Config) -> Vec<AgentUsage> {
        let now = now_ms();
        let (today_start, week_start) = (local_midnight_ms(now), now.saturating_sub(WEEK_MS));
        let mut out = Vec::new();
        if installed("claude", &cfg.claude_dir) {
            self.claude.scan(&cfg.claude_dir.join("projects"), week_start);
            let (today, week) = sum(self.claude.entries.values(), today_start, week_start);
            let (limits, note) = self.limits.get(cfg, now);
            out.push(AgentUsage { agent: AgentKind::Claude, today, week, limits, note });
        }
        if installed("agy", &cfg.agy_dir) {
            self.agy.scan(&cfg.agy_dir.join("conversations"), week_start);
            let all = self.agy.files.values().flat_map(|f| f.entries.iter());
            let (today, week) = sum(all, today_start, week_start);
            out.push(AgentUsage { agent: AgentKind::Agy, today, week, limits: None, note: None });
        }
        out
    }
}

fn sum<'a>(
    entries: impl Iterator<Item = &'a (u64, TokenCounts)>,
    today_start: u64,
    week_start: u64,
) -> (TokenCounts, TokenCounts) {
    let (mut today, mut week) = (TokenCounts::default(), TokenCounts::default());
    for (at, counts) in entries {
        if *at >= week_start {
            week.add(counts);
        }
        if *at >= today_start {
            today.add(counts);
        }
    }
    (today, week)
}

fn installed(binary: &str, data_dir: &Path) -> bool {
    data_dir.is_dir()
        || std::env::var_os("PATH")
            .is_some_and(|path| std::env::split_paths(&path).any(|dir| dir.join(binary).is_file()))
}

// ---------- claude ----------

#[derive(Default)]
struct ClaudeScan {
    /// Bytes already read per transcript (up to the last complete line).
    offsets: HashMap<PathBuf, u64>,
    /// Replies by message id + request id: (time, counts).
    entries: HashMap<String, (u64, TokenCounts)>,
}

impl ClaudeScan {
    fn scan(&mut self, projects: &Path, since: u64) {
        let mut files = Vec::new();
        jsonl_files(projects, &mut files, 0);
        for (path, modified, len) in files {
            if modified < since {
                continue;
            }
            let offset = self.offsets.get(&path).copied().unwrap_or(0);
            let start = if len < offset { 0 } else { offset }; // rewritten: read again
            if start == len {
                continue;
            }
            if let Ok(end) = self.read(&path, start, since) {
                self.offsets.insert(path, end);
            }
        }
        self.entries.retain(|_, (at, _)| *at >= since);
    }

    /// Reads complete lines from `start`; returns where the next read starts.
    fn read(&mut self, path: &Path, start: u64, since: u64) -> std::io::Result<u64> {
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(start))?;
        let mut reader = BufReader::with_capacity(256 * 1024, file);
        let mut pos = start;
        let mut line = Vec::new();
        loop {
            line.clear();
            let n = reader.read_until(b'\n', &mut line)?;
            if n == 0 || line.last() != Some(&b'\n') {
                return Ok(pos); // end, or a line still being written
            }
            pos += n as u64;
            if let Some((key, at, counts)) = claude_reply(&line) {
                if at >= since {
                    self.entries.entry(key).or_insert((at, counts));
                }
            }
        }
    }
}

fn jsonl_files(dir: &Path, out: &mut Vec<(PathBuf, u64, u64)>, depth: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() && depth < 3 {
            jsonl_files(&path, out, depth + 1);
        } else if meta.is_file() && path.extension().is_some_and(|e| e == "jsonl") {
            let modified = meta.modified().map(ms).unwrap_or(0);
            out.push((path, modified, meta.len()));
        }
    }
}

/// An assistant reply's id, time and tokens, from one transcript line.
fn claude_reply(line: &[u8]) -> Option<(String, u64, TokenCounts)> {
    // Cheap test before parsing: most lines are not replies with usage.
    if !contains(line, b"\"usage\"") || !contains(line, b"\"assistant\"") {
        return None;
    }
    let v: Value = serde_json::from_slice(line).ok()?;
    if v.get("type")?.as_str()? != "assistant" {
        return None;
    }
    let message = v.get("message")?;
    let usage = message.get("usage")?;
    let n = |k: &str| usage.get(k).and_then(Value::as_u64).unwrap_or(0);
    let counts = TokenCounts {
        input: n("input_tokens"),
        output: n("output_tokens"),
        cache_write: n("cache_creation_input_tokens"),
        cache_read: n("cache_read_input_tokens"),
    };
    let at = parse_time_ms(v.get("timestamp")?.as_str()?)?;
    let id = message.get("id").and_then(Value::as_str).unwrap_or("");
    let request = v.get("requestId").and_then(Value::as_str).unwrap_or("");
    let key = if id.is_empty() && request.is_empty() {
        v.get("uuid")?.as_str()?.to_owned()
    } else {
        format!("{id}:{request}")
    };
    Some((key, at, counts))
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    memchr::memmem::find(hay, needle).is_some()
}

// ---------- agy ----------

#[derive(Default)]
struct AgyScan {
    files: HashMap<PathBuf, AgyFile>,
}

struct AgyFile {
    /// Latest modification of the database and its write-ahead log.
    modified: u64,
    entries: Vec<(u64, TokenCounts)>,
}

impl AgyScan {
    fn scan(&mut self, dir: &Path, since: u64) {
        let Ok(list) = std::fs::read_dir(dir) else {
            self.files.clear();
            return;
        };
        let mut seen = Vec::new();
        for entry in list.flatten() {
            let path = entry.path();
            if path.extension().is_none_or(|e| e != "db") {
                continue;
            }
            let modified = [path.clone(), path.with_extension("db-wal")]
                .iter()
                .filter_map(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
                .map(ms)
                .max()
                .unwrap_or(0);
            if modified < since {
                continue;
            }
            seen.push(path.clone());
            if self.files.get(&path).is_some_and(|f| f.modified == modified) {
                continue;
            }
            match agy_generations(&path, modified) {
                Ok(entries) => {
                    self.files.insert(path, AgyFile { modified, entries });
                }
                Err(e) => tracing::debug!(path = %path.display(), "agy usage unreadable: {e}"),
            }
        }
        self.files.retain(|p, _| seen.contains(p));
    }
}

fn agy_generations(path: &Path, fallback_time: u64) -> rusqlite::Result<Vec<(u64, TokenCounts)>> {
    use rusqlite::{Connection, OpenFlags};
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    db.busy_timeout(Duration::from_millis(200))?;
    let mut times = Vec::new();
    let mut steps = db.prepare("SELECT metadata FROM steps WHERE step_type = 15 ORDER BY idx")?;
    for meta in steps.query_map([], |r| r.get::<_, Option<Vec<u8>>>(0))? {
        let at = meta?.as_deref().and_then(|m| pb::message(m, 1)).and_then(|t| pb::varint_field(t, 1));
        times.push(at.map(|s| s * 1000));
    }
    let mut out = Vec::new();
    let mut gens = db.prepare("SELECT data FROM gen_metadata ORDER BY idx")?;
    for (i, data) in gens.query_map([], |r| r.get::<_, Option<Vec<u8>>>(0))?.enumerate() {
        let Some(data) = data? else { continue };
        let Some(usage) = pb::message(&data, 1).and_then(|m| pb::message(m, 4)) else { continue };
        let n = |f| pb::varint_field(usage, f).unwrap_or(0);
        let counts = TokenCounts { input: n(2), output: n(3), cache_write: 0, cache_read: n(5) };
        if counts.total() == 0 {
            continue;
        }
        let at = times.get(i).copied().flatten().or_else(|| times.iter().rev().find_map(|t| *t));
        out.push((at.unwrap_or(fallback_time), counts));
    }
    Ok(out)
}

/// Just enough protobuf to read agy's metadata without its schema.
mod pb {
    fn varint(b: &[u8], i: &mut usize) -> Option<u64> {
        let mut v = 0u64;
        for shift in (0..64).step_by(7) {
            let byte = *b.get(*i)?;
            *i += 1;
            v |= u64::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return Some(v);
            }
        }
        None
    }

    enum Field<'a> {
        Varint(u64),
        Bytes(&'a [u8]),
        Other,
    }

    /// The first value of field `number`.
    fn find(b: &[u8], number: u64) -> Option<Field<'_>> {
        let mut i = 0;
        while i < b.len() {
            let key = varint(b, &mut i)?;
            let field = match key & 7 {
                0 => Field::Varint(varint(b, &mut i)?),
                1 => {
                    i += 8;
                    Field::Other
                }
                2 => {
                    let len = usize::try_from(varint(b, &mut i)?).ok()?;
                    let bytes = b.get(i..i.checked_add(len)?)?;
                    i += len;
                    Field::Bytes(bytes)
                }
                5 => {
                    i += 4;
                    Field::Other
                }
                _ => return None,
            };
            if key >> 3 == number {
                return Some(field);
            }
        }
        None
    }

    pub fn message(b: &[u8], number: u64) -> Option<&[u8]> {
        match find(b, number)? {
            Field::Bytes(bytes) => Some(bytes),
            _ => None,
        }
    }

    pub fn varint_field(b: &[u8], number: u64) -> Option<u64> {
        match find(b, number)? {
            Field::Varint(v) => Some(v),
            _ => None,
        }
    }
}

// ---------- Claude plan limits ----------

#[derive(Default)]
struct LimitsCache {
    last_try: Option<SystemTime>,
    live: Option<PlanLimits>,
    error: Option<String>,
}

impl LimitsCache {
    fn get(&mut self, cfg: &Config, now: u64) -> (Option<PlanLimits>, Option<String>) {
        let due = self.last_try.is_none_or(|t| t.elapsed().unwrap_or(LIMITS_EVERY) >= LIMITS_EVERY);
        if due {
            match claude_token(&cfg.claude_dir, now) {
                Some(token) => {
                    self.last_try = Some(SystemTime::now());
                    match fetch_limits(&token) {
                        Ok(limits) => {
                            self.live = Some(limits);
                            self.error = None;
                        }
                        Err(e) => {
                            tracing::debug!("plan limits: {e}");
                            self.error = Some("Plan limits unavailable (offline?)".into());
                        }
                    }
                }
                None => {
                    // Not signed in, or the token expired: claude refreshes it when it runs.
                    self.live = None;
                    self.error = None;
                }
            }
        }
        if let Some(live) = &self.live {
            return (Some(with_resets_applied(live.clone(), now)), self.error.clone());
        }
        let cached = cached_limits(cfg).map(|l| with_resets_applied(l, now));
        let note = match (&cached, &self.error) {
            (_, Some(e)) => Some(e.clone()),
            (Some(_), None) => Some("Plan limits as of claude's last check".into()),
            (None, None) => None,
        };
        (cached, note)
    }
}

/// A window whose reset time has passed starts again from zero.
fn with_resets_applied(mut limits: PlanLimits, now: u64) -> PlanLimits {
    for w in [&mut limits.five_hour, &mut limits.seven_day].into_iter().flatten() {
        if w.resets_at_ms.is_some_and(|t| t <= now) {
            w.used_percent = 0.0;
            w.resets_at_ms = None;
        }
    }
    limits
}

fn claude_token(claude_dir: &Path, now: u64) -> Option<String> {
    let text = std::fs::read_to_string(claude_dir.join(".credentials.json")).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    let oauth = v.get("claudeAiOauth")?;
    let expires = oauth.get("expiresAt").and_then(Value::as_u64).unwrap_or(0);
    if expires <= now + 60_000 {
        return None;
    }
    oauth.get("accessToken")?.as_str().map(str::to_owned)
}

fn fetch_limits(token: &str) -> Result<PlanLimits, String> {
    let agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(10))).build().new_agent();
    let body: Value = agent
        .get(USAGE_URL)
        .header("Authorization", &format!("Bearer {token}"))
        .header("anthropic-beta", "oauth-2025-04-20")
        .header("User-Agent", concat!("agentshub/", env!("CARGO_PKG_VERSION")))
        .call()
        .map_err(|e| e.to_string())?
        .body_mut()
        .read_json()
        .map_err(|e| e.to_string())?;
    Ok(limits_from(&body, true))
}

/// Claude caches the last limits it saw in `.claude.json` (`cachedUsageUtilization`).
fn cached_limits(cfg: &Config) -> Option<PlanLimits> {
    let text = std::fs::read_to_string(&cfg.claude_state).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    let limits = limits_from(v.get("cachedUsageUtilization")?.get("utilization")?, false);
    (limits.five_hour.is_some() || limits.seven_day.is_some()).then_some(limits)
}

fn limits_from(v: &Value, live: bool) -> PlanLimits {
    let window = |key: &str| {
        let w = v.get(key)?;
        let used = w.get("utilization_precise").or_else(|| w.get("utilization"))?.as_f64()?;
        let resets = w.get("resets_at").and_then(Value::as_str).and_then(parse_time_ms);
        Some(LimitWindow { used_percent: used.clamp(0.0, 100.0), resets_at_ms: resets })
    };
    PlanLimits { five_hour: window("five_hour"), seven_day: window("seven_day"), live }
}

// ---------- time ----------

fn ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn now_ms() -> u64 {
    ms(SystemTime::now())
}

/// Start of today in the local time zone.
fn local_midnight_ms(now: u64) -> u64 {
    let secs = (now / 1000) as libc::time_t;
    // SAFETY: localtime_r only writes into the struct we pass.
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    if unsafe { libc::localtime_r(&secs, &mut tm) }.is_null() {
        return now - now % 86_400_000;
    }
    let since_midnight = (tm.tm_hour as u64 * 3600 + tm.tm_min as u64 * 60 + tm.tm_sec as u64) * 1000;
    now.saturating_sub(since_midnight + now % 1000)
}

/// RFC 3339 (`2026-12-14T08:55:36.305Z`, `…+00:00`) to milliseconds since the epoch.
fn parse_time_ms(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    let num = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    if b.len() < 19 || b[4] != b'-' || b[10] != b'T' {
        return None;
    }
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, mi, sec) = (num(11..13)?, num(14..16)?, num(17..19)?);
    let mut i = 19;
    let mut millis = 0i64;
    if b.get(i) == Some(&b'.') {
        i += 1;
        let start = i;
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        let frac = &s[start..i];
        millis = format!("{frac:0<3}")[..3].parse().ok()?;
    }
    let offset_min = match b.get(i) {
        Some(b'Z') | None => 0,
        Some(sign @ (b'+' | b'-')) => {
            let (oh, om) = (num(i + 1..i + 3)?, num(i + 4..i + 6)?);
            let m = oh * 60 + om;
            if *sign == b'+' { m } else { -m }
        }
        _ => return None,
    };
    // Days from 1970-01-01 (Howard Hinnant's days_from_civil).
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * (if mo > 2 { mo - 3 } else { mo + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + h * 3600 + mi * 60 + sec - offset_min * 60;
    u64::try_from(secs * 1000 + millis).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_times() {
        assert_eq!(parse_time_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_time_ms("2026-12-14T08:55:36.305Z"), Some(1_797_238_536_305));
        assert_eq!(parse_time_ms("2026-12-14T13:00:00.026006+00:00"), Some(1_797_253_200_026));
        assert_eq!(parse_time_ms("2026-12-14T14:00:00+01:00"), Some(1_797_253_200_000));
        assert_eq!(parse_time_ms("yesterday"), None);
    }

    fn reply(id: &str, req: &str, ts: &str, input: u64, output: u64) -> String {
        json!({"type": "assistant", "timestamp": ts, "requestId": req,
               "message": {"id": id, "usage": {"input_tokens": input, "output_tokens": output,
                           "cache_creation_input_tokens": 10, "cache_read_input_tokens": 100}}})
        .to_string()
    }

    #[test]
    fn claude_replies_count_once_and_files_are_read_incrementally() {
        let dir = tempfile::tempdir().unwrap();
        let projects = dir.path().join("projects/-p");
        std::fs::create_dir_all(&projects).unwrap();
        let file = projects.join("s.jsonl");
        let now = now_ms();
        let recent = "2099-01-01T00:00:00Z"; // always within the window
        let lines = [
            reply("m1", "r1", recent, 5, 7),
            reply("m1", "r1", recent, 5, 7), // same reply, another content block
            json!({"type": "user", "message": {"content": "hi"}}).to_string(),
            reply("m0", "r0", "2000-01-01T00:00:00Z", 1000, 1000), // too old
        ];
        std::fs::write(&file, lines.join("\n") + "\n").unwrap();
        let mut scan = ClaudeScan::default();
        scan.scan(&dir.path().join("projects"), now - WEEK_MS);
        let (_, week) = sum(scan.entries.values(), now, now - WEEK_MS);
        assert_eq!(week, TokenCounts { input: 5, output: 7, cache_write: 10, cache_read: 100 });

        // Appended: a new reply, and half a line still being written.
        let mut text = std::fs::read_to_string(&file).unwrap();
        text += &(reply("m2", "r2", recent, 1, 1) + "\n");
        text += r#"{"type":"assistant","#;
        std::fs::write(&file, &text).unwrap();
        scan.scan(&dir.path().join("projects"), now - WEEK_MS);
        let (_, week) = sum(scan.entries.values(), now, now - WEEK_MS);
        assert_eq!((week.input, week.output), (6, 8));
        assert_eq!(scan.offsets[&file], (text.len() - r#"{"type":"assistant","#.len()) as u64);
    }

    fn pb_varint(mut v: u64, out: &mut Vec<u8>) {
        loop {
            let byte = (v & 0x7f) as u8;
            v >>= 7;
            if v == 0 {
                out.push(byte);
                return;
            }
            out.push(byte | 0x80);
        }
    }

    fn pb_field(number: u64, value: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        pb_varint(number << 3 | 2, &mut out);
        pb_varint(value.len() as u64, &mut out);
        out.extend_from_slice(value);
        out
    }

    fn pb_num(number: u64, v: u64) -> Vec<u8> {
        let mut out = Vec::new();
        pb_varint(number << 3, &mut out);
        pb_varint(v, &mut out);
        out
    }

    #[test]
    fn agy_generations_from_sqlite() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.db");
        let db = rusqlite::Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE steps (idx integer, step_type integer, metadata blob);
             CREATE TABLE gen_metadata (idx integer, data blob, size integer);",
        )
        .unwrap();
        let step = |idx: i64, kind: i64, secs: u64| {
            let meta = pb_field(1, &pb_num(1, secs));
            db.execute("INSERT INTO steps VALUES (?1, ?2, ?3)", rusqlite::params![idx, kind, meta]).unwrap();
        };
        step(0, 101, 1_000);
        step(1, 15, 2_000);
        step(2, 132, 2_500);
        step(3, 15, 3_000);
        let generation = |idx: i64, counts: &[(u64, u64)]| {
            let usage: Vec<u8> = counts.iter().flat_map(|(f, v)| pb_num(*f, *v)).collect();
            let mut inner = pb_num(1, 1530); // other fields come first
            inner.extend(pb_field(4, &usage));
            inner.extend(pb_field(21, b"Gemini"));
            let data = [pb_field(2, b""), pb_field(1, &inner)].concat();
            db.execute("INSERT INTO gen_metadata VALUES (?1, ?2, 0)", rusqlite::params![idx, data]).unwrap();
        };
        generation(0, &[(1, 1530), (2, 2459), (3, 306), (6, 24), (9, 205), (10, 101)]);
        generation(1, &[(1, 1530), (2, 2824), (3, 310), (5, 775)]);
        generation(2, &[(1, 1530)]); // no usage: skipped
        drop(db);

        let got = agy_generations(&path, 42).unwrap();
        assert_eq!(
            got,
            vec![
                (2_000_000, TokenCounts { input: 2459, output: 306, cache_write: 0, cache_read: 0 }),
                (3_000_000, TokenCounts { input: 2824, output: 310, cache_write: 0, cache_read: 775 }),
            ]
        );
    }

    #[test]
    fn limits_from_the_endpoint_and_resets() {
        let body = json!({
            "five_hour": {"utilization": 20.0, "utilization_precise": 19.6, "resets_at": "2026-12-14T13:00:00.026006+00:00"},
            "seven_day": {"utilization": 21.0, "resets_at": "2099-12-18T14:00:00+00:00"},
            "seven_day_opus": null
        });
        let limits = limits_from(&body, true);
        assert_eq!(limits.five_hour.as_ref().unwrap().used_percent, 19.6);
        let after_reset = with_resets_applied(limits, 1_797_253_200_027);
        assert_eq!(after_reset.five_hour.unwrap().used_percent, 0.0);
        assert_eq!(after_reset.seven_day.unwrap().used_percent, 21.0);
    }

    #[test]
    fn an_expired_token_is_not_used() {
        let dir = tempfile::tempdir().unwrap();
        let creds = |expires: u64| {
            let v = json!({"claudeAiOauth": {"accessToken": "tok", "expiresAt": expires}});
            std::fs::write(dir.path().join(".credentials.json"), v.to_string()).unwrap();
        };
        creds(1_000);
        assert_eq!(claude_token(dir.path(), 2_000_000), None);
        creds(10_000_000);
        assert_eq!(claude_token(dir.path(), 2_000_000).as_deref(), Some("tok"));
    }

    #[test]
    fn local_midnight_is_today() {
        let now = now_ms();
        let midnight = local_midnight_ms(now);
        assert!(midnight <= now && now - midnight < 86_400_000 + 3_600_000);
    }
}
