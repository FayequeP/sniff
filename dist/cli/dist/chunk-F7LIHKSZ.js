import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  require_picomatch
} from "./chunk-PDPN23NM.js";
import {
  external_exports
} from "./chunk-EBUMQO4B.js";
import {
  BudgetExceeded,
  spawnWithBudget
} from "./chunk-VYCLKLQG.js";
import {
  __toESM
} from "./chunk-WX5NAWU6.js";

// ../cli/src/languages/tree-sitter.ts
import { fileURLToPath } from "node:url";
var WORKER = fileURLToPath(new URL("../../dist/languages/worker.js", import.meta.url));
var GRAMMARS = fileURLToPath(new URL("../../grammars", import.meta.url));
function scanWithGrammar(language, files, budget) {
  if (files.length === 0) return [];
  const failed = (reason) => files.map(() => `the ${language} scanner failed: ${reason}`);
  let run;
  try {
    run = spawnWithBudget(
      process.execPath,
      [WORKER],
      {
        input: JSON.stringify({ grammars: GRAMMARS, language, files }),
        encoding: "utf8",
        maxBuffer: 1 << 28
      },
      budget
    );
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return failed(error.message);
  }
  if (run.error) return failed(run.error.message);
  if (run.status !== 0) return failed(run.stderr.trim().split("\n").at(-1) ?? `exit ${run.status}`);
  try {
    const results = JSON.parse(run.stdout);
    if (!Array.isArray(results) || results.length !== files.length) return failed("invalid output");
    return results;
  } catch {
    return failed("invalid output");
  }
}

