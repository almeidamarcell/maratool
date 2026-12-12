//! The display pipeline: what should be shown ([`Content`], formatted
//! lazily, when first drawn), the text drawn on the LCD and its cells, the
//! annunciators, the 25 ms flicker that blanks the display and locks the
//! keyboard after a result, and the 250 ms overflow blink.
//!
//! Holds of the display (an error, a pause, a value shown until the next
//! key) and a running program decide what is drawn over the content.

pub(crate) mod number;
pub(crate) mod segments;

use super::entry::Entry;
use super::settings::DisplaySettings;
use super::spec::{BLINK_MS, FLICKER_MS};
use super::status::Hold;
use super::{Event, Machine};
use crate::display::{Annunciator, Annunciators};
use crate::host::Host;
use crate::sched::TimerId;
use crate::{Model, ProgramMode};
use number::{format_entry, format_result_safe};
pub(crate) use number::{spacepad, zeropad};
use segments::CELLS;

/// What the display should show. Numbers are formatted only when shown.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Content {
    Text(String),
    /// A number, formatted with these settings.
    Number(f64, DisplaySettings),
    /// The number being keyed in.
    Entry(Entry, DisplaySettings),
}

impl Content {
    pub(crate) fn text(text: impl Into<String>) -> Self {
        Content::Text(text.into())
    }

    fn render(&self, model: Model, host: &dyn Host) -> String {
        match self {
            Content::Text(t) => t.clone(),
            Content::Number(v, settings) => format_result_safe(model, host, *v, settings),
            Content::Entry(entry, settings) => format_entry(model, host, entry, settings),
        }
    }
}

/// The overflow blink.
#[derive(Debug, Default)]
struct Blink {
    on: bool,
    timer: Option<TimerId>,
    /// The display is lit in the current half of the blink.
    lit: bool,
}

/// The LCD and its annunciators.
pub(crate) struct Lcd {
    content: Content,
    /// The text on the cells (`None` before the first draw).
    drawn: Option<String>,
    /// The prefix the keys have set, and the text drawn in the prefix
    /// annunciator (a hold shows its own word there).
    prefix_label: String,
    drawn_prefix: Option<String>,
    flicker: Option<TimerId>,
    blink: Blink,
    cells: [u16; CELLS],
    annunciators: Annunciators,
}

impl Lcd {
    pub(crate) fn new() -> Self {
        Self {
            content: Content::text(""),
            drawn: None,
            prefix_label: String::new(),
            drawn_prefix: None,
            flicker: None,
            blink: Blink::default(),
            cells: [0; CELLS],
            annunciators: Default::default(),
        }
    }

    pub(crate) fn cells(&self) -> [u16; CELLS] {
        self.cells
    }

    pub(crate) fn blinking(&self) -> bool {
        self.blink.on
    }

    pub(crate) fn annunciators(&self) -> &Annunciators {
        &self.annunciators
    }

    pub(crate) fn set_annunciator(&mut self, a: Annunciator, text: &str) {
        *self.annunciators.get_mut(a) = text.to_string();
    }

    /// The text of the content, without keeping the formatted text.
    pub(crate) fn peek_text(&self, model: Model, host: &dyn Host) -> String {
        self.content.render(model, host)
    }

    fn draw(&mut self, text: &str) {
        if self.drawn.as_deref() == Some(text) {
            return;
        }
        self.drawn = Some(text.to_string());
        self.cells = segments::cells(text);
    }

    fn draw_prefix(&mut self, text: &str) {
        if self.drawn_prefix.as_deref() != Some(text) {
            self.drawn_prefix = Some(text.to_string());
            self.set_annunciator(Annunciator::Prefix, text);
        }
    }
}

impl Machine {
    /// New content; `flicker` blanks the display and locks the keyboard for
    /// 25 ms first (a new result).
    pub(crate) fn set_content(&mut self, content: Content, flicker: bool) {
        self.update_lcd(Some(content), flicker);
    }

