//! Focused checks of the HP-15C behaviors most likely to go wrong, on top of
//! the full session replays: SOLVE that finds no root, keys pressed while
//! SOLVE or ∫ runs, the accuracy of ∫ and errors inside its integrand,
//! singular and mismatched matrices, and complex functions at their branch
//! cuts.

mod common;

use common::{Step, fixture, replay_steps, session_script};
use rpn_core::Model;
use serde_json::Value;

/// A replayed command with the comment of its line in the session script.
struct Annotated {
    step: Step,
    comment: String,
}

fn steps(session: &str) -> Vec<Annotated> {
    let mut comments = session_script(Model::Hp15c, session)
        .into_iter()
        .map(|(_, comment)| comment);
    let mut out = Vec::new();
    let skipped = replay_steps(Model::Hp15c, &fixture(Model::Hp15c, session), |s| {
        out.push(Annotated {
            step: s,
            comment: comments.next().unwrap_or_default(),
        })
    });
    assert!(
        skipped.is_empty(),
        "{session}: math never computed: {skipped:?}"
    );
    out
}

/// The first step after the command whose comment starts with `label`,
/// once the run it started has settled (its last `wait`).
fn settled_after<'a>(steps: &'a [Annotated], label: &str) -> &'a Annotated {
    let i = steps
        .iter()
        .position(|a| a.comment.starts_with(label))
        .unwrap_or_else(|| panic!("no command labeled {label:?}"));
    let mut j = i;
    while j + 1 < steps.len() && steps[j + 1].step.cmd.starts_with("wait") {
        j += 1;
    }
    &steps[j]
}

fn assert_same(a: &Annotated) {
    let s = &a.step;
    assert!(
        s.diffs.is_empty(),
        "command #{} `{}` ({}):\n  {}",
        s.index,
        s.cmd,
        a.comment,
        s.diffs.join("\n  ")
    );
}

fn got_num(s: &Step, field: &str) -> f64 {
    s.got_num(field)
}

fn got_display(s: &Step) -> &str {
    s.got_display()
}

/// The whole stack (X, Y, Z, T) as the engine has it.
fn stack(s: &Step) -> [f64; 4] {
    ["stack.x", "stack.y", "stack.z", "stack.t"].map(|f| got_num(s, f))
}

#[test]
fn solve_failure_modes() {
    let steps = steps("solve");
    let root = settled_after(&steps, "0 ENTER 2 f DIV A");
    assert_same(root);
    assert_eq!(stack(&root.step)[0], 1.4142135623830163);
    assert_eq!(stack(&root.step)[1], 1.414213562354732);

    // No root and a flat function: Error 8 after the whole search, with the
    // last estimates on the stack.
    for (label, want) in [
        ("0 ENTER 2 f DIV B", "ERROR 8"),
        ("0 ENTER 2 f DIV C", "ERROR 8"),
        // A pole: the search reaches x = 0 exactly and 1/x fails there.
        ("1 CHS ENTER 2 f DIV D", "ERROR 0"),
        ("0 ENTER 2 f DIV 5", "ERROR 0"),
        ("0 ENTER 2 f DIV 9", "ERROR 4"),
        ("0 ENTER 2 f DIV 1", "ERROR 7"),
    ] {
        let a = settled_after(&steps, label);
        assert_same(a);
        assert_eq!(got_display(&a.step), want, "{label}");
        assert_eq!(a.step.got_field("mode.program"), Value::from("run"));
        for f in ["error", "stack.x", "stack.y", "stack.z", "stack.t"] {
            assert_eq!(a.step.got_field(f), a.step.want_field(f), "{label}: {f}");
        }
    }
    let flat = settled_after(&steps, "0 ENTER 2 f DIV C");
    assert_eq!(stack(&flat.step)[..2], [1.3125, 1.375]);

    // A matrix guess fails at once.
    let m = settled_after(&steps, "f DIV A — matrix");
    assert_same(m);
}

