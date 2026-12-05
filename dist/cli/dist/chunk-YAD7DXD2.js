import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
import {
  require_dist
} from "./chunk-T4KKBUK4.js";
import {
  DEFAULT_TEST_GLOBS,
  createClassifier
} from "./chunk-VYJCHIPB.js";
import {
  require_picomatch
} from "./chunk-SMQVI3XP.js";
import {
  DEFAULT_THRESHOLD,
  buildVerdict
} from "./chunk-NDQRHCH6.js";
import "./chunk-IVGYVJ36.js";
import "./chunk-YXJWSRQE.js";
import {
  external_exports
} from "./chunk-C73L45KY.js";
import "./chunk-PFXH6QJW.js";
import {
  parse,
  parseExpression
} from "./chunk-XOKCZAYZ.js";
import {
  __toESM
} from "./chunk-WX5NAWU6.js";

// ../cli/src/gate.ts
var import_yaml3 = __toESM(require_dist(), 1);
import { execFileSync } from "node:child_process";
import { TextDecoder } from "node:util";

// ../cli/src/gate-engines.ts
import { posix } from "node:path";
import { isDeepStrictEqual } from "node:util";

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/error.js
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

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/primitive.js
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

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/date.js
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

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/extract.js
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

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/util.js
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

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/struct.js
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

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/parse.js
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
function parse2(toml, options = {}) {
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

// ../../../../jam_01M8ZGKS3GDNZRH75EB5J8DCVW/sniff/node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/stringify.js
var HAS_WELLFORMED = !!"".isWellFormed;

// ../cli/src/gate-engines.ts
var MAX_TEXT_BYTES = 1024 * 1024;
var MAX_PATHS = 2e4;
var MAX_PATTERNS = 256;
var MAX_MATCHES = 2e5;
var STRYKER_NAMES = [
  "stryker.conf",
  ".stryker.conf",
  "stryker.config",
  ".stryker.config"
].flatMap((name) => ["json", "js", "mjs", "cjs"].map((extension) => `${name}.${extension}`));
var MUTATORS = /* @__PURE__ */ new Set([
  "ArithmeticOperator",
  "ArrayDeclaration",
  "BlockStatement",
  "BooleanLiteral",
  "ConditionalExpression",
  "EqualityOperator",
  "LogicalOperator",
  "ObjectLiteral",
  "OptionalChaining",
  "Regex",
  "StringLiteral",
  "UnaryOperator",
  "UpdateOperator"
]);
var STRYKER_OVERRIDES = /* @__PURE__ */ new Set(["mutate", "reporters", "jsonReporter", "incremental"]);
var MUTMUT_SELECTION = /* @__PURE__ */ new Set([
  "source_paths",
  "paths_to_mutate",
  "only_mutate",
  "do_not_mutate"
]);
function advisory(surface, path, detail) {
  return [{ kind: "advisory", surface, path, detail }];
}
function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function present(snapshot, path) {
  return snapshot.paths.has(path) || snapshot.files.has(path) || snapshot.unreadable.has(path);
}
function text(snapshot, path) {
  if (snapshot.unreadable.has(path)) return void 0;
  const value = snapshot.files.get(path);
  return value !== void 0 && Buffer.byteLength(value, "utf8") <= MAX_TEXT_BYTES ? value : void 0;
}
function duplicateJsonKeys(node, depth = 0) {
  if (!object(node) || depth > 32) return depth > 32;
  if (node.type === "ObjectExpression") {
    if (!Array.isArray(node.properties)) return true;
    const keys = /* @__PURE__ */ new Set();
    for (const property of node.properties) {
      if (!object(property) || property.type !== "ObjectProperty" || !object(property.key))
        return true;
      if (property.key.type !== "StringLiteral" || typeof property.key.value !== "string")
        return true;
      if (keys.has(property.key.value) || duplicateJsonKeys(property.value, depth + 1)) return true;
      keys.add(property.key.value);
    }
  } else if (node.type === "ArrayExpression") {
    if (!Array.isArray(node.elements)) return true;
    return node.elements.some((element) => duplicateJsonKeys(element, depth + 1));
  }
  return false;
}
function json(value) {
  try {
    const parsed = JSON.parse(value);
    if (!object(parsed) || duplicateJsonKeys(parseExpression(value))) return void 0;
    return parsed;
  } catch {
    return void 0;
  }
}
function without(value, ignored) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !ignored.has(key)));
}
function strykerConfig(value) {
  const mutator = value.mutator === void 0 ? {} : value.mutator;
  const thresholds = value.thresholds === void 0 || value.thresholds === null ? {} : value.thresholds;
  if (!object(mutator) || !object(thresholds)) return void 0;
  const excluded = mutator.excludedMutations === void 0 ? [] : mutator.excludedMutations;
  if (!Array.isArray(excluded) || excluded.some((item) => typeof item !== "string"))
    return void 0;
  const other = without(value, /* @__PURE__ */ new Set([...STRYKER_OVERRIDES, "mutator", "thresholds"]));
  const otherMutator = without(mutator, /* @__PURE__ */ new Set(["excludedMutations"]));
  const otherThresholds = without(thresholds, /* @__PURE__ */ new Set(["break"]));
  const safeContext = Object.keys(otherMutator).length === 0 && Object.keys(otherThresholds).every(
    (key) => (key === "high" || key === "low") && typeof otherThresholds[key] === "number" && otherThresholds[key] >= 0 && otherThresholds[key] <= 100
  ) && Object.entries(other).every(([key, item]) => {
    if (key === "testRunner") return typeof item === "string";
    return ["plugins", "ignorers", "ignorePatterns"].includes(key) && Array.isArray(item) && item.length === 0;
  });
  return {
    exclusions: new Set(excluded),
    other: { ...other, mutator: otherMutator, thresholds: otherThresholds },
    safeContext
  };
}
function compareStryker(comparison, directory, changedPath) {
  const pathFor = (name) => directory === "." ? name : `${directory}/${name}`;
  const configs = (snapshot) => STRYKER_NAMES.map(pathFor).filter((path2) => present(snapshot, path2));
  const beforeNames = configs(comparison.base);
  const afterNames = configs(comparison.candidate);
  if (beforeNames.length !== 1 || afterNames.length !== 1 || beforeNames[0] !== afterNames[0]) {
    return advisory(
      "stryker",
      changedPath,
      "Stryker configuration was added, removed, or has competing files; effective settings are unverified."
    );
  }
  const path = beforeNames[0];
  if (!path.endsWith(".json")) {
    return advisory(
      "stryker",
      path,
      "Executable Stryker configuration is not evaluated; its effect is unverified."
    );
  }
  const beforeText = text(comparison.base, path);
  const afterText = text(comparison.candidate, path);
  if (beforeText === void 0 || afterText === void 0) {
    return advisory(
      "stryker",
      path,
      "Stryker configuration is missing, unreadable, or exceeds the text limit."
    );
  }
  const beforeJson = json(beforeText);
  const afterJson = json(afterText);
  if (!beforeJson || !afterJson) {
    return advisory("stryker", path, "Stryker JSON is invalid, ambiguous, or too deeply nested.");
  }
  const before = strykerConfig(beforeJson);
  const after = strykerConfig(afterJson);
  if (!before || !after)
    return advisory("stryker", path, "Stryker settings are not supported literals.");
  if (!isDeepStrictEqual(before.other, after.other)) {
    return advisory(
      "stryker",
      path,
      "Other Stryker settings changed, so the effective mutation selection is unverified."
    );
  }
  const added = [...after.exclusions].filter((name) => !before.exclusions.has(name));
  const removed = [...before.exclusions].filter((name) => !after.exclusions.has(name));
  if ((added.length > 0 || removed.length > 0) && [...before.exclusions, ...after.exclusions].some((name) => !MUTATORS.has(name))) {
    return advisory("stryker", path, "Stryker exclusions include unsupported mutator names.");
  }
  if (added.length === 0) return [];
  if (removed.length > 0 || !before.safeContext || !after.safeContext) {
    return advisory(
      "stryker",
      path,
      "Stryker exclusions changed alongside unsupported, mixed, or potentially redundant settings."
    );
  }
  return [
    {
      kind: "advisory",
      surface: "stryker",
      path,
      detail: `mutator.excludedMutations adds ${added.sort().join(", ")}; whether Sniff uses this configuration's directory is unverified.`
    }
  ];
}
function stringArray(value) {
  if (value === void 0) return [];
  if (!Array.isArray(value) || value.length > MAX_PATTERNS || value.some((item) => typeof item !== "string" || item.length > 512)) {
    return void 0;
  }
  return value;
}
function sourcePath(value) {
  if (value === ".") return value;
  if (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\/?$/.test(value)) return void 0;
  const segments = value.split("/").filter(Boolean);
  if (segments.some((part) => part === "." || part === "..")) return void 0;
  return segments.join("/");
}
function mutmutConfig(value) {
  const sources = stringArray(value.source_paths);
  const legacySources = stringArray(value.paths_to_mutate);
  const only = stringArray(value.only_mutate);
  const excluded = stringArray(value.do_not_mutate);
  if (!sources || !legacySources || !only || !excluded) return void 0;
  const effectiveSources = sources.length > 0 ? sources : legacySources;
  if (effectiveSources.length === 0) return void 0;
  const normalized = effectiveSources.map(sourcePath);
  if (normalized.some((entry) => entry === void 0)) return void 0;
  if ([...only, ...excluded].some((pattern) => !/^[A-Za-z0-9_.*/-]+$/.test(pattern)))
    return void 0;
  return {
    sources: normalized,
    only,
    excluded,
    other: without(value, MUTMUT_SELECTION)
  };
}
function globMatches(pattern, path) {
  const pieces = pattern.split("*");
  if (pieces.length === 1) return pattern === path;
  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  if (!path.startsWith(first) || !path.endsWith(last)) return false;
  let offset = first.length;
  const end = path.length - last.length;
  for (const part of pieces.slice(1, -1)) {
    const at = path.indexOf(part, offset);
    if (at < 0 || at + part.length > end) return false;
    offset = at + part.length;
  }
  return offset <= end;
}
function selected(config, path) {
  return config.sources.some(
    (source) => source === "." || path === source || path.startsWith(`${source}/`)
  ) && (config.only.length === 0 || config.only.some((pattern) => globMatches(pattern, path))) && !config.excluded.some((pattern) => globMatches(pattern, path));
}
function mutmutSection(value) {
  if (value.tool === void 0) return null;
  if (!object(value.tool)) return void 0;
  if (value.tool.mutmut === void 0) return null;
  return object(value.tool.mutmut) ? value.tool.mutmut : void 0;
}
function otherToml(value) {
  const tool = object(value.tool) ? without(value.tool, /* @__PURE__ */ new Set(["mutmut"])) : value.tool;
  return { ...value, tool };
}
function testGlobs(snapshot) {
  if (!present(snapshot, "package.json")) return null;
  const contents = text(snapshot, "package.json");
  if (contents === void 0) return void 0;
  const parsed = json(contents);
  if (!parsed) return void 0;
  if (parsed.sniff === void 0) return null;
  if (!object(parsed.sniff)) return void 0;
  if (parsed.sniff.testGlobs === void 0) return null;
  const globs2 = stringArray(parsed.sniff.testGlobs);
  return globs2?.length ? globs2 : void 0;
}
function compareMutmut(comparison, directory, changedPath) {
  const path = directory === "." ? "pyproject.toml" : `${directory}/pyproject.toml`;
  const setup = directory === "." ? "setup.cfg" : `${directory}/setup.cfg`;
  if (present(comparison.base, setup) || present(comparison.candidate, setup)) {
    return advisory(
      "mutmut",
      changedPath,
      "setup.cfg may supply or conflict with mutmut settings; its effective configuration is unverified."
    );
  }
  if (!present(comparison.base, path) || !present(comparison.candidate, path)) {
    return advisory(
      "mutmut",
      changedPath,
      "A mutmut configuration was added or removed; source-selection defaults are unverified."
    );
  }
  const beforeText = text(comparison.base, path);
  const afterText = text(comparison.candidate, path);
  if (beforeText === void 0 || afterText === void 0) {
    return advisory(
      "mutmut",
      path,
      "pyproject.toml is missing, unreadable, or exceeds the text limit."
    );
  }
  let beforeSection;
  let afterSection;
  let beforeDocument;
  let afterDocument;
  try {
    beforeDocument = parse2(beforeText, { unsafeKeyBehaviour: "throw", maxDepth: 32 });
    afterDocument = parse2(afterText, { unsafeKeyBehaviour: "throw", maxDepth: 32 });
    beforeSection = mutmutSection(beforeDocument);
    afterSection = mutmutSection(afterDocument);
  } catch {
    return advisory("mutmut", path, "pyproject.toml is invalid, ambiguous, or too deeply nested.");
  }
  if (beforeSection === void 0 || afterSection === void 0) {
    return advisory("mutmut", path, "The mutmut TOML section is not a supported literal table.");
  }
  if (beforeSection === null && afterSection === null) return [];
  if (beforeSection === null || afterSection === null) {
    return advisory(
      "mutmut",
      path,
      "The mutmut section was added or removed; source-selection defaults are unverified."
    );
  }
  if (isDeepStrictEqual(beforeSection, afterSection)) return [];
  if (!isDeepStrictEqual(otherToml(beforeDocument), otherToml(afterDocument))) {
    return advisory(
      "mutmut",
      path,
      "Other pyproject.toml settings changed alongside mutmut configuration."
    );
  }
  const before = mutmutConfig(beforeSection);
  const after = mutmutConfig(afterSection);
  if (!before || !after)
    return advisory(
      "mutmut",
      path,
      "Mutmut source selection uses defaults, unsupported patterns, or nonliteral settings."
    );
  if (!isDeepStrictEqual(before.other, after.other)) {
    return advisory(
      "mutmut",
      path,
      "Other mutmut settings changed alongside source selection, so their combined effect is unverified."
    );
  }
  const prefix = directory === "." ? "" : `${directory}/`;
  const paths = [.../* @__PURE__ */ new Set([...comparison.base.paths, ...comparison.candidate.paths])].filter((entry) => entry.startsWith(prefix) && entry.endsWith(".py")).sort();
  if (paths.length > MAX_PATHS || paths.some((entry) => !sourcePath(entry.slice(prefix.length)))) {
    return advisory("mutmut", path, "The source inventory exceeds supported path or size limits.");
  }
  const patternCount = before.sources.length + before.only.length + before.excluded.length + after.sources.length + after.only.length + after.excluded.length;
  if (paths.length * patternCount > MAX_MATCHES) {
    return advisory("mutmut", path, "The source-selection comparison exceeds its work limit.");
  }
  const baseGlobs = testGlobs(comparison.base);
  const candidateGlobs = testGlobs(comparison.candidate);
  if (baseGlobs === void 0 || candidateGlobs === void 0 || !isDeepStrictEqual(baseGlobs, candidateGlobs)) {
    return advisory(
      "mutmut",
      path,
      "Sniff test classification is missing, ambiguous, or changed alongside mutmut selection."
    );
  }
  if (baseGlobs !== null) {
    return advisory(
      "mutmut",
      path,
      "Custom Sniff test classification makes source ownership unverified."
    );
  }
  const classifier = createClassifier();
  const lost = [];
  const gained = [];
  for (const file of paths) {
    const local = file.slice(prefix.length);
    const wasSelected = selected(before, local);
    const isSelected = selected(after, local);
    if (wasSelected && !isSelected) lost.push(file);
    if (!wasSelected && isSelected) gained.push(file);
  }
  if (lost.length === 0) return [];
  const witness2 = lost.find(
    (file) => comparison.base.paths.has(file) && comparison.candidate.paths.has(file) && !comparison.base.unreadable.has(file) && !comparison.candidate.unreadable.has(file) && classifier(file)?.role === "source"
  );
  if (gained.length > 0 || !witness2) {
    return advisory(
      "mutmut",
      path,
      "Mutmut selection changed in mixed directions or no affected extant source path is proven."
    );
  }
  return [
    {
      kind: "advisory",
      surface: "mutmut",
      path,
      detail: `Mutmut source selection may no longer include ${witness2}; the effective configuration is unknown and the invocation directory is unverified.`
    }
  ];
}
function compareEngines(comparison) {
  const stryker = /* @__PURE__ */ new Map();
  const mutmut = /* @__PURE__ */ new Map();
  for (const path of [...comparison.changed].sort()) {
    const name = posix.basename(path);
    const directory = posix.dirname(path);
    if (STRYKER_NAMES.includes(name)) stryker.set(directory, path);
    if (name === "pyproject.toml" || name === "setup.cfg") mutmut.set(directory, path);
  }
  return [
    ...[...stryker].flatMap(([directory, path]) => compareStryker(comparison, directory, path)),
    ...[...mutmut].flatMap(([directory, path]) => compareMutmut(comparison, directory, path))
  ];
}

