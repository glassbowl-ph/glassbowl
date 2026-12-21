//! The draw log: the bundle's draw events are the `event` of each `draw.*` audit record, in
//! order, and replaying them follows the rules (`verify.py` `_check_draws`, `_replay`).

use super::bundle::{Bundle, Record};
use super::json::same_json;
use super::problem::Problem;
use crate::raffle::{Batch, Entry, RaffleError, replay_json};

pub fn draw_records<'b, 'a>(bundle: &'b Bundle<'a>) -> Vec<&'b Record<'a>> {
    bundle.audit.iter().filter(|r| r.is_draw()).collect()
}

pub fn check_draws(bundle: &Bundle) -> Result<(), Problem> {
    let logged = draw_records(bundle);
    if logged.len() != bundle.draws.len() {
        return Err(Problem::DrawLogLength {
            audit: logged.len(),
            draws: bundle.draws.len(),
        });
    }
    for (i, record) in logged.iter().enumerate() {
        if !same_json(record.payload.get("event"), Some(&bundle.draws[i])) {
            return Err(Problem::DrawLogAltered {
                draw: i + 1,
                seq: record.seq,
            });
        }
    }
    Ok(())
}

pub fn replay(bundle: &Bundle, entries: &[Entry]) -> Result<Vec<Batch>, Problem> {
    replay_json(bundle.raffle_id, entries, bundle.draws).map_err(|error| {
        // check_draws has matched the draw log to the audit log one for one, so an event's index
        // is also its draw record's.
        if let RaffleError::Replay(e) = &error
            && let Some(record) = e
                .event_index
                .and_then(|i| draw_records(bundle).get(i).copied())
        {
            return Problem::DrawRulesBroken {
                seq: record.seq,
                rule: e.code,
            };
        }
        Problem::ReplayFailed {
            message: error.to_string(),
        }
    })
}