#[test]
fn key_interrupts_solver() {
    let solve = steps("solve");
    // A key during the first pause of the function: buffered, then the run
    // stops after the pause with the guesses untouched.
    let first = solve
        .iter()
        .position(|a| a.comment.contains("during the first pause"))
        .expect("first interrupt");
    let pressed = &solve[first];
    assert_same(pressed);
    assert_eq!(
        pressed.step.got_field("mode.program"),
        Value::from("running"),
        "the key waits for the pause to end"
    );
    let after = &solve[first + 2];
    assert_same(after);
    assert_eq!(after.step.got_field("mode.program"), Value::from("run"));
    assert_eq!(stack(&after.step)[..3], [2.0, 0.0, 0.0]);
    assert_eq!(
        got_num(&after.step, "program.line"),
        got_num(&pressed.step, "program.line")
    );

    // Later in the search: the estimates so far, not the root.
    let fourth = solve
        .iter()
        .position(|a| a.comment.contains("during the fourth pause"))
        .expect("fourth interrupt");
    let after = &solve[fourth + 2];
    assert_same(after);
    assert_eq!(after.step.got_field("mode.program"), Value::from("run"));
    let finished = settled_after(&solve, "0 ENTER 2 f DIV 4 — left to finish");
    let x = stack(&after.step)[0];
    assert!(
        x != 2.0 && x != 1.4142135623830163,
        "stopped mid-search at {x}"
    );
    assert_same(finished);

    // ∫ interrupted during a pause of its integrand: X and Y are 0.
    let integrate = steps("integrate");
    let i = integrate
        .iter()
        .position(|a| a.comment.contains("pressed during the pause"))
        .expect("integrate interrupt");
    let after = &integrate[i + 2];
    assert_same(after);
    assert_eq!(after.step.got_field("mode.program"), Value::from("run"));
    assert_eq!(stack(&after.step)[..2], [0.0, 0.0]);
}

#[test]
fn integrate_accuracy_and_errors() {
    let steps = steps("integrate");
    // x² over [0, 1]: Simpson's rule is exact for it, so every display
    // setting gives the same result and error estimate.
    let x2: Vec<&Annotated> = steps
        .iter()
        .enumerate()
        .filter(|(_, a)| a.comment == "0 ENTER 1 f MUL A")
        .map(|(i, _)| {
            let mut j = i;
            while steps[j + 1].step.cmd.starts_with("wait") {
                j += 1;
            }
            &steps[j]
        })
        .collect();
    assert_eq!(x2.len(), 5, "FIX 2, FIX 4, FIX 9, SCI 6, ENG 3");
    for a in &x2 {
        assert_same(a);
        assert_eq!(
            stack(&a.step)[..2],
            [0.33333333333286974, 3.3114252081153e-14]
        );
    }
    // sin over [0, π]: more digits shown, more accurate.
    let sins: Vec<f64> = steps
        .iter()
        .enumerate()
        .filter(|(_, a)| a.comment == "0 ENTER g EEX f MUL B")
        .map(|(i, _)| {
            let mut j = i;
            while steps[j + 1].step.cmd.starts_with("wait") {
                j += 1;
            }
            assert_same(&steps[j]);
            got_num(&steps[j].step, "stack.y")
        })
        .collect();
    assert_eq!(sins.len(), 2);
    assert!(
        sins[1] < sins[0],
        "FIX 4 error {} < FIX 2 error {}",
        sins[1],
        sins[0]
    );

    // 1/x over [-1, 1] fails at the midpoint: Error 0, X and Y 0.
    let err = settled_after(&steps, "1 CHS ENTER 1 f MUL D");
    assert_same(err);
    assert_eq!(got_display(&err.step), "ERROR 0");
    assert_eq!(stack(&err.step)[..2], [0.0, 0.0]);
    let nested = settled_after(&steps, "0 ENTER 1 f MUL 4");
    assert_same(nested);
    assert_eq!(got_display(&nested.step), "ERROR 7");
    let missing = settled_after(&steps, "0 ENTER 1 f MUL 9");
    assert_eq!(got_display(&missing.step), "ERROR 4");
    // Integration inside SOLVE finds x²/2 = 2.
    let in_solve = settled_after(&steps, "1 ENTER 3 f DIV E");
    assert_same(in_solve);
    assert!((stack(&in_solve.step)[0] - 2.0).abs() < 1e-9);
}

