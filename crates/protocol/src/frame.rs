use crate::SessionId;
use bytes::Bytes;
use serde::{de::DeserializeOwned, Serialize};
use std::io;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use uuid::Uuid;

pub const MAX_FRAME_LEN: usize = 16 * 1024 * 1024;

const KIND_JSON: u8 = 0;
const KIND_OUTPUT: u8 = 1;
const KIND_INPUT: u8 = 2;

#[derive(Debug, Clone, PartialEq)]
pub enum Frame {
    /// A `ClientMsg` or `ServerMsg` as JSON.
    Json(Bytes),
    /// Terminal output, daemon → client.
    Output { session: SessionId, data: Bytes },
    /// Keyboard input, client → daemon.
    Input { session: SessionId, data: Bytes },
}

impl Frame {
    pub fn json<T: Serialize>(value: &T) -> Frame {
        Frame::Json(Bytes::from(serde_json::to_vec(value).expect("protocol types serialize")))
    }

    pub fn decode_json<T: DeserializeOwned>(data: &[u8]) -> io::Result<T> {
        serde_json::from_slice(data).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
    }

    /// The frame without its length: `[u8 kind][16-byte session id, for terminal bytes][payload]`.
    /// A stream prefixes it with its length; a WebSocket message carries it as is.
    pub fn encode_body(&self) -> Vec<u8> {
        let (kind, session, data) = match self {
            Frame::Json(d) => (KIND_JSON, None, d),
            Frame::Output { session, data } => (KIND_OUTPUT, Some(session), data),
            Frame::Input { session, data } => (KIND_INPUT, Some(session), data),
        };
        let mut buf = Vec::with_capacity(1 + 16 + data.len());
        buf.push(kind);
        if let Some(id) = session {
            buf.extend_from_slice(id.as_bytes());
        }
        buf.extend_from_slice(data);
        buf
    }

    /// Reads a frame encoded by [`Frame::encode_body`].
    pub fn decode_body(buf: Bytes) -> io::Result<Frame> {
        if buf.is_empty() || buf.len() > MAX_FRAME_LEN {
            return Err(invalid(format!("bad frame length {}", buf.len())));
        }
        let kind = buf[0];
        let payload = buf.slice(1..);
        match kind {
            KIND_JSON => Ok(Frame::Json(payload)),
            KIND_OUTPUT | KIND_INPUT => {
                if payload.len() < 16 {
                    return Err(invalid("frame too short for a session id"));
                }
                let session = Uuid::from_slice(&payload[..16]).map_err(|e| invalid(e.to_string()))?;
                let data = payload.slice(16..);
                Ok(if kind == KIND_OUTPUT { Frame::Output { session, data } } else { Frame::Input { session, data } })
            }
            other => Err(invalid(format!("unknown frame kind {other}"))),
        }
    }
}

fn invalid(msg: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg.into())
}

/// Reads one frame. `Ok(None)` means the peer closed the stream cleanly.
pub async fn read_frame<R: AsyncRead + Unpin>(r: &mut R) -> io::Result<Option<Frame>> {
    let len = match r.read_u32().await {
        Ok(n) => n as usize,
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    };
    if len == 0 || len > MAX_FRAME_LEN {
        return Err(invalid(format!("bad frame length {len}")));
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).await?;
    Frame::decode_body(Bytes::from(buf)).map(Some)
}

pub async fn write_frame<W: AsyncWrite + Unpin>(w: &mut W, frame: &Frame) -> io::Result<()> {
    let body = frame.encode_body();
    if body.len() > MAX_FRAME_LEN {
        return Err(invalid(format!("frame of {} bytes exceeds the limit", body.len())));
    }
    let mut buf = Vec::with_capacity(4 + body.len());
    buf.extend_from_slice(&(body.len() as u32).to_be_bytes());
    buf.extend_from_slice(&body);
    w.write_all(&buf).await?;
    w.flush().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn frames_round_trip() {
        let id = Uuid::new_v4();
        let frames = vec![
            Frame::Json(Bytes::from_static(b"{\"a\":1}")),
            Frame::Output { session: id, data: Bytes::from_static(b"\x1b[31mhi\r\n") },
            Frame::Input { session: id, data: Bytes::new() },
        ];
        let mut wire = Vec::new();
        for f in &frames {
            write_frame(&mut wire, f).await.unwrap();
        }
        let mut rd = wire.as_slice();
        for f in &frames {
            assert_eq!(read_frame(&mut rd).await.unwrap().as_ref(), Some(f));
        }
        assert_eq!(read_frame(&mut rd).await.unwrap(), None);
    }

    #[test]
    fn bodies_round_trip() {
        let id = Uuid::new_v4();
        for f in [Frame::Json(Bytes::from_static(b"{}")), Frame::Output { session: id, data: Bytes::from_static(b"x") }] {
            assert_eq!(Frame::decode_body(Bytes::from(f.encode_body())).unwrap(), f);
        }
        assert!(Frame::decode_body(Bytes::new()).is_err());
        assert!(Frame::decode_body(Bytes::from_static(&[1, 2, 3])).is_err());
    }

    #[tokio::test]
    async fn rejects_oversized_length() {
        let wire = (u32::MAX).to_be_bytes();
        assert!(read_frame(&mut wire.as_slice()).await.is_err());
    }
}