// ../cli/src/languages/rust/census.ts
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/error.js
function getLineColFromPtr(string, ptr) {
  let lines = string.slice(0, ptr).split(/\r?\n/);
  return [lines.length, lines.pop().length + 1];
}
function makeCodeBlock(string, line, column) {
  let lines = string.split(/\r?\n/);
  let codeblock = "";
  let numberLen = (Math.log10(line + 1) | 0) + 1;
  for (let i = line - 1; i <= line + 1; i++) {
    let l = lines[i - 1];
    if (!l)
      continue;
    codeblock += i.toString().padEnd(numberLen, " ");
    codeblock += ":  ";
    codeblock += l;
    codeblock += "\n";
    if (i === line) {
      codeblock += " ".repeat(numberLen + column + 2);
      codeblock += "^\n";
    }
  }
  return codeblock;
}
var TomlError = class _TomlError extends Error {
  line;
  column;
  codeblock;
  constructor(message, options) {
    const [line, column] = getLineColFromPtr(options.toml, options.ptr);
    const codeblock = makeCodeBlock(options.toml, line, column);
    super(`Invalid TOML document: ${message}

${codeblock}`, options);
    this.line = line;
    this.column = column;
    this.codeblock = codeblock;
  }
  /** @internal */
  static x(message, ctx, ptr) {
    throw new _TomlError(message, { toml: ctx.s, ptr: ptr ?? ctx.p });
  }
};

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/primitive.js
function parseString(ctx) {
  let startPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p++);
  let first = c;
  let isLiteral = c === 39;
  let isMultiline = c === ctx.s.charCodeAt(ctx.p) && c === ctx.s.charCodeAt(ctx.p + 1);
  if (isMultiline) {
    if ((c = ctx.s.charCodeAt(ctx.p += 2)) === 10)
      ctx.p++;
    else if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)
      ctx.p += 2;
  }
  let parsed = "";
  let sliceStart = ctx.p;
  let state = 0;
  for (; ctx.p < ctx.s.length; ctx.p++) {
    c = ctx.s.charCodeAt(ctx.p);
    if (isMultiline && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)) {
      state = state && 3;
    } else if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in strings", ctx);
    } else if ((!state || state === 3) && c === first && (!isMultiline || ctx.s.charCodeAt(ctx.p + 1) === first && ctx.s.charCodeAt(ctx.p + 2) === first)) {
      if (isMultiline) {
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
      }
      if (!state) {
        let s = ctx.s.slice(sliceStart, ctx.p);
        parsed = parsed ? parsed + s : s;
      }
      ctx.p += isMultiline ? 3 : 1;
      return parsed;
    } else if (!state) {
      if (!isLiteral && c === 92) {
        parsed += ctx.s.slice(sliceStart, sliceStart = ctx.p);
        state = 1;
      }
    } else if (state === 1) {
      if (c === 120 || c === 117 || c === 85) {
        let errPtr = ctx.p++ - 1;
        let value = 0;
        let len = c === 120 ? 2 : c === 117 ? 4 : 8;
        for (let j = 0; j < len; j++, ctx.p++) {
          let hex = ctx.s.charCodeAt(ctx.p);
          let digit = (
            /* 0-9 */
            hex >= 48 && hex <= 57 ? hex - 48 : (
              /* A-F */
              hex >= 65 && hex <= 70 ? hex - 65 + 10 : (
                /* a-f */
                hex >= 97 && hex <= 102 ? hex - 97 + 10 : -1
              )
            )
          );
          if (digit < 0)
            TomlError.x("invalid non-hex character in unicode escape", ctx);
          value = value << 4 | digit;
        }
        if (value < 0 || value > 1114111 || value >= 55296 && value <= 57343) {
          TomlError.x("invalid unicode escape", ctx, errPtr);
        }
        parsed += String.fromCodePoint(value);
        sliceStart = ctx.p--;
        state = 0;
      } else if (isMultiline && (c === 32 || c === 9)) {
        state = 2;
      } else {
        if (c === 98)
          parsed += "\b";
        else if (c === 116)
          parsed += "	";
        else if (c === 110)
          parsed += "\n";
        else if (c === 102)
          parsed += "\f";
        else if (c === 114)
          parsed += "\r";
        else if (c === 101)
          parsed += "\x1B";
        else if (c === 34)
          parsed += '"';
        else if (c === 92)
          parsed += "\\";
        else
          TomlError.x("unrecognised escape sequence", ctx);
        sliceStart = ctx.p + 1;
        state = 0;
      }
    } else if (c !== 32 && c !== 9) {
      if (state === 2)
        TomlError.x("invalid escape: only line-ending whitespace may be escaped", ctx, sliceStart);
      state = !isLiteral && c === 92 ? 1 : 0;
      sliceStart = ctx.p;
    }
  }
  TomlError.x("unfinished string", ctx, startPtr);
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/date.js
var DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})?[Tt ]?(?:(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|z|[-+]\d{2}:\d{2})?$/i;
var TomlDate = class _TomlDate extends Date {
  #hasDate = false;
  #hasTime = false;
  #offset = null;
  constructor(date, fasttype, unsafeDelim) {
    let hasDate = true;
    let hasTime = true;
    let offset = "Z";
    let c;
    if (typeof date === "string") {
      if (fasttype)
        prep: {
          if (fasttype < 3) {
            if (+date.slice(11, 13) > 23) {
              date = "";
              break prep;
            }
            if (fasttype === 2) {
              offset = null;
              date += "Z";
            } else if ((c = date.charCodeAt(date.length - 1)) !== 90 && c !== 122) {
              offset = date.slice(date.length - 6);
            }
            if (unsafeDelim)
              date = date.slice(0, 10) + "T" + date.slice(11);
          } else if (fasttype === 4) {
            date = +date.slice(0, 2) > 23 ? "" : `0000-01-01T${date}Z`;
          }
          hasDate = fasttype !== 4;
          hasTime = fasttype !== 3;
        }
      else {
        let match = date.match(DATE_TIME_RE);
        if (match) {
          if (!match[1]) {
            hasDate = false;
            date = `0000-01-01T${date}`;
          }
          hasTime = !!match[2];
          hasTime && date[10] === " " && (date = date.replace(" ", "T"));
          if (match[2] && +match[2] > 23) {
            date = "";
          } else {
            offset = match[3] || null;
            if (!offset && hasTime)
              date += "Z";
          }
        } else {
          date = "";
        }
      }
    }
    super(date);
    if (!isNaN(this.getTime())) {
      this.#hasDate = hasDate;
      this.#hasTime = hasTime;
      this.#offset = offset;
    }
  }
  isDateTime() {
    return this.#hasDate && this.#hasTime;
  }
  isLocal() {
    return !this.#hasDate || !this.#hasTime || !this.#offset;
  }
  isDate() {
    return this.#hasDate && !this.#hasTime;
  }
  isTime() {
    return this.#hasTime && !this.#hasDate;
  }
  isValid() {
    return this.#hasDate || this.#hasTime;
  }
  toISOString() {
    let iso = super.toISOString();
    if (this.isDate())
      return iso.slice(0, 10);
    if (this.isTime())
      return iso.slice(11, 23);
    if (this.#offset === null)
      return iso.slice(0, -1);
    if (this.#offset === "Z" || this.#offset === "z")
      return iso;
    let offset = +this.#offset.slice(1, 3) * 60 + +this.#offset.slice(4, 6);
    offset = this.#offset[0] === "-" ? offset : -offset;
    let offsetDate = new Date(this.getTime() - offset * 6e4);
    return offsetDate.toISOString().slice(0, -1) + this.#offset;
  }
  static wrapAsOffsetDateTime(jsDate, offset = "Z") {
    let date = new _TomlDate(jsDate);
    date.#offset = offset;
    return date;
  }
  static wrapAsLocalDateTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#offset = null;
    return date;
  }
  static wrapAsLocalDate(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasTime = false;
    date.#offset = null;
    return date;
  }
  static wrapAsLocalTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasDate = false;
    date.#offset = null;
    return date;
  }
};

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/extract.js
function isDigit(char, base = 10) {
  return base === 16 ? char > 47 && char < 58 || char > 64 && char < 71 || char > 96 && char < 103 : char > 47 && char < 48 + base;
}
function isEndOfValue(char, delim) {
  return char === 32 || char === 9 || char === 10 || char === 13 || // Structure end or next value delimiter
  delim && (char === delim || char === 44) || // Comment
  char === 35;
}
function extractValue(ctx, end) {
  let errPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p);
  if (c === 91 || c === 123) {
    ctx.d-- || TomlError.x("document contains excessively nested structures. aborting.", ctx);
    let value = c === 91 ? parseArray(ctx) : parseInlineTable(ctx);
    ctx.d++;
    return value;
  }
  if (c === 34 || c === 39) {
    return parseString(ctx);
  }
  if (c === 116) {
    if (ctx.s.charCodeAt(++ctx.p) !== 114 || ctx.s.charCodeAt(++ctx.p) !== 117 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, true;
  }
  if (c === 102) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 108 || ctx.s.charCodeAt(++ctx.p) !== 115 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, false;
  }
  if (c === 43 || c === 45) {
    return parseNumber(ctx, ctx.p, ctx.s.charCodeAt(++ctx.p), 44 - c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 4) === 45 && ctx.s.charCodeAt(ctx.p + 7) === 45) {
    return parseDate(ctx, c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 2) === 58) {
    return parseTime(ctx, c, end);
  }
  return parseNumber(ctx, ctx.p, c, 0, end);
}
function parseNumber(ctx, startPtr, startChr, sign, endChr) {
  let c = startChr;
  let state = 0;
  let hasUnderscores = false;
  if (c === 105) {
    if (ctx.s.charCodeAt(++ctx.p) !== 110 || ctx.s.charCodeAt(++ctx.p) !== 102)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, (sign || 1) / 0;
  }
  if (c === 110) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 110)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, NaN;
  }
  if (c === 48) {
    if (++ctx.p >= ctx.s.length || isEndOfValue(c = ctx.s.charCodeAt(ctx.p), endChr))
      return ctx.bi === true ? 0n : 0;
    if (!sign) {
      if (c === 120)
        return parseIntegerBaseN(ctx, startPtr, 16, endChr);
      else if (c === 98)
        return parseIntegerBaseN(ctx, startPtr, 2, endChr);
      else if (c === 111)
        return parseIntegerBaseN(ctx, startPtr, 8, endChr);
    }
    if (c === 46)
      state = 2;
    else if (c === 101 || c === 69)
      state = 4;
    else
      TomlError.x("illegal leading zero", ctx, startPtr);
  } else if (!isDigit(c))
    TomlError.x("invalid value", ctx, startPtr);
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (!state)
      state = 1;
    if (c === 95) {
      if (!(state & 1))
        TomlError.x("illegal underscore", ctx);
      state += 11;
      hasUnderscores = true;
    } else if (state === 1 && c === 46)
      state = 2;
    else if ((state === 1 || state === 3) && (c === 101 || c === 69))
      state = 4;
    else if (state === 4 && (c === 43 || c === 45)) {
      state = 6;
    } else if (!isDigit(c))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (state > 9)
      state -= 11;
    else if (!(state & 1))
      state++;
  }
  if (!state) {
    let val = (startChr - 48) * (sign || 1);
    return ctx.bi === true ? BigInt(val) : val;
  }
  if (!(state & 1))
    TomlError.x("unfinished numeric value", ctx, startPtr);
  let str = ctx.s.slice(startPtr, ctx.p);
  if (hasUnderscores)
    str = str.replaceAll("_", "");
  return state > 1 ? parseFloat(str) : parseInteger(ctx, str, 10, startPtr);
}
function parseIntegerBaseN(ctx, startPtr, base, endChr) {
  let c, underscore = 1;
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (c === 95) {
      if (underscore & 1)
        TomlError.x("illegal underscore", ctx);
      underscore = 3;
    } else if (!isDigit(c, base))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (underscore & 1)
      underscore--;
  }
  if (underscore & 1)
    TomlError.x("unfinished numeric value", ctx);
  let str = ctx.s.slice(startPtr + 2, ctx.p);
  if (underscore)
    str = str.replaceAll("_", "");
  return parseInteger(ctx, str, base, startPtr);
}
function parseInteger(ctx, str, base, startPtr) {
  if (ctx.bi !== true)
    int: {
      let val = parseInt(str, base);
      if (!Number.isSafeInteger(val)) {
        if (ctx.bi)
          break int;
        TomlError.x("integer value cannot be represented losslessly", ctx, startPtr);
      }
      return val;
    }
  return base === 10 ? BigInt(str) : BigInt((base === 2 ? "0b" : base === 8 ? "0o" : "0x") + str);
}
function parseDate(ctx, c, endChr) {
  let startPtr = ctx.p++, unsafeSeparator;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++))) {
    return parseNumber(ctx, ctx.p = startPtr, c, 0, endChr);
  }
  ctx.p += 5;
  if (!isDigit(ctx.s.charCodeAt(ctx.p++)))
    TomlError.x("invalid date-time: date part is malformed", ctx, startPtr);
  if (ctx.p >= ctx.s.length || ((c = ctx.s.charCodeAt(ctx.p)) !== 32 || (unsafeSeparator = true, !isDigit(ctx.s.charCodeAt(ctx.p + 1)))) && c !== 84 && c !== 116) {
    let t2 = ctx.s.slice(startPtr, ctx.p);
    return readDate(ctx, t2, 3, false, startPtr);
  }
  if (ctx.s.charCodeAt(ctx.p += 3) !== 58)
    TomlError.x("invalid date-time: time part is malformed", ctx, startPtr);
  if (ctx.s.charCodeAt(ctx.p += 3) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  if (c = ctx.s.charCodeAt(ctx.p)) {
    if (c === 90 || c === 122) {
      let t2 = ctx.s.slice(startPtr, ++ctx.p);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, "[+00:00]");
    }
    if (c === 43 || c === 45) {
      let t2 = ctx.s.slice(startPtr, ctx.p += 6);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, !ctx.ld && "[" + ctx.s.slice(ctx.p - 6, ctx.p) + "]");
    }
  }
  let t = ctx.s.slice(startPtr, ctx.p);
  return readDate(ctx, t, 2, unsafeSeparator, startPtr);
}
function parseTime(ctx, c, endChr) {
  let start = ctx.p;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(++ctx.p))) {
    return parseNumber(ctx, --ctx.p, c, 0, endChr);
  }
  if (ctx.s.charCodeAt(ctx.p += 4) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  let t = ctx.s.slice(start, ctx.p);
  return readDate(ctx, t, 4, false, start);
}
function readDate(ctx, str, type, unsafeDelim, errPtr, temporalSuffix) {
  if (ctx.ld) {
    let date = new TomlDate(str, type, unsafeDelim);
    if (!date.isValid())
      TomlError.x("invalid date", ctx, errPtr);
    return date;
  }
  try {
    if (temporalSuffix)
      str += temporalSuffix;
    switch (type) {
      case 1:
        return Temporal.ZonedDateTime.from(str);
      case 2:
        return Temporal.PlainDateTime.from(str);
      case 3:
        return Temporal.PlainDate.from(str);
      case 4:
        return Temporal.PlainTime.from(str);
    }
  } catch (e) {
    TomlError.x(e instanceof Error ? e.message : "" + e, ctx, errPtr);
  }
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/util.js
function skipComment(ctx) {
  for (; ctx.p < ctx.s.length; ctx.p++) {
    let c = ctx.s.charCodeAt(ctx.p);
    if (c === 10)
      break;
    if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10) {
      ctx.p++;
      break;
    }
    if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in comments", ctx);
    }
  }
}
function skipVoid(ctx, banNewLines, banComments) {
  let c;
  while (ctx.p < ctx.s.length) {
    while (ctx.p < ctx.s.length && ((c = ctx.s.charCodeAt(ctx.p)) === 32 || c === 9 || !banNewLines && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)))
      ctx.p++;
    if (banComments || c !== 35)
      break;
    skipComment(ctx);
  }
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/struct.js
function parseKey(ctx, end = 61) {
  let startPtr;
  let state = 0;
  let parsed = [];
  let sliceStart;
  let c = ctx.s.charCodeAt(startPtr = ctx.p);
  do {
    if (c === end) {
      if (!state)
        TomlError.x("unexpected end of key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      return ctx.p++, parsed;
    } else if (c === 46) {
      if (!state)
        TomlError.x("illegal empty bare key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      state = 0;
    } else if (!state && (c === 34 || c === 39)) {
      if (c === ctx.s.charCodeAt(ctx.p + 1) && c === ctx.s.charCodeAt(ctx.p + 2))
        TomlError.x("illegal quoted key: multiline strings are not allowed", ctx);
      parsed.push(parseString(ctx));
      state = 2;
      ctx.p--;
    } else if (c === 32 || c === 9) {
      if (state === 1) {
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
        state = 2;
      }
    } else if (state === 2 || c < 48 && c !== 45 || c > 57 && c < 65 || c > 90 && c < 97 && c !== 95 || c > 122) {
      TomlError.x("illegal character in key", ctx);
    } else if (!state) {
      state = 1;
      sliceStart = ctx.p;
    }
  } while (c = ctx.s.charCodeAt(++ctx.p));
  TomlError.x("incomplete key-value: cannot find end of key", ctx, startPtr);
}
function parseInlineTable(ctx) {
  let startPtr = ctx.p++;
  let res = /* @__PURE__ */ Object.create(null);
  let seen = /* @__PURE__ */ new Set();
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 125) {
      ctx.p++;
      return res;
    }
    let k;
    let t = res;
    let hasOwn = false;
    let errPtr = ctx.p;
    let key = parseKey(ctx);
    for (let i = 0; i < key.length; i++) {
      if (i)
        t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      k = key[i];
      if ((hasOwn = Object.hasOwn(t, k)) && (typeof t[k] !== "object" || seen.has(t[k]))) {
        TomlError.x("trying to redefine an already defined value", ctx, errPtr);
      }
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor")) {
        t = ctx.uk !== 1 && TomlError.x("document contains an unsafe property", ctx, errPtr);
        break;
      }
      if (!hasOwn && unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
      }
    }
    if (hasOwn) {
      TomlError.x("trying to redefine an already defined value", ctx, errPtr);
    }
    skipVoid(ctx, true, true);
    let value = extractValue(
      ctx,
      125
      /* } */
    );
    if (t && typeof (t[k] = value) === "object")
      seen.add(value);
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 125) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished table", ctx, startPtr);
}
function parseArray(ctx) {
  let startPtr = ctx.p++;
  let res = [];
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 93) {
      ctx.p++;
      return res;
    }
    res.push(extractValue(
      ctx,
      93
      /* ] */
    ));
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 93) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished array", ctx, startPtr);
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/parse.js
function peekTable(ctx, key, table, meta, type) {
  let t = table;
  let m = meta;
  let k;
  let hasOwn = false;
  let state;
  for (let i = 0; i < key.length; i++) {
    if (i) {
      t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      m = (state = m[k]).c;
      if (type === 0 && (state.t === 1 || state.t === 2)) {
        return null;
      }
      if (state.t === 2) {
        let l = t.length - 1;
        t = t[l];
        m = m[l].c;
      }
    }
    k = key[i];
    if ((hasOwn = Object.hasOwn(t, k)) && m[k]?.t === 0 && m[k]?.d) {
      return null;
    }
    if (!hasOwn) {
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor"))
        return false;
      if (unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
        Object.defineProperty(m, k, { enumerable: true, configurable: true, writable: true });
      }
      m[k] = {
        t: i < key.length - 1 && type === 2 ? 3 : type,
        d: false,
        i: 0,
        c: /* @__PURE__ */ Object.create(null)
      };
    }
  }
  state = m[k];
  if (state.t !== type && !(type === 1 && state.t === 3)) {
    return null;
  }
  if (type === 2) {
    if (!state.d) {
      state.d = true;
      t[k] = [];
    }
    t[k].push(t = /* @__PURE__ */ Object.create(null));
    state.c[state.i++] = state = { t: 1, d: false, i: 0, c: /* @__PURE__ */ Object.create(null) };
  }
  if (state.d) {
    return null;
  }
  state.d = true;
  if (type === 1) {
    t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
  } else if (type === 0 && hasOwn) {
    return null;
  }
  return [k, t, state.c];
}
function validateTablePeek(ctx, peek, ptr) {
  if (peek === null || ctx.uk === 2)
    TomlError.x(peek === null ? "trying to redefine an already defined table or value" : "document contains an unsafe property", ctx, ptr);
}
function parse(toml, options = {}) {
  let ctx = {
    s: toml,
    p: 0,
    d: options.maxDepth ?? 1e3,
    bi: options.integersAsBigInt ?? false,
    ld: options.useLegacyDate ?? true,
    uk: options.unsafeKeyBehaviour === "throw" ? 2 : options.unsafeKeyBehaviour === "drop" ? 1 : 0
  };
  let res = /* @__PURE__ */ Object.create(null);
  let meta = /* @__PURE__ */ Object.create(null);
  let tmp;
  let skipping = false;
  let tbl = res;
  let m = meta;
  if (toml.charCodeAt(0) === 65279)
    ctx.p++;
  skipVoid(ctx);
  while (ctx.p < toml.length) {
    if (toml.charCodeAt(ctx.p) === 91) {
      let isTableArray = toml.charCodeAt(++ctx.p) === 91;
      tmp = ctx.p += +isTableArray;
      skipping = false;
      let k = parseKey(
        ctx,
        93
        /* ] */
      );
      if (isTableArray) {
        if (toml.charCodeAt(ctx.p) !== 93) {
          TomlError.x("expected end of table array declaration", ctx);
        }
        ctx.p++;
      }
      let p = peekTable(
        ctx,
        k,
        res,
        meta,
        isTableArray ? 2 : 1
        /* Type.EXPLICIT */
      );
      if (!p) {
        validateTablePeek(ctx, p, tmp);
        skipping = true;
      } else {
        m = p[2];
        tbl = p[1];
      }
    } else {
      tmp = ctx.p;
      let k = parseKey(ctx);
      let p = peekTable(
        ctx,
        k,
        tbl,
        m,
        0
        /* Type.DOTTED */
      );
      if (!p && !skipping)
        validateTablePeek(ctx, p, tmp);
      skipVoid(ctx, true, true);
      let v = extractValue(ctx, void 0);
      if (p && !skipping)
        p[1][p[0]] = v;
    }
    skipVoid(ctx, true);
    if (ctx.p < toml.length && (tmp = toml.charCodeAt(ctx.p)) !== 10 && (tmp !== 13 || toml.charCodeAt(ctx.p + 1) !== 10)) {
      TomlError.x("each key-value declaration must be followed by an end-of-line", ctx);
    }
    skipVoid(ctx);
  }
  return res;
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/stringify.js
var HAS_WELLFORMED = !!"".isWellFormed;

// ../cli/src/languages/rust/census.ts
var MINIMUM_PATCH = 143;
var PROFILE = "sniff";
var toolConfig = (store) => `[store]
dir = ${JSON.stringify(store.split(sep).join("/"))}

[profile.${PROFILE}]
retries = 0
fail-fast = false

[profile.${PROFILE}.junit]
path = "junit.xml"
report-skipped = "ignored"
flaky-fail-status = "failure"
store-success-output = false
store-failure-output = false
`;
var LIBRARY_KINDS = /* @__PURE__ */ new Set(["lib", "rlib", "dylib", "cdylib", "staticlib"]);
var REFUSED_PROFILE_KEYS = [
  "default-filter",
  "retries",
  "flaky-result",
  "junit",
  "overrides",
  "scripts"
];
var ListSummary = external_exports.object({
  "rust-suites": external_exports.record(
    external_exports.string(),
    external_exports.object({
      "package-name": external_exports.string(),
      "binary-id": external_exports.string(),
      "binary-name": external_exports.string(),
      kind: external_exports.string(),
      status: external_exports.string().optional(),
      testcases: external_exports.record(
        external_exports.string(),
        external_exports.object({
          ignored: external_exports.boolean(),
          "filter-match": external_exports.object({ status: external_exports.string(), reason: external_exports.string().optional() }).optional()
        })
      )
    })
  )
});
var Metadata = external_exports.object({
  packages: external_exports.array(
    external_exports.object({
      name: external_exports.string(),
      targets: external_exports.array(
        external_exports.object({ name: external_exports.string(), kind: external_exports.array(external_exports.string()), src_path: external_exports.string() })
      )
    })
  )
});
function findRustProject(at, file) {
  let dir = dirname(join(at.root, file));
  for (; ; ) {
    if (existsSync(join(dir, "Cargo.lock"))) return { cwd: dir };
    if (dir === at.root || !relative(at.root, dir) || relative(at.root, dir).startsWith(".."))
      break;
    dir = dirname(dir);
  }
  return `Cannot find the Cargo workspace (Cargo.lock) for ${file}.`;
}
function nextestConfigRefusal(text) {
  if (text === null) return null;
  let config;
  try {
    config = parse(text);
  } catch {
    return "the repository's .config/nextest.toml cannot be parsed";
  }
  const profiles = config.profile ?? {};
  if (profiles[PROFILE])
    return `the repository's nextest configuration defines a ${PROFILE} profile`;
  const found = REFUSED_PROFILE_KEYS.filter((key) => profiles.default?.[key] !== void 0);
  if (found.length)
    return `the repository's default nextest profile sets ${found.join(", ")}, which can change which tests run or how outcomes are reported`;
  if (config.scripts !== void 0 || config.script !== void 0)
    return "the repository's nextest configuration defines scripts";
  if (config.store !== void 0)
    return "the repository's nextest configuration sets the store directory Sniff reads the JUnit report from";
  return null;
}
function parseJunit(xml) {
  const outcomes = /* @__PURE__ */ new Map();
  const pattern = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of xml.matchAll(pattern)) {
    const attributes = match[1] ?? "";
    const name2 = attribute(attributes, "name");
    const suite = attribute(attributes, "classname");
    if (name2 === null || suite === null) return "a JUnit testcase has no name or classname";
    const body = match[3] ?? "";
    const outcome = /<(?:failure|error|flakyFailure|flakyError)\b/.test(body) ? "failed" : /<skipped\b/.test(body) ? "skipped" : "passed";
    const key = `${suite}\0${name2}`;
    if (outcomes.has(key)) return `JUnit reports ${suite} ${name2} more than once`;
    outcomes.set(key, outcome);
  }
  return outcomes;
}
function attribute(attributes, name2) {
  const match = new RegExp(`\\b${name2}="([^"]*)"`).exec(attributes);
  return match?.[1] === void 0 ? null : decode(match[1]);
}
function decode(text) {
  return text.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[\da-f]+);/gi, (entity, code) => {
    const named = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    if (named[code]) return named[code];
    return String.fromCodePoint(
      code.startsWith("#x") ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
    );
  });
}
function canonical(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}
function modulePath(targetRoot, file) {
  if (file === targetRoot) return "";
  const base = dirname(targetRoot);
  const rel = relative(base, file).split(sep).join("/");
  if (rel.startsWith("..") || !rel.endsWith(".rs")) return null;
  const parts = rel.slice(0, -3).split("/");
  if (parts.at(-1) === "mod") parts.pop();
  if (parts.length === 0 || parts.some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(part)))
    return null;
  return parts.join("::");
}
function compiledUnderTest(skip) {
  const gate = /^#\[cfg\((.*)\)\]$/s.exec(skip.replace(/\s+/g, ""));
  if (!gate?.[1]) return true;
  let at = 0;
  const text = gate[1];
  const predicate = () => {
    const name2 = /^[\w:]+/.exec(text.slice(at))?.[0] ?? "";
    at += name2.length;
    if (text[at] === "=") {
      at += 1 + (/^"(?:[^"\\]|\\.)*"/.exec(text.slice(at + 1))?.[0].length ?? 0);
      return null;
    }
    if (text[at] !== "(") return name2 === "test" ? true : null;
    at++;
    const args = [];
    while (at < text.length && text[at] !== ")") {
      args.push(predicate());
      if (text[at] === ",") at++;
    }
    at++;
    if (name2 === "not") return args[0] === null || args[0] === void 0 ? null : !args[0];
    if (name2 === "all") return args.includes(false) ? false : args.includes(null) ? null : true;
    if (name2 === "any") return args.includes(true) ? true : args.includes(null) ? null : false;
    return null;
  };
  return predicate() !== false;
}
function attributeTests(files, facts, suites, targets, outcomes, root) {
  const tests = [];
  const problems = [];
  files.forEach((file, index) => {
    const scanned = facts[index];
    if (typeof scanned === "string" || scanned === void 0) {
      problems.push(`tests in ${file} cannot be attributed: ${scanned ?? "no scan result"}`);
      return;
    }
    const seen = /* @__PURE__ */ new Map();
    const eligible = scanned.filter((test) => test.skips.every((skip) => compiledUnderTest(skip)));
    for (const suite of suites) {
      const targetRoot = targets.get(
        `${suite["package-name"]}\0${suite["binary-name"]}\0${suite.kind}`
      );
      if (!targetRoot) continue;
      const prefix = modulePath(targetRoot, join(root, file));
      if (prefix === null) continue;
      const qualify = (name2) => prefix ? `${prefix}::${name2}` : name2;
      const scannedNames = new Set(scanned.map((test) => qualify(test.name)));
      const claims = /* @__PURE__ */ new Map();
      for (const test of eligible) {
        const full = qualify(test.name);
        const rows = suite.testcases[full] ? [full] : Object.keys(suite.testcases).filter(
          (name2) => name2.startsWith(`${full}::`) && !scannedNames.has(name2)
        );
        for (const row of rows) claims.set(row, [...claims.get(row) ?? [], test]);
      }
      for (const [row, claimants] of claims) {
        const listed = suite.testcases[row];
        const owner = claimants[0];
        if (!listed || !owner) continue;
        const name2 = prefix ? row.slice(prefix.length + 2) : row;
        const previous = seen.get(name2);
        if (previous) {
          problems.push(
            `test ${name2} in ${file} runs in both ${previous} and ${suite["binary-id"]}`
          );
          continue;
        }
        seen.set(name2, suite["binary-id"]);
        const outcome = listed.ignored ? "skipped" : outcomes.get(`${suite["binary-id"]}\0${row}`);
        if (!outcome) {
          problems.push(`nextest did not report ${suite["binary-id"]} ${row}`);
          continue;
        }
        tests.push({
          file,
          name: name2,
          identity: JSON.stringify([suite["binary-id"], row]),
          status: outcome,
          assertions: null,
          line: owner.line,
          ...claimants.length > 1 ? { claimants: claimants.map((test) => `${test.name}\0${test.hash}`).sort() } : {}
        });
      }
    }
  });
  return { tests, problems };
}
function runRustCensus(request) {
  const unverified = (reason) => ({
    tests: [],
    focused: [],
    state: "unverified",
    reason,
    unverified: [reason]
  });
  const failed = (reason) => ({ tests: [], focused: [], state: "failed", reason });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("NEXTEST_"))
  );
  env.CARGO_TERM_COLOR = "never";
  const cargo = (args, budget) => spawnWithBudget(
    "cargo",
    args,
    { cwd: request.cwd, env, encoding: "utf8", maxBuffer: 1 << 28 },
    budget
  );
  const version = cargo(["nextest", "--version"], request.budget);
  const match = /cargo-nextest (\d+)\.(\d+)\.(\d+)/.exec(version.stdout ?? "");
  if (version.error || version.status !== 0 || !match)
    return unverified("cargo-nextest is not installed; install cargo-nextest 0.9.143 or later");
  if (match[1] !== "0" || match[2] !== "9" || Number(match[3]) < MINIMUM_PATCH)
    return unverified(
      `cargo-nextest ${match[1]}.${match[2]}.${match[3]} is not supported; install 0.9.143 or later in 0.9.x`
    );
  const configPath = join(request.cwd, ".config", "nextest.toml");
  const refusal = nextestConfigRefusal(
    existsSync(configPath) ? readFileSync(configPath, "utf8") : null
  );
  if (refusal) return unverified(refusal);
  const scratch = mkdtempSync(join(tmpdir(), "sniff-nextest-"));
  try {
    const configFile = join(scratch, "nextest.toml");
    const store = join(scratch, "store");
    writeFileSync(configFile, toolConfig(store));
    env.CARGO_TARGET_DIR = join(scratch, "target");
    const common = [
      "--workspace",
      "--tool-config-file",
      `sniff:${configFile}`,
      "--profile",
      PROFILE,
      "--ignore-default-filter"
    ];
    const metadata = cargo(["metadata", "--format-version", "1", "--no-deps"], request.budget);
    if (metadata.error || metadata.status !== 0)
      return failed("cargo metadata failed; the workspace manifest may be invalid");
    const parsedMetadata = Metadata.safeParse(JSON.parse(metadata.stdout));
    if (!parsedMetadata.success) return unverified("cargo metadata returned an unexpected format");
    const targets = /* @__PURE__ */ new Map();
    for (const pkg of parsedMetadata.data.packages)
      for (const target of pkg.targets)
        for (const kind of target.kind)
          targets.set(
            `${pkg.name}\0${target.name}\0${LIBRARY_KINDS.has(kind) ? "lib" : kind}`,
            canonical(target.src_path)
          );
    const list = cargo(["nextest", "list", ...common, "--message-format", "json"], request.budget);
    if (list.error || list.status !== 0)
      return failed("cargo nextest could not build or list the tests");
    let summary;
    try {
      const parsed = ListSummary.safeParse(JSON.parse(list.stdout));
      if (!parsed.success) return unverified("cargo nextest list returned an unexpected format");
      summary = parsed.data;
    } catch {
      return unverified("cargo nextest list did not return JSON");
    }
    const suites = Object.values(summary["rust-suites"]);
    const run = cargo(
      ["nextest", "run", ...common, "--no-fail-fast", "--retries", "0", "--no-tests", "pass"],
      request.budget
    );
    if (run.error) return unverified(`cargo nextest run failed to start: ${run.error.message}`);
    const junitPath = join(store, PROFILE, "junit.xml");
    if (!existsSync(junitPath))
      return failed("cargo nextest run produced no JUnit report; the build may have failed");
    const outcomes = parseJunit(readFileSync(junitPath, "utf8"));
    rmSync(junitPath, { force: true });
    if (typeof outcomes === "string") return unverified(outcomes);
    const problems = [];
    const expected = /* @__PURE__ */ new Set();
    for (const suite of suites) {
      for (const [name2, testcase] of Object.entries(suite.testcases)) {
        const match2 = testcase["filter-match"];
        if (match2 && match2.status !== "matches" && match2.reason !== "ignored") continue;
        const key = `${suite["binary-id"]}\0${name2}`;
        expected.add(key);
        const outcome = outcomes.get(key);
        if (outcome === void 0)
          problems.push(`nextest did not report ${suite["binary-id"]} ${name2}`);
        else if (outcome === "skipped" !== testcase.ignored)
          problems.push(
            `nextest reported ${suite["binary-id"]} ${name2} as ${outcome} against its listing`
          );
      }
    }
    for (const key of outcomes.keys())
      if (!expected.has(key))
        problems.push(`nextest reported an unlisted test ${key.replace("\0", " ")}`);
    if (run.status !== 0 && ![...outcomes.values()].includes("failed"))
      problems.push(`cargo nextest run exited with ${run.status} without a failing test`);
    const sources = request.files.map((file) => {
      try {
        return { path: file, source: readFileSync(join(request.root, file), "utf8") };
      } catch {
        return { path: file, source: "" };
      }
    });
    const attributed = attributeTests(
      request.files,
      scanWithGrammar("rust", sources, request.budget),
      suites,
      targets,
      outcomes,
      canonical(request.root)
    );
    problems.push(...attributed.problems);
    if (problems.length) return { ...unverified(problems.join("; ")), tests: attributed.tests };
    const failing = [...outcomes.values()].filter((outcome) => outcome === "failed").length;
    return {
      tests: attributed.tests,
      focused: [],
      state: failing ? "failed" : "ok",
      reason: failing ? `${failing} Rust test${failing === 1 ? "" : "s"} failed` : null
    };
  } catch (error) {
    if (error instanceof BudgetExceeded) throw error;
    return unverified(`the Rust census failed: ${error.message}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ../cli/src/languages/rust/config.ts
var TARGETS = ["lib", "bin", "test", "bench", "example"];
var TARGET_KEYS = ["name", "path", "test", "harness", "doctest", "required-features"];
var PACKAGE_KEYS = ["autotests", "autobins", "autobenches", "autoexamples", "autolib"];
var name = (path) => path.split("/").at(-1) ?? "";
var isNextest = (path) => /(?:^|\/)\.config\/nextest\.toml$/.test(path);
var isMutants = (path) => /(?:^|\/)\.cargo\/mutants\.toml$/.test(path);
function isRustConfig(path) {
  return name(path) === "Cargo.toml" || isNextest(path) || isMutants(path);
}
function isNextestConfig(path) {
  return isNextest(path);
}
function rustConfigFindings(path, base, head) {
  if (base === head) return [];
  const finding = (detail) => [
    { rule: "test_config_changed", severity: "warning", file: path, line: 1, test: null, detail }
  ];
  if (isNextest(path)) return finding(`nextest configuration ${path} changed`);
  if (isMutants(path)) return finding(`cargo-mutants configuration ${path} changed`);
  if (testSettings(base) === testSettings(head)) return [];
  return finding(`test target settings in ${path} changed`);
}
function testSettings(text) {
  if (text === null) return "null";
  let manifest;
  try {
    manifest = parse(text);
  } catch {
    return "unparsable";
  }
  const pick = (value, keys) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(
    keys.map((key) => [key, value[key] ?? null])
  ) : value ?? null;
  const settings = {
    package: pick(manifest.package, PACKAGE_KEYS)
  };
  for (const target of TARGETS) {
    const value = manifest[target];
    settings[target] = Array.isArray(value) ? value.map((entry) => pick(entry, TARGET_KEYS)) : pick(value, TARGET_KEYS);
  }
  return JSON.stringify(settings);
}

// ../cli/src/languages/rust/mutate.ts
import { existsSync as existsSync2, mkdtempSync as mkdtempSync2, readFileSync as readFileSync2, rmSync as rmSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import { dirname as dirname2, join as join2, relative as relative2, sep as sep2 } from "node:path";
var CARGO_MUTANTS_INSTALL = "cargo install --locked cargo-mutants@27.1.0";
var MAJOR = "27";
var Position = external_exports.object({ line: external_exports.int().positive(), column: external_exports.int().nonnegative() });
var MutantRecord = external_exports.object({
  name: external_exports.string(),
  package: external_exports.string(),
  file: external_exports.string(),
  span: external_exports.object({ start: Position, end: Position }),
  replacement: external_exports.string(),
  genre: external_exports.string()
});
var Outcomes = external_exports.object({
  cargo_mutants_version: external_exports.string(),
  outcomes: external_exports.array(
    external_exports.object({
      scenario: external_exports.union([external_exports.literal("Baseline"), external_exports.object({ Mutant: MutantRecord })]),
      summary: external_exports.enum([
        "Success",
        "CaughtMutant",
        "MissedMutant",
        "Unviable",
        "Timeout",
        "Failure"
      ])
    })
  )
});
function inDiff(projectRoot, workspaceRoot, files) {
  const hunks = [];
  for (const file of files) {
    if (file.ranges.length === 0) continue;
    const absolute = join2(workspaceRoot, file.path);
    const path = relative2(projectRoot, absolute).split(sep2).join("/");
    if (path.startsWith("..") || !existsSync2(absolute)) continue;
    const lines = readFileSync2(absolute, "utf8").split(/\r?\n/);
    hunks.push(`--- a/${path}
+++ b/${path}
`);
    for (const { start, end } of file.ranges) {
      const added = lines.slice(start - 1, end);
      hunks.push(
        `@@ -${start - 1},0 +${start},${added.length} @@
${added.map((line) => `+${line}
`).join("")}`
      );
    }
  }
  return hunks.join("");
}
function parseOutcomes(text, projectRoot, workspaceRoot) {
  const parsed = Outcomes.safeParse(JSON.parse(text));
  const empty = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
  if (!parsed.success)
    return {
      version: null,
      counts: empty,
      mutants: [],
      error: {
        code: "engine_failed",
        message: "cargo-mutants outcomes.json has an unexpected format."
      }
    };
  const counts = { ...empty };
  const mutants = [];
  const sources = /* @__PURE__ */ new Map();
  for (const outcome of parsed.data.outcomes) {
    if (outcome.scenario === "Baseline") {
      if (outcome.summary !== "Success")
        return {
          version: parsed.data.cargo_mutants_version,
          counts: empty,
          mutants: [],
          error: {
            code: "engine_failed",
            message: "The unmutated Rust tests failed under cargo-mutants."
          }
        };
      continue;
    }
    const mutant = outcome.scenario.Mutant;
    if (outcome.summary === "CaughtMutant" || outcome.summary === "Timeout") counts.killed++;
    else if (outcome.summary === "Unviable") counts.excluded++;
    else if (outcome.summary === "MissedMutant") {
      counts.survived++;
      const absolute = join2(projectRoot, mutant.file);
      const file = relative2(workspaceRoot, absolute).split(sep2).join("/");
      let lines = sources.get(absolute);
      if (!lines) {
        lines = existsSync2(absolute) ? readFileSync2(absolute, "utf8").split(/\r?\n/) : [];
        sources.set(absolute, lines);
      }
      const { start, end } = mutant.span;
      const endLine = Math.max(start.line, end.line);
      const original = start.line === end.line ? (lines[start.line - 1] ?? "").slice(start.column - 1, end.column - 1) : lines.slice(start.line - 1, end.line).join("\n").trim();
      mutants.push({
        file,
        line: start.line,
        endLine,
        status: "survived",
        mutator: mutant.genre,
        original,
        replacement: mutant.replacement,
        tests: []
      });
    } else
      return {
        version: parsed.data.cargo_mutants_version,
        counts: empty,
        mutants: [],
        error: {
          code: "engine_failed",
          message: `cargo-mutants reported ${outcome.summary} for ${mutant.name}.`
        }
      };
  }
  return { version: parsed.data.cargo_mutants_version, counts, mutants, error: null };
}
function runCargoMutants(options) {
  const empty = { killed: 0, survived: 0, noCoverage: 0, excluded: 0 };
  const failure = (code, message) => ({
    version: null,
    counts: empty,
    mutants: [],
    skipped: [],
    error: { code, message }
  });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("NEXTEST_"))
  );
  env.NEXTEST_RETRIES = "0";
  env.CARGO_TERM_COLOR = "never";
  const version = spawnWithBudget(
    "cargo",
    ["mutants", "--version"],
    { cwd: options.cwd, env, encoding: "utf8" },
    options.budget
  );
  const match = /cargo-mutants (\d+)\.(\d+)\.(\d+)/.exec(version.stdout ?? "");
  if (version.error || version.status !== 0 || !match)
    return failure(
      "engine_missing",
      `cargo-mutants is not installed; run: ${CARGO_MUTANTS_INSTALL}`
    );
  if (match[1] !== MAJOR)
    return failure(
      "engine_missing",
      `cargo-mutants ${match[1]}.${match[2]}.${match[3]} is not supported; run: ${CARGO_MUTANTS_INSTALL}`
    );
  const projects = /* @__PURE__ */ new Map();
  for (const file of options.files) {
    let dir = dirname2(join2(options.root, file.path));
    while (!existsSync2(join2(dir, "Cargo.lock")) && relative2(options.root, dir) && !relative2(options.root, dir).startsWith(".."))
      dir = dirname2(dir);
    if (!existsSync2(join2(dir, "Cargo.lock"))) continue;
    projects.set(dir, [...projects.get(dir) ?? [], file]);
  }
  const counts = { ...empty };
  const mutants = [];
  let reported = `${match[1]}.${match[2]}.${match[3]}`;
  for (const [project, files] of projects) {
    const scratch = mkdtempSync2(join2(tmpdir2(), "sniff-cargo-mutants-"));
    try {
      const diff = inDiff(project, options.root, files);
      if (!diff) continue;
      const diffPath = join2(scratch, "changes.diff");
      writeFileSync2(diffPath, diff);
      const output = join2(scratch, "out");
      const run = spawnWithBudget(
        "cargo",
        [
          "mutants",
          "--in-diff",
          diffPath,
          "--test-tool",
          "nextest",
          "--output",
          output,
          "--no-shuffle",
          "--jobs",
          String(Math.max(1, options.concurrency ?? 1)),
          "--colors",
          "never"
        ],
        { cwd: project, env, encoding: "utf8", maxBuffer: 1 << 28 },
        options.budget
      );
      if (run.error)
        return failure("engine_failed", `cargo-mutants failed to start: ${run.error.message}`);
      const outcomes = join2(output, "mutants.out", "outcomes.json");
      if (![0, 2, 3, 4].includes(run.status ?? -1) || !existsSync2(outcomes)) {
        if (run.status === 0 && !existsSync2(outcomes)) continue;
        return failure(
          "engine_failed",
          `cargo-mutants exited with ${run.status}: ${(run.stderr ?? "").trim().split("\n").at(-1) ?? ""}`
        );
      }
      const result = parseOutcomes(readFileSync2(outcomes, "utf8"), project, options.root);
      if (result.error) return { ...result, skipped: [] };
      reported = result.version ?? reported;
      counts.killed += result.counts.killed;
      counts.survived += result.counts.survived;
      counts.excluded += result.counts.excluded;
      mutants.push(...result.mutants);
    } catch (error) {
      if (error instanceof BudgetExceeded) throw error;
      return failure("engine_failed", `cargo-mutants failed: ${error.message}`);
    } finally {
      rmSync2(scratch, { recursive: true, force: true });
    }
  }
  return { version: reported, counts, mutants, skipped: [], error: null };
}

// ../cli/src/languages/rust/index.ts
function isRustTestPath(path) {
  if (/(?:^|\/)benches\//.test(path)) return false;
  return /(?:^|\/)tests\/(?:.*\/)?[^/]+\.rs$/.test(path) || /(?:^|\/)(?:tests|[^/]+_tests?)\.rs$/.test(path);
}
function docTests(source) {
  if (source === null) return "";
  const blocks = [];
  let open = false;
  for (const line of source.split(/\r?\n/)) {
    const doc = /^\s*\/\/[/!](?!\/)\s?(.*)$/.exec(line);
    if (!doc) {
      open = false;
      continue;
    }
    const text = doc[1] ?? "";
    if (/^\s*```/.test(text)) {
      blocks.push(text.trim());
      open = !open;
    } else if (open) blocks.push(text.trimEnd());
  }
  return blocks.join("\n");
}
function doctestFindings(path, base, head) {
  if (head === null || docTests(base) === docTests(head)) return [];
  return [
    {
      rule: "census_unverified",
      severity: "warning",
      file: path,
      line: 1,
      test: null,
      detail: "Doc tests in this file changed; Sniff's Rust census runs nextest, which does not run doc tests, so they were not verified."
    }
  ];
}
var rustAdapter = {
  id: "rust",
  runner: "nextest",
  engine: "cargo-mutants",
  extensions: ["rs"],
  classify: (path) => isRustTestPath(path) ? "test" : "source",
  isRunnerConfig: isNextestConfig,
  findProject: findRustProject,
  census: runRustCensus,
  sourceFindings: doctestFindings,
  scan: (files, budget) => scanWithGrammar("rust", files, budget),
  config: { matches: isRustConfig, findings: rustConfigFindings },
  mutate: runCargoMutants
};