    /// Draws the current content again, as holds and runs decide.
    pub(crate) fn refresh_lcd(&mut self) {
        self.update_lcd(None, false);
    }

    fn update_lcd(&mut self, content: Option<Content>, flicker: bool) {
        let mut flicker_now = false;
        if let Some(c) = content {
            self.lcd.content = c;
            flicker_now = flicker && self.ready;
        }
        if let Some(id) = self.lcd.blink.timer.take() {
            self.timers.cancel(id);
        }
        if let Some(id) = self.lcd.flicker.take() {
            self.unlock_keys();
            self.timers.cancel(id);
        }
        if self.ready {
            match self.hold {
                Hold::Error(code) => {
                    flicker_now = false;
                    self.lcd.content = Content::text(format!("ERROR {code}"));
                }
                Hold::Pause => {
                    flicker_now = false;
                    self.lcd.draw_prefix("PAUSE");
                }
                Hold::UntilKey => {
                    flicker_now = false;
                    self.lcd.draw_prefix("Press");
                }
                Hold::Busy => flicker_now = false,
                Hold::None if self.run.mode == ProgramMode::StepPending => {
                    flicker_now = false;
                    self.lcd.draw_prefix("Press");
                }
                Hold::None => {
                    let label = self.lcd.prefix_label.clone();
                    self.lcd.draw_prefix(&label);
                    if self.program_busy() {
                        if self.modes.fast {
                            self.lcd.draw("running");
                            return;
                        }
                        flicker_now = false;
                    }
                }
            }
        }
        if flicker_now {
            self.lcd.draw("");
            self.lock_keys();
            let id = self.after(FLICKER_MS, Event::FlickerEnd);
            self.lcd.flicker = Some(id);
        } else {
            self.draw_content();
        }
    }

    /// Draws the content, starting the overflow blink when it is on.
    fn draw_content(&mut self) {
        if self.lcd.blink.on {
            self.lcd.blink.lit = true;
            let id = self.every(BLINK_MS, Event::BlinkToggle);
            self.lcd.blink.timer = Some(id);
        }
        let text = self.content_text();
        self.lcd.draw(&text);
    }

    pub(crate) fn flicker_end(&mut self) {
        self.lcd.flicker = None;
        self.unlock_keys();
        self.draw_content();
    }

    pub(crate) fn blink_toggle(&mut self) {
        self.lcd.blink.lit = !self.lcd.blink.lit;
        if self.lcd.blink.lit {
            let text = self.content_text();
            self.lcd.draw(&text);
        } else {
            self.lcd.draw("");
        }
    }

    /// The content's text, formatting it (once) if needed.
    fn content_text(&mut self) -> String {
        let text = self.lcd.content.render(self.model, self.host.as_ref());
        self.lcd.content = Content::Text(text.clone());
        text
    }

    pub(crate) fn set_blink(&mut self, on: bool) {
        self.lcd.blink.on = on;
        self.refresh_lcd();
    }

    /// Shows a number as a result (it flickers).
    pub(crate) fn show_number(&mut self, v: f64) {
        self.set_content(Content::Number(v, self.format), true);
    }

    /// Shows text that isn't a result (no flicker).
    pub(crate) fn show_text(&mut self, text: String) {
        self.set_content(Content::Text(text), false);
    }

    /// Shows text as a result (it flickers).
    pub(crate) fn show_result_text(&mut self, text: String) {
        self.set_content(Content::Text(text), true);
    }

    /// "running" while a solver waits to start.
    pub(crate) fn show_running(&mut self) {
        self.set_content(Content::text("running"), false);
    }

    /// Sets the prefix annunciator, unless a hold or a fast run owns it.
    pub(crate) fn show_prefix_label(&mut self, prefix: super::keys::Prefix) {
        let label = prefix.label();
        self.lcd.prefix_label = label.clone();
        let held = self.hold != Hold::None || self.run.mode == ProgramMode::StepPending;
        let fast_run = self.modes.fast && self.program_busy();
        if held || fast_run {
            return;
        }
        self.lcd.draw_prefix(&label);
    }
}
