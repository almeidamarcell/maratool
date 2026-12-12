//! The panel state the page shows next to the calculator: stack, financial
//! registers and modes, read straight from the machine.

use rpn_core::host::PortableHost;
use rpn_core::{AngleMode, Calculator, Model, Notation, ProgramMode};

const ENTER: u8 = 36;
const F: u8 = 42;
const G: u8 = 43;

fn calc(model: Model) -> Calculator {
    let mut c = Calculator::new(model, Box::new(PortableHost));
    settle(&mut c);
    c
}

fn settle(c: &mut Calculator) {
    c.advance(5000.0, 100_000);
}

fn keys(c: &mut Calculator, keys: &[u8]) {
    for &k in keys {
        c.press(k);
        settle(c);
    }
}

#[test]
fn stack_rows_show_the_real_t() {
    for model in [Model::Hp12c, Model::Hp15c] {
        let mut c = calc(model);
        keys(&mut c, &[2, ENTER, 3, ENTER, 4, ENTER, 5]);
        let p = c.panel();
        assert_eq!((p.t, p.z, p.y, p.x), (2.0, 3.0, 4.0, 5.0), "{model:?}");
        assert!(p.entering, "5 is still being typed");
        keys(&mut c, &[40]);
        let p = c.panel();
        assert_eq!((p.z, p.y, p.x), (2.0, 3.0, 9.0));
        assert!(!p.entering);
    }
}

#[test]
fn financial_registers_on_the_12c_only() {
    let mut c = calc(Model::Hp12c);
    assert_eq!(c.panel().financial, Some([0.0; 5]));
    // 10 n, 5 i, 1000 PV
    keys(&mut c, &[1, 0, 11, 5, 12, 1, 0, 0, 0, 13]);
    assert_eq!(c.panel().financial, Some([10.0, 5.0, 1000.0, 0.0, 0.0]));
    assert_eq!(calc(Model::Hp15c).panel().financial, None);
}

#[test]
fn hp12c_modes() {
    let mut c = calc(Model::Hp12c);
    let p = c.panel();
    assert!(!p.begin && !p.day_first);
    assert_eq!((p.digits, p.notation), (2, Notation::Fix));
    assert_eq!(p.angle, None);
    // g BEG, g D.MY, f 4
    keys(&mut c, &[G, 7, G, 4, F, 4]);
    let p = c.panel();
    assert!(p.begin && p.day_first);
    assert_eq!(p.digits, 4);
    // g END, g M.DY
    keys(&mut c, &[G, 8, G, 5]);
    let p = c.panel();
    assert!(!p.begin && !p.day_first);
}

#[test]
fn hp15c_modes() {
    let mut c = calc(Model::Hp15c);
    let p = c.panel();
    assert_eq!(p.angle, Some(AngleMode::Degrees));
    assert!(!p.complex && !p.user);
    // g RAD, then g GRD
    keys(&mut c, &[G, 8]);
    assert_eq!(c.panel().angle, Some(AngleMode::Radians));
    keys(&mut c, &[G, 9]);
    assert_eq!(c.panel().angle, Some(AngleMode::Grads));
    // g SF 8: complex mode
    keys(&mut c, &[G, 4, 8]);
    assert!(c.panel().complex);
    // f USER (f RCL)
    keys(&mut c, &[F, 45]);
    assert!(c.panel().user);
    // f SCI 3
    keys(&mut c, &[F, 8, 3]);
    let p = c.panel();
    assert_eq!((p.notation, p.digits), (Notation::Sci, 3));
}

#[test]
fn program_mode_and_line() {
    let mut c = calc(Model::Hp12c);
    assert_eq!(c.panel().program_mode, ProgramMode::Run);
    // f P/R, then two steps
    keys(&mut c, &[F, 31, 1, 2]);
    let p = c.panel();
    assert_eq!(p.program_mode, ProgramMode::Program);
    assert_eq!(p.line, 2);
    assert!(
        !p.entering,
        "keys typed into a program are not number entry"
    );

    let mut c = calc(Model::Hp15c);
    // g P/R
    keys(&mut c, &[G, 31]);
    assert_eq!(c.panel().program_mode, ProgramMode::Program);
}