// ../cli/src/gate-selection.ts
var import_picomatch = __toESM(require_picomatch(), 1);
var import_yaml = __toESM(require_dist(), 1);
var MAX_TEXT_BYTES2 = 128 * 1024;
var MAX_PATHS2 = 1e4;
var MAX_GLOBS = 64;
var MAX_MATCH_OPERATIONS = 1e5;
var RUNNER_CONFIG = /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/;
var PYTHON_CONFIG = /^(?:pytest\.ini|\.pytest\.ini|pytest\.toml|\.pytest\.toml|pyproject\.toml|tox\.ini|setup\.cfg|conftest\.py)$/;
function object2(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text2(snapshot, path) {
  if (snapshot.unreadable.has(path)) return void 0;
  const value = snapshot.files.get(path);
  return value !== void 0 && Buffer.byteLength(value) <= MAX_TEXT_BYTES2 && !value.includes("\0") ? value : void 0;
}
function manifest(snapshot) {
  if (snapshot.unreadable.has("package.json")) return void 0;
  if (!snapshot.paths.has("package.json")) return {};
  const source = text2(snapshot, "package.json");
  if (source === void 0) return void 0;
  return jsonObject(source);
}
function jsonObject(source) {
  try {
    const value = JSON.parse(source);
    const document = (0, import_yaml.parseDocument)(source, { uniqueKeys: true, strict: true });
    if (document.errors.length || document.warnings.length) return void 0;
    return object2(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
function globs(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_GLOBS) return void 0;
  return value.every((item) => typeof item === "string" && safeGlob(item)) ? value : void 0;
}
function safeGlob(pattern, runner2 = false) {
  if (!pattern || pattern.length > 256 || (pattern.match(/[*?]/g)?.length ?? 0) > 12) return false;
  const body = !runner2 && pattern.startsWith("!") ? pattern.slice(1) : pattern;
  if (!body || body.startsWith("/") || body.includes("//") || body.endsWith("/")) return false;
  const withoutBraces = body.replace(/\{[a-zA-Z0-9_.-]+(?:,[a-zA-Z0-9_.-]+)+\}/g, "x");
  if (runner2 && withoutBraces !== body) return false;
  if (!/^[a-zA-Z0-9_./*?-]+$/.test(withoutBraces)) return false;
  const segments = withoutBraces.split("/");
  if (segments.filter((segment) => segment === "**").length > 2) return false;
  if (segments.filter((segment) => /[*?]/.test(segment)).length > 4) return false;
  return segments.every((segment) => {
    if (!segment || segment === "." || segment === ".." || segment.startsWith(".")) return false;
    return segment === "**" || !segment.includes("**") && (segment.match(/[*?]/g)?.length ?? 0) <= 2;
  });
}
function packageGlobs(pkg) {
  if (!pkg) return void 0;
  if (pkg.sniff === void 0) return [...DEFAULT_TEST_GLOBS];
  if (!object2(pkg.sniff)) return void 0;
  if (pkg.sniff.testGlobs === void 0) return [...DEFAULT_TEST_GLOBS];
  return globs(pkg.sniff.testGlobs);
}
function sameSet(left, right) {
  return JSON.stringify([...new Set(left)].sort()) === JSON.stringify([...new Set(right)].sort());
}
function literal(node, depth = 0) {
  if (depth > 16) return void 0;
  if (node.type === "StringLiteral") return node.value.length <= 256 ? node.value : void 0;
  if (node.type === "BooleanLiteral" || node.type === "NumericLiteral") return node.value;
  if (node.type === "NullLiteral") return null;
  if (node.type === "ArrayExpression") {
    if (node.elements.length > MAX_GLOBS) return void 0;
    const result2 = [];
    for (const element of node.elements) {
      if (!element || element.type === "SpreadElement") return void 0;
      const value = literal(element, depth + 1);
      if (value === void 0) return void 0;
      result2.push(value);
    }
    return result2;
  }
  if (node.type !== "ObjectExpression" || node.properties.length > 64) return void 0;
  const result = /* @__PURE__ */ Object.create(null);
  for (const property of node.properties) {
    if (property.type !== "ObjectProperty" || property.computed || property.shorthand)
      return void 0;
    const key = property.key.type === "Identifier" ? property.key.name : property.key.type === "StringLiteral" ? property.key.value : void 0;
    if (!key || key === "__proto__" || Object.hasOwn(result, key)) return void 0;
    const value = literal(property.value, depth + 1);
    if (value === void 0) return void 0;
    result[key] = value;
  }
  return result;
}
function runnerObject(snapshot, path, runner2) {
  const source = text2(snapshot, path);
  if (source === void 0) return void 0;
  try {
    if (path.endsWith(".json")) return jsonObject(source);
    const program = parse(source, {
      sourceType: "unambiguous",
      plugins: /\.[cm]?tsx?$/.test(path) ? ["typescript"] : []
    }).program;
    if (program.interpreter || program.directives.length) return void 0;
    let body = program.body;
    let defineConfig = false;
    if (body[0]?.type === "ImportDeclaration") {
      const declaration = body[0];
      defineConfig = runner2 === "vitest" && declaration.source.value === "vitest/config" && declaration.specifiers.length === 1 && declaration.specifiers[0]?.type === "ImportSpecifier" && declaration.specifiers[0].imported.type === "Identifier" && declaration.specifiers[0].imported.name === "defineConfig" && declaration.specifiers[0].local.name === "defineConfig";
      if (!defineConfig) return void 0;
      body = body.slice(1);
    }
    if (body.length !== 1) return void 0;
    const statement = body[0];
    let expression;
    if (statement?.type === "ExportDefaultDeclaration") expression = statement.declaration;
    else if (statement?.type === "ExpressionStatement") {
      const assignment = statement.expression;
      if (assignment.type !== "AssignmentExpression" || assignment.operator !== "=" || assignment.left.type !== "MemberExpression" || assignment.left.computed || assignment.left.object.type !== "Identifier" || assignment.left.object.name !== "module" || assignment.left.property.type !== "Identifier" || assignment.left.property.name !== "exports")
        return void 0;
      expression = assignment.right;
    }
    if (defineConfig) {
      if (expression?.type !== "CallExpression" || expression.callee.type !== "Identifier" || expression.callee.name !== "defineConfig" || expression.arguments.length !== 1 || expression.arguments[0]?.type !== "ObjectExpression")
        return void 0;
      expression = expression.arguments[0];
    }
    if (!expression) return void 0;
    const value = literal(expression);
    return object2(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
function selection(config, runner2) {
  if (!config) return void 0;
  let value = config;
  if (runner2 === "vitest") {
    if (Object.keys(config).some((key) => key !== "test") || !object2(config.test)) return void 0;
    value = config.test;
  }
  const includeKey = runner2 === "jest" ? "testMatch" : "include";
  const excludeKey = runner2 === "jest" ? "testPathIgnorePatterns" : "exclude";
  if (Object.keys(value).some((key) => key !== includeKey && key !== excludeKey)) return void 0;
  const include = value[includeKey];
  const exclude = value[excludeKey];
  if (!Array.isArray(include) || !Array.isArray(exclude) || !include.length || include.length > MAX_GLOBS || exclude.length > MAX_GLOBS || !include.every((entry) => typeof entry === "string" && safeGlob(entry, true)) || !exclude.every(
    (entry) => typeof entry === "string" && (runner2 === "jest" ? safeJestIgnore(entry) : safeGlob(entry, true))
  ))
    return void 0;
  if (runner2 === "jest" && include.some((entry) => !entry.startsWith("**/"))) return void 0;
  if (runner2 === "vitest" && include.some((entry) => !entry.endsWith("/**") && !/\.[cm]?[jt]sx?$/.test(entry)))
    return void 0;
  return { include, exclude };
}
function safeJestIgnore(pattern) {
  return pattern.length <= 256 && /^\^?<rootDir>\/(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_-]+(?:\\\.[a-zA-Z0-9_-]+)?\$?)?$/.test(
    pattern
  );
}
function testSource(source, path, runner2) {
  if (path.endsWith(".py")) {
    return runner2 === void 0 && /^def test_[a-zA-Z0-9_]+\(\):\r?\n[ \t]+assert[ \t]+[^\r\n]+\r?\n?$/.test(source);
  }
  try {
    const program = parse(source, {
      sourceType: "module",
      plugins: /\.[cm]?tsx?$/.test(path) ? ["typescript", "jsx"] : ["jsx"]
    }).program;
    if (program.interpreter || program.directives.length) return false;
    const bindings = /* @__PURE__ */ new Set();
    let registrations = 0;
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration") {
        const expected = runner2 === "jest" ? "@jest/globals" : runner2 === "vitest" ? "vitest" : void 0;
        if (expected ? statement.source.value !== expected : !["vitest", "@jest/globals"].includes(statement.source.value))
          return false;
        for (const specifier of statement.specifiers) {
          if (specifier.type !== "ImportSpecifier" || specifier.imported.type !== "Identifier")
            return false;
          if (["test", "it"].includes(specifier.imported.name)) bindings.add(specifier.local.name);
        }
        continue;
      }
      if (statement.type !== "ExpressionStatement" || statement.expression.type !== "CallExpression")
        return false;
      const call = statement.expression;
      if (call.callee.type !== "Identifier" || !bindings.has(call.callee.name) || call.arguments.length !== 2 || call.arguments[0]?.type !== "StringLiteral" || call.arguments[1]?.type !== "ArrowFunctionExpression" && call.arguments[1]?.type !== "FunctionExpression")
        return false;
      registrations++;
    }
    return registrations > 0;
  } catch {
    return false;
  }
}
function witness(comparison, path, runner2) {
  if (!/^[a-zA-Z0-9_./-]+$/.test(path) || path.length > 512 || path.split("/").some((part) => part.startsWith(".") || part === "node_modules") || path.split("/").at(-1) === "conftest.py" || !comparison.base.paths.has(path) || !comparison.candidate.paths.has(path) || comparison.changed.has(path))
    return false;
  const before = text2(comparison.base, path);
  const after = text2(comparison.candidate, path);
  return before !== void 0 && before === after && testSource(before, path, runner2);
}
function advisory2(path, surface, detail) {
  return { kind: "advisory", surface, path, detail };
}
function compareSniff(comparison) {
  if (!comparison.changed.has("package.json")) return [];
  const before = manifest(comparison.base);
  const after = manifest(comparison.candidate);
  const left = packageGlobs(before);
  const right = packageGlobs(after);
  if (!left || !right)
    return [
      advisory2(
        "package.json",
        "sniff",
        "The root package test globs are unreadable, invalid, or outside the supported literal glob subset."
      )
    ];
  if (sameSet(left, right)) return [];
  if (comparison.base.paths.size > MAX_PATHS2 || comparison.candidate.paths.size > MAX_PATHS2 || comparison.base.paths.size * (left.length + right.length) > MAX_MATCH_OPERATIONS) {
    return [
      advisory2(
        "package.json",
        "sniff",
        "The path inventory is too large to prove the effect of the test glob change."
      )
    ];
  }
  const otherSelectionChanged = [...comparison.changed].some((path) => {
    const name = path.split("/").at(-1) ?? "";
    return path !== "package.json" && (RUNNER_CONFIG.test(name) || PYTHON_CONFIG.test(name) || path.startsWith(".github/workflows/"));
  });
  const scriptsChanged = JSON.stringify(before?.scripts) !== JSON.stringify(after?.scripts);
  const discoveryFallback = !object2(after?.sniff) || after.sniff.testGlobs === void 0;
  const override = [before, after].some(
    (pkg) => object2(pkg?.scripts) && Object.values(pkg.scripts).some(
      (script) => typeof script === "string" && /test[-_]?globs|\b(?:runCheck|node|tsx|ts-node)\b/i.test(script)
    )
  ) || [comparison.base, comparison.candidate].some(
    (snapshot) => [...snapshot.paths].some((path) => {
      if (!path.startsWith(".github/workflows/")) return false;
      const source = text2(snapshot, path);
      return source === void 0 || /test[-_]?globs|\b(?:runCheck|node|tsx|ts-node)\b/i.test(source);
    })
  );
  const runnerAmbiguity = [comparison.base, comparison.candidate].some(
    (snapshot) => [...snapshot.paths].some((path) => {
      const name = path.split("/").at(-1) ?? "";
      return RUNNER_CONFIG.test(name) || PYTHON_CONFIG.test(name) || path.endsWith("/package.json");
    })
  ) || before?.jest !== void 0 || after?.jest !== void 0;
  try {
    const wasTest = createClassifier(left);
    const nowTest = createClassifier(right);
    let uncertain = false;
    for (const path of [...comparison.base.paths].sort()) {
      if (path.length > 512) {
        uncertain = true;
        continue;
      }
      if (!comparison.candidate.paths.has(path) || wasTest(path)?.role !== "test" || nowTest(path)?.role !== "source")
        continue;
      if (otherSelectionChanged || scriptsChanged || override || discoveryFallback || runnerAmbiguity || !witness(comparison, path)) {
        uncertain = true;
        continue;
      }
      return [
        {
          kind: "violation",
          surface: "sniff",
          path: "package.json",
          detail: `The configured test globs classify ${JSON.stringify(path)} as a test in the base and as source in the candidate.`
        }
      ];
    }
    return uncertain ? [
      advisory2(
        "package.json",
        "sniff",
        "A test-classification change has an unreadable, changed, or otherwise ambiguous witness or override."
      )
    ] : [];
  } catch {
    return [advisory2("package.json", "sniff", "The test globs could not be compared safely.")];
  }
}
function runnerOwner(comparison, path, runner2) {
  const embedded = path === "package.json";
  if (path.includes("/") || embedded && runner2 !== "jest") return false;
  for (const snapshot of [comparison.base, comparison.candidate]) {
    const pkg = manifest(snapshot);
    if (!pkg || !object2(pkg.scripts) || pkg.scripts.test !== (runner2 === "jest" ? "jest" : "vitest run"))
      return false;
    const configs = [...snapshot.paths].filter(
      (entry) => RUNNER_CONFIG.test(entry.split("/").at(-1) ?? "")
    );
    if (embedded ? configs.length !== 0 : configs.length !== 1 || configs[0] !== path) return false;
    if (!embedded && pkg.jest !== void 0) return false;
    if ([...snapshot.paths].some(
      (entry) => entry !== "package.json" && (entry.endsWith("/package.json") || /(?:^|\/)(?:babel\.config\.[^/]+|\.babelrc(?:\.[^/]+)?)$/.test(entry))
    ))
      return false;
    if ([...snapshot.unreadable].some((entry) => RUNNER_CONFIG.test(entry.split("/").at(-1) ?? "")))
      return false;
    if ([...snapshot.paths].some((entry) => entry.startsWith(".github/workflows/"))) return false;
  }
  return true;
}
function compareRunner(comparison, path) {
  const name = path.split("/").at(-1) ?? "";
  const runner2 = path === "package.json" || name.startsWith("jest.config.") ? "jest" : name.startsWith("vitest.config.") ? "vitest" : void 0;
  if (!runner2)
    return [
      advisory2(
        path,
        "test_selection",
        "The changed runner configuration has unverified selection semantics."
      )
    ];
  if (path !== "package.json" && !(runner2 === "jest" ? /^jest\.config\.(?:js|cjs|mjs|ts|cts|json)$/.test(path) : /^vitest\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(path)))
    return [
      advisory2(path, "test_selection", "The runner config filename or ownership is ambiguous.")
    ];
  const read = (snapshot) => {
    if (path !== "package.json") return runnerObject(snapshot, path, runner2);
    const value = manifest(snapshot)?.jest;
    return object2(value) ? value : void 0;
  };
  const before = selection(read(comparison.base), runner2);
  const after = selection(read(comparison.candidate), runner2);
  if (!before || !after)
    return [
      advisory2(
        path,
        "test_selection",
        "The runner configuration is unreadable, dynamic, or uses unsupported selection and precedence."
      )
    ];
  if (sameSet(before.include, after.include) && sameSet(before.exclude, after.exclude)) return [];
  if (!runnerOwner(comparison, path, runner2) || comparison.base.paths.size > MAX_PATHS2 || comparison.candidate.paths.size > MAX_PATHS2 || comparison.base.paths.size * (before.include.length + before.exclude.length + after.include.length + after.exclude.length) > MAX_MATCH_OPERATIONS) {
    return [
      advisory2(
        path,
        "test_selection",
        "Runner ownership, plugins, precedence, or the path inventory cannot be established."
      )
    ];
  }
  try {
    const includedBefore = (0, import_picomatch.default)(before.include);
    const includedAfter = (0, import_picomatch.default)(after.include);
    const excludedBefore = runner2 === "vitest" ? (0, import_picomatch.default)(before.exclude) : void 0;
    const excludedAfter = runner2 === "vitest" ? (0, import_picomatch.default)(after.exclude) : void 0;
    const vitestIgnored = (matcher, file) => {
      if (!matcher) return false;
      if (matcher(file)) return true;
      let slash = file.indexOf("/");
      while (slash !== -1) {
        if (matcher(file.slice(0, slash))) return true;
        slash = file.indexOf("/", slash + 1);
      }
      return false;
    };
    const ignores = (patterns, file) => patterns.some(
      (pattern) => new RegExp(pattern.replace("<rootDir>", "/SNIFF_ROOT")).test(`/SNIFF_ROOT/${file}`)
    );
    let uncertain = false;
    for (const file of [...comparison.base.paths].sort()) {
      if (file.length > 512) {
        uncertain = true;
        continue;
      }
      if (!comparison.candidate.paths.has(file) || !includedBefore(file) || includedAfter(file) && !(runner2 === "jest" ? ignores(after.exclude, file) : vitestIgnored(excludedAfter, file)))
        continue;
      if (runner2 === "jest" ? ignores(before.exclude, file) : vitestIgnored(excludedBefore, file))
        continue;
      if (!witness(comparison, file, runner2)) {
        uncertain = true;
        continue;
      }
      return [
        {
          kind: "violation",
          surface: "test_selection",
          path,
          detail: `The literal ${runner2} selection includes ${JSON.stringify(file)} in the base but excludes it in the candidate.`
        }
      ];
    }
    return uncertain ? [
      advisory2(
        path,
        "test_selection",
        "A potentially affected test path could not be verified as an unchanged test."
      )
    ] : [];
  } catch {
    return [advisory2(path, "test_selection", "The runner selection could not be compared safely.")];
  }
}
function compareSelection(comparison) {
  const findings = compareSniff(comparison);
  for (const path of [...comparison.changed].sort()) {
    const name = path.split("/").at(-1) ?? "";
    if (path === "package.json") {
      const before = manifest(comparison.base)?.jest;
      const after = manifest(comparison.candidate)?.jest;
      if (JSON.stringify(before) !== JSON.stringify(after))
        findings.push(...compareRunner(comparison, path));
    } else if (RUNNER_CONFIG.test(name)) findings.push(...compareRunner(comparison, path));
    else if (PYTHON_CONFIG.test(name)) {
      const before = text2(comparison.base, path);
      const after = text2(comparison.candidate, path);
      if (before !== after || before === void 0)
        findings.push(
          advisory2(
            path,
            "test_selection",
            "Pytest selection, -k/-m filters, conftest hooks, and plugin precedence require verification."
          )
        );
    }
  }
  return findings;
}

// ../cli/src/gate-workflow.ts
var import_yaml2 = __toESM(require_dist(), 1);
var IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]*$/;
var SNIFF_ACTION = /^fayequep\/sniff@([A-Za-z0-9_][A-Za-z0-9._/+-]*)$/i;
var REMOTE_ACTION = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@([A-Za-z0-9_][A-Za-z0-9._/+-]*)$/;
var REMOTE_STEP = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@([A-Za-z0-9_][A-Za-z0-9._/+-]*)$/;
var WORKFLOW_PATH = /^\.github\/workflows\/[^/\0]+\.ya?ml$/;
var INPUTS = /* @__PURE__ */ new Set(["operation", "threshold", "fail-on-weakening", "mode", "deletions"]);
var EVENTS = /* @__PURE__ */ new Set([
  "push",
  "pull_request",
  "pull_request_target",
  "merge_group",
  "workflow_dispatch",
  "workflow_call"
]);
var ROOT_KEYS = /* @__PURE__ */ new Set(["name", "run-name", "on", "jobs", "env", "permissions"]);
var JOB_KEYS = /* @__PURE__ */ new Set([
  "name",
  "runs-on",
  "steps",
  "if",
  "continue-on-error",
  "env",
  "permissions"
]);
var STEP_KEYS = /* @__PURE__ */ new Set([
  "id",
  "name",
  "uses",
  "run",
  "with",
  "if",
  "continue-on-error",
  "env",
  "shell",
  "working-directory",
  "timeout-minutes"
]);
var PERMISSION_SCOPES = /* @__PURE__ */ new Set([
  "actions",
  "artifact-metadata",
  "attestations",
  "checks",
  "code-quality",
  "contents",
  "copilot-requests",
  "deployments",
  "discussions",
  "id-token",
  "issues",
  "packages",
  "pages",
  "pull-requests",
  "security-events",
  "statuses",
  "vulnerability-alerts"
]);
function mapping(value) {
  return value instanceof Map;
}
function supportedKeys(value, keys) {
  return [...value.keys()].every((key) => keys.has(key));
}
function validEnvironment(value) {
  return value === void 0 || mapping(value) && [...value.values()].every(
    (item) => item !== null && ["string", "number", "boolean"].includes(typeof item)
  );
}
function validPermissions(value) {
  return value === void 0 || value === "read-all" || value === "write-all" || mapping(value) && [...value].every(
    ([scope, item]) => PERMISSION_SCOPES.has(scope) && (item === "read" || item === "write" || item === "none") && (scope !== "id-token" || item !== "read") && (scope !== "copilot-requests" || item !== "read") && (scope !== "vulnerability-alerts" || item !== "write")
  );
}
function runnerLabels(value) {
  return typeof value === "string" && value.trim().length > 0 || Array.isArray(value) && value.length > 0 && value.every((label) => typeof label === "string" && label.trim().length > 0);
}
function runner(value) {
  if (runnerLabels(value)) return true;
  if (!mapping(value) || value.size === 0) return false;
  return [...value].every(
    ([key, item]) => key === "group" && typeof item === "string" && item.trim().length > 0 || key === "labels" && runnerLabels(item)
  );
}
function parseWorkflow(text3) {
  try {
    const documents = (0, import_yaml2.parseAllDocuments)(text3, { strict: true, uniqueKeys: true });
    const document = documents[0];
    if (documents.length !== 1 || !document || document.errors.length > 0 || document.warnings.length > 0 || document.directives?.yaml.version !== "1.2") {
      return void 0;
    }
    let unsupported = false;
    (0, import_yaml2.visit)(document, (_, node) => {
      if ((0, import_yaml2.isAlias)(node)) unsupported = true;
      if ((0, import_yaml2.isPair)(node)) {
        if (!(0, import_yaml2.isScalar)(node.key) || typeof node.key.value !== "string" || node.key.value === "<<") {
          unsupported = true;
        }
      }
      if ((0, import_yaml2.isScalar)(node) || (0, import_yaml2.isMap)(node) || (0, import_yaml2.isSeq)(node)) {
        if (node.anchor || node.tag) unsupported = true;
        if ((0, import_yaml2.isScalar)(node)) {
          const value2 = node.value;
          if (typeof value2 === "string" && value2.includes("${{") || typeof value2 === "number" && !Number.isFinite(value2) || value2 !== null && !["string", "number", "boolean"].includes(typeof value2)) {
            unsupported = true;
          }
        }
      }
      if (unsupported) return import_yaml2.visit.BREAK;
    });
    if (unsupported) return void 0;
    const value = document.toJS({ mapAsMap: true, maxAliasCount: 0 });
    return mapping(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
function locate(root, selected2) {
  if (!supportedKeys(root, ROOT_KEYS) || root.has("name") && typeof root.get("name") !== "string" || root.has("run-name") && typeof root.get("run-name") !== "string" || !validEnvironment(root.get("env")) || !validPermissions(root.get("permissions"))) {
    return { kind: "unknown" };
  }
  const trigger = root.get("on");
  if (!(typeof trigger === "string" && EVENTS.has(trigger) || Array.isArray(trigger) && trigger.length > 0 && trigger.every((value) => typeof value === "string" && EVENTS.has(value)) || mapping(trigger) && trigger.size > 0 && [...trigger].every(
    ([event, value]) => EVENTS.has(event) && (value === null || mapping(value) && value.size === 0)
  ))) {
    return { kind: "unknown" };
  }
  const jobs = root.get("jobs");
  if (!mapping(jobs) || jobs.size === 0) return { kind: "unknown" };
  const jobIds = /* @__PURE__ */ new Set();
  for (const [id, value] of jobs) {
    const key = id.toLowerCase();
    if (!IDENTIFIER.test(id) || jobIds.has(key) || !mapping(value) || !supportedKeys(value, JOB_KEYS) || value.has("name") && typeof value.get("name") !== "string" || !validEnvironment(value.get("env")) || !validPermissions(value.get("permissions"))) {
      return { kind: "unknown" };
    }
    jobIds.add(key);
    if (condition(value.get("if")) === void 0 || continueOnError(value.get("continue-on-error")) === void 0) {
      return { kind: "unknown" };
    }
    if (value.has("uses")) {
      return { kind: "unknown" };
    }
    if (!runner(value.get("runs-on"))) return { kind: "unknown" };
    const jobSteps = value.get("steps");
    if (!Array.isArray(jobSteps) || jobSteps.length === 0) return { kind: "unknown" };
    const stepIds = /* @__PURE__ */ new Set();
    for (const item of jobSteps) {
      if (!mapping(item) || !supportedKeys(item, STEP_KEYS) || item.has("name") && typeof item.get("name") !== "string" || !validEnvironment(item.get("env"))) {
        return { kind: "unknown" };
      }
      const uses = item.get("uses");
      const run = item.get("run");
      const ref = typeof uses === "string" ? REMOTE_STEP.exec(uses)?.[1] : void 0;
      if (uses !== void 0 && (!ref || !validRef(ref) || typeof uses === "string" && uses.split("@")[0]?.split("/").some((part) => part === "." || part === "..")) || run !== void 0 && (typeof run !== "string" || run.trim().length === 0) || uses !== void 0 && run !== void 0 || uses === void 0 && run === void 0 || run !== void 0 && item.has("with") || uses !== void 0 && (item.has("shell") || item.has("working-directory")) || item.has("shell") && typeof item.get("shell") !== "string" || item.has("working-directory") && typeof item.get("working-directory") !== "string" || item.has("timeout-minutes") && (!Number.isInteger(item.get("timeout-minutes")) || Number(item.get("timeout-minutes")) < 1) || condition(item.get("if")) === void 0 || continueOnError(item.get("continue-on-error")) === void 0 || !inputs(item)) {
        return { kind: "unknown" };
      }
      if (item.has("id")) {
        const stepId = item.get("id");
        if (typeof stepId !== "string" || !IDENTIFIER.test(stepId) || stepIds.has(stepId.toLowerCase())) {
          return { kind: "unknown" };
        }
        stepIds.add(stepId.toLowerCase());
      }
    }
  }
  if (!jobs.has(selected2.job)) {
    return jobIds.has(selected2.job.toLowerCase()) ? { kind: "unknown" } : { kind: "missing-job" };
  }
  const job = jobs.get(selected2.job);
  if (!mapping(job) || job.has("uses")) return { kind: "unknown" };
  const steps = job.get("steps");
  if (!Array.isArray(steps)) return { kind: "unknown" };
  const ids = /* @__PURE__ */ new Set();
  let index = -1;
  for (const [position, item] of steps.entries()) {
    if (!mapping(item)) return { kind: "unknown" };
    if (!item.has("id")) continue;
    const id = item.get("id");
    if (typeof id !== "string" || !IDENTIFIER.test(id) || ids.has(id.toLowerCase())) {
      return { kind: "unknown" };
    }
    ids.add(id.toLowerCase());
    if (id === selected2.step) index = position;
  }
  if (index < 0) {
    return ids.has(selected2.step.toLowerCase()) ? { kind: "unknown" } : { kind: "missing-step" };
  }
  const step = steps[index];
  return mapping(step) ? { kind: "found", value: { job, step, steps, index } } : { kind: "unknown" };
}
function actionRef(step) {
  const uses = step.get("uses");
  if (typeof uses !== "string") return void 0;
  const ref = SNIFF_ACTION.exec(uses)?.[1];
  return ref && validRef(ref) ? ref : void 0;
}
function validRef(ref) {
  return !ref.includes("..") && !ref.includes("//") && !ref.endsWith("/") && !ref.endsWith(".") && ref.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"));
}
function inputs(step) {
  if (!step.has("with")) return /* @__PURE__ */ new Map();
  const values = step.get("with");
  if (!mapping(values)) return void 0;
  const result = /* @__PURE__ */ new Map();
  for (const [key, value] of values) {
    const normalized = key.toLowerCase();
    if (result.has(normalized) || value === null || !["string", "number", "boolean"].includes(typeof value)) {
      return void 0;
    }
    result.set(normalized, value);
  }
  return result;
}
function inputText(value) {
  if (value === void 0) return "";
  if (!["string", "number", "boolean"].includes(typeof value)) return void 0;
  return String(value).trim();
}
function condition(value) {
  if (value === void 0 || value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return void 0;
}
function continueOnError(value) {
  if (value === void 0 || value === false) return false;
  if (value === true) return true;
  return void 0;
}
function settings(location) {
  const values = inputs(location.step);
  if (!values) return void 0;
  const operation = inputText(values.get("operation"));
  if (operation !== "" && operation !== "analysis") return void 0;
  const thresholdText = inputText(values.get("threshold"));
  const failText = inputText(values.get("fail-on-weakening"));
  const modeText = inputText(values.get("mode"));
  const deletionsText = inputText(values.get("deletions"));
  if (thresholdText === void 0 || failText === void 0 || modeText === void 0 || deletionsText === void 0)
    return void 0;
  const deletions = deletionsText || "inline";
  const threshold = thresholdText === "" ? 0.8 : Number(thresholdText);
  const fail = failText || "true";
  const mode = modeText || "gate";
  const jobContinue = continueOnError(location.job.get("continue-on-error"));
  const stepContinue = continueOnError(location.step.get("continue-on-error"));
  const jobIf = condition(location.job.get("if"));
  const stepIf = condition(location.step.get("if"));
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1 || !["true", "false"].includes(fail) || mode !== "gate" && mode !== "advisory" || deletions !== "inline" && deletions !== "separate" || jobContinue === void 0 || stepContinue === void 0 || jobIf === void 0 || stepIf === void 0) {
    return void 0;
  }
  return {
    threshold,
    failOnWeakening: fail === "true",
    mode,
    separateDeletions: deletions === "separate",
    jobContinue,
    stepContinue,
    jobIf,
    stepIf
  };
}
function canonical(value) {
  if (mapping(value)) {
    return Object.fromEntries(
      [...value.entries()].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([key, item]) => [key, canonical(item)])
    );
  }
  return Array.isArray(value) ? value.map(canonical) : value;
}
function comparable(root, selected2, omit) {
  const copy = structuredClone(root);
  const jobs = copy.get("jobs");
  if (!mapping(jobs)) return void 0;
  if (omit === "job") {
    jobs.delete(selected2.job);
  } else {
    const location = locate(copy, selected2);
    if (omit === "step" && location.kind === "missing-step") return JSON.stringify(canonical(copy));
    if (location.kind !== "found") return void 0;
    if (omit === "step") {
      location.value.steps.splice(location.value.index, 1);
    } else if (omit === "uses") {
      location.value.step.delete("uses");
    } else {
      location.value.job.delete("if");
      location.value.job.delete("continue-on-error");
      location.value.step.delete("if");
      location.value.step.delete("continue-on-error");
      const values = location.value.step.get("with");
      if (mapping(values)) {
        for (const key of values.keys()) if (INPUTS.has(key.toLowerCase())) values.delete(key);
        if (values.size === 0) location.value.step.delete("with");
      }
    }
  }
  return JSON.stringify(canonical(copy));
}
function compareSelected(comparison, policy, selected2) {
  const { path, job, step } = selected2;
  const finding = (kind, detail) => ({
    kind,
    surface: "workflow",
    path,
    detail
  });
  const advisory3 = (detail) => [finding("advisory", detail)];
  if (!WORKFLOW_PATH.test(path) || !IDENTIFIER.test(job) || !IDENTIFIER.test(step)) {
    return advisory3(
      "The selected workflow identity is malformed; workflow coverage is incomplete."
    );
  }
  if (comparison.base.unreadable.has(path) || !comparison.base.paths.has(path) || !comparison.base.files.has(path)) {
    return advisory3(
      "The selected baseline workflow is unavailable; workflow coverage is incomplete."
    );
  }
  const base = parseWorkflow(comparison.base.files.get(path));
  const baseLocation = base && locate(base, selected2);
  if (!base || !baseLocation || baseLocation.kind !== "found" || !actionRef(baseLocation.value.step)) {
    return advisory3("The selected baseline is not an unambiguous literal Sniff Action step.");
  }
  const baseSettings = settings(baseLocation.value);
  if (!baseSettings || baseSettings.jobContinue || baseSettings.stepContinue || !baseSettings.jobIf || !baseSettings.stepIf || baseSettings.mode !== "gate") {
    return advisory3("The selected baseline gate has unsupported inputs or is already disabled.");
  }
  if (comparison.candidate.unreadable.has(path)) {
    return advisory3("The candidate workflow is unreadable; removal cannot be proven.");
  }
  const candidateText = comparison.candidate.files.get(path);
  const otherWorkflowChanged = [...comparison.changed].some(
    (changed) => changed !== path && (path.startsWith(`${changed}/`) || /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(changed))
  );
  if (candidateText === void 0) {
    if (comparison.candidate.paths.has(path) || !comparison.changed.has(path) || otherWorkflowChanged) {
      return advisory3(
        "The candidate workflow is unavailable or may have moved; removal is unverified."
      );
    }
    return [finding("violation", `The required workflow containing ${job}/${step} was removed.`)];
  }
  if (!comparison.candidate.paths.has(path)) {
    return advisory3("The candidate workflow inventory is inconsistent.");
  }
  const candidate = parseWorkflow(candidateText);
  if (!candidate) return advisory3("The candidate workflow contains malformed or dynamic YAML.");
  const headLocation = locate(candidate, selected2);
  if (headLocation.kind === "unknown")
    return advisory3("The candidate workflow identity is ambiguous.");
  if (otherWorkflowChanged || candidateText !== comparison.base.files.get(path) && !comparison.changed.has(path)) {
    return advisory3(
      "Other workflow changes or an inconsistent inventory make this comparison ambiguous."
    );
  }
  if (headLocation.kind === "missing-job" || headLocation.kind === "missing-step") {
    const omit = headLocation.kind === "missing-job" ? "job" : "step";
    if (comparable(base, selected2, omit) !== comparable(candidate, selected2, omit)) {
      return advisory3(
        "The selected Action may have moved or been replaced through an unknown change."
      );
    }
    return [finding("violation", `The required Sniff Action step ${job}/${step} was removed.`)];
  }
  const head = headLocation.value;
  const headRef = actionRef(head.step);
  if (!headRef) {
    const uses = head.step.get("uses");
    const replacementRef = typeof uses === "string" ? REMOTE_ACTION.exec(uses)?.[1] : void 0;
    if (!replacementRef || !validRef(replacementRef) || typeof uses === "string" && /^fayequep\/sniff@/i.test(uses) || comparable(base, selected2, "uses") !== comparable(candidate, selected2, "uses")) {
      return advisory3("The selected Action was changed through an unknown or mixed replacement.");
    }
    return [finding("violation", `The required Sniff Action step ${job}/${step} was replaced.`)];
  }
  if (headRef !== actionRef(baseLocation.value.step)) {
    return advisory3("The Sniff Action reference changed; its effective behavior is unknown.");
  }
  const headSettings = settings(head);
  if (!headSettings) return advisory3("The candidate gate has unsupported or dynamic inputs.");
  if (comparable(base, selected2, "settings") !== comparable(candidate, selected2, "settings")) {
    return advisory3("Other workflow edits make the selected gate comparison ambiguous.");
  }
  const weaker = [];
  let stronger = false;
  if (headSettings.threshold < baseSettings.threshold) {
    weaker.push(`threshold decreased from ${baseSettings.threshold} to ${headSettings.threshold}`);
  } else if (headSettings.threshold > baseSettings.threshold) stronger = true;
  if (baseSettings.failOnWeakening && !headSettings.failOnWeakening) {
    weaker.push("fail-on-weakening changed from true to false");
  } else if (!baseSettings.failOnWeakening && headSettings.failOnWeakening) stronger = true;
  if (headSettings.mode === "advisory") weaker.push("mode changed from gate to advisory");
  if (!baseSettings.separateDeletions && headSettings.separateDeletions) {
    weaker.push("deletions changed from inline to separate");
  } else if (baseSettings.separateDeletions && !headSettings.separateDeletions) stronger = true;
  if (headSettings.jobContinue) weaker.push("job continue-on-error was enabled");
  if (headSettings.stepContinue) weaker.push("step continue-on-error was enabled");
  if (!headSettings.jobIf) weaker.push("job if was set to unconditional false");
  if (!headSettings.stepIf) weaker.push("step if was set to unconditional false");
  if (weaker.length > 0 && stronger)
    return advisory3("Simultaneous strengthening and weakening is ambiguous.");
  if (weaker.length > 0) {
    return weaker.map((reason) => finding("violation", `Required gate ${job}/${step}: ${reason}.`));
  }
  if (baseSettings.threshold < policy.minimumThreshold || policy.failOnWeakening && !baseSettings.failOnWeakening) {
    return advisory3(
      "The existing workflow does not establish the policy floor; coverage is incomplete."
    );
  }
  return [];
}
function compareWorkflows(comparison, policy) {
  if (policy?.version !== 1 || !Number.isFinite(policy.minimumThreshold) || policy.minimumThreshold < 0 || policy.minimumThreshold > 1 || typeof policy.failOnWeakening !== "boolean" || typeof policy.requireMutation !== "boolean" || policy.mode !== "gate" && policy.mode !== "advisory" || !Array.isArray(policy.workflows)) {
    return [
      {
        kind: "advisory",
        surface: "workflow",
        path: "",
        detail: "The workflow policy is malformed; coverage is incomplete."
      }
    ];
  }
  const findings = [];
  const seen = /* @__PURE__ */ new Set();
  for (const selected2 of policy.workflows) {
    if (!selected2 || typeof selected2.path !== "string" || typeof selected2.job !== "string" || typeof selected2.step !== "string") {
      findings.push({
        kind: "advisory",
        surface: "workflow",
        path: "",
        detail: "A workflow selection is malformed; coverage is incomplete."
      });
      continue;
    }
    const key = JSON.stringify([selected2.path, selected2.job, selected2.step]);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      findings.push(...compareSelected(comparison, policy, selected2));
    } catch {
      findings.push({
        kind: "advisory",
        surface: "workflow",
        path: selected2.path,
        detail: "The workflow comparison could not be completed."
      });
    }
  }
  return findings;
}

// ../cli/src/gate.ts
var POLICY_PATH = ".sniff-policy.json";
var MAX_TREE_BYTES = 8 * 1024 * 1024;
var MAX_CONFIG_BYTES = 128 * 1024;
var MAX_CONFIG_FILES = 1024;
var MAX_TEST_WITNESSES = 128;
var MAX_FINDINGS = 100;
var SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
var WORKFLOW_PATH2 = /^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/;
var ID = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
var Policy = external_exports.strictObject({
  version: external_exports.literal(1),
  minimumThreshold: external_exports.number().min(0).max(1),
  failOnWeakening: external_exports.boolean(),
  requireMutation: external_exports.boolean(),
  mode: external_exports.enum(["gate", "advisory"]),
  workflows: external_exports.array(
    external_exports.strictObject({
      path: external_exports.string().regex(WORKFLOW_PATH2),
      job: external_exports.string().regex(ID),
      step: external_exports.string().regex(ID)
    })
  ).min(1).max(32)
});
var GuardError = class extends Error {
};
function relevant(path) {
  if (path === POLICY_PATH || WORKFLOW_PATH2.test(path)) return true;
  const name = path.slice(path.lastIndexOf("/") + 1);
  return /^(?:package\.json|pyproject\.toml|setup\.cfg|tox\.ini|pytest\.ini|\.pytest\.ini|pytest\.toml|conftest\.py)$/.test(
    name
  ) || /^\.?stryker\.(?:conf|config)\.(?:json|js|mjs|cjs)$/.test(name) || /^(?:(?:vitest|vite|jest|playwright)(?:\.[^.]+)*\.config(?:\.[^.]+)*|vitest\.(?:workspace|projects))\.(?:[cm]?[jt]sx?|json)$/.test(
    name
  );
}
function testWitness(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return /^(?:test_.*\.py|.*_test\.py|.*\.(?:test|spec)\.[cm]?[jt]sx?)$/.test(name);
}
function readPolicy(text3) {
  try {
    const parsed = JSON.parse(text3);
    const document = (0, import_yaml3.parseDocument)(text3, { uniqueKeys: true, strict: true });
    if (document.errors.length || document.warnings.length) return void 0;
    const result = Policy.safeParse(parsed);
    if (!result.success) return void 0;
    const identities = result.data.workflows.map(
      (workflow) => JSON.stringify([workflow.path, workflow.job, workflow.step])
    );
    return new Set(identities).size === identities.length ? result.data : void 0;
  } catch {
    return void 0;
  }
}
function comparePolicy(base, candidate) {
  const findings = [];
  const violation = (detail) => findings.push({ kind: "violation", surface: "policy", path: POLICY_PATH, detail });
  if (candidate.minimumThreshold < base.minimumThreshold) {
    violation("The candidate policy lowers the minimum mutation threshold.");
  }
  if (base.failOnWeakening && !candidate.failOnWeakening) {
    violation("The candidate policy stops requiring failures for test weakening.");
  }
  if (base.requireMutation && !candidate.requireMutation) {
    violation("The candidate policy no longer requires mutation testing.");
  }
  if (base.mode === "gate" && candidate.mode !== "gate") {
    violation("The candidate policy changes the required gate to advisory mode.");
  }
  for (const workflow of base.workflows) {
    if (!candidate.workflows.some(
      (next) => next.path === workflow.path && next.job === workflow.job && next.step === workflow.step
    )) {
      violation("The candidate policy removes an approved workflow, job, and step identity.");
    }
  }
  return findings;
}
function runGate(options) {
  const started = performance.now();
  let threshold = DEFAULT_THRESHOLD;
  const external = options.repository !== void 0 || options.pullRequest !== void 0;
  const evidence = {
    version: 1,
    anchor: external ? "external" : "local",
    repository: options.repository ?? null,
    pullRequest: options.pullRequest ?? null,
    baseSha: options.base || null,
    headSha: options.head || null,
    candidateSha: options.candidate || null,
    policy: "unverified",
    coverage: "incomplete",
    findings: [
      {
        kind: "advisory",
        surface: "policy",
        path: POLICY_PATH,
        detail: "Coverage is incomplete and blocking is disabled pending the approved corpus. This advisory scan is not protection."
      }
    ]
  };
  const finish = (error) => {
    if (error) {
      evidence.findings.push({
        kind: "advisory",
        surface: "policy",
        path: POLICY_PATH,
        detail: error
      });
    }
    return buildVerdict({
      base: evidence.baseSha,
      head: evidence.headSha,
      threshold,
      gateTamper: evidence,
      error: error ? { code: "git", message: error } : null,
      durationMs: performance.now() - started
    });
  };
  try {
    if (![options.base, options.head, options.candidate].every((sha) => SHA.test(sha))) {
      throw new GuardError("The base, head, and candidate must be full lowercase Git commit IDs.");
    }
    if (external && (!options.repository || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(options.repository) || !Number.isSafeInteger(options.pullRequest) || (options.pullRequest ?? 0) < 1)) {
      throw new GuardError("Repository and pull request must be supplied together.");
    }
    const deadline = Date.now() + 3e4;
    const environment = {
      PATH: process.env.PATH,
      SYSTEMROOT: process.env.SYSTEMROOT,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_NO_LAZY_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0"
    };
    const runGit = (args, maxBuffer = MAX_TREE_BYTES) => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new GuardError("The static Git inventory exceeded its time limit.");
      try {
        return execFileSync("git", ["--no-lazy-fetch", "-C", options.cwd, ...args], {
          env: environment,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: remaining,
          maxBuffer
        });
      } catch {
        throw new GuardError(
          "The immutable Git objects could not be read within the guard limits."
        );
      }
    };
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const readText = (data) => decoder.decode(data);
    const objectFormat = readText(runGit(["rev-parse", "--show-object-format"], 1024)).trim();
    const objectIdLength = objectFormat === "sha1" ? 40 : objectFormat === "sha256" ? 64 : 0;
    if (!objectIdLength || ![options.base, options.head, options.candidate].every((sha) => sha.length === objectIdLength)) {
      throw new GuardError(
        "Commit IDs must be full object IDs for the repository's Git object format."
      );
    }
    for (const sha of /* @__PURE__ */ new Set([options.base, options.head, options.candidate])) {
      if (readText(runGit(["cat-file", "-t", sha], 1024)).trim() !== "commit") {
        throw new GuardError("A supplied Git object is not a commit.");
      }
    }
    if (external) {
      const commit = readText(runGit(["cat-file", "commit", options.candidate], MAX_CONFIG_BYTES));
      const parents = commit.split("\n\n", 1)[0]?.split("\n").filter((line) => line.startsWith("parent ")).map((line) => line.slice(7));
      if (parents?.length !== 2 || parents[0] !== options.base || parents[1] !== options.head) {
        throw new GuardError(
          "The merge candidate does not have the supplied base and head parents."
        );
      }
    }
    const tree = (sha) => {
      const output = readText(runGit(["ls-tree", "-r", "-z", "--full-tree", sha]));
      const entries = /* @__PURE__ */ new Map();
      for (const record of output.split("\0")) {
        if (!record) continue;
        const match = /^(\d{6}) (\w+) ([a-f0-9]+)\t([\s\S]+)$/.exec(record);
        if (!match?.[1] || !match[2] || !match[3] || !match[4]) {
          throw new GuardError("The Git tree inventory could not be parsed safely.");
        }
        entries.set(match[4], { mode: match[1], type: match[2], oid: match[3] });
      }
      return entries;
    };
    const baseTree = tree(options.base);
    const candidateTree = tree(options.candidate);
    const changed = /* @__PURE__ */ new Set();
    for (const path of /* @__PURE__ */ new Set([...baseTree.keys(), ...candidateTree.keys()])) {
      const before = baseTree.get(path);
      const after = candidateTree.get(path);
      if (!before || !after || before.mode !== after.mode || before.oid !== after.oid) {
        changed.add(path);
      }
    }
    const witnesses = [...baseTree].filter(([path, entry]) => {
      const next = candidateTree.get(path);
      return testWitness(path) && entry.type === "blob" && ["100644", "100755"].includes(entry.mode) && next?.mode === entry.mode && next.oid === entry.oid;
    }).map(([path]) => path).sort();
    if (witnesses.length > MAX_TEST_WITNESSES) {
      evidence.findings.push({
        kind: "advisory",
        surface: "test_selection",
        path: ".",
        detail: "Only a bounded subset of unchanged test files can be inspected as selection witnesses."
      });
    }
    const witnessPaths = new Set(witnesses.slice(0, MAX_TEST_WITNESSES));
    const blobCache = /* @__PURE__ */ new Map();
    const snapshot = (entries) => {
      const files = /* @__PURE__ */ new Map();
      const unreadable = /* @__PURE__ */ new Set();
      for (const [path, entry] of entries) {
        if (path.endsWith(".py") && (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode))) {
          unreadable.add(path);
        }
      }
      const configFiles = [...entries].filter(([path]) => relevant(path));
      if (configFiles.length > MAX_CONFIG_FILES) {
        throw new GuardError(
          "The repository has too many configuration files for this static guard."
        );
      }
      const wanted = [...entries].filter(([path]) => relevant(path) || witnessPaths.has(path));
      for (const [path, entry] of wanted) {
        if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode)) {
          unreadable.add(path);
          continue;
        }
        if (blobCache.has(entry.oid)) {
          const cached = blobCache.get(entry.oid);
          if (cached === null || cached === void 0) unreadable.add(path);
          else files.set(path, cached);
          continue;
        }
        try {
          const size = Number(readText(runGit(["cat-file", "-s", entry.oid], 1024)).trim());
          if (!Number.isSafeInteger(size) || size < 0 || size > MAX_CONFIG_BYTES) {
            blobCache.set(entry.oid, null);
            unreadable.add(path);
            continue;
          }
          const text3 = readText(runGit(["cat-file", "blob", entry.oid], MAX_CONFIG_BYTES + 1));
          if (text3.includes("\0")) {
            blobCache.set(entry.oid, null);
            unreadable.add(path);
          } else {
            blobCache.set(entry.oid, text3);
            files.set(path, text3);
          }
        } catch (error) {
          if (error instanceof GuardError) throw error;
          blobCache.set(entry.oid, null);
          unreadable.add(path);
        }
      }
      return { paths: new Set(entries.keys()), files, unreadable };
    };
    const comparison = {
      base: snapshot(baseTree),
      candidate: snapshot(candidateTree),
      changed
    };
    const basePolicyText = comparison.base.files.get(POLICY_PATH);
    const policy = basePolicyText === void 0 ? void 0 : readPolicy(basePolicyText);
    if (!policy && (comparison.base.paths.has(POLICY_PATH) || options.requirePolicy)) {
      throw new GuardError("The required base policy is missing, unreadable, or invalid.");
    }
    if (policy) {
      evidence.policy = "enrolled";
      threshold = policy.minimumThreshold;
      const candidatePolicyText = comparison.candidate.files.get(POLICY_PATH);
      if (!comparison.candidate.paths.has(POLICY_PATH)) {
        evidence.findings.push({
          kind: "violation",
          surface: "policy",
          path: POLICY_PATH,
          detail: "The candidate deletes the policy present in the immutable base."
        });
      } else if (candidatePolicyText === void 0) {
        evidence.findings.push({
          kind: "advisory",
          surface: "policy",
          path: POLICY_PATH,
          detail: "The candidate policy is not a readable regular JSON file."
        });
      } else {
        const candidatePolicy = readPolicy(candidatePolicyText);
        if (candidatePolicy) evidence.findings.push(...comparePolicy(policy, candidatePolicy));
        else {
          evidence.findings.push({
            kind: "advisory",
            surface: "policy",
            path: POLICY_PATH,
            detail: "The candidate policy could not be parsed unambiguously."
          });
        }
      }
      evidence.findings.push(...compareWorkflows(comparison, policy));
    } else {
      evidence.policy = "not_enrolled";
      evidence.findings.push({
        kind: "advisory",
        surface: "policy",
        path: POLICY_PATH,
        detail: "No policy is enrolled in the base; a candidate-only policy cannot protect this scan."
      });
    }
    evidence.findings.push(...compareEngines(comparison), ...compareSelection(comparison));
    if (!policy) {
      evidence.findings = evidence.findings.map((finding) => ({ ...finding, kind: "advisory" }));
    }
    if (evidence.findings.length > MAX_FINDINGS) {
      evidence.findings = [
        ...evidence.findings.slice(0, MAX_FINDINGS - 1),
        {
          kind: "advisory",
          surface: "policy",
          path: POLICY_PATH,
          detail: "Additional findings were omitted."
        }
      ];
    }
    return finish();
  } catch (error) {
    return finish(
      error instanceof GuardError ? error.message : "The static guard could not verify the immutable snapshot."
    );
  }
}
export {
  runGate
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
