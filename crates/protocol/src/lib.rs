//! Wire protocol shared by `agentshubd`, the `ahub` CLI and the desktop app.
//!
//! Transport: a stream (Unix socket today, WebSocket later) carrying frames:
//! `[u32 BE length][u8 kind][payload]`. JSON frames carry control messages,
//! binary frames carry terminal bytes so output is never base64-encoded.

pub mod activity;
pub mod client;
pub mod frame;
pub mod messages;
pub mod notice;
pub mod paths;

pub use frame::Frame;
pub use messages::*;
