import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  WORDMARK_ROWS,
  mark,
  paint,
  setTermCaps,
  table,
  visibleLength,
  wordmarkFrame,
} from "../src/cli/term.js";

describe("Terminal presentation", () => {
  afterEach(() => setTermCaps(null));

  it("settles the dot wordmark into the same word every time, inside the dust field", () => {
    setTermCaps({ tty: true, color: 0, unicode: true, motion: false, columns: 100 });
    const settled = wordmarkFrame(1);
    assert.equal(settled.length, WORDMARK_ROWS);
    assert.deepEqual(wordmarkFrame(1), settled);
    assert.ok(settled.every((row) => /^[⠀-⣿ ]*$/u.test(row)));

    const dots = (rows: string[]) =>
      [...rows.join("")].reduce((n, ch) => {
        const bits = (ch.codePointAt(0) ?? 0) - 0x2800;
        return bits > 0 ? n + bits.toString(2).replaceAll("0", "").length : n;
      }, 0);
    const dust = wordmarkFrame(0);
    assert.notDeepEqual(dust, settled);
    // Dust can overlap, never multiply: no frame holds more dots than the word itself
    assert.ok(dots(dust) <= dots(settled));
    assert.ok(dots(settled) > 200);
    const widest = (rows: string[]) => Math.max(...rows.map((r) => [...r].length));
    assert.ok(widest(dust) > widest(settled));
    assert.ok(widest(dust) <= 96);
  });

  it("emits no escape codes without colour and keeps columns aligned with it", () => {
    setTermCaps({ tty: false, color: 0, unicode: false, motion: false, columns: 80 });
    assert.equal(paint.warn("x"), "x");
    assert.equal(mark("ok"), "+");
    const plain = table([
      { mark: "ok", cells: ["Admin", "http://127.0.0.1:8788", "note"] },
      { mark: "ok", cells: ["Gateway", "http://127.0.0.1:8789/mcp", "note"] },
    ]);
    assert.ok(plain.every((row) => !row.includes("\x1b")));
    assert.equal(plain[0].indexOf("http"), plain[1].indexOf("http"));

    setTermCaps({ tty: true, color: 3, unicode: true, motion: false, columns: 80 });
    const coloured = table([
      { cells: [paint.mute("Admin"), paint.ink("a"), "x"] },
      { cells: [paint.mute("Gateway"), "bbbb", "y"] },
    ]);
    assert.ok(coloured[0].includes("\x1b["));
    assert.equal(visibleLength(coloured[0]), visibleLength(coloured[1]));
  });
});