// ../cli/src/languages/index.ts
var ADAPTERS = [rustAdapter];
function adapterFor(path) {
  const dot = path.lastIndexOf(".");
  if (dot < 0 || dot < path.lastIndexOf("/")) return void 0;
  const extension = path.slice(dot + 1);
  return ADAPTERS.find((adapter) => adapter.extensions.includes(extension));
}
function adapterForLanguage(language) {
  return ADAPTERS.find((adapter) => adapter.id === language);
}
function adapterForRunner(runner) {
  return ADAPTERS.find((adapter) => adapter.runner === runner);
}
function isAdapterRunnerConfig(path) {
  return ADAPTERS.some((adapter) => adapter.isRunnerConfig(path));
}

// ../cli/src/classify.ts
var import_picomatch = __toESM(require_picomatch(), 1);
var JS_EXT = "{ts,tsx,js,jsx,mjs,cjs,mts,cts}";
var DEFAULT_TEST_GLOBS = [
  `**/*.{test,spec}.${JS_EXT}`,
  "**/__tests__/**",
  "**/test_*.py",
  "**/*_test.py",
  "**/tests/**/*.py",
  "**/conftest.py"
];
var isRunnerConfig = (0, import_picomatch.default)(`**/{vitest,jest,playwright}.config.${JS_EXT}`, { dot: true });
var isStrykerConfig = (0, import_picomatch.default)(`**/stryker.{config,conf}.${JS_EXT}`, { dot: true });
var isDefaultJestTest = (0, import_picomatch.default)("**/?(*.)+(spec|test).?([mc])[jt]s?(x)", { dot: true });
function isDefaultJsTest(path) {
  return isDefaultJestTest(path);
}
function createTestMatcher(testGlobs) {
  return (0, import_picomatch.default)([...testGlobs], { dot: true });
}
function isScriptLanguage(language) {
  return language === "ts" || language === "js";
}
function isTestRunnerConfig(path) {
  const name2 = path.split("/").at(-1) ?? "";
  return isAdapterRunnerConfig(path) || /^\.?pytest\.(?:ini|toml)$/.test(name2) || name2 === "mocha.opts" || /^\.mocharc\.(?:[cm]?js|jsonc?|ya?ml)$/.test(name2) || /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/.test(
    name2
  );
}
var LANGUAGES = {
  ts: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  py: "py"
};
function createClassifier(testGlobs = DEFAULT_TEST_GLOBS) {
  const isTest = createTestMatcher(testGlobs);
  return (path) => {
    if (/\.d\.[mc]?ts$/.test(path)) return void 0;
    const adapter = adapterFor(path);
    if (adapter) {
      const role = adapter.classify(path);
      return role ? { language: adapter.id, role } : void 0;
    }
    const language = LANGUAGES[path.slice(path.lastIndexOf(".") + 1)];
    if (!language || !path.includes(".")) return void 0;
    if (isRunnerConfig(path) || isStrykerConfig(path) || /^\.mocharc\./.test(path.split("/").at(-1) ?? ""))
      return { language, role: "config" };
    return { language, role: isTest(path) ? "test" : "source" };
  };
}

