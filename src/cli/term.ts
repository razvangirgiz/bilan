/**
 * Terminal presentation for the bilan CLI: a wordmark drawn in braille dots that
 * settles out of scattered dust, plus quiet status rows.
 *
 * Everything degrades on its own: no colour without a TTY (or with NO_COLOR),
 * no motion in CI or pipes, ASCII marks where the locale is not UTF-8.
 * Nothing here is ever written by the stdio MCP server.
 */

export interface TermCaps {
  /** stdout is an interactive terminal */
  tty: boolean;
  /** 0 = none, 1 = 16 colours, 2 = 256 colours, 3 = truecolor */
  color: 0 | 1 | 2 | 3;
  unicode: boolean;
  motion: boolean;
  columns: number;
}

function detectCaps(): TermCaps {
  const env = process.env;
  const tty = Boolean(process.stdout.isTTY);
  const dumb = env.TERM === "dumb";
  const forced = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0";

  let color: TermCaps["color"] = 0;
  if (forced || (tty && !dumb && env.NO_COLOR === undefined)) {
    if (/^(truecolor|24bit)$/i.test(env.COLORTERM ?? "")) color = 3;
    else if (/256/.test(env.TERM ?? "") || forced) color = 2;
    else color = 1;
  }

  let unicode: boolean;
  if (process.platform === "win32") {
    unicode = Boolean(env.WT_SESSION || env.TERM_PROGRAM);
  } else {
    const locale = env.LC_ALL || env.LC_CTYPE || env.LANG || "";
    unicode = locale === "" || /utf-?8/i.test(locale);
  }

  const motion =
    tty && !dumb && env.CI === undefined && env.BILAN_NO_MOTION === undefined;

  return { tty, color, unicode, motion, columns: process.stdout.columns || 80 };
}

let caps: TermCaps | null = null;

export function termCaps(): TermCaps {
  caps ??= detectCaps();
  return caps;
}

/** Test / preview hook: pin capabilities instead of detecting them. */
export function setTermCaps(next: Partial<TermCaps> | null): void {
  caps = next === null ? null : { ...detectCaps(), ...next };
}

// Colour ---------------------------------------------------------------------

type Tone = "ink" | "soft" | "mute" | "dim" | "warn" | "err";

const TONES: Record<Exclude<Tone, "ink" | "soft">, { rgb: [number, number, number]; c256: number; c16: number }> = {
  mute: { rgb: [161, 161, 170], c256: 247, c16: 37 },
  dim: { rgb: [98, 98, 108], c256: 241, c16: 90 },
  warn: { rgb: [227, 160, 8], c256: 178, c16: 33 },
  err: { rgb: [239, 68, 68], c256: 203, c16: 31 },
};

function tone(name: Tone, text: string): string {
  const level = termCaps().color;
  if (level === 0 || text === "") return text;
  if (name === "ink") return `\x1b[1m${text}\x1b[22m`;
  if (name === "soft") return text;
  const t = TONES[name];
  const open =
    level === 3
      ? `\x1b[38;2;${t.rgb[0]};${t.rgb[1]};${t.rgb[2]}m`
      : level === 2
        ? `\x1b[38;5;${t.c256}m`
        : `\x1b[${t.c16}m`;
  return `${open}${text}\x1b[39m`;
}

export const paint = {
  /** Primary: bold in the terminal's own foreground, so it reads on light and dark themes. */
  ink: (s: string) => tone("ink", s),
  soft: (s: string) => tone("soft", s),
  mute: (s: string) => tone("mute", s),
  dim: (s: string) => tone("dim", s),
  warn: (s: string) => tone("warn", s),
  err: (s: string) => tone("err", s),
};

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

export function visibleLength(text: string): number {
  return [...text.replace(ANSI_RE, "")].length;
}

export function padEnd(text: string, width: number): string {
  const gap = width - visibleLength(text);
  return gap > 0 ? text + " ".repeat(gap) : text;
}

