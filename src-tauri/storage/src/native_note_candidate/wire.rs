//! Versioned fixture-only wire around the opted-in disposable candidate DB.
//! Nothing here is a registered Tauri command or a production workspace writer.

use super::{
    cas, encode_workspace, require_scope, valid_operation,
    Binding, CandidateError, NativeNoteCandidate, OptionalExtension, Result, Transaction,
    TransactionBehavior, Value, MAX_SAFE,
};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};

pub const FIXTURE_WIRE_VERSION: u8 = 1;
pub const FIXTURE_SNAPSHOT_MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_DEPTH: usize = 64;
const MAX_NODES: usize = 100_000;
const MAX_SAFE_DECIMAL: &[u8] = b"9007199254740991";

// Apply the byte cap in SQLite rather than allocating attacker-sized raw text first.
const HEAD_SQL: &str = "SELECT revision, CASE WHEN length(CAST(data AS BLOB)) <= ?1 THEN data END
                        FROM candidate_workspace WHERE slot=1";
const PENDING_SQL: &str = "SELECT CASE WHEN length(CAST(operation_id AS BLOB)) <= 96 THEN operation_id END, baseline_revision
                          FROM candidate_note_receipts WHERE generation=?1 AND acknowledged=0";

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixtureWireHead {
    pub version: u8,
    pub binding: Binding,
    pub revision: u64,
    pub snapshot_json: String,
    pub pending_operation_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FixtureWireOrdinary {
    pub version: u8,
    pub binding: Binding,
    pub revision: u64,
    pub snapshot_json: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixtureWireOrdinaryAck {
    pub version: u8,
    pub binding: Binding,
    pub revision: u64,
}

impl NativeNoteCandidate {
    /// Read actual stored text with binding, revision and receipt from one fresh
    /// SQLite snapshot. Boot may discover binding; later callers can pin it.
    pub fn read_fixture_wire_head(path: &Path, expected: Option<&Binding>) -> Result<FixtureWireHead> {
        let mut db = Self::reopen(path)?;
        let tx = db.0.transaction_with_behavior(TransactionBehavior::Deferred)?;
        let binding = super::read_binding(&tx)?;
        validate_binding(&binding)?;
        if let Some(scope) = expected {
            validate_binding(scope)?;
            if scope != &binding { return Err(CandidateError::StaleWorkspace); }
        }
        let (revision, snapshot_json) = bounded_head(&tx)?;
        parse_snapshot(&snapshot_json)?;
        let pending_operation_id = bounded_pending(&tx, &binding, revision)?;
        tx.commit()?;
        Ok(FixtureWireHead { version: FIXTURE_WIRE_VERSION, binding, revision, snapshot_json, pending_operation_id })
    }

    /// Strict ordinary snapshot CAS in the *fixture* lane. No scope or revision
    /// is replaced with a newer one at dispatch. A typed ACK is not readback.
    pub fn save_fixture_wire_ordinary(&mut self, request: FixtureWireOrdinary) -> Result<FixtureWireOrdinaryAck> {
        if request.version != FIXTURE_WIRE_VERSION { return Err(CandidateError::InvalidWorkspace); }
        validate_binding(&request.binding)?;
        if request.revision == 0 || request.revision >= MAX_SAFE {
            return Err(CandidateError::StaleRevision);
        }
        // Canonicalize for the existing native exact-note inverse baseline. Do
        // not return or compare native/raw digests as the renderer's JS hash.
        let encoded = encode_workspace(&parse_snapshot(&request.snapshot_json)?)?;
        parse_snapshot(&encoded)?;
        let tx = self.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_scope(&tx, &request.binding)?;
        let (current, raw) = bounded_head(&tx)?;
        if current != request.revision { return Err(CandidateError::StaleRevision); }
        if bounded_pending(&tx, &request.binding, current)?.is_some() {
            return Err(CandidateError::PendingVerification);
        }
        parse_snapshot(&raw)?; // Never silently repair/overwrite invalid existing wire data.
        let revision = cas(&tx, request.revision, &encoded)?;
        tx.commit()?;
        Ok(FixtureWireOrdinaryAck {
            version: FIXTURE_WIRE_VERSION, binding: request.binding, revision,
        })
    }
}

fn validate_binding(binding: &Binding) -> Result<()> {
    if binding.workspace_id.len() != 32
        || !binding.workspace_id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        || !(1..=MAX_SAFE).contains(&binding.generation)
    {
        return Err(CandidateError::InvalidWorkspace);
    }
    Ok(())
}

fn bounded_head(tx: &Transaction<'_>) -> Result<(u64, String)> {
    let (revision, raw): (u64, Option<String>) = tx.query_row(
        HEAD_SQL, [FIXTURE_SNAPSHOT_MAX_BYTES as i64], |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if !(1..=MAX_SAFE).contains(&revision) { return Err(CandidateError::InvalidWorkspace); }
    Ok((revision, raw.ok_or(CandidateError::InvalidWorkspace)?))
}

fn bounded_pending(tx: &Transaction<'_>, binding: &Binding, head_revision: u64) -> Result<Option<String>> {
    let pending: Option<(Option<String>, u64)> = tx.query_row(
        PENDING_SQL, [binding.generation], |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional()?;
    match pending {
        None => Ok(None),
        Some((Some(id), baseline)) if baseline != 0 && baseline.checked_add(1) == Some(head_revision)
            && valid_operation(&id) => Ok(Some(id)),
        _ => Err(CandidateError::InvalidWorkspace),
    }
}

fn parse_snapshot(raw: &str) -> Result<Value> {
    if raw.len() > FIXTURE_SNAPSHOT_MAX_BYTES { return Err(CandidateError::InvalidWorkspace); }
    // serde_json::Value alone would silently collapse repeated keys and rounded
    // decimal lexemes. Validate those before allowing it to build a Value.
    let mut scanner = Scanner { raw, at: 0, nodes: 0 };
    scanner.value(0)?;
    scanner.space();
    if scanner.at != raw.len() { return Err(CandidateError::InvalidWorkspace); }
    let value: Value = serde_json::from_str(raw).map_err(|_| CandidateError::InvalidWorkspace)?;
    if !value.get("subjects").is_some_and(Value::is_array) || !value.get("notes").is_some_and(Value::is_array) {
        return Err(CandidateError::InvalidWorkspace);
    }
    Ok(value)
}

struct Scanner<'a> {
    raw: &'a str,
    at: usize,
    nodes: usize,
}

impl Scanner<'_> {
    fn peek(&self) -> Option<u8> { self.raw.as_bytes().get(self.at).copied() }

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) { self.at += 1; }
    }

    fn eat(&mut self, ch: u8) -> bool {
        self.space();
        if self.peek() != Some(ch) { return false; }
        self.at += 1;
        true
    }

    fn string(&mut self) -> Result<String> {
        self.space();
        if self.peek() != Some(b'"') { return Err(CandidateError::InvalidWorkspace); }
        let start = self.at;
        self.at += 1;
        while let Some(ch) = self.peek() {
            self.at += 1;
            match ch {
                b'\\' => self.at += 1, // JSON parser validates exact escape syntax.
                b'"' => return serde_json::from_str(&self.raw[start..self.at])
                    .map_err(|_| CandidateError::InvalidWorkspace),
                _ => {}
            }
        }
        Err(CandidateError::InvalidWorkspace)
    }

    fn value(&mut self, depth: usize) -> Result<()> {
        self.nodes += 1;
        if depth > MAX_DEPTH || self.nodes > MAX_NODES { return Err(CandidateError::InvalidWorkspace); }
        self.space();
        match self.peek() {
            Some(b'"') => { self.string()?; }
            Some(b'{') => {
                self.at += 1;
                if self.eat(b'}') { return Ok(()); }
                let mut keys = HashSet::new();
                loop {
                    let key = self.string()?;
                    if key == "__proto__" || !keys.insert(key) || !self.eat(b':') {
                        return Err(CandidateError::InvalidWorkspace);
                    }
                    self.value(depth + 1)?;
                    if !self.eat(b',') { break; }
                }
                if !self.eat(b'}') { return Err(CandidateError::InvalidWorkspace); }
            }
            Some(b'[') => {
                self.at += 1;
                if self.eat(b']') { return Ok(()); }
                loop {
                    self.value(depth + 1)?;
                    if !self.eat(b',') { break; }
                }
                if !self.eat(b']') { return Err(CandidateError::InvalidWorkspace); }
            }
            Some(b't' | b'f' | b'n') => {
                let tail = &self.raw.as_bytes()[self.at..];
                let literal = [b"true".as_slice(), b"false".as_slice(), b"null".as_slice()]
                    .into_iter().find(|literal| tail.starts_with(literal)).ok_or(CandidateError::InvalidWorkspace)?;
                self.at += literal.len();
            }
            Some(b'-' | b'0'..=b'9') => {
                let start = self.at;
                while matches!(self.peek(), Some(b'-' | b'+' | b'0'..=b'9' | b'.' | b'e' | b'E')) { self.at += 1; }
                if !number_fits(&self.raw[start..self.at]) { return Err(CandidateError::InvalidWorkspace); }
            }
            _ => return Err(CandidateError::InvalidWorkspace),
        }
        Ok(())
    }
}