export {
  parse,
  ADAPTERS,
  adapterFor,
  adapterForLanguage,
  adapterForRunner,
  DEFAULT_TEST_GLOBS,
  isDefaultJsTest,
  createTestMatcher,
  isScriptLanguage,
  isTestRunnerConfig,
  createClassifier
};
/*! Bundled license information:

smol-toml/dist/error.js:
smol-toml/dist/primitive.js:
smol-toml/dist/date.js:
smol-toml/dist/extract.js:
smol-toml/dist/util.js:
smol-toml/dist/struct.js:
smol-toml/dist/parse.js:
smol-toml/dist/stringify.js:
smol-toml/dist/index.js:
  (*!
   * Copyright (c) Squirrel Chat et al., All rights reserved.
   * SPDX-License-Identifier: BSD-3-Clause
   *
   * Redistribution and use in source and binary forms, with or without
   * modification, are permitted provided that the following conditions are met:
   *
   * 1. Redistributions of source code must retain the above copyright notice, this
   *    list of conditions and the following disclaimer.
   * 2. Redistributions in binary form must reproduce the above copyright notice,
   *    this list of conditions and the following disclaimer in the
   *    documentation and/or other materials provided with the distribution.
   * 3. Neither the name of the copyright holder nor the names of its contributors
   *    may be used to endorse or promote products derived from this software without
   *    specific prior written permission.
   *
   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
   * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
   * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
   * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
   * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
   * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
   * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
   * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
   * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
   * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
   *)
*/
