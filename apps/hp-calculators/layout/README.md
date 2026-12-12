# Calculator layouts

`12c.json` and `15c.json` describe how each calculator is drawn and where its
keys are. The web page, its hit testing and the program editor's keypad read
them; native apps can draw the same calculator from them without the web code.

## Coordinates

One space per model: `size` is the faceplate box (600 × 375). x grows to the
right, y grows down, all values in layout units. Scale the whole drawing
uniformly to the on-screen width. Every rectangle is
`{ x, y, width, height }`, plus `radius` for rounded corners.

## Colors and paints (`palette`)

A palette entry is either a color, `#RRGGBB` or `#RRGGBBAA` (alpha last), or a
linear gradient `{ from: [fx, fy], to: [fx, fy], stops: [[offset, color], …] }`
whose `from`/`to` points are fractions of the filled shape's bounding box
(`[0, 0]` top left, `[0, 1]` bottom left). Everywhere else colors are given by
palette name (`fill`, `color`), except `emboss.color`, which is a literal color.

## Fonts (`fonts`)

- `families`: font family lists by name, first choice first (Inter, bundled
  with the web page, then system fallbacks).
- `roles`: text styles: `family`, `size`, `weight` (CSS 100–900), `color`
  (palette name), optional `letterSpacing`, `lineHeight` and `emboss`
  (`{ dy, color }`: draw the same text first, `dy` lower, in that color).
- `script`: raised and lowered parts of a label are drawn at `scale` × the
  role size, raised by `superRise` × size or lowered by `subDrop` × size.

## Texts

A text is `{ text, role, x, y, anchor?, stack? }`: `x` is the horizontal
center (or start/end when `anchor` says so) and `y` the baseline. `stack`
means one character per line, each next baseline `stack` lower (the ENTER
key). Label markup: `^{…}` is raised (`y^{x}`, `SIN^{−1}`), `_{…}` is
lowered (`CF_{j}`); a raised part right after a lowered one is stacked above
it (`∫_{x}^{y}`). Everything else is literal Unicode.

## Drawing order

1. `body`: rounded rectangle in `fill`, then an inner stroke of `edge`.
2. `plate`: the metal band: rounded rectangle in `fill`; clipped to it,
   `texture` hairlines: horizontal lines every `pitch` starting half a pitch
   down, `width` thick, opacity `|alpha|` cycling through `alphas` (positive:
   white, negative: black); a `highlight` line along the top edge, between the
   corner radii; then the `edge` stroke.
3. `brand`: texts on the plate.
4. `lcd.frame`, then `lcd.glass` with its `edge` stroke.
5. `keyboard.bezel`: rounded rectangle in `fill` with an `edge` stroke.
6. `brackets`: gold group markers over some f labels: a line at `line.y`
   from `x1` to `x2`, broken between `gap[0]` and `gap[1]` where the text sits,
   with ticks `tick` long going down at both ends; then the text.
7. `keys`, each in this order: the `f` text (above the key); the shadow (the
   `cap` shape moved down by `keyboard.cap.shadow.dy`, in its color); the `cap`
   (the key's skirt); the `face` (its top); a highlight line along the face's
   top edge (`keyboard.cap.highlight`); the `label` on the face; the `g` text
   on the skirt below the face.
8. The LCD contents and the annunciators (below).

Key paints by `style`: `standard` uses `keyFace` / `keySkirt`, `f` uses
`fKeyFace` / `fKeySkirt`, `g` uses `gKeyFace` / `gKeySkirt`. A pressed key
moves its cap, face and labels 1 unit down and is covered with `pressed`.

## Keys (`keys`)

Thirty-nine keys in reading order. Each has the `code` the engine takes, an
accessible `name`, its grid `row` / `col` (0-based, 4 rows × 10 columns) and
`rowSpan` (2 for ENTER, which fills column 5 of the last two rows), `hit` (the
area that presses it; the areas tile `keyboard.grid` without gaps), `cap`,
`face`, and the texts `label`, `f` and `g` (`null` when the key has none).

Hit testing: subtract `keyboard.grid.x` / `.y`, divide by `cellWidth` /
`cellHeight`, floor to a cell; the key is the one whose column matches and
whose rows `row … row + rowSpan − 1` include it. Outside the grid there is no
key.

## LCD (`lcd`)

`cells` are the 11 digit positions, left to right. `segments.shapes` holds one
polygon per segment, in cell coordinates (add the cell's `x`, `y`), already
slanted. The engine gives one bitmask per cell; bit `i` lights the segment
`segments.order[i]`:

| bit | segment | part |
| --- | ------- | ---- |
| 0 | `a` | top |
| 1 | `b` | upper left |
| 2 | `c` | upper right |
| 3 | `d` | middle |
| 4 | `e` | lower left |
| 5 | `f` | lower right |
| 6 | `g` | bottom |
| 7 | `p` | decimal point |
| 8 | `t` | comma tail (under the point) |

Lit segments use `segments.on`; unlit ones `segments.off` (a faint ghost).

## Annunciators (`annunciators`)

`{ id, x, y, role }`: the engine's annunciator `id` (`prefix`, `program`,
`begin`, `date` on the 12C; `prefix`, `program`, `user`, `angle`, `complex` on
the 15C), drawn as left-aligned text with its baseline at `y`.
