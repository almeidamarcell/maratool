//! Focused checks of the HP-12C behaviors most likely to go wrong, on top of
//! the full session replays: solver errors after the "running" pause, keys
//! pressed during that pause, IRR errors and statistics errors.

mod common;

use common::{Step, fixture, replay_steps};
use rpn_core::Model;

fn steps(session: &str) -> Vec<Step> {
    let mut out = Vec::new();
    let skipped = replay_steps(Model::Hp12c, &fixture(Model::Hp12c, session), |s| {
        out.push(s)
    });
    assert!(
        skipped.is_empty(),
        "{session}: math never computed: {skipped:?}"
    );
    out
}

fn got_display(s: &Step) -> &str {
    s.got_display()
}

const FINANCIAL: [&str; 5] = ["fin.n", "fin.i", "fin.pv", "fin.pmt", "fin.fv"];

fn assert_same(s: &Step) {
    assert!(
        s.diffs.is_empty(),
        "command #{} `{}`:\n  {}",
        s.index,
        s.cmd,
        s.diffs.join("\n  ")
    );
}

/// The steps where a "running" pause starts (a key press that shows it)
/// paired with the first step after the pause ended.
fn running_pauses(steps: &[Step]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    for i in 1..steps.len() {
        let starts = steps[i].cmd.starts_with("key")
            && steps[i].want_display() == "running"
            && steps[i - 1].want_display() != "running";
        if !starts {
            continue;
        }
        if let Some(end) = (i + 1..steps.len()).find(|&j| steps[j].want_display() != "running") {
            out.push((i, end));
        }
    }
    out
}

/// Solves that fail: the same pause, then the error, with the financial
/// registers as they were before the key.
fn check_solver_errors(steps: &[Step], codes: &[&str], min_cases: usize) {
    let mut seen = Vec::new();
    for (start, end) in running_pauses(steps) {
        let (s, e) = (&steps[start], &steps[end]);
        let want = e.want_display();
        if !want.starts_with("ERROR") {
            continue;
        }
        seen.push(want.to_string());
        assert_same(s);
        assert_same(e);
        assert_eq!(got_display(s), "running", "#{}", s.index);
        assert_eq!(got_display(e), want, "#{}", e.index);
        assert_eq!(e.got_field("error"), e.want_field("error"));
        let before = &steps[start - 1];
        for f in FINANCIAL.into_iter().chain(["stack.x"]) {
            assert_eq!(e.got_field(f), before.want_field(f), "#{} {f}", e.index);
        }
    }
    for code in codes {
        assert!(
            seen.iter().any(|d| d == code),
            "no {code} in the session: {seen:?}"
        );
    }
    assert!(seen.len() >= min_cases, "only {} cases", seen.len());
}

#[test]
fn tvm_errors_match() {
    check_solver_errors(&steps("tvm"), &["ERROR 5"], 12);
}

#[test]
fn tvm_key_during_running() {
    let steps = steps("tvm");
    let mut cases = 0;
    for (start, end) in running_pauses(&steps) {
        let during = &steps[start + 1..end];
        let buffered: Vec<&Step> = during.iter().filter(|s| s.cmd.starts_with("key")).collect();
        if buffered.is_empty() {
            continue;
        }
        cases += 1;
        // While the pause lasts the key changes nothing that shows.
        for s in &buffered {
            assert_same(s);
            assert_eq!(got_display(s), "running", "#{}", s.index);
            for f in FINANCIAL {
                assert_eq!(
                    s.got_field(f),
                    steps[start].want_field(f),
                    "#{} {f}",
                    s.index
                );
            }
        }
        // After the pause the buffered key has run.
        for s in &steps[end..(end + 2).min(steps.len())] {
            assert_same(s);
        }
    }
    assert!(cases >= 10, "only {cases} cases");
}

#[test]
fn irr_errors_match() {
    check_solver_errors(&steps("cashflow"), &["ERROR 3", "ERROR 7"], 8);
}

#[test]
fn stats_errors_match() {
    let steps = steps("stats");
    let mut cases = 0;
    for i in 1..steps.len() {
        let s = &steps[i];
        let before = &steps[i - 1];
        let raised = s.cmd.starts_with("key")
            && s.want_display() == "ERROR 2"
            && before.want_display() != "ERROR 2";
        if !raised {
            continue;
        }
        cases += 1;
        assert_same(s);
        assert_eq!(got_display(s), "ERROR 2", "#{}", s.index);
        for field in ["stack.x", "stack.y", "stack.z", "stack.t", "regs"] {
            assert_eq!(
                s.got_field(field),
                before.want_field(field),
                "#{} {field}",
                s.index
            );
        }
    }
    assert!(cases >= 12, "only {cases} cases");
}