/** Shorten the home directory to ~ for display. */
export function tildify(p: string): string {
  const home = process.env.HOME || process.env.USERPROFILE;
  return home && p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

// Marks ----------------------------------------------------------------------

export type Mark = "ok" | "warn" | "err" | "skip" | "idle";

export function mark(kind: Mark): string {
  const u = termCaps().unicode;
  switch (kind) {
    case "ok":
      return paint.ink(u ? "✓" : "+");
    case "warn":
      return paint.warn("!");
    case "err":
      return paint.err(u ? "✕" : "x");
    case "skip":
      return paint.dim(u ? "–" : "-");
    case "idle":
      return paint.dim(u ? "·" : ".");
  }
}

export function sep(): string {
  return termCaps().unicode ? " · " : " - ";
}

// Wordmark -------------------------------------------------------------------

type Shape =
  | { kind: "seg"; x1: number; y1: number; x2: number; y2: number }
  | { kind: "ring"; cx: number; cy: number; r: number }
  | { kind: "arch"; cx: number; cy: number; r: number }
  | { kind: "disc"; cx: number; cy: number; r: number };

/** Dot grid: 40 dots tall = 10 terminal rows of braille (2 x 4 dots per cell). */
/** Drawn at 2x on every second dot, so the strokes read as a dot matrix, not as solid bars. */
const SCALE = 2;
const LATTICE = 2;
const DOT_ROWS = 40;
const CELL_ROWS = DOT_ROWS / 4;
const STROKE = 2.6;

/** Lowercase geometric "bilan": stems, bowls and one arch. */
function wordmarkShapes(): { shapes: Shape[]; width: number } {
  const k = SCALE;
  const asc = 1.5 * k;
  const xh = 7.5 * k;
  const base = 17.5 * k;
  const bowl = (base - xh) / 2;
  const mid = xh + bowl;
  const arch = 4 * k;
  const gap = 5 * k;
  const shapes: Shape[] = [];

  let x = k;
  // b
  shapes.push({ kind: "seg", x1: x, y1: asc, x2: x, y2: base });
  shapes.push({ kind: "ring", cx: x + bowl, cy: mid, r: bowl });
  x += 2 * bowl + gap;
  // i
  shapes.push({ kind: "seg", x1: x, y1: xh, x2: x, y2: base });
  shapes.push({ kind: "disc", cx: x, cy: xh - 4.4 * k, r: 1.5 * k });
  x += gap;
  // l
  shapes.push({ kind: "seg", x1: x, y1: asc, x2: x, y2: base });
  x += gap;
  // a
  shapes.push({ kind: "ring", cx: x + bowl, cy: mid, r: bowl });
  shapes.push({ kind: "seg", x1: x + 2 * bowl, y1: xh, x2: x + 2 * bowl, y2: base });
  x += 2 * bowl + gap;
  // n
  shapes.push({ kind: "seg", x1: x, y1: xh, x2: x, y2: base });
  shapes.push({ kind: "arch", cx: x + arch, cy: xh + arch, r: arch });
  shapes.push({ kind: "seg", x1: x + 2 * arch, y1: xh + arch, x2: x + 2 * arch, y2: base });
  x += 2 * arch;

  return { shapes, width: Math.ceil(x + 3) };
}

function distanceTo(shape: Shape, px: number, py: number): number {
  switch (shape.kind) {
    case "seg": {
      const dx = shape.x2 - shape.x1;
      const dy = shape.y2 - shape.y1;
      const len = dx * dx + dy * dy;
      const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - shape.x1) * dx + (py - shape.y1) * dy) / len));
      return Math.hypot(px - (shape.x1 + t * dx), py - (shape.y1 + t * dy));
    }
    case "ring":
      return Math.abs(Math.hypot(px - shape.cx, py - shape.cy) - shape.r);
    case "arch":
      if (py <= shape.cy) return Math.abs(Math.hypot(px - shape.cx, py - shape.cy) - shape.r);
      return Math.min(
        Math.hypot(px - (shape.cx - shape.r), py - shape.cy),
        Math.hypot(px - (shape.cx + shape.r), py - shape.cy)
      );
    case "disc":
      return Math.max(0, Math.hypot(px - shape.cx, py - shape.cy) - shape.r + STROKE);
  }
}

