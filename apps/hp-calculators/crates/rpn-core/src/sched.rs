//! Virtual-time timer queue with JavaScript `setTimeout`/`setInterval`
//! ordering: earliest due time first, ties in insertion order. The engine has
//! no clock of its own; the host moves time forward with `set_now`.

use std::collections::{BTreeMap, HashMap};

pub type TimerId = u64;

/// Result of pumping due timers.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Pump {
    /// Nothing is scheduled.
    Idle,
    /// Nothing is due now; the next timer fires at this virtual time.
    NextAt(f64),
    /// The event budget ran out while timers were still due.
    Yielded,
}

struct Entry<E> {
    id: TimerId,
    due: f64,
    event: E,
    period: Option<f64>,
}

pub struct TimerQueue<E> {
    now: f64,
    next_id: TimerId,
    next_seq: u64,
    // Key: (due as ordered bits, insertion sequence). Due times are never
    // negative, so the IEEE bit pattern orders like the value.
    entries: BTreeMap<(u64, u64), Entry<E>>,
    keys: HashMap<TimerId, (u64, u64)>,
}

impl<E: Clone> Default for TimerQueue<E> {
    fn default() -> Self {
        Self::new()
    }
}

impl<E: Clone> TimerQueue<E> {
    pub fn new() -> Self {
        Self {
            now: 0.0,
            next_id: 1,
            next_seq: 0,
            entries: BTreeMap::new(),
            keys: HashMap::new(),
        }
    }

    pub fn now(&self) -> f64 {
        self.now
    }

    /// Moves virtual time forward. Never moves it backwards.
    pub fn set_now(&mut self, t: f64) {
        if t > self.now {
            self.now = t;
        }
    }

    /// One-shot timer, like `setTimeout`. Negative or NaN delays count as 0.
    pub fn schedule(&mut self, delay_ms: f64, event: E) -> TimerId {
        self.insert(delay_ms, event, None)
    }

    /// Repeating timer, like `setInterval`.
    pub fn schedule_every(&mut self, period_ms: f64, event: E) -> TimerId {
        let period = sanitize(period_ms);
        self.insert(period, event, Some(period))
    }

    /// Like `clearTimeout`/`clearInterval`; unknown ids are ignored.
    pub fn cancel(&mut self, id: TimerId) {
        if let Some(key) = self.keys.remove(&id) {
            self.entries.remove(&key);
        }
    }

    /// Removes and returns the earliest timer due at or before `now`.
    /// Interval timers are re-armed at `due + period`.
    pub fn pop_due(&mut self) -> Option<(TimerId, E)> {
        let (&key, entry) = self.entries.iter().next()?;
        if entry.due > self.now {
            return None;
        }
        let entry = self.entries.remove(&key)?;
        self.keys.remove(&entry.id);
        if let Some(period) = entry.period {
            let seq = self.bump_seq();
            let due = entry.due + period;
            let key = (due.to_bits(), seq);
            self.keys.insert(entry.id, key);
            self.entries.insert(
                key,
                Entry {
                    id: entry.id,
                    due,
                    event: entry.event.clone(),
                    period: Some(period),
                },
            );
        }
        Some((entry.id, entry.event))
    }

    /// Removes and returns the earliest timer due at or before `target`,
    /// moving `now` to that timer's due time first, so anything it schedules
    /// counts from when it fired (as in a browser).
    pub fn pop_due_by(&mut self, target: f64) -> Option<(TimerId, E)> {
        let due = self.next_due()?;
        if due > target {
            return None;
        }
        self.set_now(due);
        self.pop_due()
    }

    pub fn next_due(&self) -> Option<f64> {
        self.entries.values().next().map(|e| e.due)
    }

    /// Pending timers in firing order, for traces.
    pub fn pending(&self) -> Vec<(f64, E)> {
        self.entries
            .values()
            .map(|e| (e.due, e.event.clone()))
            .collect()
    }

    fn insert(&mut self, delay_ms: f64, event: E, period: Option<f64>) -> TimerId {
        let due = self.now + sanitize(delay_ms);
        let id = self.next_id;
        self.next_id += 1;
        let seq = self.bump_seq();
        let key = (due.to_bits(), seq);
        self.keys.insert(id, key);
        self.entries.insert(
            key,
            Entry {
                id,
                due,
                event,
                period,
            },
        );
        id
    }

    fn bump_seq(&mut self) -> u64 {
        self.next_seq += 1;
        self.next_seq
    }
}

fn sanitize(delay_ms: f64) -> f64 {
    if delay_ms.is_nan() || delay_ms < 0.0 {
        0.0
    } else {
        delay_ms + 0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_by_due_then_insertion() {
        let mut q = TimerQueue::new();
        q.schedule(10.0, "b");
        q.schedule(0.0, "a1");
        q.schedule(0.0, "a2");
        q.set_now(10.0);
        let order: Vec<_> = std::iter::from_fn(|| q.pop_due().map(|(_, e)| e)).collect();
        assert_eq!(order, ["a1", "a2", "b"]);
    }

    #[test]
    fn cancel_and_intervals() {
        let mut q = TimerQueue::new();
        let id = q.schedule(5.0, "x");
        q.cancel(id);
        let every = q.schedule_every(250.0, "blink");
        q.set_now(600.0);
        assert_eq!(q.pop_due().map(|(_, e)| e), Some("blink")); // due 250
        assert_eq!(q.pop_due().map(|(_, e)| e), Some("blink")); // due 500
        assert_eq!(q.pop_due(), None);
        assert_eq!(q.next_due(), Some(750.0));
        q.cancel(every);
        assert_eq!(q.next_due(), None);
    }

    #[test]
    fn time_never_goes_backwards_and_bad_delays_are_zero() {
        let mut q = TimerQueue::new();
        q.set_now(100.0);
        q.set_now(50.0);
        assert_eq!(q.now(), 100.0);
        q.schedule(f64::NAN, "n");
        q.schedule(-5.0, "m");
        assert_eq!(q.next_due(), Some(100.0));
        assert_eq!(q.pending(), vec![(100.0, "n"), (100.0, "m")]);
    }

    #[test]
    fn interval_ids_stay_cancellable_after_firing() {
        let mut q = TimerQueue::new();
        let every = q.schedule_every(10.0, "tick");
        q.set_now(10.0);
        assert!(q.pop_due().is_some());
        q.cancel(every);
        q.set_now(100.0);
        assert_eq!(q.pop_due(), None);
    }

    #[test]
    fn cancelling_unknown_id_is_a_no_op() {
        let mut q: TimerQueue<&str> = TimerQueue::new();
        q.cancel(42);
        assert_eq!(q.next_due(), None);
    }

    #[test]
    fn chained_timers_run_at_their_own_due_times() {
        // A 100 ms timer that re-schedules itself, like a program step.
        let mut q = TimerQueue::new();
        q.schedule(100.0, "step");
        let target = q.now() + 1000.0;
        let mut fired = Vec::new();
        while let Some((_, e)) = q.pop_due_by(target) {
            fired.push(q.now());
            q.schedule(100.0, e);
        }
        q.set_now(target);
        assert_eq!(
            fired,
            (1..=10).map(|i| f64::from(i) * 100.0).collect::<Vec<_>>()
        );
        assert_eq!(q.next_due(), Some(1100.0));
        assert_eq!(q.now(), 1000.0);
    }
}
