//! The entry list: the one locked in before the first draw, leaf by leaf and by its root
//! (`verify.py` `_check_entries`).

use serde_json::Value;

use super::bundle::Bundle;
use super::json::same_json;
use super::problem::Problem;
use crate::hex;
use crate::merkle::{entry_leaf_from_hash, leaf_hash, merkle_root_from_hashes};
use crate::raffle::{Entry, EntryPrivate};

pub fn check_entries(bundle: &Bundle) -> Result<Vec<Entry>, Problem> {
    let frozen: Vec<_> = bundle
        .audit
        .iter()
        .filter(|r| r.record_type == "entries.frozen")
        .collect();
    let first_draw = bundle.audit.iter().find(|r| r.is_draw());
    if frozen.len() > 1 {
        return Err(Problem::EntriesFrozenTwice);
    }
    let (Some(locked), Some(entries)) = (frozen.first(), &bundle.entries) else {
        return match first_draw {
            Some(_) => Err(Problem::EntriesMissing),
            None => Ok(Vec::new()),
        };
    };
    if first_draw.is_some_and(|draw| draw.seq < locked.seq) {
        return Err(Problem::EntriesFrozenAfterDraw);
    }
    let count = Value::from(entries.count);
    let pool_root = Value::from(entries.pool_root);
    if !same_json(locked.payload.get("count"), Some(&count))
        || !same_json(locked.payload.get("poolRoot"), Some(&pool_root))
        || entries.list.len() as i64 != entries.count
    {
        return Err(Problem::EntriesNotAsFrozen);
    }
    let mut hashes = Vec::with_capacity(entries.list.len());
    for entry in &entries.list {
        let leaf = entry_leaf_from_hash(entry.id, entry.private_hash).map_err(|_| {
            Problem::EntryInvalid {
                entry_id: entry.id.to_owned(),
            }
        })?;
        let hashed = leaf_hash(&leaf);
        let expected = hex::encode(&hashed);
        if expected != entry.leaf_hash {
            return Err(Problem::EntryAltered {
                entry_id: entry.id.to_owned(),
                expected,
                actual: entry.leaf_hash.to_owned(),
            });
        }
        hashes.push(hashed);
    }
    if let Ok(root) = merkle_root_from_hashes(hashes) {
        let root = hex::encode(&root);
        if root != entries.pool_root {
            return Err(Problem::PoolRootMismatch {
                expected: root,
                actual: entries.pool_root.to_owned(),
            });
        }
    }
    Ok(entries
        .list
        .iter()
        .map(|e| Entry {
            id: e.id.to_owned(),
            private: EntryPrivate::Hash(e.private_hash.to_owned()),
        })
        .collect())
}