fn exponent_value(raw: &str) -> i64 {
    let (negative, digits) = if let Some(digits) = raw.strip_prefix('-') { (true, digits) }
        else { (false, raw.strip_prefix('+').unwrap_or(raw)) };
    let magnitude = digits.bytes().fold(0_i64, |value, byte| {
        value.saturating_mul(10).saturating_add(i64::from(byte.saturating_sub(b'0')))
    });
    if negative { -magnitude } else { magnitude }
}

fn number_fits(raw: &str) -> bool {
    let Ok(actual) = raw.parse::<f64>() else { return false; };
    if !actual.is_finite() || (actual == 0.0 && actual.is_sign_negative()) || actual.abs() > MAX_SAFE as f64 {
        return false;
    }
    let magnitude = raw.strip_prefix('-').unwrap_or(raw);
    let (mantissa, exponent) = magnitude.split_once(|c| c == 'e' || c == 'E').unwrap_or((magnitude, ""));
    let digits: Vec<u8> = mantissa.bytes().filter(|&b| b != b'.').collect();
    let Some(nonzero) = digits.iter().position(|&b| b != b'0') else { return true; };
    if actual == 0.0 { return false; }

    // Compare the decimal before f64 rounding. 9007199254740991.1, e.g.,
    // rounds into the safe range but was never losslessly in that range.
    let point = (mantissa.find('.').unwrap_or(mantissa.len()) as i64 - nonzero as i64)
        .saturating_add(exponent_value(exponent));
    match point.cmp(&(MAX_SAFE_DECIMAL.len() as i64)) {
        std::cmp::Ordering::Less => true,
        std::cmp::Ordering::Greater => false,
        std::cmp::Ordering::Equal => {
            let significant = &digits[nonzero..];
            let integer = significant.iter().copied().chain(std::iter::repeat(b'0')).take(MAX_SAFE_DECIMAL.len());
            match integer.cmp(MAX_SAFE_DECIMAL.iter().copied()) {
                std::cmp::Ordering::Less => true,
                std::cmp::Ordering::Greater => false,
                std::cmp::Ordering::Equal => significant.iter().skip(MAX_SAFE_DECIMAL.len()).all(|&b| b == b'0'),
            }
        }
    }
}
