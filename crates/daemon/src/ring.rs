use std::collections::VecDeque;

/// Bounded byte buffer keeping the most recent output of a session.
pub struct Ring {
    buf: VecDeque<u8>,
    cap: usize,
    wrapped: bool,
}

impl Ring {
    pub fn new(cap: usize) -> Self {
        Self { buf: VecDeque::new(), cap: cap.max(1), wrapped: false }
    }

    pub fn push(&mut self, data: &[u8]) {
        if data.len() >= self.cap {
            self.buf.clear();
            self.buf.extend(&data[data.len() - self.cap..]);
            self.wrapped = true;
            return;
        }
        let overflow = (self.buf.len() + data.len()).saturating_sub(self.cap);
        if overflow > 0 {
            self.buf.drain(..overflow);
            self.wrapped = true;
        }
        self.buf.extend(data);
    }

    /// Contents for replay. Once old data has been dropped, the replay starts after the
    /// first newline so it never begins in the middle of an escape sequence or line.
    pub fn snapshot(&self) -> Vec<u8> {
        let (a, b) = self.buf.as_slices();
        let mut out = Vec::with_capacity(self.buf.len());
        out.extend_from_slice(a);
        out.extend_from_slice(b);
        if self.wrapped {
            if let Some(p) = out.iter().position(|&c| c == b'\n') {
                out.drain(..=p);
            }
        }
        out
    }

    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_everything_under_capacity() {
        let mut r = Ring::new(16);
        r.push(b"hello ");
        r.push(b"world");
        assert_eq!(r.snapshot(), b"hello world");
    }

    #[test]
    fn drops_oldest_and_realigns_on_newline() {
        let mut r = Ring::new(10);
        r.push(b"aaaa\nbbbb\n");
        r.push(b"cc");
        assert_eq!(r.len(), 10);
        // "aa\nbbbb\ncc" -> starts after the first newline
        assert_eq!(r.snapshot(), b"bbbb\ncc");
    }

    #[test]
    fn oversized_chunk_keeps_tail() {
        let mut r = Ring::new(4);
        r.push(b"0123456789");
        assert_eq!(r.len(), 4);
        assert_eq!(r.snapshot(), b"6789");
    }
}