interface Particle {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  delay: number;
}

interface Wordmark {
  /** Field width in dots: the word plus the room its dust starts in. */
  fieldDots: number;
  wordDots: number;
  particles: Particle[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let wordmarkCache: Wordmark | null = null;

function buildWordmark(): Wordmark {
  if (wordmarkCache) return wordmarkCache;
  const { shapes, width } = wordmarkShapes();
  // Dust starts across a field wider than the word, as far as the terminal allows
  const roomDots = Math.max(width, (termCaps().columns - 4) * 2);
  const fieldDots = Math.min(Math.ceil((width * 1.7) / 2) * 2, roomDots);
  const rand = mulberry32(0xb11a);
  const particles: Particle[] = [];
  for (let y = 0; y < DOT_ROWS; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x % LATTICE !== 0 || y % LATTICE !== 0) continue;
      if (!shapes.some((s) => distanceTo(s, x, y) <= STROKE)) continue;
      particles.push({
        tx: x,
        ty: y,
        sx: rand() * (fieldDots - 1),
        sy: rand() * (DOT_ROWS - 1),
        // Letters settle left to right, the way the word is read
        delay: (x / width) * 0.34 + rand() * 0.16,
      });
    }
  }
  wordmarkCache = { fieldDots, wordDots: width, particles };
  return wordmarkCache;
}

const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

function brailleRows(points: Array<[number, number]>, widthDots: number): string[] {
  const cols = Math.ceil(widthDots / 2);
  const grid = Array.from({ length: CELL_ROWS }, () => new Array<number>(cols).fill(0));
  for (const [px, py] of points) {
    const x = Math.round(px);
    const y = Math.round(py);
    if (x < 0 || y < 0 || y >= DOT_ROWS || x >= cols * 2) continue;
    grid[y >> 2][x >> 1] |= BRAILLE_BITS[y & 3][x & 1];
  }
  return grid.map((row) =>
    row
      .map((bits) => (bits === 0 ? " " : String.fromCodePoint(0x2800 + bits)))
      .join("")
      .replace(/\s+$/, "")
  );
}

/**
 * One frame of the wordmark, `progress` from 0 (scattered dust) to 1 (the word).
 * Always CELL_ROWS lines, uncoloured.
 */
export function wordmarkFrame(progress: number): string[] {
  const mark = buildWordmark();
  const span = 0.5;
  const points: Array<[number, number]> = mark.particles.map((p) => {
    const local = Math.max(0, Math.min(1, (progress - p.delay) / span));
    const eased = 1 - (1 - local) ** 3;
    return [p.sx + (p.tx - p.sx) * eased, p.sy + (p.ty - p.sy) * eased];
  });
  return brailleRows(points, progress >= 1 ? mark.wordDots : mark.fieldDots);
}

export const WORDMARK_ROWS = CELL_ROWS;

function shade(text: string, progress: number): string {
  const level = termCaps().color;
  if (level === 0) return text;
  // Settled: the terminal's own foreground, unbolded (bold swaps the braille face in some fonts)
  if (progress >= 1) return text;
  if (level === 3) {
    const v = Math.round(92 + (228 - 92) * progress);
    return `\x1b[38;2;${v};${v};${Math.min(255, v + 8)}m${text}\x1b[39m`;
  }
  if (level === 2) return `\x1b[38;5;${Math.round(240 + 13 * progress)}m${text}\x1b[39m`;
  return paint.mute(text);
}

// Output ---------------------------------------------------------------------