#[test]
fn matrix_edge_cases() {
    let steps = steps("matrix");
    let find = |label: &str| {
        steps
            .iter()
            .find(|a| a.comment.contains(label))
            .unwrap_or_else(|| panic!("no {label:?}"))
    };
    // [[1,2],[2,4]] has no inverse; the result is huge instead of an error.
    let singular = find("singular: no error");
    assert_same(singular);
    assert_eq!(got_display(&singular.step), " C 2, 2");
    assert_eq!(
        singular.step.got_nums("matrix.C.values"),
        [-2e12, 1000000000000.5, 1e12, -5e11]
    );
    for (label, want) in [
        ("1x1 zero: Error 0", "ERROR 0"),
        ("non-square: Error 11", "ERROR 11"),
        ("dims differ: Error 11", "ERROR 11"),
        ("2x3 * 2x2: Error 11", "ERROR 11"),
        ("X is the result matrix: Error 11", "ERROR 11"),
        ("odd columns: Error 11", "ERROR 11"),
        ("SIN — Error 1", "ERROR 1"),
    ] {
        let a = find(label);
        assert_same(a);
        assert_eq!(got_display(&a.step), want, "{label}");
    }
    let det = find("determinant; C <- copy of A");
    assert_same(det);
    assert_eq!(got_num(&det.step, "stack.x"), -2.0);
}

#[test]
fn complex_branch_cuts() {
    let steps = steps("complex");
    let after = |label: &str| {
        let i = steps
            .iter()
            .position(|a| a.comment.contains(label))
            .unwrap_or_else(|| panic!("no {label:?}"));
        &steps[i]
    };
    let parts = |a: &Annotated| (got_num(&a.step, "stack.x"), got_num(&a.step, "imag.x"));
    let sqrt = steps
        .iter()
        .find(|a| a.step.cmd == "key 11" && a.step.got_field("imag.x") == 2)
        .expect("sqrt of -4");
    assert_same(sqrt);
    assert_eq!(parts(sqrt), (0.0, 2.0));
    let ln = after("LN(-1)");
    assert_same(ln);
    assert_eq!(parts(ln), (0.0, std::f64::consts::PI));
    for label in [
        "LN 0: Error 0",
        "1/0: Error 0",
        "0^0: Error 0",
        "atan(i): Error 0",
        "atanh(1): Error 0",
    ] {
        let a = after(label);
        assert_same(a);
        assert_eq!(got_display(&a.step), "ERROR 0", "{label}");
    }
    let asin = after("asin(2)");
    assert_same(asin);
    assert_eq!(
        parts(asin),
        (std::f64::consts::FRAC_PI_2, -1.3169578969248166)
    );
    let acos = after("acos(2)");
    assert_same(acos);
    assert_eq!(parts(acos), (0.0, 1.3169578969248164));
    // CF 8 leaves complex mode and clears every imaginary part: SF 8 shows
    // them all 0.
    let cf = after("CF 8 clears every imaginary part");
    assert_same(cf);
    assert_eq!(cf.step.got_field("mode.complex"), Value::Bool(false));
    assert_eq!(cf.step.got_field("imag.x"), Value::Null);
    let sf = steps
        .iter()
        .skip_while(|a| !a.comment.contains("CF 8 clears"))
        .find(|a| a.comment.contains("SF 8"))
        .expect("SF 8 after CF 8");
    assert_same(sf);
    for f in ["imag.x", "imag.y", "imag.z", "imag.t", "imag.lastx"] {
        assert_eq!(got_num(&sf.step, f), 0.0, "{f}");
    }
}
