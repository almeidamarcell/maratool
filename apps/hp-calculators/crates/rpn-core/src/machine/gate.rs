//! The keyboard gate. Keys go through while the keyboard is open; while it
//! is locked (the result flicker, a pause, a solve getting ready) one key
//! waits, the last one pressed, and runs when the keyboard opens again.
//!
//! Locks nest: every lock is matched by an unlock, and the keyboard opens
//! when the last one is released.

use super::{Event, Machine};
use crate::KeyCode;

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct KeyGate {
    pub(crate) open: bool,
    /// The key waiting for the keyboard to open. A 0 key never waits (it
    /// clears the waiting key instead).
    pub(crate) waiting: Option<KeyCode>,
    /// Unlocks minus locks; the keyboard is open at 1 and above.
    pub(crate) level: i32,
}

impl Machine {
    /// Every key press enters here.
    pub(crate) fn press(&mut self, key: KeyCode) {
        if !self.gate.open {
            self.gate.waiting = (key != 0).then_some(key);
            return;
        }
        self.take_key(key);
    }

    /// Runs a key that got through the gate.
    pub(crate) fn take_key(&mut self, key: KeyCode) {
        self.gate.waiting = None;
        self.key_pressed(key);
    }

    fn open_keyboard(&mut self) {
        self.gate.open = true;
        if let Some(key) = self.gate.waiting.take() {
            self.next_tick(Event::WaitingKey(key));
        }
    }

    /// Locks the keyboard one level deeper.
    pub(crate) fn lock_keys(&mut self) {
        self.gate.level -= 1;
        if self.gate.level == 0 {
            self.gate.open = false;
        }
    }

    /// Releases one lock; the keyboard opens when the level reaches 1.
    pub(crate) fn unlock_keys(&mut self) {
        self.gate.level += 1;
        if self.gate.level == 1 {
            self.open_keyboard();
        }
    }
}