function write(text: string): void {
  process.stdout.write(text);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let cursorHidden = false;
let exitHookInstalled = false;

function restoreCursor(): void {
  if (cursorHidden) {
    cursorHidden = false;
    write("\x1b[?25h");
  }
}

function onInterrupt(): void {
  restoreCursor();
  write("\n");
  process.exit(130);
}

/** Hide the cursor for the length of an animation; always give it back. */
function beginMotion(): void {
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.on("exit", restoreCursor);
  }
  cursorHidden = true;
  write("\x1b[?25l");
  process.on("SIGINT", onInterrupt);
}

function endMotion(): void {
  process.off("SIGINT", onInterrupt);
  restoreCursor();
}

const INDENT = "  ";

export function line(text = ""): void {
  write(text === "" ? "\n" : `${INDENT}${text}\n`);
}

/** Print the wordmark; on an interactive terminal it settles out of dust in under a second. */
export async function printWordmark(): Promise<void> {
  const c = termCaps();
  // Logs and pipes get the name, not ten rows of braille
  if (!c.tty || !c.unicode || c.columns < 60) {
    line(paint.ink("bilan"));
    return;
  }
  if (!c.motion) {
    for (const row of wordmarkFrame(1)) line(shade(row, 1));
    return;
  }

  const frames = 30;
  beginMotion();
  try {
    for (let f = 0; f <= frames; f += 1) {
      const progress = f / frames;
      if (f > 0) write(`\x1b[${CELL_ROWS}A`);
      for (const row of wordmarkFrame(progress)) {
        write(`\x1b[2K${INDENT}${shade(row, progress)}\n`);
      }
      if (f < frames) await sleep(26);
    }
  } finally {
    endMotion();
  }
}

/** Print lines one after another, a beat apart, when motion is on. */
export async function reveal(lines: string[], gapMs = 38): Promise<void> {
  const motion = termCaps().motion;
  for (const text of lines) {
    line(text);
    if (motion) await sleep(gapMs);
  }
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SPINNER_ASCII = ["-", "\\", "|", "/"];

export interface Activity {
  /** Replace the spinner line with its final text. */
  done(text: string): void;
  /** Remove the spinner line and print nothing. */
  stop(): void;
}

/**
 * A single line that spins while work is in flight. Without motion nothing is
 * drawn until `done`, so logs and pipes get exactly one line per step.
 */
export function activity(text: string): Activity {
  const c = termCaps();
  if (!c.motion) {
    return { done: (finalText) => line(finalText), stop: () => {} };
  }
  const frames = c.unicode ? SPINNER : SPINNER_ASCII;
  let i = 0;
  const draw = () => {
    write(`\r\x1b[2K${INDENT}${paint.mute(frames[i % frames.length])} ${text}`);
    i += 1;
  };
  beginMotion();
  draw();
  const timer = setInterval(draw, 80);
  let active = true;
  const stop = () => {
    if (!active) return;
    active = false;
    clearInterval(timer);
    write("\r\x1b[2K");
    endMotion();
  };
  return {
    done(finalText) {
      stop();
      line(finalText);
    },
    stop,
  };
}

/** `label   value   note` rows with aligned columns. */
export function table(rows: Array<{ mark?: Mark; cells: string[] }>, gap = 3): string[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.cells.forEach((cell, idx) => {
      widths[idx] = Math.max(widths[idx] ?? 0, visibleLength(cell));
    });
  }
  return rows.map((row) => {
    const body = row.cells
      .map((cell, idx) =>
        idx === row.cells.length - 1 ? cell : padEnd(cell, widths[idx] + gap)
      )
      .join("");
    return (row.mark ? `${mark(row.mark)} ${body}` : body).replace(/\s+$/, "");
  });
}

/** Small header for the quieter commands: `bilan · sync`. */
export function heading(command: string): void {
  line();
  line(`${paint.ink("bilan")}${paint.dim(sep())}${paint.mute(command)}`);
  line();
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}
