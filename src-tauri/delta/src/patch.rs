use bzip2::read::BzDecoder;
use std::io::{self, ErrorKind::InvalidData, Read};

// BSDIFF40 integers are little-endian sign-magnitude, not two's complement.
fn number(input: &mut impl Read) -> io::Result<i64> {
    let mut raw = [0; 8];
    input.read_exact(&mut raw)?;
    let negative = raw[7] & 128 != 0;
    raw[7] &= 127;
    let value = i64::from_le_bytes(raw);
    Ok(if negative { -value } else { value })
}
fn length(input: &mut impl Read) -> io::Result<usize> {
    number(input)?.try_into().map_err(|_| InvalidData.into())
}
pub(super) fn apply(base: &[u8], bytes: &[u8], size: usize) -> io::Result<Vec<u8>> {
    if !bytes.starts_with(b"BSDIFF40") || size == 0 || size > super::MAX_FILE as usize {
        return Err(InvalidData.into());
    }
    let mut input = &bytes[8..];
    let controls = length(&mut input)?;
    let differences = length(&mut input)?;
    if length(&mut input)? != size {
        return Err(InvalidData.into());
    }
    let (a, rest) = input.split_at_checked(controls).ok_or(InvalidData)?;
    let (b, c) = rest.split_at_checked(differences).ok_or(InvalidData)?;
    let (mut control, mut diff, mut extra) =
        (BzDecoder::new(a), BzDecoder::new(b), BzDecoder::new(c));
    let mut output = vec![0; size];
    let (mut pos, mut old) = (0usize, 0i64);
    // Bound control work independently of output size, including zero-length seeks.
    for _ in 0..1_000_000 {
        if pos == size {
            for stream in [&mut control, &mut diff, &mut extra] {
                if stream.read(&mut [0])? != 0 {
                    return Err(InvalidData.into());
                }
            }
            return Ok(output);
        }
        let n = length(&mut control)?;
        let m = length(&mut control)?;
        let seek = number(&mut control)?;
        if n > size - pos || m > size - pos - n || old.unsigned_abs() > super::MAX_FILE * 2 {
            return Err(InvalidData.into());
        }
        let chunk = &mut output[pos..pos + n];
        diff.read_exact(chunk)?;
        for (i, byte) in chunk.iter_mut().enumerate() {
            if let Some(prev) = base.get((old + i as i64) as usize) {
                *byte = byte.wrapping_add(*prev)
            }
        }
        pos += n;
        extra.read_exact(&mut output[pos..pos + m])?;
        pos += m;
        old = (old + n as i64).checked_add(seek).ok_or(InvalidData)?;
    }
    Err(InvalidData.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_bad_lengths_and_truncation() {
        for x in [0u64, 1, u64::MAX, i64::MAX as u64] {
            let mut p = b"BSDIFF40".to_vec();
            p.extend(x.to_le_bytes());
            p.extend([0; 8]);
            p.extend(12u64.to_le_bytes());
            assert!(apply(&[], &p, 12).is_err());
        }
    }
}
