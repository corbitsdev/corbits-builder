// @bun
var __create = Object.create;
var __getProtoOf = Object.getPrototypeOf;
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toESMCache_node;
var __toESMCache_esm;
var __toESM = (mod, isNodeMode, target) => {
  var canCache = mod != null && typeof mod === "object";
  if (canCache) {
    var cache = isNodeMode ? __toESMCache_node ??= new WeakMap : __toESMCache_esm ??= new WeakMap;
    var cached = cache.get(mod);
    if (cached)
      return cached;
  }
  target = mod != null ? __create(__getProtoOf(mod)) : {};
  const to = isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", { value: mod, enumerable: true }) : target;
  if (mod && typeof mod === "object" || typeof mod === "function") {
    for (let key of __getOwnPropNames(mod))
      if (!__hasOwnProp.call(to, key))
        __defProp(to, key, {
          get: __accessProp.bind(mod, key),
          enumerable: true
        });
  }
  if (canCache)
    cache.set(mod, to);
  return to;
};
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);

// ../../node_modules/.bun/ignore@5.3.2/node_modules/ignore/index.js
var require_ignore = __commonJS(function(exports, module) {
  function makeArray(subject) {
    return Array.isArray(subject) ? subject : [subject];
  }
  var EMPTY = "";
  var SPACE = " ";
  var ESCAPE = "\\";
  var REGEX_TEST_BLANK_LINE = /^\s+$/;
  var REGEX_INVALID_TRAILING_BACKSLASH = /(?:[^\\]|^)\\$/;
  var REGEX_REPLACE_LEADING_EXCAPED_EXCLAMATION = /^\\!/;
  var REGEX_REPLACE_LEADING_EXCAPED_HASH = /^\\#/;
  var REGEX_SPLITALL_CRLF = /\r?\n/g;
  var REGEX_TEST_INVALID_PATH = /^\.*\/|^\.+$/;
  var SLASH = "/";
  var TMP_KEY_IGNORE = "node-ignore";
  if (typeof Symbol !== "undefined") {
    TMP_KEY_IGNORE = Symbol.for("node-ignore");
  }
  var KEY_IGNORE = TMP_KEY_IGNORE;
  var define = (object, key, value) => Object.defineProperty(object, key, { value });
  var REGEX_REGEXP_RANGE = /([0-z])-([0-z])/g;
  var RETURN_FALSE = () => false;
  var sanitizeRange = (range) => range.replace(REGEX_REGEXP_RANGE, (match, from, to) => from.charCodeAt(0) <= to.charCodeAt(0) ? match : EMPTY);
  var cleanRangeBackSlash = (slashes) => {
    const { length } = slashes;
    return slashes.slice(0, length - length % 2);
  };
  var REPLACERS = [
    [
      /^\uFEFF/,
      () => EMPTY
    ],
    [
      /((?:\\\\)*?)(\\?\s+)$/,
      (_, m1, m2) => m1 + (m2.indexOf("\\") === 0 ? SPACE : EMPTY)
    ],
    [
      /(\\+?)\s/g,
      (_, m1) => {
        const { length } = m1;
        return m1.slice(0, length - length % 2) + SPACE;
      }
    ],
    [
      /[\\$.|*+(){^]/g,
      (match) => `\\${match}`
    ],
    [
      /(?!\\)\?/g,
      () => "[^/]"
    ],
    [
      /^\//,
      () => "^"
    ],
    [
      /\//g,
      () => "\\/"
    ],
    [
      /^\^*\\\*\\\*\\\//,
      () => "^(?:.*\\/)?"
    ],
    [
      /^(?=[^^])/,
      function startingReplacer() {
        return !/\/(?!$)/.test(this) ? "(?:^|\\/)" : "^";
      }
    ],
    [
      /\\\/\\\*\\\*(?=\\\/|$)/g,
      (_, index, str) => index + 6 < str.length ? "(?:\\/[^\\/]+)*" : "\\/.+"
    ],
    [
      /(^|[^\\]+)(\\\*)+(?=.+)/g,
      (_, p1, p2) => {
        const unescaped = p2.replace(/\\\*/g, "[^\\/]*");
        return p1 + unescaped;
      }
    ],
    [
      /\\\\\\(?=[$.|*+(){^])/g,
      () => ESCAPE
    ],
    [
      /\\\\/g,
      () => ESCAPE
    ],
    [
      /(\\)?\[([^\]/]*?)(\\*)($|\])/g,
      (match, leadEscape, range, endEscape, close) => leadEscape === ESCAPE ? `\\[${range}${cleanRangeBackSlash(endEscape)}${close}` : close === "]" ? endEscape.length % 2 === 0 ? `[${sanitizeRange(range)}${endEscape}]` : "[]" : "[]"
    ],
    [
      /(?:[^*])$/,
      (match) => /\/$/.test(match) ? `${match}$` : `${match}(?=$|\\/$)`
    ],
    [
      /(\^|\\\/)?\\\*$/,
      (_, p1) => {
        const prefix = p1 ? `${p1}[^/]+` : "[^/]*";
        return `${prefix}(?=$|\\/$)`;
      }
    ]
  ];
  var regexCache = Object.create(null);
  var makeRegex = (pattern, ignoreCase) => {
    let source = regexCache[pattern];
    if (!source) {
      source = REPLACERS.reduce((prev, [matcher, replacer]) => prev.replace(matcher, replacer.bind(pattern)), pattern);
      regexCache[pattern] = source;
    }
    return ignoreCase ? new RegExp(source, "i") : new RegExp(source);
  };
  var isString = (subject) => typeof subject === "string";
  var checkPattern = (pattern) => pattern && isString(pattern) && !REGEX_TEST_BLANK_LINE.test(pattern) && !REGEX_INVALID_TRAILING_BACKSLASH.test(pattern) && pattern.indexOf("#") !== 0;
  var splitPattern = (pattern) => pattern.split(REGEX_SPLITALL_CRLF);

  class IgnoreRule {
    constructor(origin, pattern, negative, regex) {
      this.origin = origin;
      this.pattern = pattern;
      this.negative = negative;
      this.regex = regex;
    }
  }
  var createRule = (pattern, ignoreCase) => {
    const origin = pattern;
    let negative = false;
    if (pattern.indexOf("!") === 0) {
      negative = true;
      pattern = pattern.substr(1);
    }
    pattern = pattern.replace(REGEX_REPLACE_LEADING_EXCAPED_EXCLAMATION, "!").replace(REGEX_REPLACE_LEADING_EXCAPED_HASH, "#");
    const regex = makeRegex(pattern, ignoreCase);
    return new IgnoreRule(origin, pattern, negative, regex);
  };
  var throwError = (message, Ctor) => {
    throw new Ctor(message);
  };
  var checkPath = (path, originalPath, doThrow) => {
    if (!isString(path)) {
      return doThrow(`path must be a string, but got \`${originalPath}\``, TypeError);
    }
    if (!path) {
      return doThrow(`path must not be empty`, TypeError);
    }
    if (checkPath.isNotRelative(path)) {
      const r = "`path.relative()`d";
      return doThrow(`path should be a ${r} string, but got "${originalPath}"`, RangeError);
    }
    return true;
  };
  var isNotRelative = (path) => REGEX_TEST_INVALID_PATH.test(path);
  checkPath.isNotRelative = isNotRelative;
  checkPath.convert = (p) => p;

  class Ignore {
    constructor({
      ignorecase = true,
      ignoreCase = ignorecase,
      allowRelativePaths = false
    } = {}) {
      define(this, KEY_IGNORE, true);
      this._rules = [];
      this._ignoreCase = ignoreCase;
      this._allowRelativePaths = allowRelativePaths;
      this._initCache();
    }
    _initCache() {
      this._ignoreCache = Object.create(null);
      this._testCache = Object.create(null);
    }
    _addPattern(pattern) {
      if (pattern && pattern[KEY_IGNORE]) {
        this._rules = this._rules.concat(pattern._rules);
        this._added = true;
        return;
      }
      if (checkPattern(pattern)) {
        const rule = createRule(pattern, this._ignoreCase);
        this._added = true;
        this._rules.push(rule);
      }
    }
    add(pattern) {
      this._added = false;
      makeArray(isString(pattern) ? splitPattern(pattern) : pattern).forEach(this._addPattern, this);
      if (this._added) {
        this._initCache();
      }
      return this;
    }
    addPattern(pattern) {
      return this.add(pattern);
    }
    _testOne(path, checkUnignored) {
      let ignored = false;
      let unignored = false;
      this._rules.forEach((rule) => {
        const { negative } = rule;
        if (unignored === negative && ignored !== unignored || negative && !ignored && !unignored && !checkUnignored) {
          return;
        }
        const matched = rule.regex.test(path);
        if (matched) {
          ignored = !negative;
          unignored = negative;
        }
      });
      return {
        ignored,
        unignored
      };
    }
    _test(originalPath, cache, checkUnignored, slices) {
      const path = originalPath && checkPath.convert(originalPath);
      checkPath(path, originalPath, this._allowRelativePaths ? RETURN_FALSE : throwError);
      return this._t(path, cache, checkUnignored, slices);
    }
    _t(path, cache, checkUnignored, slices) {
      if (path in cache) {
        return cache[path];
      }
      if (!slices) {
        slices = path.split(SLASH);
      }
      slices.pop();
      if (!slices.length) {
        return cache[path] = this._testOne(path, checkUnignored);
      }
      const parent = this._t(slices.join(SLASH) + SLASH, cache, checkUnignored, slices);
      return cache[path] = parent.ignored ? parent : this._testOne(path, checkUnignored);
    }
    ignores(path) {
      return this._test(path, this._ignoreCache, false).ignored;
    }
    createFilter() {
      return (path) => !this.ignores(path);
    }
    filter(paths) {
      return makeArray(paths).filter(this.createFilter());
    }
    test(path) {
      return this._test(path, this._testCache, true);
    }
  }
  var factory = (options) => new Ignore(options);
  var isPathValid = (path) => checkPath(path && checkPath.convert(path), path, RETURN_FALSE);
  factory.isPathValid = isPathValid;
  factory.default = factory;
  module.exports = factory;
  if (typeof process !== "undefined" && (process.env && process.env.IGNORE_TEST_WIN32 || process.platform === "win32")) {
    const makePosix = (str) => /^\\\\\?\\/.test(str) || /["<>|\u0000-\u001F]+/u.test(str) ? str : str.replace(/\\/g, "/");
    checkPath.convert = makePosix;
    const REGIX_IS_WINDOWS_PATH_ABSOLUTE = /^[a-z]:\//i;
    checkPath.isNotRelative = (path) => REGIX_IS_WINDOWS_PATH_ABSOLUTE.test(path) || isNotRelative(path);
  }
});

// src/publish-cli.ts
import { readFileSync } from "fs";

// src/cloudflare.ts
import { gzipSync } from "zlib";

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/arrays.js
var liftArray = (data) => Array.isArray(data) ? data : [data];
var spliterate = (arr, predicate) => {
  const result = [[], []];
  for (const item of arr) {
    if (predicate(item))
      result[0].push(item);
    else
      result[1].push(item);
  }
  return result;
};
var ReadonlyArray = Array;
var includes = (array, element) => array.includes(element);
var range = (length, offset = 0) => [...new Array(length)].map((_, i) => i + offset);
var append = (to, value, opts) => {
  if (to === undefined) {
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
  }
  if (opts?.prepend) {
    if (Array.isArray(value))
      to.unshift(...value);
    else
      to.unshift(value);
  } else {
    if (Array.isArray(value))
      to.push(...value);
    else
      to.push(value);
  }
  return to;
};
var conflatenate = (to, elementOrList) => {
  if (elementOrList === undefined || elementOrList === null)
    return to ?? [];
  if (to === undefined || to === null)
    return liftArray(elementOrList);
  return to.concat(elementOrList);
};
var conflatenateAll = (...elementsOrLists) => elementsOrLists.reduce(conflatenate, []);
var appendUnique = (to, value, opts) => {
  if (to === undefined)
    return Array.isArray(value) ? value : [value];
  const isEqual = opts?.isEqual ?? ((l, r) => l === r);
  for (const v of liftArray(value))
    if (!to.some((existing) => isEqual(existing, v)))
      to.push(v);
  return to;
};
var groupBy = (array, discriminant) => array.reduce((result, item) => {
  const key = item[discriminant];
  result[key] = append(result[key], item);
  return result;
}, {});
var arrayEquals = (l, r, opts) => l.length === r.length && l.every(opts?.isEqual ? (lItem, i) => opts.isEqual(lItem, r[i]) : (lItem, i) => lItem === r[i]);
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/domain.js
var hasDomain = (data, kind) => domainOf(data) === kind;
var domainOf = (data) => {
  const builtinType = typeof data;
  return builtinType === "object" ? data === null ? "null" : "object" : builtinType === "function" ? "object" : builtinType;
};
var domainDescriptions = {
  boolean: "boolean",
  null: "null",
  undefined: "undefined",
  bigint: "a bigint",
  number: "a number",
  object: "an object",
  string: "a string",
  symbol: "a symbol"
};
var jsTypeOfDescriptions = {
  ...domainDescriptions,
  function: "a function"
};

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/errors.js
class InternalArktypeError extends Error {
}
var throwInternalError = (message) => throwError(message, InternalArktypeError);
var throwError = (message, ctor = Error) => {
  throw new ctor(message);
};

class ParseError extends Error {
  name = "ParseError";
}
var throwParseError = (message) => throwError(message, ParseError);
var noSuggest = (s) => ` ${s}`;
var ZeroWidthSpace = "\u200B";

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/flatMorph.js
var flatMorph = (o, flatMapEntry) => {
  const result = {};
  const inputIsArray = Array.isArray(o);
  let outputShouldBeArray = false;
  for (const [i, entry] of Object.entries(o).entries()) {
    const mapped = inputIsArray ? flatMapEntry(i, entry[1]) : flatMapEntry(...entry, i);
    outputShouldBeArray ||= typeof mapped[0] === "number";
    const flattenedEntries = Array.isArray(mapped[0]) || mapped.length === 0 ? mapped : [mapped];
    for (const [k, v] of flattenedEntries) {
      if (typeof k === "object")
        result[k.group] = append(result[k.group], v);
      else
        result[k] = v;
    }
  }
  return outputShouldBeArray ? Object.values(result) : result;
};

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/records.js
var entriesOf = Object.entries;
var keysOf = (o) => Object.keys(o);
var isKeyOf = (k, o) => (k in o);
var hasKey = (o, k) => (k in o);
class DynamicBase {
  constructor(properties) {
    Object.assign(this, properties);
  }
}
var NoopBase = class {
};

class CastableBase extends NoopBase {
}
var splitByKeys = (o, leftKeys) => {
  const l = {};
  const r = {};
  let k;
  for (k in o) {
    if (k in leftKeys)
      l[k] = o[k];
    else
      r[k] = o[k];
  }
  return [l, r];
};
var omit = (o, keys) => splitByKeys(o, keys)[1];
var isEmptyObject = (o) => Object.keys(o).length === 0;
var stringAndSymbolicEntriesOf = (o) => [
  ...Object.entries(o),
  ...Object.getOwnPropertySymbols(o).map((k) => [k, o[k]])
];
var defineProperties = (base, merged) => Object.defineProperties(base, Object.getOwnPropertyDescriptors(merged));
var withAlphabetizedKeys = (o) => {
  const keys = Object.keys(o).sort();
  const result = {};
  for (let i = 0;i < keys.length; i++)
    result[keys[i]] = o[keys[i]];
  return result;
};
var unset = noSuggest(`unset${ZeroWidthSpace}`);
var enumValues = (tsEnum) => Object.values(tsEnum).filter((v) => {
  if (typeof v === "number")
    return true;
  return typeof tsEnum[v] !== "number";
});

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/objectKinds.js
var ecmascriptConstructors = {
  Array,
  Boolean,
  Date,
  Error,
  Function,
  Map,
  Number,
  Promise,
  RegExp,
  Set,
  String,
  WeakMap,
  WeakSet
};
var FileConstructor = globalThis.File ?? Blob;
var platformConstructors = {
  ArrayBuffer,
  Blob,
  File: FileConstructor,
  FormData,
  Headers,
  Request,
  Response,
  URL
};
var typedArrayConstructors = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array
};
var builtinConstructors = {
  ...ecmascriptConstructors,
  ...platformConstructors,
  ...typedArrayConstructors,
  String,
  Number,
  Boolean
};
var objectKindOf = (data) => {
  if (Array.isArray(data))
    return "Array";
  let prototype = Object.getPrototypeOf(data);
  while (prototype?.constructor && (!isKeyOf(prototype.constructor.name, builtinConstructors) || !(data instanceof builtinConstructors[prototype.constructor.name])))
    prototype = Object.getPrototypeOf(prototype);
  const name = prototype?.constructor?.name;
  if (name === undefined || name === "Object")
    return;
  return name;
};
var objectKindOrDomainOf = (data) => typeof data === "object" && data !== null ? objectKindOf(data) ?? "object" : domainOf(data);
var isArray = Array.isArray;
var ecmascriptDescriptions = {
  Array: "an array",
  Function: "a function",
  Date: "a Date",
  RegExp: "a RegExp",
  Error: "an Error",
  Map: "a Map",
  Set: "a Set",
  String: "a String object",
  Number: "a Number object",
  Boolean: "a Boolean object",
  Promise: "a Promise",
  WeakMap: "a WeakMap",
  WeakSet: "a WeakSet"
};
var platformDescriptions = {
  ArrayBuffer: "an ArrayBuffer instance",
  Blob: "a Blob instance",
  File: "a File instance",
  FormData: "a FormData instance",
  Headers: "a Headers instance",
  Request: "a Request instance",
  Response: "a Response instance",
  URL: "a URL instance"
};
var typedArrayDescriptions = {
  Int8Array: "an Int8Array",
  Uint8Array: "a Uint8Array",
  Uint8ClampedArray: "a Uint8ClampedArray",
  Int16Array: "an Int16Array",
  Uint16Array: "a Uint16Array",
  Int32Array: "an Int32Array",
  Uint32Array: "a Uint32Array",
  Float32Array: "a Float32Array",
  Float64Array: "a Float64Array",
  BigInt64Array: "a BigInt64Array",
  BigUint64Array: "a BigUint64Array"
};
var objectKindDescriptions = {
  ...ecmascriptDescriptions,
  ...platformDescriptions,
  ...typedArrayDescriptions
};
var getBuiltinNameOfConstructor = (ctor) => {
  const constructorName = Object(ctor).name ?? null;
  return constructorName && isKeyOf(constructorName, builtinConstructors) && builtinConstructors[constructorName] === ctor ? constructorName : null;
};
var constructorExtends = (ctor, base) => {
  let current = ctor.prototype;
  while (current !== null) {
    if (current === base.prototype)
      return true;
    current = Object.getPrototypeOf(current);
  }
  return false;
};

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/clone.js
var deepClone = (input) => _clone(input, new Map);
var _clone = (input, seen) => {
  if (typeof input !== "object" || input === null)
    return input;
  if (seen?.has(input))
    return seen.get(input);
  const builtinConstructorName = getBuiltinNameOfConstructor(input.constructor);
  if (builtinConstructorName === "Date")
    return new Date(input.getTime());
  if (builtinConstructorName && builtinConstructorName !== "Array")
    return input;
  const cloned = Array.isArray(input) ? input.slice() : Object.create(Object.getPrototypeOf(input));
  const propertyDescriptors = Object.getOwnPropertyDescriptors(input);
  if (seen) {
    seen.set(input, cloned);
    for (const k in propertyDescriptors) {
      const desc = propertyDescriptors[k];
      if ("get" in desc || "set" in desc)
        continue;
      desc.value = _clone(desc.value, seen);
    }
  }
  Object.defineProperties(cloned, propertyDescriptors);
  return cloned;
};
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/functions.js
var cached = (thunk) => {
  let result = unset;
  return () => result === unset ? result = thunk() : result;
};
var isThunk = (value) => typeof value === "function" && value.length === 0;
var DynamicFunction = class extends Function {
  constructor(...args) {
    const params = args.slice(0, -1);
    const body = args[args.length - 1];
    try {
      super(...params, body);
    } catch (e) {
      return throwInternalError(`Encountered an unexpected error while compiling your definition:
                Message: ${e} 
                Source: (${args.slice(0, -1)}) => {
                    ${args[args.length - 1]}
                }`);
    }
  }
};

class Callable {
  constructor(fn, ...[opts]) {
    return Object.assign(Object.setPrototypeOf(fn.bind(opts?.bind ?? this), this.constructor.prototype), opts?.attach);
  }
}
var envHasCsp = cached(() => {
  try {
    return new Function("return false")();
  } catch {
    return true;
  }
});
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/generics.js
var brand = noSuggest("brand");
var inferred = noSuggest("arkInferred");
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/hkt.js
var args = noSuggest("args");

class Hkt {
  constructor() {}
}
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/isomorphic.js
var fileName = () => {
  try {
    const error = new Error;
    const stackLine = error.stack?.split(`
`)[2]?.trim() || "";
    const filePath = stackLine.match(/\(?(.+?)(?::\d+:\d+)?\)?$/)?.[1] || "unknown";
    return filePath.replace(/^file:\/\//, "");
  } catch {
    return "unknown";
  }
};
var env = globalThis.process?.env ?? {};
var isomorphic = {
  fileName,
  env
};
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/strings.js
var capitalize = (s) => s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
var uncapitalize = (s) => s.length === 0 ? s : s[0].toLowerCase() + s.slice(1);
var anchoredRegex = (regex) => new RegExp(anchoredSource(regex), typeof regex === "string" ? "" : regex.flags);
var anchoredSource = (regex) => {
  const source = typeof regex === "string" ? regex : regex.source;
  return `^(?:${source})$`;
};
var RegexPatterns = {
  negativeLookahead: (pattern) => `(?!${pattern})`,
  nonCapturingGroup: (pattern) => `(?:${pattern})`
};
var Backslash = "\\";
var whitespaceChars = {
  " ": 1,
  "\n": 1,
  "\t": 1
};

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/numbers.js
var anchoredNegativeZeroPattern = /^-0\.?0*$/.source;
var positiveIntegerPattern = /[1-9]\d*/.source;
var looseDecimalPattern = /\.\d+/.source;
var strictDecimalPattern = /\.\d*[1-9]/.source;
var createNumberMatcher = (opts) => anchoredRegex(RegexPatterns.negativeLookahead(anchoredNegativeZeroPattern) + RegexPatterns.nonCapturingGroup("-?" + RegexPatterns.nonCapturingGroup(RegexPatterns.nonCapturingGroup("0|" + positiveIntegerPattern) + RegexPatterns.nonCapturingGroup(opts.decimalPattern) + "?") + (opts.allowDecimalOnly ? "|" + opts.decimalPattern + "?" : "")));
var wellFormedNumberMatcher = createNumberMatcher({
  decimalPattern: strictDecimalPattern,
  allowDecimalOnly: false
});
var isWellFormedNumber = wellFormedNumberMatcher.test.bind(wellFormedNumberMatcher);
var numericStringMatcher = createNumberMatcher({
  decimalPattern: looseDecimalPattern,
  allowDecimalOnly: true
});
var isNumericString = numericStringMatcher.test.bind(numericStringMatcher);
var numberLikeMatcher = /^-?\d*\.?\d*$/;
var isNumberLike = (s) => s.length !== 0 && numberLikeMatcher.test(s);
var wellFormedIntegerMatcher = anchoredRegex(RegexPatterns.negativeLookahead("^-0$") + "-?" + RegexPatterns.nonCapturingGroup(RegexPatterns.nonCapturingGroup("0|" + positiveIntegerPattern)));
var isWellFormedInteger = wellFormedIntegerMatcher.test.bind(wellFormedIntegerMatcher);
var integerLikeMatcher = /^-?\d+$/;
var isIntegerLike = integerLikeMatcher.test.bind(integerLikeMatcher);
var numericLiteralDescriptions = {
  number: "a number",
  bigint: "a bigint",
  integer: "an integer"
};
var writeMalformedNumericLiteralMessage = (def, kind) => `'${def}' was parsed as ${numericLiteralDescriptions[kind]} but could not be narrowed to a literal value. Avoid unnecessary leading or trailing zeros and other abnormal notation`;
var isWellFormed = (def, kind) => kind === "number" ? isWellFormedNumber(def) : isWellFormedInteger(def);
var parseKind = (def, kind) => kind === "number" ? Number(def) : Number.parseInt(def);
var isKindLike = (def, kind) => kind === "number" ? isNumberLike(def) : isIntegerLike(def);
var tryParseNumber = (token, options) => parseNumeric(token, "number", options);
var tryParseWellFormedNumber = (token, options) => parseNumeric(token, "number", { ...options, strict: true });
var tryParseInteger = (token, options) => parseNumeric(token, "integer", options);
var parseNumeric = (token, kind, options) => {
  const value = parseKind(token, kind);
  if (!Number.isNaN(value)) {
    if (isKindLike(token, kind)) {
      if (options?.strict) {
        return isWellFormed(token, kind) ? value : throwParseError(writeMalformedNumericLiteralMessage(token, kind));
      }
      return value;
    }
  }
  return options?.errorOnFail ? throwParseError(options?.errorOnFail === true ? `Failed to parse ${numericLiteralDescriptions[kind]} from '${token}'` : options?.errorOnFail) : undefined;
};
var tryParseWellFormedBigint = (def) => {
  if (def[def.length - 1] !== "n")
    return;
  const maybeIntegerLiteral = def.slice(0, -1);
  let value;
  try {
    value = BigInt(maybeIntegerLiteral);
  } catch {
    return;
  }
  if (wellFormedIntegerMatcher.test(maybeIntegerLiteral))
    return value;
  if (integerLikeMatcher.test(maybeIntegerLiteral)) {
    return throwParseError(writeMalformedNumericLiteralMessage(def, "bigint"));
  }
};
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/registry.js
var arkUtilVersion = "0.56.8";
var initialRegistryContents = {
  version: arkUtilVersion,
  filename: isomorphic.fileName(),
  FileConstructor
};
var registry = initialRegistryContents;
var namesByResolution = new Map;
var nameCounts = Object.create(null);
var register = (value) => {
  const existingName = namesByResolution.get(value);
  if (existingName)
    return existingName;
  let name = baseNameFor(value);
  if (nameCounts[name])
    name = `${name}${nameCounts[name]++}`;
  else
    nameCounts[name] = 1;
  registry[name] = value;
  namesByResolution.set(value, name);
  return name;
};
var isDotAccessible = (keyName) => /^[$A-Z_a-z][\w$]*$/.test(keyName);
var baseNameFor = (value) => {
  switch (typeof value) {
    case "object": {
      if (value === null)
        break;
      const prefix = objectKindOf(value) ?? "object";
      return prefix[0].toLowerCase() + prefix.slice(1);
    }
    case "function":
      return isDotAccessible(value.name) ? value.name : "fn";
    case "symbol":
      return value.description && isDotAccessible(value.description) ? value.description : "symbol";
  }
  return throwInternalError(`Unexpected attempt to register serializable value of type ${domainOf(value)}`);
};

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/primitive.js
var serializePrimitive = (value) => typeof value === "string" ? JSON.stringify(value) : typeof value === "bigint" ? `${value}n` : `${value}`;

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/serialize.js
var snapshot = (data, opts = {}) => _serialize(data, {
  onUndefined: `$ark.undefined`,
  onBigInt: (n) => `$ark.bigint-${n}`,
  ...opts
}, []);
var printable = (data, opts) => {
  switch (domainOf(data)) {
    case "object":
      const o = data;
      const ctorName = o.constructor?.name ?? "Object";
      return ctorName === "Object" || ctorName === "Array" ? opts?.quoteKeys === false ? stringifyUnquoted(o, opts?.indent ?? 0, "") : JSON.stringify(_serialize(o, printableOpts, []), null, opts?.indent).replace(quotedBigIntMarker, "$1") : stringifyUnquoted(o, opts?.indent ?? 0, "");
    case "symbol":
      return printableOpts.onSymbol(data);
    default:
      return serializePrimitive(data);
  }
};
var stringifyUnquoted = (value, indent, currentIndent) => {
  if (typeof value === "function")
    return printableOpts.onFunction(value);
  if (typeof value !== "object" || value === null)
    return serializePrimitive(value);
  const nextIndent = currentIndent + " ".repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0)
      return "[]";
    const items = value.map((item) => stringifyUnquoted(item, indent, nextIndent)).join(`,
` + nextIndent);
    return indent ? `[
${nextIndent}${items}
${currentIndent}]` : `[${items}]`;
  }
  const ctorName = value.constructor?.name ?? "Object";
  if (ctorName === "Object") {
    const keyValues = stringAndSymbolicEntriesOf(value).map(([key, val]) => {
      const stringifiedKey = typeof key === "symbol" ? printableOpts.onSymbol(key) : isDotAccessible(key) ? key : JSON.stringify(key);
      const stringifiedValue = stringifyUnquoted(val, indent, nextIndent);
      return `${nextIndent}${stringifiedKey}: ${stringifiedValue}`;
    });
    if (keyValues.length === 0)
      return "{}";
    return indent ? `{
${keyValues.join(`,
`)}
${currentIndent}}` : `{${keyValues.join(", ")}}`;
  }
  if (value instanceof Date)
    return describeCollapsibleDate(value);
  if ("expression" in value && typeof value.expression === "string")
    return value.expression;
  return ctorName;
};
var printableOpts = {
  onCycle: () => "(cycle)",
  onSymbol: (v) => `Symbol(${register(v)})`,
  onFunction: (v) => `Function(${register(v)})`,
  onBigInt: (n) => `${bigIntMarker}${n}n`
};
var bigIntMarker = "\uE000";
var quotedBigIntMarker = new RegExp(`"${bigIntMarker}(-?\\d+n)"`, "g");
var _serialize = (data, opts, seen) => {
  switch (domainOf(data)) {
    case "object": {
      const o = data;
      if ("toJSON" in o && typeof o.toJSON === "function")
        return o.toJSON();
      if (typeof o === "function")
        return printableOpts.onFunction(o);
      if (seen.includes(o))
        return "(cycle)";
      const nextSeen = [...seen, o];
      if (Array.isArray(o))
        return o.map((item) => _serialize(item, opts, nextSeen));
      if (o instanceof Date)
        return o.toDateString();
      const result = {};
      for (const k in o)
        result[k] = _serialize(o[k], opts, nextSeen);
      for (const s of Object.getOwnPropertySymbols(o)) {
        result[opts.onSymbol?.(s) ?? s.toString()] = _serialize(o[s], opts, nextSeen);
      }
      return result;
    }
    case "symbol":
      return printableOpts.onSymbol(data);
    case "bigint":
      return opts.onBigInt?.(data) ?? `${data}n`;
    case "undefined":
      return opts.onUndefined ?? "undefined";
    case "string":
      return data.replace(/\\/g, "\\\\");
    default:
      return data;
  }
};
var describeCollapsibleDate = (date) => {
  const year = date.getFullYear();
  const month = date.getMonth();
  const dayOfMonth = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();
  const milliseconds = date.getMilliseconds();
  if (month === 0 && dayOfMonth === 1 && hours === 0 && minutes === 0 && seconds === 0 && milliseconds === 0)
    return `${year}`;
  const datePortion = `${months[month]} ${dayOfMonth}, ${year}`;
  if (hours === 0 && minutes === 0 && seconds === 0 && milliseconds === 0)
    return datePortion;
  const h = hours % 12 || 12;
  const suffix = hours < 12 ? " AM" : " PM";
  let timePortion = seconds || milliseconds ? `${h}:${pad(minutes, 2)}:${pad(seconds, 2)}` : `${h}:${pad(minutes, 2)}`;
  if (milliseconds)
    timePortion += `.${pad(milliseconds, 3)}`;
  return `${timePortion + suffix}, ${datePortion}`;
};
var months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];
var pad = (value, length) => String(value).padStart(length, "0");

// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/path.js
var appendStringifiedKey = (path, prop, ...[opts]) => {
  const stringifySymbol = opts?.stringifySymbol ?? printable;
  let propAccessChain = path;
  switch (typeof prop) {
    case "string":
      propAccessChain = isDotAccessible(prop) ? path === "" ? prop : `${path}.${prop}` : `${path}[${JSON.stringify(prop)}]`;
      break;
    case "number":
      propAccessChain = `${path}[${prop}]`;
      break;
    case "symbol":
      propAccessChain = `${path}[${stringifySymbol(prop)}]`;
      break;
    default:
      if (opts?.stringifyNonKey)
        propAccessChain = `${path}[${opts.stringifyNonKey(prop)}]`;
      else {
        throwParseError(`${printable(prop)} must be a PropertyKey or stringifyNonKey must be passed to options`);
      }
  }
  return propAccessChain;
};
var stringifyPath = (path, ...opts) => path.reduce((s, k) => appendStringifiedKey(s, k, ...opts), "");

class ReadonlyPath extends ReadonlyArray {
  cache = {};
  constructor(...items) {
    super();
    this.push(...items);
  }
  toJSON() {
    if (this.cache.json)
      return this.cache.json;
    this.cache.json = [];
    for (let i = 0;i < this.length; i++) {
      this.cache.json.push(typeof this[i] === "symbol" ? printable(this[i]) : this[i]);
    }
    return this.cache.json;
  }
  stringify() {
    if (this.cache.stringify)
      return this.cache.stringify;
    return this.cache.stringify = stringifyPath(this);
  }
  stringifyAncestors() {
    if (this.cache.stringifyAncestors)
      return this.cache.stringifyAncestors;
    let propString = "";
    const result = [propString];
    for (const path of this) {
      propString = appendStringifiedKey(propString, path);
      result.push(propString);
    }
    return this.cache.stringifyAncestors = result;
  }
}
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/scanner.js
class Scanner {
  chars;
  i;
  def;
  constructor(def) {
    this.def = def;
    this.chars = [...def];
    this.i = 0;
  }
  shift() {
    return this.chars[this.i++] ?? "";
  }
  get lookahead() {
    return this.chars[this.i] ?? "";
  }
  get nextLookahead() {
    return this.chars[this.i + 1] ?? "";
  }
  get length() {
    return this.chars.length;
  }
  shiftUntil(condition) {
    let shifted = "";
    while (this.lookahead) {
      if (condition(this, shifted))
        break;
      else
        shifted += this.shift();
    }
    return shifted;
  }
  shiftUntilEscapable(condition, escapeEscape = "") {
    let shifted = "";
    while (this.lookahead) {
      if (this.lookahead === Backslash) {
        this.shift();
        if (condition(this, shifted))
          shifted += this.shift();
        else if (this.lookahead === Backslash)
          shifted += `${escapeEscape}${this.shift()}`;
        else
          shifted += `${Backslash}${this.shift()}`;
      } else if (condition(this, shifted))
        break;
      else
        shifted += this.shift();
    }
    return shifted;
  }
  shiftUntilLookahead(charOrSet) {
    return typeof charOrSet === "string" ? this.shiftUntil((s) => s.lookahead === charOrSet) : this.shiftUntil((s) => (s.lookahead in charOrSet));
  }
  shiftUntilNonWhitespace() {
    return this.shiftUntil(() => !(this.lookahead in whitespaceChars));
  }
  jumpToIndex(i) {
    this.i = i < 0 ? this.length + i : i;
  }
  jumpForward(count) {
    this.i += count;
  }
  get location() {
    return this.i;
  }
  get unscanned() {
    return this.chars.slice(this.i, this.length).join("");
  }
  get scanned() {
    return this.chars.slice(0, this.i).join("");
  }
  sliceChars(start, end) {
    return this.chars.slice(start, end).join("");
  }
  lookaheadIs(char) {
    return this.lookahead === char;
  }
  lookaheadIsIn(tokens) {
    return this.lookahead in tokens;
  }
}
var writeUnmatchedGroupCloseMessage = (char, unscanned) => `Unmatched ${char}${unscanned === "" ? "" : ` before ${unscanned}`}`;
var writeUnclosedGroupMessage = (missingChar) => `Missing ${missingChar}`;
// ../../node_modules/.bun/@ark+util@0.56.8/node_modules/@ark/util/out/traits.js
var implementedTraits = noSuggest("implementedTraits");
// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/registry.js
var _registryName = "$ark";
var suffix = 2;
while (_registryName in globalThis)
  _registryName = `$ark${suffix++}`;
var registryName = _registryName;
globalThis[registryName] = registry;
var $ark = registry;
var reference = (name) => `${registryName}.${name}`;
var registeredReference = (value) => reference(register(value));

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/compile.js
class CompiledFunction extends CastableBase {
  argNames;
  body = "";
  constructor(...args) {
    super();
    this.argNames = args;
    for (const arg of args) {
      if (arg in this) {
        throw new Error(`Arg name '${arg}' would overwrite an existing property on FunctionBody`);
      }
      this[arg] = arg;
    }
  }
  indentation = 0;
  indent() {
    this.indentation += 4;
    return this;
  }
  dedent() {
    this.indentation -= 4;
    return this;
  }
  prop(key, optional = false) {
    return compileLiteralPropAccess(key, optional);
  }
  index(key, optional = false) {
    return indexPropAccess(`${key}`, optional);
  }
  line(statement) {
    this.body += `${" ".repeat(this.indentation)}${statement}
`;
    return this;
  }
  const(identifier, expression) {
    this.line(`const ${identifier} = ${expression}`);
    return this;
  }
  let(identifier, expression) {
    return this.line(`let ${identifier} = ${expression}`);
  }
  set(identifier, expression) {
    return this.line(`${identifier} = ${expression}`);
  }
  if(condition, then) {
    return this.block(`if (${condition})`, then);
  }
  elseIf(condition, then) {
    return this.block(`else if (${condition})`, then);
  }
  else(then) {
    return this.block("else", then);
  }
  for(until, body, initialValue = 0) {
    return this.block(`for (let i = ${initialValue}; ${until}; i++)`, body);
  }
  forIn(object, body) {
    return this.block(`for (const k in ${object})`, body);
  }
  block(prefix, contents, suffix = "") {
    this.line(`${prefix} {`);
    this.indent();
    contents(this);
    this.dedent();
    return this.line(`}${suffix}`);
  }
  return(expression = "") {
    return this.line(`return ${expression}`);
  }
  write(name = "anonymous", indent = 0) {
    return `${name}(${this.argNames.join(", ")}) { ${indent ? this.body.split(`
`).map((l) => " ".repeat(indent) + `${l}`).join(`
`) : this.body} }`;
  }
  compile() {
    return new DynamicFunction(...this.argNames, this.body);
  }
}
var compileSerializedValue = (value) => hasDomain(value, "object") || typeof value === "symbol" ? registeredReference(value) : serializePrimitive(value);
var compileLiteralPropAccess = (key, optional = false) => {
  if (typeof key === "string" && isDotAccessible(key))
    return `${optional ? "?" : ""}.${key}`;
  return indexPropAccess(serializeLiteralKey(key), optional);
};
var serializeLiteralKey = (key) => typeof key === "symbol" ? registeredReference(key) : JSON.stringify(key);
var indexPropAccess = (key, optional = false) => `${optional ? "?." : ""}[${key}]`;

class NodeCompiler extends CompiledFunction {
  traversalKind;
  optimistic;
  constructor(ctx) {
    super("data", "ctx");
    this.traversalKind = ctx.kind;
    this.optimistic = ctx.optimistic === true;
  }
  invoke(node, opts) {
    const arg = opts?.arg ?? this.data;
    const requiresContext = typeof node === "string" ? true : this.requiresContextFor(node);
    const id = typeof node === "string" ? node : node.id;
    if (requiresContext)
      return `${this.referenceToId(id, opts)}(${arg}, ${this.ctx})`;
    return `${this.referenceToId(id, opts)}(${arg})`;
  }
  referenceToId(id, opts) {
    const invokedKind = opts?.kind ?? this.traversalKind;
    const base = `this.${id}${invokedKind}`;
    return opts?.bind ? `${base}.bind(${opts?.bind})` : base;
  }
  requiresContextFor(node) {
    return this.traversalKind === "Apply" || node.allowsRequiresContext;
  }
  initializeErrorCount() {
    return this.const("errorCount", "ctx.currentErrorCount");
  }
  returnIfFail() {
    return this.if("ctx.currentErrorCount > errorCount", () => this.return());
  }
  returnIfFailFast() {
    return this.if("ctx.failFast && ctx.currentErrorCount > errorCount", () => this.return());
  }
  traverseKey(keyExpression, accessExpression, node) {
    const requiresContext = this.requiresContextFor(node);
    if (requiresContext)
      this.line(`${this.ctx}.path.push(${keyExpression})`);
    this.check(node, {
      arg: accessExpression
    });
    if (requiresContext)
      this.line(`${this.ctx}.path.pop()`);
    return this;
  }
  check(node, opts) {
    return this.traversalKind === "Allows" ? this.if(`!${this.invoke(node, opts)}`, () => this.return(false)) : this.line(this.invoke(node, opts));
  }
}

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/utils.js
var makeRootAndArrayPropertiesMutable = (o) => flatMorph(o, (k, v) => [k, isArray(v) ? [...v] : v]);
var arkKind = noSuggest("arkKind");
var hasArkKind = (value, kind) => value?.[arkKind] === kind;
var isNode = (value) => hasArkKind(value, "root") || hasArkKind(value, "constraint");

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/implement.js
var basisKinds = ["unit", "proto", "domain"];
var structuralKinds = [
  "required",
  "optional",
  "index",
  "sequence"
];
var prestructuralKinds = [
  "pattern",
  "divisor",
  "exactLength",
  "max",
  "min",
  "maxLength",
  "minLength",
  "before",
  "after"
];
var refinementKinds = [
  ...prestructuralKinds,
  "structure",
  "predicate"
];
var constraintKinds = [...refinementKinds, ...structuralKinds];
var rootKinds = [
  "alias",
  "union",
  "morph",
  "unit",
  "intersection",
  "proto",
  "domain"
];
var nodeKinds = [...rootKinds, ...constraintKinds];
var constraintKeys = flatMorph(constraintKinds, (i, kind) => [kind, 1]);
var structureKeys = flatMorph([...structuralKinds, "undeclared"], (i, k) => [k, 1]);
var precedenceByKind = flatMorph(nodeKinds, (i, kind) => [kind, i]);
var isNodeKind = (value) => typeof value === "string" && (value in precedenceByKind);
var precedenceOfKind = (kind) => precedenceByKind[kind];
var schemaKindsRightOf = (kind) => rootKinds.slice(precedenceOfKind(kind) + 1);
var unionChildKinds = [
  ...schemaKindsRightOf("union"),
  "alias"
];
var morphChildKinds = [
  ...schemaKindsRightOf("morph"),
  "alias"
];
var defaultValueSerializer = (v) => {
  if (typeof v === "string" || typeof v === "boolean" || v === null)
    return v;
  if (typeof v === "number") {
    if (Number.isNaN(v))
      return "NaN";
    if (v === Number.POSITIVE_INFINITY)
      return "Infinity";
    if (v === Number.NEGATIVE_INFINITY)
      return "-Infinity";
    return v;
  }
  return compileSerializedValue(v);
};
var compileObjectLiteral = (ctx) => {
  let result = "{ ";
  for (const [k, v] of Object.entries(ctx))
    result += `${k}: ${compileSerializedValue(v)}, `;
  return result + " }";
};
var implementNode = (_) => {
  const implementation = _;
  if (implementation.hasAssociatedError) {
    implementation.defaults.expected ??= (ctx) => ("description" in ctx) ? ctx.description : implementation.defaults.description(ctx);
    implementation.defaults.actual ??= (data) => printable(data);
    implementation.defaults.problem ??= (ctx) => `must be ${ctx.expected}${ctx.actual ? ` (was ${ctx.actual})` : ""}`;
    implementation.defaults.message ??= (ctx) => {
      if (ctx.path.length === 0)
        return ctx.problem;
      const problemWithLocation = `${ctx.propString} ${ctx.problem}`;
      if (problemWithLocation[0] === "[") {
        return `value at ${problemWithLocation}`;
      }
      return problemWithLocation;
    };
  }
  return implementation;
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/toJsonSchema.js
class ToJsonSchemaError extends Error {
  name = "ToJsonSchemaError";
  code;
  context;
  constructor(code, context) {
    super(printable(context, { quoteKeys: false, indent: 4 }));
    this.code = code;
    this.context = context;
  }
  hasCode(code) {
    return this.code === code;
  }
}
var defaultConfig = {
  target: "draft-2020-12",
  dialect: "https://json-schema.org/draft/2020-12/schema",
  useRefs: false,
  fallback: {
    arrayObject: (ctx) => ToJsonSchema.throw("arrayObject", ctx),
    arrayPostfix: (ctx) => ToJsonSchema.throw("arrayPostfix", ctx),
    defaultValue: (ctx) => ToJsonSchema.throw("defaultValue", ctx),
    domain: (ctx) => ToJsonSchema.throw("domain", ctx),
    morph: (ctx) => ToJsonSchema.throw("morph", ctx),
    patternIntersection: (ctx) => ToJsonSchema.throw("patternIntersection", ctx),
    predicate: (ctx) => ToJsonSchema.throw("predicate", ctx),
    proto: (ctx) => ToJsonSchema.throw("proto", ctx),
    symbolKey: (ctx) => ToJsonSchema.throw("symbolKey", ctx),
    unit: (ctx) => ToJsonSchema.throw("unit", ctx),
    date: (ctx) => ToJsonSchema.throw("date", ctx)
  }
};
var standardFallback = {
  arrayObject: (ctx) => ctx.base,
  arrayPostfix: ({ base: { items, additionalItems, ...base } }) => Array.isArray(items) ? { ...base, items } : base,
  defaultValue: () => {
    return;
  },
  domain: (ctx) => ctx.base,
  morph: (ctx) => ctx.base,
  patternIntersection: (ctx) => ctx.base,
  predicate: (ctx) => ctx.base,
  proto: (ctx) => ctx.base,
  symbolKey: (ctx) => ctx.base,
  unit: (ctx) => ctx.base,
  date: (ctx) => ctx.base
};
var ToJsonSchema = {
  Error: ToJsonSchemaError,
  throw: (...args) => {
    throw new ToJsonSchema.Error(...args);
  },
  throwInternalOperandError: (kind, schema) => throwInternalError(`Unexpected JSON Schema input for ${kind}: ${printable(schema)}`),
  defaultConfig,
  standardFallback
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/config.js
$ark.config ??= {};
var mergeConfigs = (base, merged) => {
  if (!merged)
    return base;
  const result = { ...base };
  let k;
  for (k in merged) {
    const keywords = { ...base.keywords };
    if (k === "keywords") {
      for (const flatAlias in merged[k]) {
        const v = merged.keywords[flatAlias];
        if (v === undefined)
          continue;
        keywords[flatAlias] = typeof v === "string" ? { description: v } : v;
      }
      result.keywords = keywords;
    } else if (k === "toJsonSchema") {
      result[k] = mergeToJsonSchemaConfigs(base.toJsonSchema, merged.toJsonSchema);
    } else if (isNodeKind(k)) {
      result[k] = {
        ...base[k],
        ...merged[k]
      };
    } else
      result[k] = merged[k];
  }
  return result;
};
var jsonSchemaTargetToDialect = {
  "draft-2020-12": "https://json-schema.org/draft/2020-12/schema",
  "draft-07": "http://json-schema.org/draft-07/schema#"
};
var mergeToJsonSchemaConfigs = (baseConfig, mergedConfig) => {
  if (!baseConfig)
    return resolveTargetToDialect(mergedConfig ?? {}, undefined);
  if (!mergedConfig)
    return baseConfig;
  const result = { ...baseConfig };
  let k;
  for (k in mergedConfig) {
    if (k === "fallback") {
      result.fallback = mergeFallbacks(baseConfig.fallback, mergedConfig.fallback);
    } else
      result[k] = mergedConfig[k];
  }
  return resolveTargetToDialect(result, mergedConfig);
};
var resolveTargetToDialect = (opts, userOpts) => {
  if (userOpts?.dialect !== undefined)
    return opts;
  if (userOpts?.target !== undefined) {
    return {
      ...opts,
      dialect: jsonSchemaTargetToDialect[userOpts.target]
    };
  }
  return opts;
};
var mergeFallbacks = (base, merged) => {
  base = normalizeFallback(base);
  merged = normalizeFallback(merged);
  const result = {};
  let code;
  for (code in ToJsonSchema.defaultConfig.fallback) {
    result[code] = merged[code] ?? merged.default ?? base[code] ?? base.default ?? ToJsonSchema.defaultConfig.fallback[code];
  }
  return result;
};
var normalizeFallback = (fallback) => typeof fallback === "function" ? { default: fallback } : fallback ?? {};
// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/errors.js
class ArkError extends CastableBase {
  [arkKind] = "error";
  path;
  data;
  nodeConfig;
  input;
  ctx;
  constructor({ prefixPath, relativePath, ...input }, ctx) {
    super();
    this.input = input;
    this.ctx = ctx;
    defineProperties(this, input);
    const data = ctx.data;
    if (input.code === "union") {
      input.errors = input.errors.flatMap((innerError) => {
        const flat = innerError.hasCode("union") ? innerError.errors : [innerError];
        if (!prefixPath && !relativePath)
          return flat;
        return flat.map((e) => e.transform((e) => ({
          ...e,
          path: conflatenateAll(prefixPath, e.path, relativePath)
        })));
      });
    }
    this.nodeConfig = ctx.config[this.code];
    const basePath = [...input.path ?? ctx.path];
    if (relativePath)
      basePath.push(...relativePath);
    if (prefixPath)
      basePath.unshift(...prefixPath);
    this.path = new ReadonlyPath(...basePath);
    this.data = "data" in input ? input.data : data;
  }
  transform(f) {
    return new ArkError(f({
      data: this.data,
      path: this.path,
      ...this.input
    }), this.ctx);
  }
  hasCode(code) {
    return this.code === code;
  }
  get propString() {
    return stringifyPath(this.path);
  }
  get expected() {
    if (this.input.expected)
      return this.input.expected;
    const config = this.meta?.expected ?? this.nodeConfig.expected;
    return typeof config === "function" ? config(this.input) : config;
  }
  get actual() {
    if (this.input.actual)
      return this.input.actual;
    const config = this.meta?.actual ?? this.nodeConfig.actual;
    return typeof config === "function" ? config(this.data) : config;
  }
  get problem() {
    if (this.input.problem)
      return this.input.problem;
    const config = this.meta?.problem ?? this.nodeConfig.problem;
    return typeof config === "function" ? config(this) : config;
  }
  get message() {
    if (this.input.message)
      return this.input.message;
    const config = this.meta?.message ?? this.nodeConfig.message;
    return typeof config === "function" ? config(this) : config;
  }
  get flat() {
    return this.hasCode("intersection") ? [...this.errors] : [this];
  }
  toJSON() {
    return {
      data: this.data,
      path: this.path,
      ...this.input,
      expected: this.expected,
      actual: this.actual,
      problem: this.problem,
      message: this.message
    };
  }
  toString() {
    return this.message;
  }
  throw() {
    throw this;
  }
}

class ArkErrors extends ReadonlyArray {
  [arkKind] = "errors";
  static get [Symbol.species]() {
    return Array;
  }
  ctx;
  constructor(ctx) {
    super();
    this.ctx = ctx;
  }
  byPath = Object.create(null);
  get flatByPath() {
    return flatMorph(this.byPath, (k, v) => [k, v.flat]);
  }
  get flatProblemsByPath() {
    return flatMorph(this.byPath, (k, v) => [k, v.flat.map((e) => e.problem)]);
  }
  byAncestorPath = Object.create(null);
  count = 0;
  mutable = this;
  throw() {
    throw this.toTraversalError();
  }
  toTraversalError() {
    return new TraversalError(this);
  }
  add(error) {
    const existing = this.byPath[error.propString];
    if (existing) {
      if (error === existing)
        return;
      if (existing.hasCode("union") && existing.errors.length === 0)
        return;
      const errorIntersection = error.hasCode("union") && error.errors.length === 0 ? error : new ArkError({
        code: "intersection",
        errors: existing.hasCode("intersection") ? [...existing.errors, error] : [existing, error]
      }, this.ctx);
      const existingIndex = this.indexOf(existing);
      this.mutable[existingIndex === -1 ? this.length : existingIndex] = errorIntersection;
      this.byPath[error.propString] = errorIntersection;
      this.addAncestorPaths(error);
    } else {
      this.byPath[error.propString] = error;
      this.addAncestorPaths(error);
      this.mutable.push(error);
    }
    this.count++;
  }
  transform(f) {
    const result = new ArkErrors(this.ctx);
    for (const e of this)
      result.add(f(e));
    return result;
  }
  merge(errors) {
    for (const e of errors) {
      this.add(new ArkError({ ...e, path: [...this.ctx.path, ...e.path] }, this.ctx));
    }
  }
  affectsPath(path) {
    if (this.length === 0)
      return false;
    return path.stringifyAncestors().some((s) => (s in this.byPath)) || path.stringify() in this.byAncestorPath;
  }
  get summary() {
    return this.toString();
  }
  get message() {
    return this.summary;
  }
  get issues() {
    return this;
  }
  toJSON() {
    return [...this.map((e) => e.toJSON())];
  }
  toString() {
    return this.join(`
`);
  }
  addAncestorPaths(error) {
    for (const propString of error.path.stringifyAncestors()) {
      this.byAncestorPath[propString] = append(this.byAncestorPath[propString], error);
    }
  }
}

class TraversalError extends Error {
  name = "TraversalError";
  constructor(errors) {
    if (errors.length === 1)
      super(errors.summary);
    else
      super(`
` + errors.map((error) => `  \u2022 ${indent(error)}`).join(`
`));
    Object.defineProperty(this, "arkErrors", {
      value: errors,
      enumerable: false
    });
  }
}
var indent = (error) => error.toString().split(`
`).join(`
  `);

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/traversal.js
class Traversal {
  path = [];
  errors = new ArkErrors(this);
  root;
  config;
  queuedMorphs = [];
  branches = [];
  seen = {};
  constructor(root, config) {
    this.root = root;
    this.config = config;
  }
  get data() {
    let result = this.root;
    for (const segment of this.path)
      result = result?.[segment];
    return result;
  }
  get propString() {
    return stringifyPath(this.path);
  }
  reject(input) {
    this.error(input);
    return false;
  }
  mustBe(expected) {
    this.error(expected);
    return false;
  }
  error(input) {
    const errCtx = typeof input === "object" ? input.code ? input : { ...input, code: "predicate" } : { code: "predicate", expected: input };
    return this.errorFromContext(errCtx);
  }
  hasError() {
    return this.currentErrorCount !== 0;
  }
  get currentBranch() {
    return this.branches[this.branches.length - 1];
  }
  queueMorphs(morphs) {
    const input = {
      path: new ReadonlyPath(...this.path),
      morphs
    };
    if (this.currentBranch)
      this.currentBranch.queuedMorphs.push(input);
    else
      this.queuedMorphs.push(input);
  }
  finalize(onFail) {
    if (this.queuedMorphs.length) {
      if (typeof this.root === "object" && this.root !== null && this.config.clone)
        this.root = this.config.clone(this.root);
      this.applyQueuedMorphs();
    }
    if (this.hasError())
      return onFail ? onFail(this.errors) : this.errors;
    return this.root;
  }
  get currentErrorCount() {
    return this.currentBranch ? this.currentBranch.error ? 1 : 0 : this.errors.count;
  }
  get failFast() {
    return this.branches.length !== 0;
  }
  pushBranch() {
    this.branches.push({
      error: undefined,
      queuedMorphs: []
    });
  }
  popBranch() {
    return this.branches.pop();
  }
  get external() {
    return this;
  }
  errorFromNodeContext(input) {
    return this.errorFromContext(input);
  }
  errorFromContext(errCtx) {
    const error = new ArkError(errCtx, this);
    if (this.currentBranch)
      this.currentBranch.error = error;
    else
      this.errors.add(error);
    return error;
  }
  applyQueuedMorphs() {
    while (this.queuedMorphs.length) {
      const queuedMorphs = this.queuedMorphs;
      this.queuedMorphs = [];
      for (const { path, morphs } of queuedMorphs) {
        if (this.errors.affectsPath(path))
          continue;
        this.applyMorphsAtPath(path, morphs);
      }
    }
  }
  applyMorphsAtPath(path, morphs) {
    const key = path[path.length - 1];
    let parent;
    if (key !== undefined) {
      parent = this.root;
      for (let pathIndex = 0;pathIndex < path.length - 1; pathIndex++)
        parent = parent[path[pathIndex]];
    }
    for (const morph of morphs) {
      this.path = [...path];
      const morphIsNode = isNode(morph);
      const result = morph(parent === undefined ? this.root : parent[key], this);
      if (result instanceof ArkError) {
        this.errors.add(result);
        break;
      }
      if (result instanceof ArkErrors) {
        if (!morphIsNode) {
          this.errors.merge(result);
        }
        this.queuedMorphs = [];
        break;
      }
      if (parent === undefined)
        this.root = result;
      else
        parent[key] = result;
      this.applyQueuedMorphs();
    }
  }
}
var traverseKey = (key, fn, ctx) => {
  if (!ctx)
    return fn();
  ctx.path.push(key);
  const result = fn();
  ctx.path.pop();
  return result;
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/node.js
class BaseNode extends Callable {
  attachments;
  $;
  onFail;
  includesTransform;
  includesContextualPredicate;
  isCyclic;
  allowsRequiresContext;
  rootApplyStrategy;
  contextFreeMorph;
  rootApply;
  referencesById;
  shallowReferences;
  flatRefs;
  flatMorphs;
  allows;
  get shallowMorphs() {
    return [];
  }
  constructor(attachments, $) {
    super((data, pipedFromCtx, onFail = this.onFail) => {
      if (pipedFromCtx) {
        this.traverseApply(data, pipedFromCtx);
        return pipedFromCtx.hasError() ? pipedFromCtx.errors : pipedFromCtx.data;
      }
      return this.rootApply(data, onFail);
    }, { attach: attachments });
    this.attachments = attachments;
    this.$ = $;
    this.onFail = this.meta.onFail ?? this.$.resolvedConfig.onFail;
    this.includesTransform = this.hasKind("morph") || this.hasKind("structure") && this.structuralMorph !== undefined || this.hasKind("sequence") && this.inner.defaultables !== undefined;
    this.includesContextualPredicate = this.hasKind("predicate") && this.inner.predicate.length !== 1;
    this.isCyclic = this.kind === "alias";
    this.referencesById = { [this.id]: this };
    this.shallowReferences = this.hasKind("structure") ? [this, ...this.children] : this.children.reduce((acc, child) => appendUniqueNodes(acc, child.shallowReferences), [this]);
    const isStructural = this.isStructural();
    this.flatRefs = [];
    this.flatMorphs = [];
    for (let i = 0;i < this.children.length; i++) {
      this.includesTransform ||= this.children[i].includesTransform;
      this.includesContextualPredicate ||= this.children[i].includesContextualPredicate;
      this.isCyclic ||= this.children[i].isCyclic;
      if (!isStructural) {
        const childFlatRefs = this.children[i].flatRefs;
        for (let j = 0;j < childFlatRefs.length; j++) {
          const childRef = childFlatRefs[j];
          if (!this.flatRefs.some((existing) => flatRefsAreEqual(existing, childRef))) {
            this.flatRefs.push(childRef);
            for (const branch of childRef.node.branches) {
              if (branch.hasKind("morph") || branch.hasKind("intersection") && branch.structure?.structuralMorph !== undefined) {
                this.flatMorphs.push({
                  path: childRef.path,
                  propString: childRef.propString,
                  node: branch
                });
              }
            }
          }
        }
      }
      Object.assign(this.referencesById, this.children[i].referencesById);
    }
    this.flatRefs.sort((l, r) => l.path.length > r.path.length ? 1 : l.path.length < r.path.length ? -1 : l.propString > r.propString ? 1 : l.propString < r.propString ? -1 : l.node.expression < r.node.expression ? -1 : 1);
    this.allowsRequiresContext = this.includesContextualPredicate || this.isCyclic;
    this.rootApplyStrategy = !this.allowsRequiresContext && this.flatMorphs.length === 0 ? this.shallowMorphs.length === 0 ? "allows" : this.shallowMorphs.every((morph) => morph.length === 1 || morph.name === "$arkStructuralMorph") ? this.hasKind("union") ? this.branches.some((branch) => branch.shallowMorphs.length > 1) ? "contextual" : "branchedOptimistic" : this.shallowMorphs.length > 1 ? "contextual" : "optimistic" : "contextual" : "contextual";
    this.rootApply = this.createRootApply();
    this.allows = this.allowsRequiresContext ? (data) => this.traverseAllows(data, new Traversal(data, this.$.resolvedConfig)) : (data) => this.traverseAllows(data);
  }
  createRootApply() {
    switch (this.rootApplyStrategy) {
      case "allows":
        return (data, onFail) => {
          if (this.allows(data))
            return data;
          const ctx = new Traversal(data, this.$.resolvedConfig);
          this.traverseApply(data, ctx);
          return ctx.finalize(onFail);
        };
      case "contextual":
        return (data, onFail) => {
          const ctx = new Traversal(data, this.$.resolvedConfig);
          this.traverseApply(data, ctx);
          return ctx.finalize(onFail);
        };
      case "optimistic":
        this.contextFreeMorph = this.shallowMorphs[0];
        const clone = this.$.resolvedConfig.clone;
        return (data, onFail) => {
          if (this.allows(data)) {
            return this.contextFreeMorph(clone && (typeof data === "object" && data !== null || typeof data === "function") ? clone(data) : data);
          }
          const ctx = new Traversal(data, this.$.resolvedConfig);
          this.traverseApply(data, ctx);
          return ctx.finalize(onFail);
        };
      case "branchedOptimistic":
        return this.createBranchedOptimisticRootApply();
      default:
        this.rootApplyStrategy;
        return throwInternalError(`Unexpected rootApplyStrategy ${this.rootApplyStrategy}`);
    }
  }
  compiledMeta = compileMeta(this.metaJson);
  cacheGetter(name, value) {
    Object.defineProperty(this, name, { value });
    return value;
  }
  get description() {
    return this.cacheGetter("description", this.meta?.description ?? this.$.resolvedConfig[this.kind].description(this));
  }
  get references() {
    return Object.values(this.referencesById);
  }
  precedence = precedenceOfKind(this.kind);
  precompilation;
  assert = (data, pipedFromCtx) => this(data, pipedFromCtx, (errors) => errors.throw());
  traverse(data, pipedFromCtx) {
    return this(data, pipedFromCtx, null);
  }
  get in() {
    return this.cacheGetter("in", this.rawIn.isRoot() ? this.$.finalize(this.rawIn) : this.rawIn);
  }
  get rawIn() {
    return this.cacheGetter("rawIn", this.getIo("in"));
  }
  get out() {
    return this.cacheGetter("out", this.rawOut.isRoot() ? this.$.finalize(this.rawOut) : this.rawOut);
  }
  get rawOut() {
    return this.cacheGetter("rawOut", this.getIo("out"));
  }
  getIo(ioKind) {
    if (!this.includesTransform)
      return this;
    const ioInner = {};
    for (const [k, v] of this.innerEntries) {
      const keySchemaImplementation = this.impl.keys[k];
      if (keySchemaImplementation.reduceIo)
        keySchemaImplementation.reduceIo(ioKind, ioInner, v);
      else if (keySchemaImplementation.child) {
        const childValue = v;
        ioInner[k] = isArray(childValue) ? childValue.map((child) => ioKind === "in" ? child.rawIn : child.rawOut) : ioKind === "in" ? childValue.rawIn : childValue.rawOut;
      } else
        ioInner[k] = v;
    }
    return this.$.node(this.kind, ioInner);
  }
  toJSON() {
    return this.json;
  }
  toString() {
    return `Type<${this.expression}>`;
  }
  equals(r) {
    const rNode = isNode(r) ? r : this.$.parseDefinition(r);
    return this.innerHash === rNode.innerHash;
  }
  ifEquals(r) {
    return this.equals(r) ? this : undefined;
  }
  hasKind(kind) {
    return this.kind === kind;
  }
  assertHasKind(kind) {
    if (this.kind !== kind)
      throwError(`${this.kind} node was not of asserted kind ${kind}`);
    return this;
  }
  hasKindIn(...kinds) {
    return kinds.includes(this.kind);
  }
  assertHasKindIn(...kinds) {
    if (!includes(kinds, this.kind))
      throwError(`${this.kind} node was not one of asserted kinds ${kinds}`);
    return this;
  }
  isBasis() {
    return includes(basisKinds, this.kind);
  }
  isConstraint() {
    return includes(constraintKinds, this.kind);
  }
  isStructural() {
    return includes(structuralKinds, this.kind);
  }
  isRefinement() {
    return includes(refinementKinds, this.kind);
  }
  isRoot() {
    return includes(rootKinds, this.kind);
  }
  isUnknown() {
    return this.hasKind("intersection") && this.children.length === 0;
  }
  isNever() {
    return this.hasKind("union") && this.children.length === 0;
  }
  hasUnit(value) {
    return this.hasKind("unit") && this.allows(value);
  }
  hasOpenIntersection() {
    return this.impl.intersectionIsOpen;
  }
  get nestableExpression() {
    return this.expression;
  }
  select(selector) {
    const normalized = NodeSelector.normalize(selector);
    return this._select(normalized);
  }
  _select(selector) {
    let nodes = NodeSelector.applyBoundary[selector.boundary ?? "references"](this);
    if (selector.kind)
      nodes = nodes.filter((n) => n.kind === selector.kind);
    if (selector.where)
      nodes = nodes.filter(selector.where);
    return NodeSelector.applyMethod[selector.method ?? "filter"](nodes, this, selector);
  }
  transform(mapper, opts) {
    return this._transform(mapper, this._createTransformContext(opts));
  }
  _createTransformContext(opts) {
    return {
      root: this,
      selected: undefined,
      seen: {},
      path: [],
      parseOptions: {
        prereduced: opts?.prereduced ?? false
      },
      undeclaredKeyHandling: undefined,
      ...opts
    };
  }
  _transform(mapper, ctx) {
    const $ = ctx.bindScope ?? this.$;
    if (ctx.seen[this.id])
      return this.$.lazilyResolve(ctx.seen[this.id]);
    if (ctx.shouldTransform?.(this, ctx) === false)
      return this;
    let transformedNode;
    ctx.seen[this.id] = () => transformedNode;
    if (this.hasKind("structure") && this.undeclared !== ctx.undeclaredKeyHandling) {
      ctx = {
        ...ctx,
        undeclaredKeyHandling: this.undeclared
      };
    }
    const innerWithTransformedChildren = flatMorph(this.inner, (k, v) => {
      if (!this.impl.keys[k].child)
        return [k, v];
      const children = v;
      if (!isArray(children)) {
        const transformed = children._transform(mapper, ctx);
        return transformed ? [k, transformed] : [];
      }
      if (children.length === 0)
        return [k, v];
      const transformed = children.flatMap((n) => {
        const transformedChild = n._transform(mapper, ctx);
        return transformedChild ?? [];
      });
      return transformed.length ? [k, transformed] : [];
    });
    delete ctx.seen[this.id];
    const innerWithMeta = Object.assign(innerWithTransformedChildren, {
      meta: this.meta
    });
    const transformedInner = ctx.selected && !ctx.selected.includes(this) ? innerWithMeta : mapper(this.kind, innerWithMeta, ctx);
    if (transformedInner === null)
      return null;
    if (isNode(transformedInner))
      return transformedNode = transformedInner;
    const transformedKeys = Object.keys(transformedInner);
    const hasNoTypedKeys = transformedKeys.length === 0 || transformedKeys.length === 1 && transformedKeys[0] === "meta";
    if (hasNoTypedKeys && !isEmptyObject(this.inner))
      return null;
    if ((this.kind === "required" || this.kind === "optional" || this.kind === "index") && !("value" in transformedInner)) {
      return ctx.undeclaredKeyHandling ? { ...transformedInner, value: $ark.intrinsic.unknown } : null;
    }
    if (this.kind === "morph") {
      transformedInner.in ??= $ark.intrinsic.unknown;
    }
    return transformedNode = $.node(this.kind, transformedInner, ctx.parseOptions);
  }
  configureReferences(meta, selector = "references") {
    const normalized = NodeSelector.normalize(selector);
    const mapper = typeof meta === "string" ? (kind, inner) => ({
      ...inner,
      meta: { ...inner.meta, description: meta }
    }) : typeof meta === "function" ? (kind, inner) => ({ ...inner, meta: meta(inner.meta) }) : (kind, inner) => ({
      ...inner,
      meta: { ...inner.meta, ...meta }
    });
    if (normalized.boundary === "self") {
      return this.$.node(this.kind, mapper(this.kind, { ...this.inner, meta: this.meta }));
    }
    const rawSelected = this._select(normalized);
    const selected = rawSelected && liftArray(rawSelected);
    const shouldTransform = normalized.boundary === "child" ? (node, ctx) => ctx.root.children.includes(node) : normalized.boundary === "shallow" ? (node) => node.kind !== "structure" : () => true;
    return this.$.finalize(this.transform(mapper, {
      shouldTransform,
      selected
    }));
  }
}
var NodeSelector = {
  applyBoundary: {
    self: (node) => [node],
    child: (node) => [...node.children],
    shallow: (node) => [...node.shallowReferences],
    references: (node) => [...node.references]
  },
  applyMethod: {
    filter: (nodes) => nodes,
    assertFilter: (nodes, from, selector) => {
      if (nodes.length === 0)
        throwError(writeSelectAssertionMessage(from, selector));
      return nodes;
    },
    find: (nodes) => nodes[0],
    assertFind: (nodes, from, selector) => {
      if (nodes.length === 0)
        throwError(writeSelectAssertionMessage(from, selector));
      return nodes[0];
    }
  },
  normalize: (selector) => typeof selector === "function" ? { boundary: "references", method: "filter", where: selector } : typeof selector === "string" ? isKeyOf(selector, NodeSelector.applyBoundary) ? { method: "filter", boundary: selector } : { boundary: "references", method: "filter", kind: selector } : { boundary: "references", method: "filter", ...selector }
};
var writeSelectAssertionMessage = (from, selector) => `${from} had no references matching ${printable(selector)}.`;
var typePathToPropString = (path) => stringifyPath(path, {
  stringifyNonKey: (node) => node.expression
});
var referenceMatcher = /"(\$ark\.[^"]+)"/g;
var compileMeta = (metaJson) => JSON.stringify(metaJson).replace(referenceMatcher, "$1");
var flatRef = (path, node) => ({
  path,
  node,
  propString: typePathToPropString(path)
});
var flatRefsAreEqual = (l, r) => l.propString === r.propString && l.node.equals(r.node);
var appendUniqueFlatRefs = (existing, refs) => appendUnique(existing, refs, {
  isEqual: flatRefsAreEqual
});
var appendUniqueNodes = (existing, refs) => appendUnique(existing, refs, {
  isEqual: (l, r) => l.equals(r)
});

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/disjoint.js
class Disjoint extends Array {
  static init(kind, l, r, ctx) {
    return new Disjoint({
      kind,
      l,
      r,
      path: ctx?.path ?? [],
      optional: ctx?.optional ?? false
    });
  }
  add(kind, l, r, ctx) {
    this.push({
      kind,
      l,
      r,
      path: ctx?.path ?? [],
      optional: ctx?.optional ?? false
    });
    return this;
  }
  get summary() {
    return this.describeReasons();
  }
  describeReasons() {
    if (this.length === 1) {
      const { path, l, r } = this[0];
      const pathString = stringifyPath(path);
      return writeUnsatisfiableExpressionError(`Intersection${pathString && ` at ${pathString}`} of ${describeReasons(l, r)}`);
    }
    return `The following intersections result in unsatisfiable types:
\u2022 ${this.map(({ path, l, r }) => `${path}: ${describeReasons(l, r)}`).join(`
\u2022 `)}`;
  }
  throw() {
    return throwParseError(this.describeReasons());
  }
  invert() {
    const result = this.map((entry) => ({
      ...entry,
      l: entry.r,
      r: entry.l
    }));
    if (!(result instanceof Disjoint))
      return new Disjoint(...result);
    return result;
  }
  withPrefixKey(key, kind) {
    const result = this.map((entry) => ({
      ...entry,
      path: [key, ...entry.path],
      optional: entry.optional || kind === "optional"
    }));
    if (!(result instanceof Disjoint))
      return new Disjoint(...result);
    return result;
  }
  toNeverIfDisjoint() {
    return $ark.intrinsic.never;
  }
}
var describeReasons = (l, r) => `${describeReason(l)} and ${describeReason(r)}`;
var describeReason = (value) => isNode(value) ? value.expression : isArray(value) ? value.map(describeReason).join(" | ") || "never" : String(value);
var writeUnsatisfiableExpressionError = (expression) => `${expression} results in an unsatisfiable type`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/shared/intersections.js
var intersectionCache = {};
var intersectNodesRoot = (l, r, $) => intersectOrPipeNodes(l, r, {
  $,
  invert: false,
  pipe: false
});
var pipeNodesRoot = (l, r, $) => intersectOrPipeNodes(l, r, {
  $,
  invert: false,
  pipe: true
});
var intersectOrPipeNodes = (l, r, ctx) => {
  const operator = ctx.pipe ? "|>" : "&";
  const lrCacheKey = `${l.hash}${operator}${r.hash}`;
  if (intersectionCache[lrCacheKey] !== undefined)
    return intersectionCache[lrCacheKey];
  if (!ctx.pipe) {
    const rlCacheKey = `${r.hash}${operator}${l.hash}`;
    if (intersectionCache[rlCacheKey] !== undefined) {
      const rlResult = intersectionCache[rlCacheKey];
      const lrResult = rlResult instanceof Disjoint ? rlResult.invert() : rlResult;
      intersectionCache[lrCacheKey] = lrResult;
      return lrResult;
    }
  }
  const isPureIntersection = !ctx.pipe || !l.includesTransform && !r.includesTransform;
  if (isPureIntersection && l.equals(r))
    return l;
  let result = isPureIntersection ? _intersectNodes(l, r, ctx) : l.hasKindIn(...rootKinds) ? _pipeNodes(l, r, ctx) : _intersectNodes(l, r, ctx);
  if (isNode(result)) {
    if (l.equals(result))
      result = l;
    else if (r.equals(result))
      result = r;
  }
  intersectionCache[lrCacheKey] = result;
  return result;
};
var _intersectNodes = (l, r, ctx) => {
  const leftmostKind = l.precedence < r.precedence ? l.kind : r.kind;
  const implementation = l.impl.intersections[r.kind] ?? r.impl.intersections[l.kind];
  if (implementation === undefined) {
    return null;
  } else if (leftmostKind === l.kind)
    return implementation(l, r, ctx);
  else {
    let result = implementation(r, l, { ...ctx, invert: !ctx.invert });
    if (result instanceof Disjoint)
      result = result.invert();
    return result;
  }
};
var _pipeNodes = (l, r, ctx) => l.includesTransform || r.includesTransform ? ctx.invert ? pipeMorphed(r, l, ctx) : pipeMorphed(l, r, ctx) : _intersectNodes(l, r, ctx);
var pipeMorphed = (from, to, ctx) => from.distribute((fromBranch) => _pipeMorphed(fromBranch, to, ctx), (results) => {
  const viableBranches = results.filter(isNode);
  if (viableBranches.length === 0)
    return Disjoint.init("union", from.branches, to.branches);
  if (viableBranches.length < from.branches.length || !from.branches.every((branch, i) => branch.rawIn.equals(viableBranches[i].rawIn)))
    return ctx.$.parseSchema(viableBranches);
  let meta;
  if (viableBranches.length === 1) {
    const onlyBranch = viableBranches[0];
    if (!meta)
      return onlyBranch;
    return ctx.$.node("morph", {
      ...onlyBranch.inner,
      in: onlyBranch.rawIn.configure(meta, "self")
    });
  }
  const schema = {
    branches: viableBranches
  };
  if (meta)
    schema.meta = meta;
  return ctx.$.parseSchema(schema);
});
var _pipeMorphed = (from, to, ctx) => {
  const fromIsMorph = from.hasKind("morph");
  if (fromIsMorph) {
    const morphs = [...from.morphs];
    if (from.lastMorphIfNode) {
      const outIntersection = intersectOrPipeNodes(from.lastMorphIfNode, to, ctx);
      if (outIntersection instanceof Disjoint)
        return outIntersection;
      morphs[morphs.length - 1] = outIntersection;
    } else
      morphs.push(to);
    return ctx.$.node("morph", {
      morphs,
      in: from.inner.in
    });
  }
  if (to.hasKind("morph")) {
    const inTersection = intersectOrPipeNodes(from, to.rawIn, ctx);
    if (inTersection instanceof Disjoint)
      return inTersection;
    return ctx.$.node("morph", {
      morphs: [to],
      in: inTersection
    });
  }
  return ctx.$.node("morph", {
    morphs: [to],
    in: from
  });
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/constraint.js
class BaseConstraint extends BaseNode {
  constructor(attachments, $) {
    super(attachments, $);
    Object.defineProperty(this, arkKind, {
      value: "constraint",
      enumerable: false
    });
  }
  impliedSiblings;
  intersect(r) {
    return intersectNodesRoot(this, r, this.$);
  }
}

class InternalPrimitiveConstraint extends BaseConstraint {
  traverseApply = (data, ctx) => {
    if (!this.traverseAllows(data, ctx))
      ctx.errorFromNodeContext(this.errorContext);
  };
  compile(js) {
    if (js.traversalKind === "Allows")
      js.return(this.compiledCondition);
    else {
      js.if(this.compiledNegation, () => js.line(`ctx.errorFromNodeContext(${this.compiledErrorContext})`));
    }
  }
  get errorContext() {
    return {
      code: this.kind,
      description: this.description,
      meta: this.meta,
      ...this.inner
    };
  }
  get compiledErrorContext() {
    return compileObjectLiteral(this.errorContext);
  }
}
var constraintKeyParser = (kind) => (schema, ctx) => {
  if (isArray(schema)) {
    if (schema.length === 0) {
      return;
    }
    const nodes = schema.map((schema) => ctx.$.node(kind, schema));
    if (kind === "predicate")
      return nodes;
    return nodes.sort((l, r) => l.hash < r.hash ? -1 : 1);
  }
  const child = ctx.$.node(kind, schema);
  if (child.isRoot())
    return;
  return child.hasOpenIntersection() ? [child] : child;
};
var intersectConstraints = (s) => {
  const head = s.r.shift();
  if (!head) {
    let result = s.l.length === 0 && s.kind === "structure" ? $ark.intrinsic.unknown.internal : s.ctx.$.node(s.kind, Object.assign(s.baseInner, unflattenConstraints(s.l)), { prereduced: true });
    for (const root of s.roots) {
      if (result instanceof Disjoint)
        return result;
      result = intersectOrPipeNodes(root, result, s.ctx);
    }
    return result;
  }
  let matched = false;
  for (let i = 0;i < s.l.length; i++) {
    const result = intersectOrPipeNodes(s.l[i], head, s.ctx);
    if (result === null)
      continue;
    if (result instanceof Disjoint)
      return result;
    if (result.isRoot()) {
      s.roots.push(result);
      s.l.splice(i);
      return intersectConstraints(s);
    }
    if (!matched) {
      s.l[i] = result;
      matched = true;
    } else {
      s.l.splice(i--, 1);
      if (!s.l.includes(result))
        s.r.push(result);
    }
  }
  if (!matched)
    s.l.push(head);
  if (s.kind === "intersection") {
    if (head.impliedSiblings)
      for (const node of head.impliedSiblings)
        appendUnique(s.r, node);
  }
  return intersectConstraints(s);
};
var flattenConstraints = (inner) => {
  const result = Object.entries(inner).flatMap(([k, v]) => (k in constraintKeys) ? v : []).sort((l, r) => l.precedence < r.precedence ? -1 : l.precedence > r.precedence ? 1 : l.kind === "predicate" && r.kind === "predicate" ? 0 : l.hash < r.hash ? -1 : 1);
  return result;
};
var unflattenConstraints = (constraints) => {
  const inner = {};
  for (const constraint of constraints) {
    if (constraint.hasOpenIntersection()) {
      inner[constraint.kind] = append(inner[constraint.kind], constraint);
    } else {
      if (inner[constraint.kind]) {
        return throwInternalError(`Unexpected intersection of closed refinements of kind ${constraint.kind}`);
      }
      inner[constraint.kind] = constraint;
    }
  }
  return inner;
};
var throwInvalidOperandError = (...args) => throwParseError(writeInvalidOperandMessage(...args));
var writeInvalidOperandMessage = (kind, expected, actual) => {
  const actualDescription = actual.hasKind("morph") ? "a morph" : actual.isUnknown() ? "unknown" : actual.exclude(expected).defaultShortDescription;
  return `${capitalize(kind)} operand must be ${expected.description} (was ${actualDescription})`;
};
// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/generic.js
var parseGeneric = (paramDefs, bodyDef, $) => new GenericRoot(paramDefs, bodyDef, $, $, null);

class LazyGenericBody extends Callable {
}

class GenericRoot extends Callable {
  [arkKind] = "generic";
  paramDefs;
  bodyDef;
  $;
  arg$;
  baseInstantiation;
  hkt;
  description;
  constructor(paramDefs, bodyDef, $, arg$, hkt) {
    super((...args) => {
      const argNodes = flatMorph(this.names, (i, name) => {
        const arg = this.arg$.parse(args[i]);
        if (!arg.extends(this.constraints[i])) {
          throwParseError(writeUnsatisfiedParameterConstraintMessage(name, this.constraints[i].expression, arg.expression));
        }
        return [name, arg];
      });
      if (this.defIsLazy()) {
        const def = this.bodyDef(argNodes);
        return this.$.parse(def);
      }
      return this.$.parse(bodyDef, { args: argNodes });
    });
    this.paramDefs = paramDefs;
    this.bodyDef = bodyDef;
    this.$ = $;
    this.arg$ = arg$;
    this.hkt = hkt;
    this.description = hkt ? new hkt().description ?? `a generic type for ${hkt.constructor.name}` : "a generic type";
    this.baseInstantiation = this(...this.constraints);
  }
  defIsLazy() {
    return this.bodyDef instanceof LazyGenericBody;
  }
  cacheGetter(name, value) {
    Object.defineProperty(this, name, { value });
    return value;
  }
  get json() {
    return this.cacheGetter("json", {
      params: this.params.map((param) => param[1].isUnknown() ? param[0] : [param[0], param[1].json]),
      body: snapshot(this.bodyDef)
    });
  }
  get params() {
    return this.cacheGetter("params", this.paramDefs.map((param) => typeof param === "string" ? [param, $ark.intrinsic.unknown] : [param[0], this.$.parse(param[1])]));
  }
  get names() {
    return this.cacheGetter("names", this.params.map((e) => e[0]));
  }
  get constraints() {
    return this.cacheGetter("constraints", this.params.map((e) => e[1]));
  }
  get internal() {
    return this;
  }
  get referencesById() {
    return this.baseInstantiation.internal.referencesById;
  }
  get references() {
    return this.baseInstantiation.internal.references;
  }
}
var writeUnsatisfiedParameterConstraintMessage = (name, constraint, arg) => `${name} must be assignable to ${constraint} (was ${arg})`;
// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/predicate.js
var describePredicate = (predicate) => `valid according to ${predicate?.name || "an anonymous predicate"}`;
var implementation = implementNode({
  kind: "predicate",
  hasAssociatedError: true,
  collapsibleKey: "predicate",
  keys: {
    predicate: {}
  },
  normalize: (schema) => typeof schema === "function" ? { predicate: schema } : schema,
  defaults: {
    description: (node) => describePredicate(node.predicate),
    expected: (ctx) => ctx.description ?? describePredicate(ctx.predicate)
  },
  intersectionIsOpen: true,
  intersections: {
    predicate: () => null
  }
});

class PredicateNode extends BaseConstraint {
  serializedPredicate = registeredReference(this.predicate);
  compiledCondition = `${this.serializedPredicate}(data, ctx)`;
  compiledNegation = `!${this.compiledCondition}`;
  impliedBasis = null;
  expression = this.serializedPredicate;
  traverseAllows = this.predicate;
  errorContext = {
    code: "predicate",
    description: this.description,
    meta: this.meta
  };
  compiledErrorContext = compileObjectLiteral(this.errorContext);
  traverseApply = (data, ctx) => {
    const errorCount = ctx.currentErrorCount;
    if (!this.predicate(data, ctx.external) && ctx.currentErrorCount === errorCount)
      ctx.errorFromNodeContext(this.errorContext);
  };
  compile(js) {
    if (js.traversalKind === "Allows") {
      js.return(this.compiledCondition);
      return;
    }
    js.initializeErrorCount();
    js.if(`${this.compiledNegation} && ctx.currentErrorCount === errorCount`, () => js.line(`ctx.errorFromNodeContext(${this.compiledErrorContext})`));
  }
  reduceJsonSchema(base, ctx) {
    return ctx.fallback.predicate({
      code: "predicate",
      base,
      predicate: this.predicate
    });
  }
}
var Predicate = {
  implementation,
  Node: PredicateNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/divisor.js
var implementation2 = implementNode({
  kind: "divisor",
  collapsibleKey: "rule",
  keys: {
    rule: {
      parse: (divisor) => Number.isInteger(divisor) ? divisor : throwParseError(writeNonIntegerDivisorMessage(divisor))
    }
  },
  normalize: (schema) => typeof schema === "number" ? { rule: schema } : schema,
  hasAssociatedError: true,
  defaults: {
    description: (node) => node.rule === 1 ? "an integer" : node.rule === 2 ? "even" : `a multiple of ${node.rule}`
  },
  intersections: {
    divisor: (l, r, ctx) => ctx.$.node("divisor", {
      rule: Math.abs(l.rule * r.rule / greatestCommonDivisor(l.rule, r.rule))
    })
  },
  obviatesBasisDescription: true
});

class DivisorNode extends InternalPrimitiveConstraint {
  traverseAllows = (data) => data % this.rule === 0;
  compiledCondition = `data % ${this.rule} === 0`;
  compiledNegation = `data % ${this.rule} !== 0`;
  impliedBasis = $ark.intrinsic.number.internal;
  expression = `% ${this.rule}`;
  reduceJsonSchema(schema) {
    schema.type = "integer";
    if (this.rule === 1)
      return schema;
    schema.multipleOf = this.rule;
    return schema;
  }
}
var Divisor = {
  implementation: implementation2,
  Node: DivisorNode
};
var writeNonIntegerDivisorMessage = (divisor) => `divisor must be an integer (was ${divisor})`;
var greatestCommonDivisor = (l, r) => {
  let previous;
  let greatestCommonDivisor = l;
  let current = r;
  while (current !== 0) {
    previous = current;
    current = greatestCommonDivisor % current;
    greatestCommonDivisor = previous;
  }
  return greatestCommonDivisor;
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/range.js
class BaseRange extends InternalPrimitiveConstraint {
  boundOperandKind = operandKindsByBoundKind[this.kind];
  compiledActual = this.boundOperandKind === "value" ? `data` : this.boundOperandKind === "length" ? `data.length` : `data.valueOf()`;
  comparator = compileComparator(this.kind, this.exclusive);
  numericLimit = this.rule.valueOf();
  expression = `${this.comparator} ${this.rule}`;
  compiledCondition = `${this.compiledActual} ${this.comparator} ${this.numericLimit}`;
  compiledNegation = `${this.compiledActual} ${negatedComparators[this.comparator]} ${this.numericLimit}`;
  stringLimit = this.boundOperandKind === "date" ? dateLimitToString(this.numericLimit) : `${this.numericLimit}`;
  limitKind = this.comparator["0"] === "<" ? "upper" : "lower";
  isStricterThan(r) {
    const thisLimitIsStricter = this.limitKind === "upper" ? this.numericLimit < r.numericLimit : this.numericLimit > r.numericLimit;
    return thisLimitIsStricter || this.numericLimit === r.numericLimit && this.exclusive === true && !r.exclusive;
  }
  overlapsRange(r) {
    if (this.isStricterThan(r))
      return false;
    if (this.numericLimit === r.numericLimit && (this.exclusive || r.exclusive))
      return false;
    return true;
  }
  overlapIsUnit(r) {
    return this.numericLimit === r.numericLimit && !this.exclusive && !r.exclusive;
  }
}
var negatedComparators = {
  "<": ">=",
  "<=": ">",
  ">": "<=",
  ">=": "<"
};
var boundKindPairsByLower = {
  min: "max",
  minLength: "maxLength",
  after: "before"
};
var parseExclusiveKey = {
  parse: (flag) => flag || undefined
};
var createLengthSchemaNormalizer = (kind) => (schema) => {
  if (typeof schema === "number")
    return { rule: schema };
  const { exclusive, ...normalized } = schema;
  return exclusive ? {
    ...normalized,
    rule: kind === "minLength" ? normalized.rule + 1 : normalized.rule - 1
  } : normalized;
};
var createDateSchemaNormalizer = (kind) => (schema) => {
  if (typeof schema === "number" || typeof schema === "string" || schema instanceof Date)
    return { rule: schema };
  const { exclusive, ...normalized } = schema;
  if (!exclusive)
    return normalized;
  const numericLimit = typeof normalized.rule === "number" ? normalized.rule : typeof normalized.rule === "string" ? new Date(normalized.rule).valueOf() : normalized.rule.valueOf();
  return exclusive ? {
    ...normalized,
    rule: kind === "after" ? numericLimit + 1 : numericLimit - 1
  } : normalized;
};
var parseDateLimit = (limit) => typeof limit === "string" || typeof limit === "number" ? new Date(limit) : limit;
var writeInvalidLengthBoundMessage = (kind, limit) => `${kind} bound must be a positive integer (was ${limit})`;
var createLengthRuleParser = (kind) => (limit) => {
  if (!Number.isInteger(limit) || limit < 0)
    throwParseError(writeInvalidLengthBoundMessage(kind, limit));
  return limit;
};
var operandKindsByBoundKind = {
  min: "value",
  max: "value",
  minLength: "length",
  maxLength: "length",
  after: "date",
  before: "date"
};
var compileComparator = (kind, exclusive) => `${isKeyOf(kind, boundKindPairsByLower) ? ">" : "<"}${exclusive ? "" : "="}`;
var dateLimitToString = (limit) => typeof limit === "string" ? limit : new Date(limit).toLocaleString();
var writeUnboundableMessage = (root) => `Bounded expression ${root} must be exactly one of number, string, Array, or Date`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/after.js
var implementation3 = implementNode({
  kind: "after",
  collapsibleKey: "rule",
  hasAssociatedError: true,
  keys: {
    rule: {
      parse: parseDateLimit,
      serialize: (schema) => schema.toISOString()
    }
  },
  normalize: createDateSchemaNormalizer("after"),
  defaults: {
    description: (node) => `${node.collapsibleLimitString} or later`,
    actual: describeCollapsibleDate
  },
  intersections: {
    after: (l, r) => l.isStricterThan(r) ? l : r
  }
});

class AfterNode extends BaseRange {
  impliedBasis = $ark.intrinsic.Date.internal;
  collapsibleLimitString = describeCollapsibleDate(this.rule);
  traverseAllows = (data) => data >= this.rule;
  reduceJsonSchema(base, ctx) {
    return ctx.fallback.date({ code: "date", base, after: this.rule });
  }
}
var After = {
  implementation: implementation3,
  Node: AfterNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/before.js
var implementation4 = implementNode({
  kind: "before",
  collapsibleKey: "rule",
  hasAssociatedError: true,
  keys: {
    rule: {
      parse: parseDateLimit,
      serialize: (schema) => schema.toISOString()
    }
  },
  normalize: createDateSchemaNormalizer("before"),
  defaults: {
    description: (node) => `${node.collapsibleLimitString} or earlier`,
    actual: describeCollapsibleDate
  },
  intersections: {
    before: (l, r) => l.isStricterThan(r) ? l : r,
    after: (before, after, ctx) => before.overlapsRange(after) ? before.overlapIsUnit(after) ? ctx.$.node("unit", { unit: before.rule }) : null : Disjoint.init("range", before, after)
  }
});

class BeforeNode extends BaseRange {
  collapsibleLimitString = describeCollapsibleDate(this.rule);
  traverseAllows = (data) => data <= this.rule;
  impliedBasis = $ark.intrinsic.Date.internal;
  reduceJsonSchema(base, ctx) {
    return ctx.fallback.date({ code: "date", base, before: this.rule });
  }
}
var Before = {
  implementation: implementation4,
  Node: BeforeNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/exactLength.js
var implementation5 = implementNode({
  kind: "exactLength",
  collapsibleKey: "rule",
  keys: {
    rule: {
      parse: createLengthRuleParser("exactLength")
    }
  },
  normalize: (schema) => typeof schema === "number" ? { rule: schema } : schema,
  hasAssociatedError: true,
  defaults: {
    description: (node) => `exactly length ${node.rule}`,
    actual: (data) => `${data.length}`
  },
  intersections: {
    exactLength: (l, r, ctx) => Disjoint.init("unit", ctx.$.node("unit", { unit: l.rule }), ctx.$.node("unit", { unit: r.rule }), { path: ["length"] }),
    minLength: (exactLength, minLength) => exactLength.rule >= minLength.rule ? exactLength : Disjoint.init("range", exactLength, minLength),
    maxLength: (exactLength, maxLength) => exactLength.rule <= maxLength.rule ? exactLength : Disjoint.init("range", exactLength, maxLength)
  }
});

class ExactLengthNode extends InternalPrimitiveConstraint {
  traverseAllows = (data) => data.length === this.rule;
  compiledCondition = `data.length === ${this.rule}`;
  compiledNegation = `data.length !== ${this.rule}`;
  impliedBasis = $ark.intrinsic.lengthBoundable.internal;
  expression = `== ${this.rule}`;
  reduceJsonSchema(schema) {
    switch (schema.type) {
      case "string":
        schema.minLength = this.rule;
        schema.maxLength = this.rule;
        return schema;
      case "array":
        schema.minItems = this.rule;
        schema.maxItems = this.rule;
        return schema;
      default:
        return ToJsonSchema.throwInternalOperandError("exactLength", schema);
    }
  }
}
var ExactLength = {
  implementation: implementation5,
  Node: ExactLengthNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/max.js
var implementation6 = implementNode({
  kind: "max",
  collapsibleKey: "rule",
  hasAssociatedError: true,
  keys: {
    rule: {},
    exclusive: parseExclusiveKey
  },
  normalize: (schema) => typeof schema === "number" ? { rule: schema } : schema,
  defaults: {
    description: (node) => {
      if (node.rule === 0)
        return node.exclusive ? "negative" : "non-positive";
      return `${node.exclusive ? "less than" : "at most"} ${node.rule}`;
    }
  },
  intersections: {
    max: (l, r) => l.isStricterThan(r) ? l : r,
    min: (max, min, ctx) => max.overlapsRange(min) ? max.overlapIsUnit(min) ? ctx.$.node("unit", { unit: max.rule }) : null : Disjoint.init("range", max, min)
  },
  obviatesBasisDescription: true
});

class MaxNode extends BaseRange {
  impliedBasis = $ark.intrinsic.number.internal;
  traverseAllows = this.exclusive ? (data) => data < this.rule : (data) => data <= this.rule;
  reduceJsonSchema(schema) {
    if (this.exclusive)
      schema.exclusiveMaximum = this.rule;
    else
      schema.maximum = this.rule;
    return schema;
  }
}
var Max = {
  implementation: implementation6,
  Node: MaxNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/maxLength.js
var implementation7 = implementNode({
  kind: "maxLength",
  collapsibleKey: "rule",
  hasAssociatedError: true,
  keys: {
    rule: {
      parse: createLengthRuleParser("maxLength")
    }
  },
  reduce: (inner, $) => inner.rule === 0 ? $.node("exactLength", inner) : undefined,
  normalize: createLengthSchemaNormalizer("maxLength"),
  defaults: {
    description: (node) => `at most length ${node.rule}`,
    actual: (data) => `${data.length}`
  },
  intersections: {
    maxLength: (l, r) => l.isStricterThan(r) ? l : r,
    minLength: (max, min, ctx) => max.overlapsRange(min) ? max.overlapIsUnit(min) ? ctx.$.node("exactLength", { rule: max.rule }) : null : Disjoint.init("range", max, min)
  }
});

class MaxLengthNode extends BaseRange {
  impliedBasis = $ark.intrinsic.lengthBoundable.internal;
  traverseAllows = (data) => data.length <= this.rule;
  reduceJsonSchema(schema) {
    switch (schema.type) {
      case "string":
        schema.maxLength = this.rule;
        return schema;
      case "array":
        schema.maxItems = this.rule;
        return schema;
      default:
        return ToJsonSchema.throwInternalOperandError("maxLength", schema);
    }
  }
}
var MaxLength = {
  implementation: implementation7,
  Node: MaxLengthNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/min.js
var implementation8 = implementNode({
  kind: "min",
  collapsibleKey: "rule",
  hasAssociatedError: true,
  keys: {
    rule: {},
    exclusive: parseExclusiveKey
  },
  normalize: (schema) => typeof schema === "number" ? { rule: schema } : schema,
  defaults: {
    description: (node) => {
      if (node.rule === 0)
        return node.exclusive ? "positive" : "non-negative";
      return `${node.exclusive ? "more than" : "at least"} ${node.rule}`;
    }
  },
  intersections: {
    min: (l, r) => l.isStricterThan(r) ? l : r
  },
  obviatesBasisDescription: true
});

class MinNode extends BaseRange {
  impliedBasis = $ark.intrinsic.number.internal;
  traverseAllows = this.exclusive ? (data) => data > this.rule : (data) => data >= this.rule;
  reduceJsonSchema(schema) {
    if (this.exclusive)
      schema.exclusiveMinimum = this.rule;
    else
      schema.minimum = this.rule;
    return schema;
  }
}
var Min = {
  implementation: implementation8,
  Node: MinNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/minLength.js
var implementation9 = implementNode({
  kind: "minLength",
  collapsibleKey: "rule",
  hasAssociatedError: true,
  keys: {
    rule: {
      parse: createLengthRuleParser("minLength")
    }
  },
  reduce: (inner) => inner.rule === 0 ? $ark.intrinsic.unknown : undefined,
  normalize: createLengthSchemaNormalizer("minLength"),
  defaults: {
    description: (node) => node.rule === 1 ? "non-empty" : `at least length ${node.rule}`,
    actual: (data) => data.length === 0 ? "" : `${data.length}`
  },
  intersections: {
    minLength: (l, r) => l.isStricterThan(r) ? l : r
  }
});

class MinLengthNode extends BaseRange {
  impliedBasis = $ark.intrinsic.lengthBoundable.internal;
  traverseAllows = (data) => data.length >= this.rule;
  reduceJsonSchema(schema) {
    switch (schema.type) {
      case "string":
        schema.minLength = this.rule;
        return schema;
      case "array":
        schema.minItems = this.rule;
        return schema;
      default:
        return ToJsonSchema.throwInternalOperandError("minLength", schema);
    }
  }
}
var MinLength = {
  implementation: implementation9,
  Node: MinLengthNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/kinds.js
var boundImplementationsByKind = {
  min: Min.implementation,
  max: Max.implementation,
  minLength: MinLength.implementation,
  maxLength: MaxLength.implementation,
  exactLength: ExactLength.implementation,
  after: After.implementation,
  before: Before.implementation
};
var boundClassesByKind = {
  min: Min.Node,
  max: Max.Node,
  minLength: MinLength.Node,
  maxLength: MaxLength.Node,
  exactLength: ExactLength.Node,
  after: After.Node,
  before: Before.Node
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/refinements/pattern.js
var implementation10 = implementNode({
  kind: "pattern",
  collapsibleKey: "rule",
  keys: {
    rule: {},
    flags: {}
  },
  normalize: (schema) => typeof schema === "string" ? { rule: schema } : schema instanceof RegExp ? schema.flags ? { rule: schema.source, flags: schema.flags } : { rule: schema.source } : schema,
  obviatesBasisDescription: true,
  obviatesBasisExpression: true,
  hasAssociatedError: true,
  intersectionIsOpen: true,
  defaults: {
    description: (node) => `matched by ${node.rule}`
  },
  intersections: {
    pattern: () => null
  }
});

class PatternNode extends InternalPrimitiveConstraint {
  instance = new RegExp(this.rule, this.flags);
  expression = `${this.instance}`;
  traverseAllows = this.instance.test.bind(this.instance);
  compiledCondition = `${this.expression}.test(data)`;
  compiledNegation = `!${this.compiledCondition}`;
  impliedBasis = $ark.intrinsic.string.internal;
  reduceJsonSchema(base, ctx) {
    if (base.pattern) {
      return ctx.fallback.patternIntersection({
        code: "patternIntersection",
        base,
        pattern: this.rule
      });
    }
    base.pattern = this.rule;
    return base;
  }
}
var Pattern = {
  implementation: implementation10,
  Node: PatternNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/parse.js
var schemaKindOf = (schema, allowedKinds) => {
  const kind = discriminateRootKind(schema);
  if (allowedKinds && !allowedKinds.includes(kind)) {
    return throwParseError(`Root of kind ${kind} should be one of ${allowedKinds}`);
  }
  return kind;
};
var discriminateRootKind = (schema) => {
  if (hasArkKind(schema, "root"))
    return schema.kind;
  if (typeof schema === "string") {
    return schema[0] === "$" ? "alias" : (schema in domainDescriptions) ? "domain" : "proto";
  }
  if (typeof schema === "function")
    return "proto";
  if (typeof schema !== "object" || schema === null)
    return throwParseError(writeInvalidSchemaMessage(schema));
  if ("morphs" in schema)
    return "morph";
  if ("branches" in schema || isArray(schema))
    return "union";
  if ("unit" in schema)
    return "unit";
  if ("reference" in schema)
    return "alias";
  const schemaKeys = Object.keys(schema);
  if (schemaKeys.length === 0 || schemaKeys.some((k) => (k in constraintKeys)))
    return "intersection";
  if ("proto" in schema)
    return "proto";
  if ("domain" in schema)
    return "domain";
  return throwParseError(writeInvalidSchemaMessage(schema));
};
var writeInvalidSchemaMessage = (schema) => `${printable(schema)} is not a valid type schema`;
var nodeCountsByPrefix = {};
var serializeListableChild = (listableNode) => isArray(listableNode) ? listableNode.map((node) => node.collapsibleJson) : listableNode.collapsibleJson;
var nodesByRegisteredId = {};
$ark.nodesByRegisteredId = nodesByRegisteredId;
var registerNodeId = (prefix) => {
  nodeCountsByPrefix[prefix] ??= 0;
  return `${prefix}${++nodeCountsByPrefix[prefix]}`;
};
var parseNode = (ctx) => {
  const impl = nodeImplementationsByKind[ctx.kind];
  const configuredSchema = impl.applyConfig?.(ctx.def, ctx.$.resolvedConfig) ?? ctx.def;
  const inner = {};
  const { meta: metaSchema, ...innerSchema } = configuredSchema;
  const meta = metaSchema === undefined ? {} : typeof metaSchema === "string" ? { description: metaSchema } : metaSchema;
  const innerSchemaEntries = entriesOf(innerSchema).sort(([lKey], [rKey]) => isNodeKind(lKey) ? isNodeKind(rKey) ? precedenceOfKind(lKey) - precedenceOfKind(rKey) : 1 : isNodeKind(rKey) ? -1 : lKey < rKey ? -1 : 1).filter(([k, v]) => {
    if (k.startsWith("meta.")) {
      const metaKey = k.slice(5);
      meta[metaKey] = v;
      return false;
    }
    return true;
  });
  for (const entry of innerSchemaEntries) {
    const k = entry[0];
    const keyImpl = impl.keys[k];
    if (!keyImpl)
      return throwParseError(`Key ${k} is not valid on ${ctx.kind} schema`);
    const v = keyImpl.parse ? keyImpl.parse(entry[1], ctx) : entry[1];
    if (v !== unset && (v !== undefined || keyImpl.preserveUndefined))
      inner[k] = v;
  }
  if (impl.reduce && !ctx.prereduced) {
    const reduced = impl.reduce(inner, ctx.$);
    if (reduced) {
      if (reduced instanceof Disjoint)
        return reduced.throw();
      return withMeta(reduced, meta);
    }
  }
  const node = createNode({
    id: ctx.id,
    kind: ctx.kind,
    inner,
    meta,
    $: ctx.$
  });
  return node;
};
var createNode = ({ id, kind, inner, meta, $, ignoreCache }) => {
  const impl = nodeImplementationsByKind[kind];
  const innerEntries = entriesOf(inner);
  const children = [];
  let innerJson = {};
  for (const [k, v] of innerEntries) {
    const keyImpl = impl.keys[k];
    const serialize = keyImpl.serialize ?? (keyImpl.child ? serializeListableChild : defaultValueSerializer);
    innerJson[k] = serialize(v);
    if (keyImpl.child === true) {
      const listableNode = v;
      if (isArray(listableNode))
        children.push(...listableNode);
      else
        children.push(listableNode);
    } else if (typeof keyImpl.child === "function")
      children.push(...keyImpl.child(v));
  }
  if (impl.finalizeInnerJson)
    innerJson = impl.finalizeInnerJson(innerJson);
  let json = { ...innerJson };
  let metaJson = {};
  if (!isEmptyObject(meta)) {
    metaJson = flatMorph(meta, (k, v) => [
      k,
      k === "examples" ? v : defaultValueSerializer(v)
    ]);
    json.meta = possiblyCollapse(metaJson, "description", true);
  }
  innerJson = possiblyCollapse(innerJson, impl.collapsibleKey, false);
  const innerHash = JSON.stringify({ kind, ...innerJson });
  json = possiblyCollapse(json, impl.collapsibleKey, false);
  const collapsibleJson = possiblyCollapse(json, impl.collapsibleKey, true);
  const hash = JSON.stringify({ kind, ...json });
  if ($.nodesByHash[hash] && !ignoreCache)
    return $.nodesByHash[hash];
  const attachments = {
    id,
    kind,
    impl,
    inner,
    innerEntries,
    innerJson,
    innerHash,
    meta,
    metaJson,
    json,
    hash,
    collapsibleJson,
    children
  };
  if (kind !== "intersection") {
    for (const k in inner)
      if (k !== "in" && k !== "out")
        attachments[k] = inner[k];
  }
  const node = new nodeClassesByKind[kind](attachments, $);
  return $.nodesByHash[hash] = node;
};
var withId = (node, id) => {
  if (node.id === id)
    return node;
  if (isNode(nodesByRegisteredId[id]))
    throwInternalError(`Unexpected attempt to overwrite node id ${id}`);
  return createNode({
    id,
    kind: node.kind,
    inner: node.inner,
    meta: node.meta,
    $: node.$,
    ignoreCache: true
  });
};
var withMeta = (node, meta, id) => {
  if (id && isNode(nodesByRegisteredId[id]))
    throwInternalError(`Unexpected attempt to overwrite node id ${id}`);
  return createNode({
    id: id ?? registerNodeId(meta.alias ?? node.kind),
    kind: node.kind,
    inner: node.inner,
    meta,
    $: node.$
  });
};
var possiblyCollapse = (json, toKey, allowPrimitive) => {
  const collapsibleKeys = Object.keys(json);
  if (collapsibleKeys.length === 1 && collapsibleKeys[0] === toKey) {
    const collapsed = json[toKey];
    if (allowPrimitive)
      return collapsed;
    if (hasDomain(collapsed, "object") && (Object.keys(collapsed).length === 1 || Array.isArray(collapsed))) {
      return collapsed;
    }
  }
  return json;
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/structure/prop.js
var intersectProps = (l, r, ctx) => {
  if (l.key !== r.key)
    return null;
  const key = l.key;
  let value = intersectOrPipeNodes(l.value, r.value, ctx);
  const kind = l.required || r.required ? "required" : "optional";
  if (value instanceof Disjoint) {
    if (kind === "optional")
      value = $ark.intrinsic.never.internal;
    else {
      return value.withPrefixKey(l.key, l.required && r.required ? "required" : "optional");
    }
  }
  if (kind === "required") {
    return ctx.$.node("required", {
      key,
      value
    });
  }
  const defaultIntersection = l.hasDefault() ? r.hasDefault() ? l.default === r.default ? l.default : throwParseError(writeDefaultIntersectionMessage(l.default, r.default)) : l.default : r.hasDefault() ? r.default : unset;
  return ctx.$.node("optional", {
    key,
    value,
    default: defaultIntersection
  });
};

class BaseProp extends BaseConstraint {
  required = this.kind === "required";
  optional = this.kind === "optional";
  impliedBasis = $ark.intrinsic.object.internal;
  serializedKey = compileSerializedValue(this.key);
  compiledKey = typeof this.key === "string" ? this.key : this.serializedKey;
  flatRefs = append(this.value.flatRefs.map((ref) => flatRef([this.key, ...ref.path], ref.node)), flatRef([this.key], this.value));
  _transform(mapper, ctx) {
    ctx.path.push(this.key);
    const result = super._transform(mapper, ctx);
    ctx.path.pop();
    return result;
  }
  hasDefault() {
    return "default" in this.inner;
  }
  traverseAllows = (data, ctx) => {
    if (this.key in data) {
      return traverseKey(this.key, () => this.value.traverseAllows(data[this.key], ctx), ctx);
    }
    return this.optional;
  };
  traverseApply = (data, ctx) => {
    if (this.key in data) {
      traverseKey(this.key, () => this.value.traverseApply(data[this.key], ctx), ctx);
    } else if (this.hasKind("required"))
      ctx.errorFromNodeContext(this.errorContext);
  };
  compile(js) {
    js.if(`${this.serializedKey} in data`, () => js.traverseKey(this.serializedKey, `data${js.prop(this.key)}`, this.value));
    if (this.hasKind("required")) {
      js.else(() => js.traversalKind === "Apply" ? js.line(`ctx.errorFromNodeContext(${this.compiledErrorContext})`) : js.return(false));
    }
    if (js.traversalKind === "Allows")
      js.return(true);
  }
}
var writeDefaultIntersectionMessage = (lValue, rValue) => `Invalid intersection of default values ${printable(lValue)} & ${printable(rValue)}`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/structure/optional.js
var implementation11 = implementNode({
  kind: "optional",
  hasAssociatedError: false,
  intersectionIsOpen: true,
  keys: {
    key: {},
    value: {
      child: true,
      parse: (schema, ctx) => ctx.$.parseSchema(schema)
    },
    default: {
      preserveUndefined: true
    }
  },
  normalize: (schema) => schema,
  reduce: (inner, $) => {
    if ($.resolvedConfig.exactOptionalPropertyTypes === false) {
      if (!inner.value.allows(undefined)) {
        return $.node("optional", { ...inner, value: inner.value.or(intrinsic.undefined) }, { prereduced: true });
      }
    }
  },
  defaults: {
    description: (node) => `${node.compiledKey}?: ${node.value.description}`
  },
  intersections: {
    optional: intersectProps
  }
});

class OptionalNode extends BaseProp {
  constructor(...args) {
    super(...args);
    if ("default" in this.inner)
      assertDefaultValueAssignability(this.value, this.inner.default, this.key);
  }
  get rawIn() {
    const baseIn = super.rawIn;
    if (!this.hasDefault())
      return baseIn;
    return this.$.node("optional", omit(baseIn.inner, { default: true }), {
      prereduced: true
    });
  }
  get outProp() {
    if (!this.hasDefault())
      return this;
    const { default: defaultValue, ...requiredInner } = this.inner;
    return this.cacheGetter("outProp", this.$.node("required", requiredInner, { prereduced: true }));
  }
  expression = this.hasDefault() ? `${this.compiledKey}: ${this.value.expression} = ${printable(this.inner.default)}` : `${this.compiledKey}?: ${this.value.expression}`;
  defaultValueMorph = getDefaultableMorph(this);
  defaultValueMorphRef = this.defaultValueMorph && registeredReference(this.defaultValueMorph);
}
var Optional = {
  implementation: implementation11,
  Node: OptionalNode
};
var defaultableMorphCache = {};
var getDefaultableMorph = (node) => {
  if (!node.hasDefault())
    return;
  const cacheKey = `{${node.compiledKey}: ${node.value.id} = ${defaultValueSerializer(node.default)}}`;
  return defaultableMorphCache[cacheKey] ??= computeDefaultValueMorph(node.key, node.value, node.default);
};
var computeDefaultValueMorph = (key, value, defaultInput) => {
  if (typeof defaultInput === "function") {
    return value.includesTransform ? (data, ctx) => {
      traverseKey(key, () => value(data[key] = defaultInput(), ctx), ctx);
      return data;
    } : (data) => {
      data[key] = defaultInput();
      return data;
    };
  }
  const precomputedMorphedDefault = value.includesTransform ? value.assert(defaultInput) : defaultInput;
  return hasDomain(precomputedMorphedDefault, "object") ? (data, ctx) => {
    traverseKey(key, () => value(data[key] = defaultInput, ctx), ctx);
    return data;
  } : (data) => {
    data[key] = precomputedMorphedDefault;
    return data;
  };
};
var assertDefaultValueAssignability = (node, value, key) => {
  const wrapped = isThunk(value);
  if (hasDomain(value, "object") && !wrapped)
    throwParseError(writeNonPrimitiveNonFunctionDefaultValueMessage(key));
  const out = node.in(wrapped ? value() : value);
  if (out instanceof ArkErrors) {
    if (key === null) {
      throwParseError(`Default ${out.summary}`);
    }
    const atPath = out.transform((e) => e.transform((input) => ({ ...input, prefixPath: [key] })));
    throwParseError(`Default for ${atPath.summary}`);
  }
  return value;
};
var writeNonPrimitiveNonFunctionDefaultValueMessage = (key) => {
  const keyDescription = key === null ? "" : typeof key === "number" ? `for value at [${key}] ` : `for ${compileSerializedValue(key)} `;
  return `Non-primitive default ${keyDescription}must be specified as a function like () => ({my: 'object'})`;
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/root.js
class BaseRoot extends BaseNode {
  constructor(attachments, $) {
    super(attachments, $);
    Object.defineProperty(this, arkKind, { value: "root", enumerable: false });
  }
  get rawIn() {
    return super.rawIn;
  }
  get rawOut() {
    return super.rawOut;
  }
  get internal() {
    return this;
  }
  get "~standard"() {
    return {
      vendor: "arktype",
      version: 1,
      validate: (input) => {
        const out = this(input);
        if (out instanceof ArkErrors)
          return out;
        return { value: out };
      },
      jsonSchema: {
        input: (opts) => toStandardJsonSchema(this.rawIn, opts),
        output: (opts) => toStandardJsonSchema(this.rawOut, opts)
      }
    };
  }
  as() {
    return this;
  }
  brand(name) {
    if (name === "")
      return throwParseError(emptyBrandNameMessage);
    return this;
  }
  readonly() {
    return this;
  }
  branches = this.hasKind("union") ? this.inner.branches : [this];
  distribute(mapBranch, reduceMapped) {
    const mappedBranches = this.branches.map(mapBranch);
    return reduceMapped?.(mappedBranches) ?? mappedBranches;
  }
  get shortDescription() {
    return this.meta.description ?? this.defaultShortDescription;
  }
  toJsonSchema(opts = {}) {
    const ctx = mergeToJsonSchemaConfigs(this.$.resolvedConfig.toJsonSchema, opts);
    ctx.useRefs ||= this.isCyclic;
    if (ctx.useRefs)
      ctx.refs = new Map;
    const schema = typeof ctx.dialect === "string" ? { $schema: ctx.dialect } : {};
    Object.assign(schema, this.toJsonSchemaRecurse(ctx));
    if (ctx.refs) {
      const defs = {};
      for (const [id, ref] of ctx.refs)
        defs[id] = ref.toResolvedJsonSchema(ctx);
      if (ctx.target === "draft-07")
        Object.assign(schema, { definitions: defs });
      else
        schema.$defs = defs;
    }
    return schema;
  }
  toJsonSchemaRecurse(ctx) {
    if (ctx.useRefs && !this.alwaysExpandJsonSchema) {
      const defsKey = ctx.target === "draft-07" ? "definitions" : "$defs";
      ctx.refs?.set(this.id, this);
      return { $ref: `#/${defsKey}/${this.id}` };
    }
    return this.toResolvedJsonSchema(ctx);
  }
  get alwaysExpandJsonSchema() {
    return this.isBasis() || this.kind === "alias" || this.hasKind("union") && this.isBoolean;
  }
  toResolvedJsonSchema(ctx) {
    const result = this.innerToJsonSchema(ctx);
    for (const k in this.meta) {
      const v = this.meta[k];
      const jsonValue = typeof v !== "function" && $ark.intrinsic.jsonData.allows(v) ? v : k === "default" ? ctx.fallback.defaultValue({
        code: "defaultValue",
        base: result,
        value: v
      }) : this.metaJson[k];
      if (jsonValue !== undefined)
        result[k] = jsonValue;
    }
    return result;
  }
  intersect(r) {
    const rNode = this.$.parseDefinition(r);
    const result = this.rawIntersect(rNode);
    if (result instanceof Disjoint)
      return result;
    return this.$.finalize(result);
  }
  rawIntersect(r) {
    return intersectNodesRoot(this, r, this.$);
  }
  toNeverIfDisjoint() {
    return this;
  }
  and(r) {
    const result = this.intersect(r);
    return result instanceof Disjoint ? result.throw() : result;
  }
  rawAnd(r) {
    const result = this.rawIntersect(r);
    return result instanceof Disjoint ? result.throw() : result;
  }
  or(r) {
    const rNode = this.$.parseDefinition(r);
    return this.$.finalize(this.rawOr(rNode));
  }
  rawOr(r) {
    const branches = [...this.branches, ...r.branches];
    return this.$.node("union", branches);
  }
  map(flatMapEntry) {
    return this.$.schema(this.applyStructuralOperation("map", [flatMapEntry]));
  }
  pick(...keys) {
    return this.$.schema(this.applyStructuralOperation("pick", keys));
  }
  omit(...keys) {
    return this.$.schema(this.applyStructuralOperation("omit", keys));
  }
  required() {
    return this.$.schema(this.applyStructuralOperation("required", []));
  }
  partial() {
    return this.$.schema(this.applyStructuralOperation("partial", []));
  }
  _keyof;
  keyof() {
    if (this._keyof)
      return this._keyof;
    const result = this.applyStructuralOperation("keyof", []).reduce((result, branch) => result.intersect(branch).toNeverIfDisjoint(), $ark.intrinsic.unknown.internal);
    if (result.branches.length === 0) {
      throwParseError(writeUnsatisfiableExpressionError(`keyof ${this.expression}`));
    }
    return this._keyof = this.$.finalize(result);
  }
  get props() {
    if (this.branches.length !== 1)
      return throwParseError(writeLiteralUnionEntriesMessage(this.expression));
    return [...this.applyStructuralOperation("props", [])[0]];
  }
  merge(r) {
    const rNode = this.$.parseDefinition(r);
    return this.$.schema(rNode.distribute((branch) => this.applyStructuralOperation("merge", [
      structureOf(branch) ?? throwParseError(writeNonStructuralOperandMessage("merge", branch.expression))
    ])));
  }
  applyStructuralOperation(operation, args) {
    return this.distribute((branch) => {
      if (branch.equals($ark.intrinsic.object) && operation !== "merge" && operation !== "props")
        return branch;
      const structure = structureOf(branch);
      if (!structure) {
        throwParseError(writeNonStructuralOperandMessage(operation, branch.expression));
      }
      if (operation === "keyof")
        return structure.keyof();
      if (operation === "get")
        return structure.get(...args);
      if (operation === "props")
        return structure.props;
      const structuralMethodName = operation === "required" ? "require" : operation === "partial" ? "optionalize" : operation;
      const transformed = structure[structuralMethodName](...args);
      const isHomomorphic = operation === "required" || operation === "partial";
      if (isHomomorphic && transformed.equals(structure))
        return branch;
      return this.$.node("intersection", {
        ...isHomomorphic && transformed.sequence ? { proto: Array } : { domain: "object" },
        structure: transformed
      });
    });
  }
  get(...path) {
    if (path[0] === undefined)
      return this;
    return this.$.schema(this.applyStructuralOperation("get", path));
  }
  extract(r) {
    const rNode = this.$.parseDefinition(r);
    return this.$.schema(this.branches.filter((branch) => branch.extends(rNode)));
  }
  exclude(r) {
    const rNode = this.$.parseDefinition(r);
    return this.$.schema(this.branches.filter((branch) => !branch.extends(rNode)));
  }
  array() {
    return this.$.finalize(this.rawArray());
  }
  rawArray() {
    return this.$.parseSchema(this.isUnknown() ? { proto: Array } : {
      proto: Array,
      sequence: this
    }, { prereduced: true });
  }
  overlaps(r) {
    const intersection = this.intersect(r);
    return !(intersection instanceof Disjoint);
  }
  extends(r) {
    if (this.isNever())
      return true;
    const intersection = this.intersect(r);
    return !(intersection instanceof Disjoint) && this.equals(intersection);
  }
  ifExtends(r) {
    return this.extends(r) ? this : undefined;
  }
  subsumes(r) {
    const rNode = this.$.parseDefinition(r);
    return rNode.extends(this);
  }
  configure(meta, selector = "shallow") {
    return this.configureReferences(meta, selector);
  }
  describe(description, selector = "shallow") {
    return this.configure({ description }, selector);
  }
  optional() {
    return [this, "?"];
  }
  default(thunkableValue) {
    assertDefaultValueAssignability(this, thunkableValue, null);
    return [this, "=", thunkableValue];
  }
  from(input) {
    return this.assert(input);
  }
  _pipe(...morphs) {
    const result = morphs.reduce((acc, morph) => acc.rawPipeOnce(morph), this);
    return this.$.finalize(result);
  }
  tryPipe(...morphs) {
    const result = morphs.reduce((acc, morph) => acc.rawPipeOnce(hasArkKind(morph, "root") ? morph : (In, ctx) => {
      try {
        return morph(In, ctx);
      } catch (e) {
        return ctx.error({
          code: "predicate",
          predicate: morph,
          actual: `aborted due to error:
    ${e}
`
        });
      }
    }), this);
    return this.$.finalize(result);
  }
  pipe = Object.assign(this._pipe.bind(this), {
    try: this.tryPipe.bind(this)
  });
  to(def) {
    return this.$.finalize(this.toNode(this.$.parseDefinition(def)));
  }
  toNode(root) {
    const result = pipeNodesRoot(this, root, this.$);
    if (result instanceof Disjoint)
      return result.throw();
    return result;
  }
  rawPipeOnce(morph) {
    if (hasArkKind(morph, "root"))
      return this.toNode(morph);
    return this.distribute((branch) => branch.hasKind("morph") ? this.$.node("morph", {
      in: branch.inner.in,
      morphs: [...branch.morphs, morph]
    }) : this.$.node("morph", {
      in: branch,
      morphs: [morph]
    }), this.$.parseSchema);
  }
  narrow(predicate) {
    return this.constrainOut("predicate", predicate);
  }
  constrain(kind, schema) {
    return this._constrain("root", kind, schema);
  }
  constrainIn(kind, schema) {
    return this._constrain("in", kind, schema);
  }
  constrainOut(kind, schema) {
    return this._constrain("out", kind, schema);
  }
  _constrain(io, kind, schema) {
    const constraint = this.$.node(kind, schema);
    if (constraint.isRoot()) {
      return constraint.isUnknown() ? this : throwInternalError(`Unexpected constraint node ${constraint}`);
    }
    const operand = io === "root" ? this : io === "in" ? this.rawIn : this.rawOut;
    if (operand.hasKind("morph") || constraint.impliedBasis && !operand.extends(constraint.impliedBasis)) {
      return throwInvalidOperandError(kind, constraint.impliedBasis, this);
    }
    const partialIntersection = this.$.node("intersection", {
      [constraint.kind]: constraint
    });
    const result = io === "out" ? pipeNodesRoot(this, partialIntersection, this.$) : intersectNodesRoot(this, partialIntersection, this.$);
    if (result instanceof Disjoint)
      result.throw();
    return this.$.finalize(result);
  }
  onUndeclaredKey(cfg) {
    const rule = typeof cfg === "string" ? cfg : cfg.rule;
    const deep = typeof cfg === "string" ? false : cfg.deep;
    return this.$.finalize(this.transform((kind, inner) => kind === "structure" ? rule === "ignore" ? omit(inner, { undeclared: 1 }) : { ...inner, undeclared: rule } : inner, deep ? undefined : { shouldTransform: (node) => !includes(structuralKinds, node.kind) }));
  }
  hasEqualMorphs(r) {
    if (!this.includesTransform && !r.includesTransform)
      return true;
    if (!arrayEquals(this.shallowMorphs, r.shallowMorphs))
      return false;
    if (!arrayEquals(this.flatMorphs, r.flatMorphs, {
      isEqual: (l, r) => l.propString === r.propString && (l.node.hasKind("morph") && r.node.hasKind("morph") ? l.node.hasEqualMorphs(r.node) : l.node.hasKind("intersection") && r.node.hasKind("intersection") ? l.node.structure?.structuralMorphRef === r.node.structure?.structuralMorphRef : false)
    }))
      return false;
    return true;
  }
  onDeepUndeclaredKey(behavior) {
    return this.onUndeclaredKey({ rule: behavior, deep: true });
  }
  filter(predicate) {
    return this.constrainIn("predicate", predicate);
  }
  divisibleBy(schema) {
    return this.constrain("divisor", schema);
  }
  matching(schema) {
    return this.constrain("pattern", schema);
  }
  atLeast(schema) {
    return this.constrain("min", schema);
  }
  atMost(schema) {
    return this.constrain("max", schema);
  }
  moreThan(schema) {
    return this.constrain("min", exclusivizeRangeSchema(schema));
  }
  lessThan(schema) {
    return this.constrain("max", exclusivizeRangeSchema(schema));
  }
  atLeastLength(schema) {
    return this.constrain("minLength", schema);
  }
  atMostLength(schema) {
    return this.constrain("maxLength", schema);
  }
  moreThanLength(schema) {
    return this.constrain("minLength", exclusivizeRangeSchema(schema));
  }
  lessThanLength(schema) {
    return this.constrain("maxLength", exclusivizeRangeSchema(schema));
  }
  exactlyLength(schema) {
    return this.constrain("exactLength", schema);
  }
  atOrAfter(schema) {
    return this.constrain("after", schema);
  }
  atOrBefore(schema) {
    return this.constrain("before", schema);
  }
  laterThan(schema) {
    return this.constrain("after", exclusivizeRangeSchema(schema));
  }
  earlierThan(schema) {
    return this.constrain("before", exclusivizeRangeSchema(schema));
  }
}
var emptyBrandNameMessage = `Expected a non-empty brand name after #`;
var supportedJsonSchemaTargets = [
  "draft-2020-12",
  "draft-07"
];
var writeInvalidJsonSchemaTargetMessage = (target) => `JSONSchema target '${target}' is not supported (must be ${supportedJsonSchemaTargets.map((t) => `"${t}"`).join(" or ")})`;
var validateStandardJsonSchemaTarget = (target) => {
  if (!includes(supportedJsonSchemaTargets, target))
    throwParseError(writeInvalidJsonSchemaTargetMessage(target));
  return target;
};
var toStandardJsonSchema = (node, opts) => {
  const ctx = mergeToJsonSchemaConfigs(node.$.resolvedConfig.toJsonSchema, {
    target: validateStandardJsonSchemaTarget(opts.target),
    ...opts.libraryOptions
  });
  const fallback = flatMorph(ctx.fallback, (code, handler) => [
    code,
    handler === ToJsonSchema.defaultConfig.fallback[code] ? ToJsonSchema.standardFallback[code] : handler
  ]);
  return node.toJsonSchema({ ...ctx, fallback });
};
var exclusivizeRangeSchema = (schema) => typeof schema === "object" && !(schema instanceof Date) ? { ...schema, exclusive: true } : {
  rule: schema,
  exclusive: true
};
var typeOrTermExtends = (t, base) => hasArkKind(base, "root") ? hasArkKind(t, "root") ? t.extends(base) : base.allows(t) : hasArkKind(t, "root") ? t.hasUnit(base) : base === t;
var structureOf = (branch) => {
  if (branch.hasKind("morph"))
    return null;
  if (branch.hasKind("intersection")) {
    return branch.inner.structure ?? (branch.basis?.domain === "object" ? branch.$.bindReference($ark.intrinsic.emptyStructure) : null);
  }
  if (branch.isBasis() && branch.domain === "object")
    return branch.$.bindReference($ark.intrinsic.emptyStructure);
  return null;
};
var writeLiteralUnionEntriesMessage = (expression) => `Props cannot be extracted from a union. Use .distribute to extract props from each branch instead. Received:
${expression}`;
var writeNonStructuralOperandMessage = (operation, operand) => `${operation} operand must be an object (was ${operand})`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/utils.js
var defineRightwardIntersections = (kind, implementation) => flatMorph(schemaKindsRightOf(kind), (i, kind) => [
  kind,
  implementation
]);

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/alias.js
var normalizeAliasSchema = (schema) => typeof schema === "string" ? { reference: schema } : schema;
var neverIfDisjoint = (result) => result instanceof Disjoint ? $ark.intrinsic.never.internal : result;
var implementation12 = implementNode({
  kind: "alias",
  hasAssociatedError: false,
  collapsibleKey: "reference",
  keys: {
    reference: {
      serialize: (s) => s.startsWith("$") ? s : `$ark.${s}`
    },
    resolve: {}
  },
  normalize: normalizeAliasSchema,
  defaults: {
    description: (node) => node.reference
  },
  intersections: {
    alias: (l, r, ctx) => ctx.$.lazilyResolve(() => neverIfDisjoint(intersectOrPipeNodes(l.resolution, r.resolution, ctx)), `${l.reference}${ctx.pipe ? "=>" : "&"}${r.reference}`),
    ...defineRightwardIntersections("alias", (l, r, ctx) => {
      if (r.isUnknown())
        return l;
      if (r.isNever())
        return r;
      if (r.isBasis() && !r.overlaps($ark.intrinsic.object)) {
        return Disjoint.init("assignability", $ark.intrinsic.object, r);
      }
      return ctx.$.lazilyResolve(() => neverIfDisjoint(intersectOrPipeNodes(l.resolution, r, ctx)), `${l.reference}${ctx.pipe ? "=>" : "&"}${r.id}`);
    })
  }
});

class AliasNode extends BaseRoot {
  expression = this.reference;
  structure = undefined;
  get resolution() {
    const result = this._resolve();
    return nodesByRegisteredId[this.id] = result;
  }
  _resolve() {
    if (this.resolve)
      return this.resolve();
    if (this.reference[0] === "$")
      return this.$.resolveRoot(this.reference.slice(1));
    const id = this.reference;
    let resolution = nodesByRegisteredId[id];
    const seen = [];
    while (hasArkKind(resolution, "context")) {
      if (seen.includes(resolution.id)) {
        return throwParseError(writeShallowCycleErrorMessage(resolution.id, seen));
      }
      seen.push(resolution.id);
      resolution = nodesByRegisteredId[resolution.id];
    }
    if (!hasArkKind(resolution, "root")) {
      return throwInternalError(`Unexpected resolution for reference ${this.reference}
Seen: [${seen.join("->")}] 
Resolution: ${printable(resolution)}`);
    }
    return resolution;
  }
  get resolutionId() {
    if (this.reference.includes("&") || this.reference.includes("=>"))
      return this.resolution.id;
    if (this.reference[0] !== "$")
      return this.reference;
    const alias = this.reference.slice(1);
    const resolution = this.$.resolutions[alias];
    if (typeof resolution === "string")
      return resolution;
    if (hasArkKind(resolution, "root"))
      return resolution.id;
    return throwInternalError(`Unexpected resolution for reference ${this.reference}: ${printable(resolution)}`);
  }
  get defaultShortDescription() {
    return domainDescriptions.object;
  }
  innerToJsonSchema(ctx) {
    return this.resolution.toJsonSchemaRecurse(ctx);
  }
  traverseAllows = (data, ctx) => {
    const seen = ctx.seen[this.reference];
    if (seen?.includes(data))
      return true;
    ctx.seen[this.reference] = append(seen, data);
    return this.resolution.traverseAllows(data, ctx);
  };
  traverseApply = (data, ctx) => {
    const seen = ctx.seen[this.reference];
    if (seen?.includes(data))
      return;
    ctx.seen[this.reference] = append(seen, data);
    this.resolution.traverseApply(data, ctx);
  };
  compile(js) {
    const id = this.resolutionId;
    js.if(`ctx.seen.${id} && ctx.seen.${id}.includes(data)`, () => js.return(true));
    js.if(`!ctx.seen.${id}`, () => js.line(`ctx.seen.${id} = []`));
    js.line(`ctx.seen.${id}.push(data)`);
    js.return(js.invoke(id));
  }
}
var writeShallowCycleErrorMessage = (name, seen) => `Alias '${name}' has a shallow resolution cycle: ${[...seen, name].join("->")}`;
var Alias = {
  implementation: implementation12,
  Node: AliasNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/basis.js
class InternalBasis extends BaseRoot {
  traverseApply = (data, ctx) => {
    if (!this.traverseAllows(data, ctx))
      ctx.errorFromNodeContext(this.errorContext);
  };
  get errorContext() {
    return {
      code: this.kind,
      description: this.description,
      meta: this.meta,
      ...this.inner
    };
  }
  get compiledErrorContext() {
    return compileObjectLiteral(this.errorContext);
  }
  compile(js) {
    if (js.traversalKind === "Allows")
      js.return(this.compiledCondition);
    else {
      js.if(this.compiledNegation, () => js.line(`ctx.errorFromNodeContext(${this.compiledErrorContext})`));
    }
  }
}

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/domain.js
var implementation13 = implementNode({
  kind: "domain",
  hasAssociatedError: true,
  collapsibleKey: "domain",
  keys: {
    domain: {},
    numberAllowsNaN: {}
  },
  normalize: (schema) => typeof schema === "string" ? { domain: schema } : hasKey(schema, "numberAllowsNaN") && schema.domain !== "number" ? throwParseError(Domain.writeBadAllowNanMessage(schema.domain)) : schema,
  applyConfig: (schema, config) => schema.numberAllowsNaN === undefined && schema.domain === "number" && config.numberAllowsNaN ? { ...schema, numberAllowsNaN: true } : schema,
  defaults: {
    description: (node) => domainDescriptions[node.domain],
    actual: (data) => Number.isNaN(data) ? "NaN" : domainDescriptions[domainOf(data)]
  },
  intersections: {
    domain: (l, r) => l.domain === "number" && r.domain === "number" ? l.numberAllowsNaN ? r : l : Disjoint.init("domain", l, r)
  }
});

class DomainNode extends InternalBasis {
  requiresNaNCheck = this.domain === "number" && !this.numberAllowsNaN;
  traverseAllows = this.requiresNaNCheck ? (data) => typeof data === "number" && !Number.isNaN(data) : (data) => domainOf(data) === this.domain;
  compiledCondition = this.domain === "object" ? `((typeof data === "object" && data !== null) || typeof data === "function")` : `typeof data === "${this.domain}"${this.requiresNaNCheck ? " && !Number.isNaN(data)" : ""}`;
  compiledNegation = this.domain === "object" ? `((typeof data !== "object" || data === null) && typeof data !== "function")` : `typeof data !== "${this.domain}"${this.requiresNaNCheck ? " || Number.isNaN(data)" : ""}`;
  expression = this.numberAllowsNaN ? "number | NaN" : this.domain;
  get nestableExpression() {
    return this.numberAllowsNaN ? `(${this.expression})` : this.expression;
  }
  get defaultShortDescription() {
    return domainDescriptions[this.domain];
  }
  innerToJsonSchema(ctx) {
    if (this.domain === "bigint" || this.domain === "symbol") {
      return ctx.fallback.domain({
        code: "domain",
        base: {},
        domain: this.domain
      });
    }
    return {
      type: this.domain
    };
  }
}
var Domain = {
  implementation: implementation13,
  Node: DomainNode,
  writeBadAllowNanMessage: (actual) => `numberAllowsNaN may only be specified with domain "number" (was ${actual})`
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/intersection.js
var implementation14 = implementNode({
  kind: "intersection",
  hasAssociatedError: true,
  normalize: (rawSchema) => {
    if (isNode(rawSchema))
      return rawSchema;
    const { structure, ...schema } = rawSchema;
    const hasRootStructureKey = !!structure;
    const normalizedStructure = structure ?? {};
    const normalized = flatMorph(schema, (k, v) => {
      if (isKeyOf(k, structureKeys)) {
        if (hasRootStructureKey) {
          throwParseError(`Flattened structure key ${k} cannot be specified alongside a root 'structure' key.`);
        }
        normalizedStructure[k] = v;
        return [];
      }
      return [k, v];
    });
    if (hasArkKind(normalizedStructure, "constraint") || !isEmptyObject(normalizedStructure))
      normalized.structure = normalizedStructure;
    return normalized;
  },
  finalizeInnerJson: ({ structure, ...rest }) => hasDomain(structure, "object") ? { ...structure, ...rest } : rest,
  keys: {
    domain: {
      child: true,
      parse: (schema, ctx) => ctx.$.node("domain", schema)
    },
    proto: {
      child: true,
      parse: (schema, ctx) => ctx.$.node("proto", schema)
    },
    structure: {
      child: true,
      parse: (schema, ctx) => ctx.$.node("structure", schema),
      serialize: (node) => {
        if (!node.sequence?.minLength)
          return node.collapsibleJson;
        const { sequence, ...structureJson } = node.collapsibleJson;
        const { minVariadicLength, ...sequenceJson } = sequence;
        const collapsibleSequenceJson = sequenceJson.variadic && Object.keys(sequenceJson).length === 1 ? sequenceJson.variadic : sequenceJson;
        return { ...structureJson, sequence: collapsibleSequenceJson };
      }
    },
    divisor: {
      child: true,
      parse: constraintKeyParser("divisor")
    },
    max: {
      child: true,
      parse: constraintKeyParser("max")
    },
    min: {
      child: true,
      parse: constraintKeyParser("min")
    },
    maxLength: {
      child: true,
      parse: constraintKeyParser("maxLength")
    },
    minLength: {
      child: true,
      parse: constraintKeyParser("minLength")
    },
    exactLength: {
      child: true,
      parse: constraintKeyParser("exactLength")
    },
    before: {
      child: true,
      parse: constraintKeyParser("before")
    },
    after: {
      child: true,
      parse: constraintKeyParser("after")
    },
    pattern: {
      child: true,
      parse: constraintKeyParser("pattern")
    },
    predicate: {
      child: true,
      parse: constraintKeyParser("predicate")
    }
  },
  reduce: (inner, $) => intersectIntersections({}, inner, {
    $,
    invert: false,
    pipe: false
  }),
  defaults: {
    description: (node) => {
      if (node.children.length === 0)
        return "unknown";
      if (node.structure)
        return node.structure.description;
      const childDescriptions = [];
      if (node.basis && !node.prestructurals.some((r) => r.impl.obviatesBasisDescription))
        childDescriptions.push(node.basis.description);
      if (node.prestructurals.length) {
        const sortedRefinementDescriptions = node.prestructurals.slice().sort((l, r) => l.kind === "min" && r.kind === "max" ? -1 : 0).map((r) => r.description);
        childDescriptions.push(...sortedRefinementDescriptions);
      }
      if (node.inner.predicate) {
        childDescriptions.push(...node.inner.predicate.map((p) => p.description));
      }
      return childDescriptions.join(" and ");
    },
    expected: (source) => `  \u25E6 ${source.errors.map((e) => e.expected).join(`
  \u25E6 `)}`,
    problem: (ctx) => `(${ctx.actual}) must be...
${ctx.expected}`
  },
  intersections: {
    intersection: (l, r, ctx) => intersectIntersections(l.inner, r.inner, ctx),
    ...defineRightwardIntersections("intersection", (l, r, ctx) => {
      if (l.children.length === 0)
        return r;
      const { domain, proto, ...lInnerConstraints } = l.inner;
      const lBasis = proto ?? domain;
      const basis = lBasis ? intersectOrPipeNodes(lBasis, r, ctx) : r;
      return basis instanceof Disjoint ? basis : l?.basis?.equals(basis) ? l : l.$.node("intersection", { ...lInnerConstraints, [basis.kind]: basis }, { prereduced: true });
    })
  }
});

class IntersectionNode extends BaseRoot {
  basis = this.inner.domain ?? this.inner.proto ?? null;
  prestructurals = [];
  refinements = this.children.filter((node) => {
    if (!node.isRefinement())
      return false;
    if (includes(prestructuralKinds, node.kind))
      this.prestructurals.push(node);
    return true;
  });
  structure = this.inner.structure;
  expression = writeIntersectionExpression(this);
  get shallowMorphs() {
    return this.inner.structure?.structuralMorph ? [this.inner.structure.structuralMorph] : [];
  }
  get defaultShortDescription() {
    return this.basis?.defaultShortDescription ?? "present";
  }
  innerToJsonSchema(ctx) {
    return this.children.reduce((schema, child) => child.isBasis() ? child.toJsonSchemaRecurse(ctx) : child.reduceJsonSchema(schema, ctx), {});
  }
  traverseAllows = (data, ctx) => this.children.every((child) => child.traverseAllows(data, ctx));
  traverseApply = (data, ctx) => {
    const errorCount = ctx.currentErrorCount;
    if (this.basis) {
      this.basis.traverseApply(data, ctx);
      if (ctx.currentErrorCount > errorCount)
        return;
    }
    if (this.prestructurals.length) {
      for (let i = 0;i < this.prestructurals.length - 1; i++) {
        this.prestructurals[i].traverseApply(data, ctx);
        if (ctx.failFast && ctx.currentErrorCount > errorCount)
          return;
      }
      this.prestructurals[this.prestructurals.length - 1].traverseApply(data, ctx);
      if (ctx.currentErrorCount > errorCount)
        return;
    }
    if (this.structure) {
      this.structure.traverseApply(data, ctx);
      if (ctx.currentErrorCount > errorCount)
        return;
    }
    if (this.inner.predicate) {
      for (let i = 0;i < this.inner.predicate.length - 1; i++) {
        this.inner.predicate[i].traverseApply(data, ctx);
        if (ctx.failFast && ctx.currentErrorCount > errorCount)
          return;
      }
      this.inner.predicate[this.inner.predicate.length - 1].traverseApply(data, ctx);
    }
  };
  compile(js) {
    if (js.traversalKind === "Allows") {
      for (const child of this.children)
        js.check(child);
      js.return(true);
      return;
    }
    js.initializeErrorCount();
    if (this.basis) {
      js.check(this.basis);
      if (this.children.length > 1)
        js.returnIfFail();
    }
    if (this.prestructurals.length) {
      for (let i = 0;i < this.prestructurals.length - 1; i++) {
        js.check(this.prestructurals[i]);
        js.returnIfFailFast();
      }
      js.check(this.prestructurals[this.prestructurals.length - 1]);
      if (this.structure || this.inner.predicate)
        js.returnIfFail();
    }
    if (this.structure) {
      js.check(this.structure);
      if (this.inner.predicate)
        js.returnIfFail();
    }
    if (this.inner.predicate) {
      for (let i = 0;i < this.inner.predicate.length - 1; i++) {
        js.check(this.inner.predicate[i]);
        js.returnIfFail();
      }
      js.check(this.inner.predicate[this.inner.predicate.length - 1]);
    }
  }
}
var Intersection = {
  implementation: implementation14,
  Node: IntersectionNode
};
var writeIntersectionExpression = (node) => {
  if (node.structure?.expression)
    return node.structure.expression;
  const basisExpression = node.basis && !node.prestructurals.some((n) => n.impl.obviatesBasisExpression) ? node.basis.nestableExpression : "";
  const refinementsExpression = node.prestructurals.map((n) => n.expression).join(" & ");
  const fullExpression = `${basisExpression}${basisExpression && refinementsExpression ? " " : ""}${refinementsExpression}`;
  if (fullExpression === "Array == 0")
    return "[]";
  return fullExpression || "unknown";
};
var intersectIntersections = (l, r, ctx) => {
  const baseInner = {};
  const lBasis = l.proto ?? l.domain;
  const rBasis = r.proto ?? r.domain;
  const basisResult = lBasis ? rBasis ? intersectOrPipeNodes(lBasis, rBasis, ctx) : lBasis : rBasis;
  if (basisResult instanceof Disjoint)
    return basisResult;
  if (basisResult)
    baseInner[basisResult.kind] = basisResult;
  return intersectConstraints({
    kind: "intersection",
    baseInner,
    l: flattenConstraints(l),
    r: flattenConstraints(r),
    roots: [],
    ctx
  });
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/morph.js
var implementation15 = implementNode({
  kind: "morph",
  hasAssociatedError: false,
  keys: {
    in: {
      child: true,
      parse: (schema, ctx) => ctx.$.parseSchema(schema)
    },
    morphs: {
      parse: liftArray,
      serialize: (morphs) => morphs.map((m) => hasArkKind(m, "root") ? m.json : registeredReference(m))
    },
    declaredIn: {
      child: false,
      serialize: (node) => node.json
    },
    declaredOut: {
      child: false,
      serialize: (node) => node.json
    }
  },
  normalize: (schema) => schema,
  defaults: {
    description: (node) => `a morph from ${node.rawIn.description} to ${node.rawOut?.description ?? "unknown"}`
  },
  intersections: {
    morph: (l, r, ctx) => {
      if (!l.hasEqualMorphs(r)) {
        return throwParseError(writeMorphIntersectionMessage(l.expression, r.expression));
      }
      const inTersection = intersectOrPipeNodes(l.rawIn, r.rawIn, ctx);
      if (inTersection instanceof Disjoint)
        return inTersection;
      const baseInner = {
        morphs: l.morphs
      };
      if (l.declaredIn || r.declaredIn) {
        const declaredIn = intersectOrPipeNodes(l.rawIn, r.rawIn, ctx);
        if (declaredIn instanceof Disjoint)
          return declaredIn.throw();
        else
          baseInner.declaredIn = declaredIn;
      }
      if (l.declaredOut || r.declaredOut) {
        const declaredOut = intersectOrPipeNodes(l.rawOut, r.rawOut, ctx);
        if (declaredOut instanceof Disjoint)
          return declaredOut.throw();
        else
          baseInner.declaredOut = declaredOut;
      }
      return inTersection.distribute((inBranch) => ctx.$.node("morph", {
        ...baseInner,
        in: inBranch
      }), ctx.$.parseSchema);
    },
    ...defineRightwardIntersections("morph", (l, r, ctx) => {
      const inTersection = l.inner.in ? intersectOrPipeNodes(l.inner.in, r, ctx) : r;
      return inTersection instanceof Disjoint ? inTersection : inTersection.equals(l.inner.in) ? l : ctx.$.node("morph", {
        ...l.inner,
        in: inTersection
      });
    })
  }
});

class MorphNode extends BaseRoot {
  serializedMorphs = this.morphs.map(registeredReference);
  compiledMorphs = `[${this.serializedMorphs}]`;
  lastMorph = this.inner.morphs[this.inner.morphs.length - 1];
  lastMorphIfNode = hasArkKind(this.lastMorph, "root") ? this.lastMorph : undefined;
  introspectableIn = this.inner.in;
  introspectableOut = this.lastMorphIfNode ? Object.assign(this.referencesById, this.lastMorphIfNode.referencesById) && this.lastMorphIfNode.rawOut : undefined;
  get shallowMorphs() {
    return Array.isArray(this.inner.in?.shallowMorphs) ? [...this.inner.in.shallowMorphs, ...this.morphs] : this.morphs;
  }
  get rawIn() {
    return this.declaredIn ?? this.inner.in?.rawIn ?? $ark.intrinsic.unknown.internal;
  }
  get rawOut() {
    return this.declaredOut ?? this.introspectableOut ?? $ark.intrinsic.unknown.internal;
  }
  declareIn(declaredIn) {
    return this.$.node("morph", {
      ...this.inner,
      declaredIn
    });
  }
  declareOut(declaredOut) {
    return this.$.node("morph", {
      ...this.inner,
      declaredOut
    });
  }
  expression = `(In: ${this.rawIn.expression}) => ${this.lastMorphIfNode ? "To" : "Out"}<${this.rawOut.expression}>`;
  get defaultShortDescription() {
    return this.rawIn.meta.description ?? this.rawIn.defaultShortDescription;
  }
  innerToJsonSchema(ctx) {
    return ctx.fallback.morph({
      code: "morph",
      base: this.rawIn.toJsonSchemaRecurse(ctx),
      out: this.introspectableOut?.toJsonSchemaRecurse(ctx) ?? null
    });
  }
  compile(js) {
    if (js.traversalKind === "Allows") {
      if (!this.introspectableIn)
        return;
      js.return(js.invoke(this.introspectableIn));
      return;
    }
    if (this.introspectableIn)
      js.line(js.invoke(this.introspectableIn));
    js.line(`ctx.queueMorphs(${this.compiledMorphs})`);
  }
  traverseAllows = (data, ctx) => !this.introspectableIn || this.introspectableIn.traverseAllows(data, ctx);
  traverseApply = (data, ctx) => {
    if (this.introspectableIn)
      this.introspectableIn.traverseApply(data, ctx);
    ctx.queueMorphs(this.morphs);
  };
  hasEqualMorphs(r) {
    return arrayEquals(this.morphs, r.morphs, {
      isEqual: (lMorph, rMorph) => lMorph === rMorph || hasArkKind(lMorph, "root") && hasArkKind(rMorph, "root") && lMorph.equals(rMorph)
    });
  }
}
var Morph = {
  implementation: implementation15,
  Node: MorphNode
};
var writeMorphIntersectionMessage = (lDescription, rDescription) => `The intersection of distinct morphs at a single path is indeterminate:
Left: ${lDescription}
Right: ${rDescription}`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/proto.js
var implementation16 = implementNode({
  kind: "proto",
  hasAssociatedError: true,
  collapsibleKey: "proto",
  keys: {
    proto: {
      serialize: (ctor) => getBuiltinNameOfConstructor(ctor) ?? defaultValueSerializer(ctor)
    },
    dateAllowsInvalid: {}
  },
  normalize: (schema) => {
    const normalized = typeof schema === "string" ? { proto: builtinConstructors[schema] } : typeof schema === "function" ? isNode(schema) ? schema : { proto: schema } : typeof schema.proto === "string" ? { ...schema, proto: builtinConstructors[schema.proto] } : schema;
    if (typeof normalized.proto !== "function")
      throwParseError(Proto.writeInvalidSchemaMessage(normalized.proto));
    if (hasKey(normalized, "dateAllowsInvalid") && normalized.proto !== Date)
      throwParseError(Proto.writeBadInvalidDateMessage(normalized.proto));
    return normalized;
  },
  applyConfig: (schema, config) => {
    if (schema.dateAllowsInvalid === undefined && schema.proto === Date && config.dateAllowsInvalid)
      return { ...schema, dateAllowsInvalid: true };
    return schema;
  },
  defaults: {
    description: (node) => node.builtinName ? objectKindDescriptions[node.builtinName] : `an instance of ${node.proto.name}`,
    actual: (data) => data instanceof Date && data.toString() === "Invalid Date" ? "an invalid Date" : objectKindOrDomainOf(data)
  },
  intersections: {
    proto: (l, r) => l.proto === Date && r.proto === Date ? l.dateAllowsInvalid ? r : l : constructorExtends(l.proto, r.proto) ? l : constructorExtends(r.proto, l.proto) ? r : Disjoint.init("proto", l, r),
    domain: (proto, domain) => domain.domain === "object" ? proto : Disjoint.init("domain", $ark.intrinsic.object.internal, domain)
  }
});

class ProtoNode extends InternalBasis {
  builtinName = getBuiltinNameOfConstructor(this.proto);
  serializedConstructor = this.json.proto;
  requiresInvalidDateCheck = this.proto === Date && !this.dateAllowsInvalid;
  isArrayProto = this.proto === Array;
  traverseAllows = this.requiresInvalidDateCheck ? (data) => data instanceof Date && data.toString() !== "Invalid Date" : this.isArrayProto ? (data) => isArray(data) : (data) => data instanceof this.proto;
  compiledCondition = this.isArrayProto ? `Array.isArray(data)` : `data instanceof ${this.serializedConstructor}${this.requiresInvalidDateCheck ? ` && data.toString() !== "Invalid Date"` : ""}`;
  compiledNegation = `!(${this.compiledCondition})`;
  innerToJsonSchema(ctx) {
    switch (this.builtinName) {
      case "Array":
        return {
          type: "array"
        };
      case "Date":
        return ctx.fallback.date?.({ code: "date", base: {} }) ?? ctx.fallback.proto({ code: "proto", base: {}, proto: this.proto });
      default:
        return ctx.fallback.proto({
          code: "proto",
          base: {},
          proto: this.proto
        });
    }
  }
  expression = this.dateAllowsInvalid ? "Date | InvalidDate" : this.proto.name;
  get nestableExpression() {
    return this.dateAllowsInvalid ? `(${this.expression})` : this.expression;
  }
  domain = "object";
  get defaultShortDescription() {
    return this.description;
  }
}
var Proto = {
  implementation: implementation16,
  Node: ProtoNode,
  writeBadInvalidDateMessage: (actual) => `dateAllowsInvalid may only be specified with constructor Date (was ${actual.name})`,
  writeInvalidSchemaMessage: (actual) => `instanceOf operand must be a function (was ${domainOf(actual)})`
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/union.js
var implementation17 = implementNode({
  kind: "union",
  hasAssociatedError: true,
  collapsibleKey: "branches",
  keys: {
    ordered: {},
    branches: {
      child: true,
      parse: (schema, ctx) => {
        const branches = [];
        for (const branchSchema of schema) {
          const branchNodes = hasArkKind(branchSchema, "root") ? branchSchema.branches : ctx.$.parseSchema(branchSchema).branches;
          for (const node of branchNodes) {
            if (node.hasKind("morph")) {
              const matchingMorphIndex = branches.findIndex((matching) => matching.hasKind("morph") && matching.hasEqualMorphs(node));
              if (matchingMorphIndex === -1)
                branches.push(node);
              else {
                const matchingMorph = branches[matchingMorphIndex];
                const mergedIn = matchingMorph.inner.in && node.inner.in ? matchingMorph.inner.in.rawOr(node.inner.in) : matchingMorph.rawIn.rawOr(node.rawIn);
                branches[matchingMorphIndex] = ctx.$.node("morph", {
                  ...matchingMorph.inner,
                  in: mergedIn
                });
              }
            } else
              branches.push(node);
          }
        }
        if (!ctx.def.ordered)
          branches.sort((l, r) => l.hash < r.hash ? -1 : 1);
        return branches;
      }
    }
  },
  normalize: (schema) => isArray(schema) ? { branches: schema } : schema,
  reduce: (inner, $) => {
    const reducedBranches = reduceBranches(inner);
    if (reducedBranches.length === 1)
      return reducedBranches[0];
    if (reducedBranches.length === inner.branches.length)
      return;
    return $.node("union", {
      ...inner,
      branches: reducedBranches
    }, { prereduced: true });
  },
  defaults: {
    description: (node) => node.distribute((branch) => branch.description, describeBranches),
    expected: (ctx) => {
      const byPath = groupBy(ctx.errors, "propString");
      const pathDescriptions = Object.entries(byPath).map(([path, errors]) => {
        const branchesAtPath = [];
        for (const errorAtPath of errors)
          appendUnique(branchesAtPath, errorAtPath.expected);
        const expected = describeBranches(branchesAtPath);
        const actual = errors.every((e) => e.actual === errors[0].actual) ? errors[0].actual : printable(errors[0].data);
        return `${path && `${path} `}must be ${expected}${actual && ` (was ${actual})`}`;
      });
      return describeBranches(pathDescriptions);
    },
    problem: (ctx) => ctx.expected,
    message: (ctx) => {
      if (ctx.problem[0] === "[") {
        return `value at ${ctx.problem}`;
      }
      return ctx.problem;
    }
  },
  intersections: {
    union: (l, r, ctx) => {
      if (l.isNever !== r.isNever) {
        return Disjoint.init("presence", l, r);
      }
      let resultBranches;
      if (l.ordered) {
        if (r.ordered) {
          throwParseError(writeOrderedIntersectionMessage(l.expression, r.expression));
        }
        resultBranches = intersectBranches(r.branches, l.branches, ctx);
        if (resultBranches instanceof Disjoint)
          resultBranches.invert();
      } else
        resultBranches = intersectBranches(l.branches, r.branches, ctx);
      if (resultBranches instanceof Disjoint)
        return resultBranches;
      return ctx.$.parseSchema(l.ordered || r.ordered ? {
        branches: resultBranches,
        ordered: true
      } : { branches: resultBranches });
    },
    ...defineRightwardIntersections("union", (l, r, ctx) => {
      const branches = intersectBranches(l.branches, [r], ctx);
      if (branches instanceof Disjoint)
        return branches;
      if (branches.length === 1)
        return branches[0];
      return ctx.$.parseSchema(l.ordered ? { branches, ordered: true } : { branches });
    })
  }
});

class UnionNode extends BaseRoot {
  isBoolean = this.branches.length === 2 && this.branches[0].hasUnit(false) && this.branches[1].hasUnit(true);
  get branchGroups() {
    const branchGroups = [];
    let firstBooleanIndex = -1;
    for (const branch of this.branches) {
      if (branch.hasKind("unit") && branch.domain === "boolean") {
        if (firstBooleanIndex === -1) {
          firstBooleanIndex = branchGroups.length;
          branchGroups.push(branch);
        } else
          branchGroups[firstBooleanIndex] = $ark.intrinsic.boolean;
        continue;
      }
      branchGroups.push(branch);
    }
    return branchGroups;
  }
  unitBranches = this.branches.filter((n) => n.rawIn.hasKind("unit"));
  discriminant = this.discriminate();
  discriminantJson = this.discriminant ? discriminantToJson(this.discriminant) : null;
  expression = this.distribute((n) => n.nestableExpression, expressBranches);
  createBranchedOptimisticRootApply() {
    return (data, onFail) => {
      const optimisticResult = this.traverseOptimistic(data);
      if (optimisticResult !== unset)
        return optimisticResult;
      const ctx = new Traversal(data, this.$.resolvedConfig);
      this.traverseApply(data, ctx);
      return ctx.finalize(onFail);
    };
  }
  get shallowMorphs() {
    return this.branches.reduce((morphs, branch) => appendUnique(morphs, branch.shallowMorphs), []);
  }
  get defaultShortDescription() {
    return this.distribute((branch) => branch.defaultShortDescription, describeBranches);
  }
  innerToJsonSchema(ctx) {
    if (this.branchGroups.length === 1 && this.branchGroups[0].equals($ark.intrinsic.boolean))
      return { type: "boolean" };
    const jsonSchemaBranches = this.branchGroups.map((group) => group.toJsonSchemaRecurse(ctx));
    if (jsonSchemaBranches.every((branch) => Object.keys(branch).length === 1 && hasKey(branch, "const"))) {
      return {
        enum: jsonSchemaBranches.map((branch) => branch.const)
      };
    }
    return {
      anyOf: jsonSchemaBranches
    };
  }
  traverseAllows = (data, ctx) => this.branches.some((b) => b.traverseAllows(data, ctx));
  traverseApply = (data, ctx) => {
    const errors = [];
    for (let i = 0;i < this.branches.length; i++) {
      ctx.pushBranch();
      this.branches[i].traverseApply(data, ctx);
      if (!ctx.hasError()) {
        if (this.branches[i].includesTransform)
          return ctx.queuedMorphs.push(...ctx.popBranch().queuedMorphs);
        return ctx.popBranch();
      }
      errors.push(ctx.popBranch().error);
    }
    ctx.errorFromNodeContext({ code: "union", errors, meta: this.meta });
  };
  traverseOptimistic = (data) => {
    for (let i = 0;i < this.branches.length; i++) {
      const branch = this.branches[i];
      if (branch.traverseAllows(data)) {
        if (branch.contextFreeMorph)
          return branch.contextFreeMorph(data);
        return data;
      }
    }
    return unset;
  };
  compile(js) {
    if (!this.discriminant || this.unitBranches.length === this.branches.length && this.branches.length === 2)
      return this.compileIndiscriminable(js);
    let condition = this.discriminant.optionallyChainedPropString;
    if (this.discriminant.kind === "domain")
      condition = `typeof ${condition} === "object" ? ${condition} === null ? "null" : "object" : typeof ${condition} === "function" ? "object" : typeof ${condition}`;
    const cases = this.discriminant.cases;
    const caseKeys = Object.keys(cases);
    const { optimistic } = js;
    js.optimistic = false;
    js.block(`switch(${condition})`, () => {
      for (const k in cases) {
        const v = cases[k];
        const caseCondition = k === "default" ? k : `case ${k}`;
        let caseResult;
        if (v === true)
          caseResult = optimistic ? "data" : "true";
        else if (optimistic) {
          if (v.rootApplyStrategy === "branchedOptimistic")
            caseResult = js.invoke(v, { kind: "Optimistic" });
          else if (v.contextFreeMorph)
            caseResult = `${js.invoke(v)} ? ${registeredReference(v.contextFreeMorph)}(data) : "${unset}"`;
          else
            caseResult = `${js.invoke(v)} ? data : "${unset}"`;
        } else
          caseResult = js.invoke(v);
        js.line(`${caseCondition}: return ${caseResult}`);
      }
      return js;
    });
    if (js.traversalKind === "Allows") {
      js.return(optimistic ? `"${unset}"` : false);
      return;
    }
    const expected = describeBranches(this.discriminant.kind === "domain" ? caseKeys.map((k) => {
      const jsTypeOf = k.slice(1, -1);
      return jsTypeOf === "function" ? domainDescriptions.object : domainDescriptions[jsTypeOf];
    }) : caseKeys);
    const serializedPathSegments = this.discriminant.path.map((k) => typeof k === "symbol" ? registeredReference(k) : JSON.stringify(k));
    const serializedExpected = JSON.stringify(expected);
    const serializedActual = this.discriminant.kind === "domain" ? `${serializedTypeOfDescriptions}[${condition}]` : `${serializedPrintable}(${condition})`;
    js.line(`ctx.errorFromNodeContext({
	code: "predicate",
	expected: ${serializedExpected},
	actual: ${serializedActual},
	relativePath: [${serializedPathSegments}],
	meta: ${this.compiledMeta}
})`);
  }
  compileIndiscriminable(js) {
    if (js.traversalKind === "Apply") {
      js.const("errors", "[]");
      for (const branch of this.branches) {
        js.line("ctx.pushBranch()").line(js.invoke(branch)).if("!ctx.hasError()", () => js.return(branch.includesTransform ? "ctx.queuedMorphs.push(...ctx.popBranch().queuedMorphs)" : "ctx.popBranch()")).line("errors.push(ctx.popBranch().error)");
      }
      js.line(`ctx.errorFromNodeContext({ code: "union", errors, meta: ${this.compiledMeta} })`);
    } else {
      const { optimistic } = js;
      js.optimistic = false;
      for (const branch of this.branches) {
        js.if(`${js.invoke(branch)}`, () => js.return(optimistic ? branch.contextFreeMorph ? `${registeredReference(branch.contextFreeMorph)}(data)` : "data" : true));
      }
      js.return(optimistic ? `"${unset}"` : false);
    }
  }
  get nestableExpression() {
    return this.isBoolean ? "boolean" : `(${this.expression})`;
  }
  discriminate() {
    if (this.branches.length < 2)
      return null;
    if (this.unitBranches.length === this.branches.length) {
      const cases = flatMorph(this.unitBranches, (i, n) => [
        `${n.rawIn.serializedValue}`,
        n.hasKind("morph") ? n : true
      ]);
      return {
        kind: "unit",
        path: [],
        optionallyChainedPropString: "data",
        cases
      };
    }
    const candidates = [];
    for (let lIndex = 0;lIndex < this.branches.length - 1; lIndex++) {
      const l = this.branches[lIndex];
      for (let rIndex = lIndex + 1;rIndex < this.branches.length; rIndex++) {
        const r = this.branches[rIndex];
        const result = intersectNodesRoot(l.rawIn, r.rawIn, l.$);
        if (!(result instanceof Disjoint))
          continue;
        for (const entry of result) {
          if (!entry.kind || entry.optional)
            continue;
          let lSerialized;
          let rSerialized;
          if (entry.kind === "domain") {
            const lValue = entry.l;
            const rValue = entry.r;
            lSerialized = `"${typeof lValue === "string" ? lValue : lValue.domain}"`;
            rSerialized = `"${typeof rValue === "string" ? rValue : rValue.domain}"`;
          } else if (entry.kind === "unit") {
            lSerialized = entry.l.serializedValue;
            rSerialized = entry.r.serializedValue;
          } else
            continue;
          const matching = candidates.find((d) => arrayEquals(d.path, entry.path) && d.kind === entry.kind);
          if (!matching) {
            candidates.push({
              kind: entry.kind,
              cases: {
                [lSerialized]: {
                  branchIndices: [lIndex],
                  condition: entry.l
                },
                [rSerialized]: {
                  branchIndices: [rIndex],
                  condition: entry.r
                }
              },
              path: entry.path
            });
          } else {
            if (matching.cases[lSerialized]) {
              matching.cases[lSerialized].branchIndices = appendUnique(matching.cases[lSerialized].branchIndices, lIndex);
            } else {
              matching.cases[lSerialized] ??= {
                branchIndices: [lIndex],
                condition: entry.l
              };
            }
            if (matching.cases[rSerialized]) {
              matching.cases[rSerialized].branchIndices = appendUnique(matching.cases[rSerialized].branchIndices, rIndex);
            } else {
              matching.cases[rSerialized] ??= {
                branchIndices: [rIndex],
                condition: entry.r
              };
            }
          }
        }
      }
    }
    const viableCandidates = this.ordered ? viableOrderedCandidates(candidates, this.branches) : candidates;
    if (!viableCandidates.length)
      return null;
    const ctx = createCaseResolutionContext(viableCandidates, this);
    const cases = {};
    for (const k in ctx.best.cases) {
      const resolution = resolveCase(ctx, k);
      if (resolution === null) {
        cases[k] = true;
        continue;
      }
      if (resolution.length === this.branches.length)
        return null;
      if (this.ordered) {
        resolution.sort((l, r) => l.originalIndex - r.originalIndex);
      }
      const branches = resolution.map((entry) => entry.branch);
      const caseNode = branches.length === 1 ? branches[0] : this.$.node("union", this.ordered ? { branches, ordered: true } : branches);
      Object.assign(this.referencesById, caseNode.referencesById);
      cases[k] = caseNode;
    }
    if (ctx.defaultEntries.length) {
      const branches = ctx.defaultEntries.map((entry) => entry.branch);
      cases.default = this.$.node("union", this.ordered ? { branches, ordered: true } : branches, {
        prereduced: true
      });
      Object.assign(this.referencesById, cases.default.referencesById);
    }
    return Object.assign(ctx.location, {
      cases
    });
  }
}
var createCaseResolutionContext = (viableCandidates, node) => {
  const ordered = viableCandidates.sort((l, r) => l.path.length === r.path.length ? Object.keys(r.cases).length - Object.keys(l.cases).length : l.path.length - r.path.length);
  const best = ordered[0];
  const location = {
    kind: best.kind,
    path: best.path,
    optionallyChainedPropString: optionallyChainPropString(best.path)
  };
  const defaultEntries = node.branches.map((branch, originalIndex) => ({
    originalIndex,
    branch
  }));
  return {
    best,
    location,
    defaultEntries,
    node
  };
};
var resolveCase = (ctx, key) => {
  const caseCtx = ctx.best.cases[key];
  const discriminantNode = discriminantCaseToNode(caseCtx.condition, ctx.location.path, ctx.node.$);
  let resolvedEntries = [];
  const nextDefaults = [];
  for (let i = 0;i < ctx.defaultEntries.length; i++) {
    const entry = ctx.defaultEntries[i];
    if (caseCtx.branchIndices.includes(entry.originalIndex)) {
      const pruned = pruneDiscriminant(ctx.node.branches[entry.originalIndex], ctx.location);
      if (pruned === null) {
        resolvedEntries = null;
      } else {
        resolvedEntries?.push({
          originalIndex: entry.originalIndex,
          branch: pruned
        });
      }
    } else if (entry.branch.hasKind("alias") && discriminantNode.hasKind("domain") && discriminantNode.domain === "object")
      resolvedEntries?.push(entry);
    else {
      if (entry.branch.rawIn.overlaps(discriminantNode)) {
        const overlapping = pruneDiscriminant(entry.branch, ctx.location);
        resolvedEntries?.push({
          originalIndex: entry.originalIndex,
          branch: overlapping
        });
      }
      nextDefaults.push(entry);
    }
  }
  ctx.defaultEntries = nextDefaults;
  return resolvedEntries;
};
var viableOrderedCandidates = (candidates, originalBranches) => {
  const viableCandidates = candidates.filter((candidate) => {
    const caseGroups = Object.values(candidate.cases).map((caseCtx) => caseCtx.branchIndices);
    for (let i = 0;i < caseGroups.length - 1; i++) {
      const currentGroup = caseGroups[i];
      for (let j = i + 1;j < caseGroups.length; j++) {
        const nextGroup = caseGroups[j];
        for (const currentIndex of currentGroup) {
          for (const nextIndex of nextGroup) {
            if (currentIndex > nextIndex) {
              if (originalBranches[currentIndex].overlaps(originalBranches[nextIndex])) {
                return false;
              }
            }
          }
        }
      }
    }
    return true;
  });
  return viableCandidates;
};
var discriminantCaseToNode = (caseDiscriminant, path, $) => {
  let node = caseDiscriminant === "undefined" ? $.node("unit", { unit: undefined }) : caseDiscriminant === "null" ? $.node("unit", { unit: null }) : caseDiscriminant === "boolean" ? $.units([true, false]) : caseDiscriminant.hasKind("domain") && caseDiscriminant.domain === "number" ? $.node("domain", { domain: "number", numberAllowsNaN: true }) : caseDiscriminant;
  for (let i = path.length - 1;i >= 0; i--) {
    const key = path[i];
    node = $.node("intersection", typeof key === "number" ? {
      proto: "Array",
      sequence: [...range(key).map((_) => ({})), node]
    } : {
      domain: "object",
      required: [{ key, value: node }]
    });
  }
  return node;
};
var optionallyChainPropString = (path) => path.reduce((acc, k) => acc + compileLiteralPropAccess(k, true), "data");
var serializedTypeOfDescriptions = registeredReference(jsTypeOfDescriptions);
var serializedPrintable = registeredReference(printable);
var Union = {
  implementation: implementation17,
  Node: UnionNode
};
var discriminantToJson = (discriminant) => ({
  kind: discriminant.kind,
  path: discriminant.path.map((k) => typeof k === "string" ? k : compileSerializedValue(k)),
  cases: flatMorph(discriminant.cases, (k, node) => [
    k,
    node === true ? node : node.hasKind("union") && node.discriminantJson ? node.discriminantJson : node.json
  ])
});
var describeExpressionOptions = {
  delimiter: " | ",
  finalDelimiter: " | "
};
var expressBranches = (expressions) => describeBranches(expressions, describeExpressionOptions);
var describeBranches = (descriptions, opts) => {
  const delimiter = opts?.delimiter ?? ", ";
  const finalDelimiter = opts?.finalDelimiter ?? " or ";
  if (descriptions.length === 0)
    return "never";
  if (descriptions.length === 1)
    return descriptions[0];
  if (descriptions.length === 2 && descriptions[0] === "false" && descriptions[1] === "true" || descriptions[0] === "true" && descriptions[1] === "false")
    return "boolean";
  const seen = {};
  const unique = descriptions.filter((s) => seen[s] ? false : seen[s] = true);
  const last = unique.pop();
  return `${unique.join(delimiter)}${unique.length ? finalDelimiter : ""}${last}`;
};
var intersectBranches = (l, r, ctx) => {
  const batchesByR = r.map(() => []);
  for (let lIndex = 0;lIndex < l.length; lIndex++) {
    let candidatesByR = {};
    for (let rIndex = 0;rIndex < r.length; rIndex++) {
      if (batchesByR[rIndex] === null) {
        continue;
      }
      if (l[lIndex].equals(r[rIndex])) {
        batchesByR[rIndex] = null;
        candidatesByR = {};
        break;
      }
      const branchIntersection = intersectOrPipeNodes(l[lIndex], r[rIndex], ctx);
      if (branchIntersection instanceof Disjoint) {
        continue;
      }
      if (branchIntersection.equals(l[lIndex])) {
        batchesByR[rIndex].push(l[lIndex]);
        candidatesByR = {};
        break;
      }
      if (branchIntersection.equals(r[rIndex])) {
        batchesByR[rIndex] = null;
      } else {
        candidatesByR[rIndex] = branchIntersection;
      }
    }
    for (const rIndex in candidatesByR) {
      batchesByR[rIndex][lIndex] = candidatesByR[rIndex];
    }
  }
  const resultBranches = batchesByR.flatMap((batch, i) => batch?.flatMap((branch) => branch.branches) ?? r[i]);
  return resultBranches.length === 0 ? Disjoint.init("union", l, r) : resultBranches;
};
var reduceBranches = ({ branches, ordered }) => {
  if (branches.length < 2)
    return branches;
  const uniquenessByIndex = branches.map(() => true);
  for (let i = 0;i < branches.length; i++) {
    for (let j = i + 1;j < branches.length && uniquenessByIndex[i] && uniquenessByIndex[j]; j++) {
      if (branches[i].equals(branches[j])) {
        uniquenessByIndex[j] = false;
        continue;
      }
      const intersection = intersectNodesRoot(branches[i].rawIn, branches[j].rawIn, branches[0].$);
      if (intersection instanceof Disjoint)
        continue;
      if (!ordered)
        assertDeterminateOverlap(branches[i], branches[j]);
      if (intersection.equals(branches[i].rawIn)) {
        uniquenessByIndex[i] = !!ordered;
      } else if (intersection.equals(branches[j].rawIn))
        uniquenessByIndex[j] = false;
    }
  }
  return branches.filter((_, i) => uniquenessByIndex[i]);
};
var assertDeterminateOverlap = (l, r) => {
  if (!l.includesTransform && !r.includesTransform)
    return;
  if (!arrayEquals(l.shallowMorphs, r.shallowMorphs)) {
    throwParseError(writeIndiscriminableMorphMessage(l.expression, r.expression));
  }
  if (!arrayEquals(l.flatMorphs, r.flatMorphs, {
    isEqual: (l, r) => l.propString === r.propString && (l.node.hasKind("morph") && r.node.hasKind("morph") ? l.node.hasEqualMorphs(r.node) : l.node.hasKind("intersection") && r.node.hasKind("intersection") ? l.node.structure?.structuralMorphRef === r.node.structure?.structuralMorphRef : false)
  })) {
    throwParseError(writeIndiscriminableMorphMessage(l.expression, r.expression));
  }
};
var pruneDiscriminant = (discriminantBranch, discriminantCtx) => discriminantBranch.transform((nodeKind, inner) => {
  if (nodeKind === "domain" || nodeKind === "unit")
    return null;
  return inner;
}, {
  shouldTransform: (node, ctx) => {
    const propString = optionallyChainPropString(ctx.path);
    if (!discriminantCtx.optionallyChainedPropString.startsWith(propString))
      return false;
    if (node.hasKind("domain") && node.domain === "object")
      return true;
    if ((node.hasKind("domain") || discriminantCtx.kind === "unit") && propString === discriminantCtx.optionallyChainedPropString) {
      return discriminantCtx.kind === "unit" || !(node.hasKind("domain") && node.requiresNaNCheck);
    }
    return node.children.length !== 0 && node.kind !== "index";
  }
});
var writeIndiscriminableMorphMessage = (lDescription, rDescription) => `An unordered union of a type including a morph and a type with overlapping input is indeterminate:
Left: ${lDescription}
Right: ${rDescription}`;
var writeOrderedIntersectionMessage = (lDescription, rDescription) => `The intersection of two ordered unions is indeterminate:
Left: ${lDescription}
Right: ${rDescription}`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/roots/unit.js
var implementation18 = implementNode({
  kind: "unit",
  hasAssociatedError: true,
  keys: {
    unit: {
      preserveUndefined: true,
      serialize: (schema) => schema instanceof Date ? schema.toISOString() : defaultValueSerializer(schema)
    }
  },
  normalize: (schema) => schema,
  defaults: {
    description: (node) => printable(node.unit),
    problem: ({ expected, actual }) => `${expected === actual ? `must be reference equal to ${expected} (serialized to the same value)` : `must be ${expected} (was ${actual})`}`
  },
  intersections: {
    unit: (l, r) => Disjoint.init("unit", l, r),
    ...defineRightwardIntersections("unit", (l, r) => {
      if (r.allows(l.unit))
        return l;
      const rBasis = r.hasKind("intersection") ? r.basis : r;
      if (rBasis) {
        const rDomain = rBasis.hasKind("domain") ? rBasis : $ark.intrinsic.object;
        if (l.domain !== rDomain.domain) {
          const lDomainDisjointValue = l.domain === "undefined" || l.domain === "null" || l.domain === "boolean" ? l.domain : $ark.intrinsic[l.domain];
          return Disjoint.init("domain", lDomainDisjointValue, rDomain);
        }
      }
      return Disjoint.init("assignability", l, r.hasKind("intersection") ? r.children.find((rConstraint) => !rConstraint.allows(l.unit)) : r);
    })
  }
});

class UnitNode extends InternalBasis {
  compiledValue = this.json.unit;
  serializedValue = typeof this.unit === "string" || this.unit instanceof Date ? JSON.stringify(this.compiledValue) : `${this.compiledValue}`;
  compiledCondition = compileEqualityCheck(this.unit, this.serializedValue);
  compiledNegation = compileEqualityCheck(this.unit, this.serializedValue, "negated");
  expression = printable(this.unit);
  domain = domainOf(this.unit);
  get defaultShortDescription() {
    return this.domain === "object" ? domainDescriptions.object : this.description;
  }
  innerToJsonSchema(ctx) {
    return this.unit === null ? { type: "null" } : $ark.intrinsic.jsonPrimitive.allows(this.unit) ? { const: this.unit } : ctx.fallback.unit({ code: "unit", base: {}, unit: this.unit });
  }
  traverseAllows = this.unit instanceof Date ? (data) => data instanceof Date && data.toISOString() === this.compiledValue : Number.isNaN(this.unit) ? (data) => Number.isNaN(data) : (data) => data === this.unit;
}
var Unit = {
  implementation: implementation18,
  Node: UnitNode
};
var compileEqualityCheck = (unit, serializedValue, negated) => {
  if (unit instanceof Date) {
    const condition = `data instanceof Date && data.toISOString() === ${serializedValue}`;
    return negated ? `!(${condition})` : condition;
  }
  if (Number.isNaN(unit))
    return `${negated ? "!" : ""}Number.isNaN(data)`;
  return `data ${negated ? "!" : "="}== ${serializedValue}`;
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/structure/index.js
var implementation19 = implementNode({
  kind: "index",
  hasAssociatedError: false,
  intersectionIsOpen: true,
  keys: {
    signature: {
      child: true,
      parse: (schema, ctx) => {
        const key = ctx.$.parseSchema(schema);
        if (!key.extends($ark.intrinsic.key)) {
          return throwParseError(writeInvalidPropertyKeyMessage(key.expression));
        }
        const enumerableBranches = key.branches.filter((b) => b.hasKind("unit"));
        if (enumerableBranches.length) {
          return throwParseError(writeEnumerableIndexBranches(enumerableBranches.map((b) => printable(b.unit))));
        }
        return key;
      }
    },
    value: {
      child: true,
      parse: (schema, ctx) => ctx.$.parseSchema(schema)
    }
  },
  normalize: (schema) => schema,
  defaults: {
    description: (node) => `[${node.signature.expression}]: ${node.value.description}`
  },
  intersections: {
    index: (l, r, ctx) => {
      if (l.signature.equals(r.signature)) {
        const valueIntersection = intersectOrPipeNodes(l.value, r.value, ctx);
        const value = valueIntersection instanceof Disjoint ? $ark.intrinsic.never.internal : valueIntersection;
        return ctx.$.node("index", { signature: l.signature, value });
      }
      if (l.signature.extends(r.signature) && l.value.subsumes(r.value))
        return r;
      if (r.signature.extends(l.signature) && r.value.subsumes(l.value))
        return l;
      return null;
    }
  }
});

class IndexNode extends BaseConstraint {
  impliedBasis = $ark.intrinsic.object.internal;
  expression = `[${this.signature.expression}]: ${this.value.expression}`;
  flatRefs = append(this.value.flatRefs.map((ref) => flatRef([this.signature, ...ref.path], ref.node)), flatRef([this.signature], this.value));
  traverseAllows = (data, ctx) => stringAndSymbolicEntriesOf(data).every((entry) => {
    if (this.signature.traverseAllows(entry[0], ctx)) {
      return traverseKey(entry[0], () => this.value.traverseAllows(entry[1], ctx), ctx);
    }
    return true;
  });
  traverseApply = (data, ctx) => {
    for (const entry of stringAndSymbolicEntriesOf(data)) {
      if (this.signature.traverseAllows(entry[0], ctx)) {
        traverseKey(entry[0], () => this.value.traverseApply(entry[1], ctx), ctx);
      }
    }
  };
  _transform(mapper, ctx) {
    ctx.path.push(this.signature);
    const result = super._transform(mapper, ctx);
    ctx.path.pop();
    return result;
  }
  compile() {}
}
var Index = {
  implementation: implementation19,
  Node: IndexNode
};
var writeEnumerableIndexBranches = (keys) => `Index keys ${keys.join(", ")} should be specified as named props.`;
var writeInvalidPropertyKeyMessage = (indexSchema) => `Indexed key definition '${indexSchema}' must be a string or symbol`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/structure/required.js
var implementation20 = implementNode({
  kind: "required",
  hasAssociatedError: true,
  intersectionIsOpen: true,
  keys: {
    key: {},
    value: {
      child: true,
      parse: (schema, ctx) => ctx.$.parseSchema(schema)
    }
  },
  normalize: (schema) => schema,
  defaults: {
    description: (node) => `${node.compiledKey}: ${node.value.description}`,
    expected: (ctx) => ctx.missingValueDescription,
    actual: () => "missing"
  },
  intersections: {
    required: intersectProps,
    optional: intersectProps
  }
});

class RequiredNode extends BaseProp {
  expression = `${this.compiledKey}: ${this.value.expression}`;
  errorContext = Object.freeze({
    code: "required",
    missingValueDescription: this.value.defaultShortDescription,
    relativePath: [this.key],
    meta: this.meta
  });
  compiledErrorContext = compileObjectLiteral(this.errorContext);
}
var Required = {
  implementation: implementation20,
  Node: RequiredNode
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/structure/sequence.js
var implementation21 = implementNode({
  kind: "sequence",
  hasAssociatedError: false,
  collapsibleKey: "variadic",
  keys: {
    prefix: {
      child: true,
      parse: (schema, ctx) => {
        if (schema.length === 0)
          return;
        return schema.map((element) => ctx.$.parseSchema(element));
      },
      reduceIo: (ioKind, inner, prefix) => {
        inner.prefix = [
          ...prefix.map((node) => ioKind === "in" ? node.rawIn : node.rawOut),
          ...inner.prefix ?? []
        ];
      }
    },
    optionals: {
      child: true,
      parse: (schema, ctx) => {
        if (schema.length === 0)
          return;
        return schema.map((element) => ctx.$.parseSchema(element));
      },
      reduceIo: (ioKind, inner, optionals) => {
        inner.optionals = append(inner.optionals, optionals.map((node) => ioKind === "in" ? node.rawIn : node.rawOut));
      }
    },
    defaultables: {
      child: (defaultables) => defaultables.map((element) => element[0]),
      parse: (defaultables, ctx) => {
        if (defaultables.length === 0)
          return;
        return defaultables.map((element) => {
          const node = ctx.$.parseSchema(element[0]);
          assertDefaultValueAssignability(node, element[1], null);
          return [node, element[1]];
        });
      },
      serialize: (defaults) => defaults.map((element) => [
        element[0].collapsibleJson,
        defaultValueSerializer(element[1])
      ]),
      reduceIo: (ioKind, inner, defaultables) => {
        if (ioKind === "in") {
          inner.optionals = defaultables.map((d) => d[0].rawIn);
          return;
        }
        inner.prefix = defaultables.map((d) => d[0].rawOut);
        return;
      }
    },
    variadic: {
      child: true,
      parse: (schema, ctx) => ctx.$.parseSchema(schema, ctx)
    },
    minVariadicLength: {
      parse: (min) => min === 0 ? undefined : min
    },
    postfix: {
      child: true,
      parse: (schema, ctx) => {
        if (schema.length === 0)
          return;
        return schema.map((element) => ctx.$.parseSchema(element));
      }
    }
  },
  normalize: (schema) => {
    if (typeof schema === "string")
      return { variadic: schema };
    if ("variadic" in schema || "prefix" in schema || "defaultables" in schema || "optionals" in schema || "postfix" in schema || "minVariadicLength" in schema) {
      if (schema.postfix?.length) {
        if (!schema.variadic)
          return throwParseError(postfixWithoutVariadicMessage);
        if (schema.optionals?.length || schema.defaultables?.length)
          return throwParseError(postfixAfterOptionalOrDefaultableMessage);
      }
      if (schema.minVariadicLength && !schema.variadic) {
        return throwParseError("minVariadicLength may not be specified without a variadic element");
      }
      return schema;
    }
    return { variadic: schema };
  },
  reduce: (raw, $) => {
    let minVariadicLength = raw.minVariadicLength ?? 0;
    const prefix = raw.prefix?.slice() ?? [];
    const defaultables = raw.defaultables?.slice() ?? [];
    const optionals = raw.optionals?.slice() ?? [];
    const postfix = raw.postfix?.slice() ?? [];
    if (raw.variadic) {
      while (optionals[optionals.length - 1]?.equals(raw.variadic))
        optionals.pop();
      if (optionals.length === 0 && defaultables.length === 0) {
        while (prefix[prefix.length - 1]?.equals(raw.variadic)) {
          prefix.pop();
          minVariadicLength++;
        }
      }
      while (postfix[0]?.equals(raw.variadic)) {
        postfix.shift();
        minVariadicLength++;
      }
    } else if (optionals.length === 0 && defaultables.length === 0) {
      prefix.push(...postfix.splice(0));
    }
    if (minVariadicLength !== raw.minVariadicLength || raw.prefix && raw.prefix.length !== prefix.length) {
      return $.node("sequence", {
        ...raw,
        prefix,
        defaultables,
        optionals,
        postfix,
        minVariadicLength
      }, { prereduced: true });
    }
  },
  defaults: {
    description: (node) => {
      if (node.isVariadicOnly)
        return `${node.variadic.nestableExpression}[]`;
      const innerDescription = node.tuple.map((element) => element.kind === "defaultables" ? `${element.node.nestableExpression} = ${printable(element.default)}` : element.kind === "optionals" ? `${element.node.nestableExpression}?` : element.kind === "variadic" ? `...${element.node.nestableExpression}[]` : element.node.expression).join(", ");
      return `[${innerDescription}]`;
    }
  },
  intersections: {
    sequence: (l, r, ctx) => {
      const rootState = _intersectSequences({
        l: l.tuple,
        r: r.tuple,
        disjoint: new Disjoint,
        result: [],
        fixedVariants: [],
        ctx
      });
      const viableBranches = rootState.disjoint.length === 0 ? [rootState, ...rootState.fixedVariants] : rootState.fixedVariants;
      return viableBranches.length === 0 ? rootState.disjoint : viableBranches.length === 1 ? ctx.$.node("sequence", sequenceTupleToInner(viableBranches[0].result)) : ctx.$.node("union", viableBranches.map((state) => ({
        proto: Array,
        sequence: sequenceTupleToInner(state.result)
      })));
    }
  }
});

class SequenceNode extends BaseConstraint {
  impliedBasis = $ark.intrinsic.Array.internal;
  tuple = sequenceInnerToTuple(this.inner);
  prefixLength = this.prefix?.length ?? 0;
  defaultablesLength = this.defaultables?.length ?? 0;
  optionalsLength = this.optionals?.length ?? 0;
  postfixLength = this.postfix?.length ?? 0;
  defaultablesAndOptionals = [];
  prevariadic = this.tuple.filter((el) => {
    if (el.kind === "defaultables" || el.kind === "optionals") {
      this.defaultablesAndOptionals.push(el.node);
      return true;
    }
    return el.kind === "prefix";
  });
  variadicOrPostfix = conflatenate(this.variadic && [this.variadic], this.postfix);
  flatRefs = this.addFlatRefs();
  addFlatRefs() {
    appendUniqueFlatRefs(this.flatRefs, this.prevariadic.flatMap((element, i) => append(element.node.flatRefs.map((ref) => flatRef([`${i}`, ...ref.path], ref.node)), flatRef([`${i}`], element.node))));
    appendUniqueFlatRefs(this.flatRefs, this.variadicOrPostfix.flatMap((element) => append(element.flatRefs.map((ref) => flatRef([$ark.intrinsic.nonNegativeIntegerString.internal, ...ref.path], ref.node)), flatRef([$ark.intrinsic.nonNegativeIntegerString.internal], element))));
    return this.flatRefs;
  }
  isVariadicOnly = this.prevariadic.length + this.postfixLength === 0;
  minVariadicLength = this.inner.minVariadicLength ?? 0;
  minLength = this.prefixLength + this.minVariadicLength + this.postfixLength;
  minLengthNode = this.minLength === 0 ? null : this.$.node("minLength", this.minLength);
  maxLength = this.variadic ? null : this.tuple.length;
  maxLengthNode = this.maxLength === null ? null : this.$.node("maxLength", this.maxLength);
  impliedSiblings = this.minLengthNode ? this.maxLengthNode ? [this.minLengthNode, this.maxLengthNode] : [this.minLengthNode] : this.maxLengthNode ? [this.maxLengthNode] : [];
  defaultValueMorphs = getDefaultableMorphs(this);
  defaultValueMorphsReference = this.defaultValueMorphs.length ? registeredReference(this.defaultValueMorphs) : undefined;
  optionalize() {
    const { prefix, defaultables, ...inner } = this.inner;
    if (!prefix)
      return this;
    return this.$.node("sequence", {
      ...inner,
      optionals: conflatenate(prefix, this.defaultablesAndOptionals)
    });
  }
  require() {
    const { defaultables, optionals, ...inner } = this.inner;
    return this.$.node("sequence", {
      ...inner,
      prefix: conflatenate(this.prefix, this.defaultablesAndOptionals)
    });
  }
  elementAtIndex(data, index) {
    if (index < this.prevariadic.length)
      return this.tuple[index];
    const firstPostfixIndex = data.length - this.postfixLength;
    if (index >= firstPostfixIndex)
      return { kind: "postfix", node: this.postfix[index - firstPostfixIndex] };
    return {
      kind: "variadic",
      node: this.variadic ?? throwInternalError(`Unexpected attempt to access index ${index} on ${this}`)
    };
  }
  traverseAllows = (data, ctx) => {
    for (let i = 0;i < data.length; i++) {
      if (!this.elementAtIndex(data, i).node.traverseAllows(data[i], ctx))
        return false;
    }
    return true;
  };
  traverseApply = (data, ctx) => {
    const errorCount = ctx.currentErrorCount;
    let i = 0;
    for (;i < data.length; i++) {
      traverseKey(i, () => this.elementAtIndex(data, i).node.traverseApply(data[i], ctx), ctx);
      if (ctx.failFast && ctx.currentErrorCount > errorCount)
        return;
    }
  };
  get element() {
    return this.cacheGetter("element", this.$.node("union", this.children));
  }
  compile(js) {
    if (js.traversalKind === "Apply")
      js.initializeErrorCount();
    if (this.prefix) {
      for (const [i, node] of this.prefix.entries()) {
        js.traverseKey(`${i}`, `data[${i}]`, node);
        if (js.traversalKind === "Apply")
          js.returnIfFailFast();
      }
    }
    for (const [i, node] of this.defaultablesAndOptionals.entries()) {
      const dataIndex = `${i + this.prefixLength}`;
      js.if(`${dataIndex} >= data.length`, () => js.traversalKind === "Allows" ? js.return(true) : js.return());
      js.traverseKey(dataIndex, `data[${dataIndex}]`, node);
      if (js.traversalKind === "Apply")
        js.returnIfFailFast();
    }
    if (this.variadic) {
      if (this.postfix) {
        js.const("firstPostfixIndex", `data.length${this.postfix ? `- ${this.postfix.length}` : ""}`);
      }
      js.for(`i < ${this.postfix ? "firstPostfixIndex" : "data.length"}`, () => {
        js.traverseKey("i", "data[i]", this.variadic);
        return js.traversalKind === "Apply" ? js.returnIfFailFast() : js;
      }, this.prevariadic.length);
      if (this.postfix) {
        for (const [i, node] of this.postfix.entries()) {
          const keyExpression = `firstPostfixIndex + ${i}`;
          js.traverseKey(keyExpression, `data[${keyExpression}]`, node);
          if (js.traversalKind === "Apply")
            js.returnIfFailFast();
        }
      }
    }
    if (js.traversalKind === "Allows")
      js.return(true);
  }
  _transform(mapper, ctx) {
    ctx.path.push($ark.intrinsic.nonNegativeIntegerString.internal);
    const result = super._transform(mapper, ctx);
    ctx.path.pop();
    return result;
  }
  expression = this.description;
  reduceJsonSchema(schema, ctx) {
    const isDraft07 = ctx.target === "draft-07";
    if (this.prevariadic.length) {
      const prefixSchemas = this.prevariadic.map((el) => {
        const valueSchema = el.node.toJsonSchemaRecurse(ctx);
        if (el.kind === "defaultables") {
          const value = typeof el.default === "function" ? el.default() : el.default;
          const jsonDefault = $ark.intrinsic.jsonData.allows(value) ? value : ctx.fallback.defaultValue({
            code: "defaultValue",
            base: valueSchema,
            value
          });
          if (jsonDefault !== undefined)
            valueSchema.default = jsonDefault;
        }
        return valueSchema;
      });
      if (isDraft07)
        schema.items = prefixSchemas;
      else
        schema.prefixItems = prefixSchemas;
    }
    if (this.minLength)
      schema.minItems = this.minLength;
    if (this.variadic) {
      const variadicItemSchema = this.variadic.toJsonSchemaRecurse(ctx);
      if (isDraft07 && this.prevariadic.length)
        schema.additionalItems = variadicItemSchema;
      else
        schema.items = variadicItemSchema;
      if (this.maxLength)
        schema.maxItems = this.maxLength;
      if (this.postfix) {
        const elements = this.postfix.map((el) => el.toJsonSchemaRecurse(ctx));
        schema = ctx.fallback.arrayPostfix({
          code: "arrayPostfix",
          base: schema,
          elements
        });
      }
    } else {
      if (isDraft07)
        schema.additionalItems = false;
      else
        schema.items = false;
      delete schema.maxItems;
    }
    return schema;
  }
}
var defaultableMorphsCache = {};
var getDefaultableMorphs = (node) => {
  if (!node.defaultables)
    return [];
  const morphs = [];
  let cacheKey = "[";
  const lastDefaultableIndex = node.prefixLength + node.defaultablesLength - 1;
  for (let i = node.prefixLength;i <= lastDefaultableIndex; i++) {
    const [elementNode, defaultValue] = node.defaultables[i - node.prefixLength];
    morphs.push(computeDefaultValueMorph(i, elementNode, defaultValue));
    cacheKey += `${i}: ${elementNode.id} = ${defaultValueSerializer(defaultValue)}, `;
  }
  cacheKey += "]";
  return defaultableMorphsCache[cacheKey] ??= morphs;
};
var Sequence = {
  implementation: implementation21,
  Node: SequenceNode
};
var sequenceInnerToTuple = (inner) => {
  const tuple = [];
  if (inner.prefix)
    for (const node of inner.prefix)
      tuple.push({ kind: "prefix", node });
  if (inner.defaultables) {
    for (const [node, defaultValue] of inner.defaultables)
      tuple.push({ kind: "defaultables", node, default: defaultValue });
  }
  if (inner.optionals)
    for (const node of inner.optionals)
      tuple.push({ kind: "optionals", node });
  if (inner.variadic)
    tuple.push({ kind: "variadic", node: inner.variadic });
  if (inner.postfix)
    for (const node of inner.postfix)
      tuple.push({ kind: "postfix", node });
  return tuple;
};
var sequenceTupleToInner = (tuple) => tuple.reduce((result, element) => {
  if (element.kind === "variadic")
    result.variadic = element.node;
  else if (element.kind === "defaultables") {
    result.defaultables = append(result.defaultables, [
      [element.node, element.default]
    ]);
  } else
    result[element.kind] = append(result[element.kind], element.node);
  return result;
}, {});
var postfixAfterOptionalOrDefaultableMessage = "A postfix required element cannot follow an optional or defaultable element";
var postfixWithoutVariadicMessage = "A postfix element requires a variadic element";
var _intersectSequences = (s) => {
  const [lHead, ...lTail] = s.l;
  const [rHead, ...rTail] = s.r;
  if (!lHead || !rHead)
    return s;
  const lHasPostfix = lTail[lTail.length - 1]?.kind === "postfix";
  const rHasPostfix = rTail[rTail.length - 1]?.kind === "postfix";
  const kind = lHead.kind === "prefix" || rHead.kind === "prefix" ? "prefix" : lHead.kind === "postfix" || rHead.kind === "postfix" ? "postfix" : lHead.kind === "variadic" && rHead.kind === "variadic" ? "variadic" : lHasPostfix || rHasPostfix ? "prefix" : lHead.kind === "defaultables" || rHead.kind === "defaultables" ? "defaultables" : "optionals";
  if (lHead.kind === "prefix" && rHead.kind === "variadic" && rHasPostfix) {
    const postfixBranchResult = _intersectSequences({
      ...s,
      fixedVariants: [],
      r: rTail.map((element) => ({ ...element, kind: "prefix" }))
    });
    if (postfixBranchResult.disjoint.length === 0)
      s.fixedVariants.push(postfixBranchResult);
  } else if (rHead.kind === "prefix" && lHead.kind === "variadic" && lHasPostfix) {
    const postfixBranchResult = _intersectSequences({
      ...s,
      fixedVariants: [],
      l: lTail.map((element) => ({ ...element, kind: "prefix" }))
    });
    if (postfixBranchResult.disjoint.length === 0)
      s.fixedVariants.push(postfixBranchResult);
  }
  const result = intersectOrPipeNodes(lHead.node, rHead.node, s.ctx);
  if (result instanceof Disjoint) {
    if (kind === "prefix" || kind === "postfix") {
      s.disjoint.push(...result.withPrefixKey(kind === "prefix" ? s.result.length : `-${lTail.length + 1}`, elementIsRequired(lHead) && elementIsRequired(rHead) ? "required" : "optional"));
      s.result = [...s.result, { kind, node: $ark.intrinsic.never.internal }];
    } else if (kind === "optionals" || kind === "defaultables") {
      return s;
    } else {
      return _intersectSequences({
        ...s,
        fixedVariants: [],
        l: lTail.map((element) => ({ ...element, kind: "prefix" })),
        r: lTail.map((element) => ({ ...element, kind: "prefix" }))
      });
    }
  } else if (kind === "defaultables") {
    if (lHead.kind === "defaultables" && rHead.kind === "defaultables" && lHead.default !== rHead.default) {
      throwParseError(writeDefaultIntersectionMessage(lHead.default, rHead.default));
    }
    s.result = [
      ...s.result,
      {
        kind,
        node: result,
        default: lHead.kind === "defaultables" ? lHead.default : rHead.kind === "defaultables" ? rHead.default : throwInternalError(`Unexpected defaultable intersection from ${lHead.kind} and ${rHead.kind} elements.`)
      }
    ];
  } else
    s.result = [...s.result, { kind, node: result }];
  const lRemaining = s.l.length;
  const rRemaining = s.r.length;
  if (lHead.kind !== "variadic" || lRemaining >= rRemaining && (rHead.kind === "variadic" || rRemaining === 1))
    s.l = lTail;
  if (rHead.kind !== "variadic" || rRemaining >= lRemaining && (lHead.kind === "variadic" || lRemaining === 1))
    s.r = rTail;
  return _intersectSequences(s);
};
var elementIsRequired = (el) => el.kind === "prefix" || el.kind === "postfix";

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/structure/structure.js
var createStructuralWriter = (childStringProp) => (node) => {
  if (node.props.length || node.index) {
    const parts = node.index?.map((index) => index[childStringProp]) ?? [];
    for (const prop of node.props)
      parts.push(prop[childStringProp]);
    if (node.undeclared)
      parts.push(`+ (undeclared): ${node.undeclared}`);
    const objectLiteralDescription = `{ ${parts.join(", ")} }`;
    return node.sequence ? `${objectLiteralDescription} & ${node.sequence.description}` : objectLiteralDescription;
  }
  return node.sequence?.description ?? "{}";
};
var structuralDescription = createStructuralWriter("description");
var structuralExpression = createStructuralWriter("expression");
var intersectPropsAndIndex = (l, r, $) => {
  const kind = l.required ? "required" : "optional";
  if (!r.signature.allows(l.key))
    return null;
  const value = intersectNodesRoot(l.value, r.value, $);
  if (value instanceof Disjoint) {
    return kind === "optional" ? $.node("optional", {
      key: l.key,
      value: $ark.intrinsic.never.internal
    }) : value.withPrefixKey(l.key, l.kind);
  }
  return null;
};
var implementation22 = implementNode({
  kind: "structure",
  hasAssociatedError: false,
  normalize: (schema) => schema,
  applyConfig: (schema, config) => {
    if (!schema.undeclared && config.onUndeclaredKey !== "ignore") {
      return {
        ...schema,
        undeclared: config.onUndeclaredKey
      };
    }
    return schema;
  },
  keys: {
    required: {
      child: true,
      parse: constraintKeyParser("required"),
      reduceIo: (ioKind, inner, nodes) => {
        inner.required = append(inner.required, nodes.map((node) => ioKind === "in" ? node.rawIn : node.rawOut));
        return;
      }
    },
    optional: {
      child: true,
      parse: constraintKeyParser("optional"),
      reduceIo: (ioKind, inner, nodes) => {
        if (ioKind === "in") {
          inner.optional = nodes.map((node) => node.rawIn);
          return;
        }
        for (const node of nodes) {
          inner[node.outProp.kind] = append(inner[node.outProp.kind], node.outProp.rawOut);
        }
      }
    },
    index: {
      child: true,
      parse: constraintKeyParser("index")
    },
    sequence: {
      child: true,
      parse: constraintKeyParser("sequence")
    },
    undeclared: {
      parse: (behavior) => behavior === "ignore" ? undefined : behavior,
      reduceIo: (ioKind, inner, value) => {
        if (value === "reject") {
          inner.undeclared = "reject";
          return;
        }
        if (ioKind === "in")
          delete inner.undeclared;
        else
          inner.undeclared = "reject";
      }
    }
  },
  defaults: {
    description: structuralDescription
  },
  intersections: {
    structure: (l, r, ctx) => {
      const lInner = { ...l.inner };
      const rInner = { ...r.inner };
      const disjointResult = new Disjoint;
      const derived = [];
      if (l.undeclared) {
        const lKey = l.keyof();
        for (const k of r.requiredKeys) {
          if (!lKey.allows(k)) {
            disjointResult.add("presence", $ark.intrinsic.never.internal, r.propsByKey[k].value, {
              path: [k]
            });
          }
        }
        if (rInner.optional)
          rInner.optional = rInner.optional.filter((n) => lKey.allows(n.key));
        if (rInner.index) {
          rInner.index = rInner.index.flatMap((n) => {
            if (n.signature.extends(lKey))
              return n;
            const indexOverlap = intersectNodesRoot(lKey, n.signature, ctx.$);
            if (indexOverlap instanceof Disjoint)
              return [];
            const normalized = normalizeIndex(indexOverlap, n.value, ctx.$);
            derived.push(...normalized.required ?? []);
            derived.push(...normalized.optional ?? []);
            return normalized.index ?? [];
          });
        }
      }
      if (r.undeclared) {
        const rKey = r.keyof();
        for (const k of l.requiredKeys) {
          if (!rKey.allows(k)) {
            disjointResult.add("presence", l.propsByKey[k].value, $ark.intrinsic.never.internal, {
              path: [k]
            });
          }
        }
        if (lInner.optional)
          lInner.optional = lInner.optional.filter((n) => rKey.allows(n.key));
        if (lInner.index) {
          lInner.index = lInner.index.flatMap((n) => {
            if (n.signature.extends(rKey))
              return n;
            const indexOverlap = intersectNodesRoot(rKey, n.signature, ctx.$);
            if (indexOverlap instanceof Disjoint)
              return [];
            const normalized = normalizeIndex(indexOverlap, n.value, ctx.$);
            derived.push(...normalized.required ?? []);
            derived.push(...normalized.optional ?? []);
            return normalized.index ?? [];
          });
        }
      }
      const baseInner = {};
      if (l.undeclared || r.undeclared) {
        baseInner.undeclared = l.undeclared === "reject" || r.undeclared === "reject" ? "reject" : "delete";
      }
      const childIntersectionResult = intersectConstraints({
        kind: "structure",
        baseInner,
        l: flattenConstraints(lInner),
        r: [...flattenConstraints(rInner), ...derived],
        roots: [],
        ctx
      });
      if (childIntersectionResult instanceof Disjoint)
        disjointResult.push(...childIntersectionResult);
      if (disjointResult.length)
        return disjointResult;
      return childIntersectionResult;
    }
  },
  reduce: (inner, $) => {
    if (!inner.required && !inner.optional)
      return;
    const seen = Object.create(null);
    let updated = false;
    const newOptionalProps = inner.optional ? [...inner.optional] : [];
    if (inner.required) {
      for (let i = 0;i < inner.required.length; i++) {
        const requiredProp = inner.required[i];
        if (requiredProp.key in seen)
          throwParseError(writeDuplicateKeyMessage(requiredProp.key));
        seen[requiredProp.key] = true;
        if (inner.index) {
          for (const index of inner.index) {
            const intersection = intersectPropsAndIndex(requiredProp, index, $);
            if (intersection instanceof Disjoint)
              return intersection;
          }
        }
      }
    }
    if (inner.optional) {
      for (let i = 0;i < inner.optional.length; i++) {
        const optionalProp = inner.optional[i];
        if (optionalProp.key in seen)
          throwParseError(writeDuplicateKeyMessage(optionalProp.key));
        seen[optionalProp.key] = true;
        if (inner.index) {
          for (const index of inner.index) {
            const intersection = intersectPropsAndIndex(optionalProp, index, $);
            if (intersection instanceof Disjoint)
              return intersection;
            if (intersection !== null) {
              newOptionalProps[i] = intersection;
              updated = true;
            }
          }
        }
      }
    }
    if (updated) {
      return $.node("structure", { ...inner, optional: newOptionalProps }, { prereduced: true });
    }
  }
});

class StructureNode extends BaseConstraint {
  impliedBasis = $ark.intrinsic.object.internal;
  impliedSiblings = this.children.flatMap((n) => n.impliedSiblings ?? []);
  props = conflatenate(this.required, this.optional);
  propsByKey = Object.setPrototypeOf(Object.fromEntries(this.props.map((node) => [node.key, node])), null);
  propsByKeyReference = registeredReference(this.propsByKey);
  expression = structuralExpression(this);
  requiredKeys = this.required?.map((node) => node.key) ?? [];
  optionalKeys = this.optional?.map((node) => node.key) ?? [];
  literalKeys = [...this.requiredKeys, ...this.optionalKeys];
  _keyof;
  keyof() {
    if (this._keyof)
      return this._keyof;
    let branches = this.$.units(this.literalKeys).branches;
    if (this.index) {
      for (const { signature } of this.index)
        branches = branches.concat(signature.branches);
    }
    return this._keyof = this.$.node("union", branches);
  }
  map(flatMapProp) {
    return this.$.node("structure", this.props.flatMap(flatMapProp).reduce((structureInner, mapped) => {
      const originalProp = this.propsByKey[mapped.key];
      if (isNode(mapped)) {
        if (mapped.kind !== "required" && mapped.kind !== "optional") {
          return throwParseError(`Map result must have kind "required" or "optional" (was ${mapped.kind})`);
        }
        structureInner[mapped.kind] = append(structureInner[mapped.kind], mapped);
        return structureInner;
      }
      const mappedKind = mapped.kind ?? originalProp?.kind ?? "required";
      const mappedPropInner = flatMorph(mapped, (k, v) => (k in Optional.implementation.keys) ? [k, v] : []);
      structureInner[mappedKind] = append(structureInner[mappedKind], this.$.node(mappedKind, mappedPropInner));
      return structureInner;
    }, {}));
  }
  assertHasKeys(keys) {
    const invalidKeys = keys.filter((k) => !typeOrTermExtends(k, this.keyof()));
    if (invalidKeys.length) {
      return throwParseError(writeInvalidKeysMessage(this.expression, invalidKeys));
    }
  }
  get(indexer, ...path) {
    let value;
    let required = false;
    const key = indexerToKey(indexer);
    if ((typeof key === "string" || typeof key === "symbol") && this.propsByKey[key]) {
      value = this.propsByKey[key].value;
      required = this.propsByKey[key].required;
    }
    if (this.index) {
      for (const n of this.index) {
        if (typeOrTermExtends(key, n.signature))
          value = value?.and(n.value) ?? n.value;
      }
    }
    if (this.sequence && typeOrTermExtends(key, $ark.intrinsic.nonNegativeIntegerString)) {
      if (hasArkKind(key, "root")) {
        if (this.sequence.variadic)
          value = value?.and(this.sequence.element) ?? this.sequence.element;
      } else {
        const index = Number.parseInt(key);
        if (index < this.sequence.prevariadic.length) {
          const fixedElement = this.sequence.prevariadic[index].node;
          value = value?.and(fixedElement) ?? fixedElement;
          required ||= index < this.sequence.prefixLength;
        } else if (this.sequence.variadic) {
          const nonFixedElement = this.$.node("union", this.sequence.variadicOrPostfix);
          value = value?.and(nonFixedElement) ?? nonFixedElement;
        }
      }
    }
    if (!value) {
      if (this.sequence?.variadic && hasArkKind(key, "root") && key.extends($ark.intrinsic.number)) {
        return throwParseError(writeNumberIndexMessage(key.expression, this.sequence.expression));
      }
      return throwParseError(writeInvalidKeysMessage(this.expression, [key]));
    }
    const result = value.get(...path);
    return required ? result : result.or($ark.intrinsic.undefined);
  }
  pick(...keys) {
    this.assertHasKeys(keys);
    return this.$.node("structure", this.filterKeys("pick", keys));
  }
  omit(...keys) {
    this.assertHasKeys(keys);
    return this.$.node("structure", this.filterKeys("omit", keys));
  }
  optionalize() {
    const { required, ...inner } = this.inner;
    return this.$.node("structure", {
      ...inner,
      ...inner.sequence ? { sequence: inner.sequence.optionalize() } : {},
      optional: this.props.map((prop) => prop.hasKind("required") ? this.$.node("optional", prop.inner) : prop)
    });
  }
  require() {
    const { optional, ...inner } = this.inner;
    return this.$.node("structure", {
      ...inner,
      ...inner.sequence ? { sequence: inner.sequence.require() } : {},
      required: this.props.map((prop) => prop.hasKind("optional") ? {
        key: prop.key,
        value: prop.value
      } : prop)
    });
  }
  merge(r) {
    const inner = this.filterKeys("omit", [r.keyof()]);
    if (r.required)
      inner.required = append(inner.required, r.required);
    if (r.optional)
      inner.optional = append(inner.optional, r.optional);
    if (r.index)
      inner.index = append(inner.index, r.index);
    if (r.sequence)
      inner.sequence = r.sequence;
    if (r.undeclared)
      inner.undeclared = r.undeclared;
    else
      delete inner.undeclared;
    return this.$.node("structure", inner);
  }
  filterKeys(operation, keys) {
    const result = makeRootAndArrayPropertiesMutable(this.inner);
    const shouldKeep = (key) => {
      const matchesKey = keys.some((k) => typeOrTermExtends(key, k));
      return operation === "pick" ? matchesKey : !matchesKey;
    };
    if (result.required)
      result.required = result.required.filter((prop) => shouldKeep(prop.key));
    if (result.optional)
      result.optional = result.optional.filter((prop) => shouldKeep(prop.key));
    if (result.index)
      result.index = result.index.filter((index) => shouldKeep(index.signature));
    return result;
  }
  traverseAllows = (data, ctx) => this._traverse("Allows", data, ctx);
  traverseApply = (data, ctx) => this._traverse("Apply", data, ctx);
  _traverse = (traversalKind, data, ctx) => {
    const errorCount = ctx?.currentErrorCount ?? 0;
    for (let i = 0;i < this.props.length; i++) {
      if (traversalKind === "Allows") {
        if (!this.props[i].traverseAllows(data, ctx))
          return false;
      } else {
        this.props[i].traverseApply(data, ctx);
        if (ctx.failFast && ctx.currentErrorCount > errorCount)
          return false;
      }
    }
    if (this.sequence) {
      if (traversalKind === "Allows") {
        if (!this.sequence.traverseAllows(data, ctx))
          return false;
      } else {
        this.sequence.traverseApply(data, ctx);
        if (ctx.failFast && ctx.currentErrorCount > errorCount)
          return false;
      }
    }
    if (this.index || this.undeclared === "reject") {
      const keys = Object.keys(data);
      keys.push(...Object.getOwnPropertySymbols(data));
      for (let i = 0;i < keys.length; i++) {
        const k = keys[i];
        if (this.index) {
          for (const node of this.index) {
            if (node.signature.traverseAllows(k, ctx)) {
              if (traversalKind === "Allows") {
                const result = traverseKey(k, () => node.value.traverseAllows(data[k], ctx), ctx);
                if (!result)
                  return false;
              } else {
                traverseKey(k, () => node.value.traverseApply(data[k], ctx), ctx);
                if (ctx.failFast && ctx.currentErrorCount > errorCount)
                  return false;
              }
            }
          }
        }
        if (this.undeclared === "reject" && !this.declaresKey(k)) {
          if (traversalKind === "Allows")
            return false;
          ctx.errorFromNodeContext({
            code: "predicate",
            expected: "removed",
            actual: "",
            relativePath: [k],
            meta: this.meta
          });
          if (ctx.failFast)
            return false;
        }
      }
    }
    if (this.structuralMorph && ctx && !ctx.hasError())
      ctx.queueMorphs([this.structuralMorph]);
    return true;
  };
  get defaultable() {
    return this.cacheGetter("defaultable", this.optional?.filter((o) => o.hasDefault()) ?? []);
  }
  declaresKey = (k) => (k in this.propsByKey) || this.index?.some((n) => n.signature.allows(k)) || this.sequence !== undefined && $ark.intrinsic.nonNegativeIntegerString.allows(k);
  _compileDeclaresKey(js) {
    const parts = [];
    if (this.props.length)
      parts.push(`k in ${this.propsByKeyReference}`);
    if (this.index) {
      for (const index of this.index)
        parts.push(js.invoke(index.signature, { kind: "Allows", arg: "k" }));
    }
    if (this.sequence)
      parts.push("$ark.intrinsic.nonNegativeIntegerString.allows(k)");
    return parts.join(" || ") || "false";
  }
  get structuralMorph() {
    return this.cacheGetter("structuralMorph", getPossibleMorph(this));
  }
  structuralMorphRef = this.structuralMorph && registeredReference(this.structuralMorph);
  compile(js) {
    if (js.traversalKind === "Apply")
      js.initializeErrorCount();
    for (const prop of this.props) {
      js.check(prop);
      if (js.traversalKind === "Apply")
        js.returnIfFailFast();
    }
    if (this.sequence) {
      js.check(this.sequence);
      if (js.traversalKind === "Apply")
        js.returnIfFailFast();
    }
    if (this.index || this.undeclared === "reject") {
      js.const("keys", "Object.keys(data)");
      js.line("keys.push(...Object.getOwnPropertySymbols(data))");
      js.for("i < keys.length", () => this.compileExhaustiveEntry(js));
    }
    if (js.traversalKind === "Allows")
      return js.return(true);
    if (this.structuralMorphRef) {
      js.if("ctx && !ctx.hasError()", () => {
        js.line(`ctx.queueMorphs([`);
        precompileMorphs(js, this);
        return js.line("])");
      });
    }
  }
  compileExhaustiveEntry(js) {
    js.const("k", "keys[i]");
    if (this.index) {
      for (const node of this.index) {
        js.if(`${js.invoke(node.signature, { arg: "k", kind: "Allows" })}`, () => js.traverseKey("k", "data[k]", node.value));
      }
    }
    if (this.undeclared === "reject") {
      js.if(`!(${this._compileDeclaresKey(js)})`, () => {
        if (js.traversalKind === "Allows")
          return js.return(false);
        return js.line(`ctx.errorFromNodeContext({ code: "predicate", expected: "removed", actual: "", relativePath: [k], meta: ${this.compiledMeta} })`).if("ctx.failFast", () => js.return());
      });
    }
    return js;
  }
  reduceJsonSchema(schema, ctx) {
    switch (schema.type) {
      case "object":
        return this.reduceObjectJsonSchema(schema, ctx);
      case "array":
        const arraySchema = this.sequence?.reduceJsonSchema(schema, ctx) ?? schema;
        if (this.props.length || this.index) {
          return ctx.fallback.arrayObject({
            code: "arrayObject",
            base: arraySchema,
            object: this.reduceObjectJsonSchema({ type: "object" }, ctx)
          });
        }
        return arraySchema;
      default:
        return ToJsonSchema.throwInternalOperandError("structure", schema);
    }
  }
  reduceObjectJsonSchema(schema, ctx) {
    if (this.props.length) {
      schema.properties = {};
      for (const prop of this.props) {
        const valueSchema = prop.value.toJsonSchemaRecurse(ctx);
        if (typeof prop.key === "symbol") {
          ctx.fallback.symbolKey({
            code: "symbolKey",
            base: schema,
            key: prop.key,
            value: valueSchema,
            optional: prop.optional
          });
          continue;
        }
        if (prop.hasDefault()) {
          const value = typeof prop.default === "function" ? prop.default() : prop.default;
          const jsonDefault = $ark.intrinsic.jsonData.allows(value) ? value : ctx.fallback.defaultValue({
            code: "defaultValue",
            base: valueSchema,
            value
          });
          if (jsonDefault !== undefined)
            valueSchema.default = jsonDefault;
        }
        schema.properties[prop.key] = valueSchema;
      }
      if (this.requiredKeys.length && schema.properties) {
        schema.required = this.requiredKeys.filter((k) => typeof k === "string" && (k in schema.properties));
      }
    }
    if (this.index) {
      for (const index of this.index) {
        const valueJsonSchema = index.value.toJsonSchemaRecurse(ctx);
        if (index.signature.equals($ark.intrinsic.string)) {
          schema.additionalProperties = valueJsonSchema;
          continue;
        }
        for (const keyBranch of index.signature.branches) {
          if (!keyBranch.extends($ark.intrinsic.string)) {
            schema = ctx.fallback.symbolKey({
              code: "symbolKey",
              base: schema,
              key: null,
              value: valueJsonSchema,
              optional: false
            });
            continue;
          }
          let keySchema = { type: "string" };
          if (keyBranch.hasKind("morph")) {
            keySchema = ctx.fallback.morph({
              code: "morph",
              base: keyBranch.rawIn.toJsonSchemaRecurse(ctx),
              out: keyBranch.rawOut.toJsonSchemaRecurse(ctx)
            });
          }
          if (!keyBranch.hasKind("intersection")) {
            return throwInternalError(`Unexpected index branch kind ${keyBranch.kind}.`);
          }
          const { pattern } = keyBranch.inner;
          if (pattern) {
            const keySchemaWithPattern = Object.assign(keySchema, {
              pattern: pattern[0].rule
            });
            for (let i = 1;i < pattern.length; i++) {
              keySchema = ctx.fallback.patternIntersection({
                code: "patternIntersection",
                base: keySchemaWithPattern,
                pattern: pattern[i].rule
              });
            }
            schema.patternProperties ??= {};
            schema.patternProperties[keySchemaWithPattern.pattern] = valueJsonSchema;
          }
        }
      }
    }
    if (this.undeclared && !schema.additionalProperties)
      schema.additionalProperties = false;
    return schema;
  }
}
var defaultableMorphsCache2 = {};
var constructStructuralMorphCacheKey = (node) => {
  let cacheKey = "";
  for (let i = 0;i < node.defaultable.length; i++)
    cacheKey += node.defaultable[i].defaultValueMorphRef;
  if (node.sequence?.defaultValueMorphsReference)
    cacheKey += node.sequence?.defaultValueMorphsReference;
  if (node.undeclared === "delete") {
    cacheKey += "delete !(";
    if (node.required)
      for (const n of node.required)
        cacheKey += n.compiledKey + " | ";
    if (node.optional)
      for (const n of node.optional)
        cacheKey += n.compiledKey + " | ";
    if (node.index)
      for (const index of node.index)
        cacheKey += index.signature.id + " | ";
    if (node.sequence) {
      if (node.sequence.maxLength === null)
        cacheKey += intrinsic.nonNegativeIntegerString.id;
      else {
        for (let i = 0;i < node.sequence.tuple.length; i++)
          cacheKey += i + " | ";
      }
    }
    cacheKey += ")";
  }
  return cacheKey;
};
var getPossibleMorph = (node) => {
  const cacheKey = constructStructuralMorphCacheKey(node);
  if (!cacheKey)
    return;
  if (defaultableMorphsCache2[cacheKey])
    return defaultableMorphsCache2[cacheKey];
  const $arkStructuralMorph = (data, ctx) => {
    for (let i = 0;i < node.defaultable.length; i++) {
      if (!(node.defaultable[i].key in data))
        node.defaultable[i].defaultValueMorph(data, ctx);
    }
    if (node.sequence?.defaultables) {
      for (let i = data.length - node.sequence.prefixLength;i < node.sequence.defaultables.length; i++)
        node.sequence.defaultValueMorphs[i](data, ctx);
    }
    if (node.undeclared === "delete") {
      for (const k in data)
        if (!node.declaresKey(k))
          delete data[k];
    }
    return data;
  };
  return defaultableMorphsCache2[cacheKey] = $arkStructuralMorph;
};
var precompileMorphs = (js, node) => {
  const requiresContext = node.defaultable.some((node) => node.defaultValueMorph.length === 2) || node.sequence?.defaultValueMorphs.some((morph) => morph.length === 2);
  const args = `(data${requiresContext ? ", ctx" : ""})`;
  return js.block(`${args} => `, (js) => {
    for (let i = 0;i < node.defaultable.length; i++) {
      const { serializedKey, defaultValueMorphRef } = node.defaultable[i];
      js.if(`!(${serializedKey} in data)`, (js) => js.line(`${defaultValueMorphRef}${args}`));
    }
    if (node.sequence?.defaultables) {
      js.for(`i < ${node.sequence.defaultables.length}`, (js) => js.line(`${node.sequence.defaultValueMorphsReference}[i]${args}`), `data.length - ${node.sequence.prefixLength}`);
    }
    if (node.undeclared === "delete") {
      js.forIn("data", (js) => js.if(`!(${node._compileDeclaresKey(js)})`, (js) => js.line(`delete data[k]`)));
    }
    return js.return("data");
  });
};
var Structure = {
  implementation: implementation22,
  Node: StructureNode
};
var indexerToKey = (indexable) => {
  if (hasArkKind(indexable, "root") && indexable.hasKind("unit"))
    indexable = indexable.unit;
  if (typeof indexable === "number")
    indexable = `${indexable}`;
  return indexable;
};
var writeNumberIndexMessage = (indexExpression, sequenceExpression) => `${indexExpression} is not allowed as an array index on ${sequenceExpression}. Use the 'nonNegativeIntegerString' keyword instead.`;
var normalizeIndex = (signature, value, $) => {
  const [enumerableBranches, nonEnumerableBranches] = spliterate(signature.branches, (k) => k.hasKind("unit"));
  if (!enumerableBranches.length)
    return { index: $.node("index", { signature, value }) };
  const normalized = {};
  for (const n of enumerableBranches) {
    const prop = $.node("required", { key: n.unit, value });
    normalized[prop.kind] = append(normalized[prop.kind], prop);
  }
  if (nonEnumerableBranches.length) {
    normalized.index = $.node("index", {
      signature: nonEnumerableBranches,
      value
    });
  }
  return normalized;
};
var typeKeyToString = (k) => hasArkKind(k, "root") ? k.expression : printable(k);
var writeInvalidKeysMessage = (o, keys) => `Key${keys.length === 1 ? "" : "s"} ${keys.map(typeKeyToString).join(", ")} ${keys.length === 1 ? "does" : "do"} not exist on ${o}`;
var writeDuplicateKeyMessage = (key) => `Duplicate key ${compileSerializedValue(key)}`;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/kinds.js
var nodeImplementationsByKind = {
  ...boundImplementationsByKind,
  alias: Alias.implementation,
  domain: Domain.implementation,
  unit: Unit.implementation,
  proto: Proto.implementation,
  union: Union.implementation,
  morph: Morph.implementation,
  intersection: Intersection.implementation,
  divisor: Divisor.implementation,
  pattern: Pattern.implementation,
  predicate: Predicate.implementation,
  required: Required.implementation,
  optional: Optional.implementation,
  index: Index.implementation,
  sequence: Sequence.implementation,
  structure: Structure.implementation
};
$ark.defaultConfig = withAlphabetizedKeys(Object.assign(flatMorph(nodeImplementationsByKind, (kind, implementation) => [
  kind,
  implementation.defaults
]), {
  jitless: envHasCsp(),
  clone: deepClone,
  onUndeclaredKey: "ignore",
  exactOptionalPropertyTypes: true,
  numberAllowsNaN: false,
  dateAllowsInvalid: false,
  onFail: null,
  keywords: {},
  toJsonSchema: ToJsonSchema.defaultConfig
}));
$ark.resolvedConfig = mergeConfigs($ark.defaultConfig, $ark.config);
var nodeClassesByKind = {
  ...boundClassesByKind,
  alias: Alias.Node,
  domain: Domain.Node,
  unit: Unit.Node,
  proto: Proto.Node,
  union: Union.Node,
  morph: Morph.Node,
  intersection: Intersection.Node,
  divisor: Divisor.Node,
  pattern: Pattern.Node,
  predicate: Predicate.Node,
  required: Required.Node,
  optional: Optional.Node,
  index: Index.Node,
  sequence: Sequence.Node,
  structure: Structure.Node
};

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/module.js
class RootModule extends DynamicBase {
  get [arkKind]() {
    return "module";
  }
}
var bindModule = (module, $) => new RootModule(flatMorph(module, (alias, value) => [
  alias,
  hasArkKind(value, "module") ? bindModule(value, $) : $.bindReference(value)
]));

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/scope.js
var schemaBranchesOf = (schema) => isArray(schema) ? schema : ("branches" in schema) && isArray(schema.branches) ? schema.branches : undefined;
var throwMismatchedNodeRootError = (expected, actual) => throwParseError(`Node of kind ${actual} is not valid as a ${expected} definition`);
var writeDuplicateAliasError = (alias) => `#${alias} duplicates public alias ${alias}`;
var anonymousScopeCount = 0;
$ark.ambient ??= {};
var rawUnknownUnion;
var rootScopeFnName = "function $";
var precompile = (references) => bindPrecompilation(references, precompileReferences(references));
var bindPrecompilation = (references, precompiler, owningScope) => {
  const precompilation = precompiler.write(rootScopeFnName, 4);
  const compiledTraversals = precompiler.compile()();
  for (const node of references) {
    if (node.precompilation && (!owningScope || node.$ !== owningScope)) {
      continue;
    }
    node.traverseAllows = compiledTraversals[`${node.id}Allows`].bind(compiledTraversals);
    if (node.isRoot() && !node.allowsRequiresContext) {
      node.allows = node.traverseAllows;
    }
    node.traverseApply = compiledTraversals[`${node.id}Apply`].bind(compiledTraversals);
    if (compiledTraversals[`${node.id}Optimistic`]) {
      node.traverseOptimistic = compiledTraversals[`${node.id}Optimistic`].bind(compiledTraversals);
    }
    node.precompilation = precompilation;
  }
};
var precompileReferences = (references) => new CompiledFunction().return(references.reduce((js, node) => {
  const allowsCompiler = new NodeCompiler({ kind: "Allows" }).indent();
  node.compile(allowsCompiler);
  const allowsJs = allowsCompiler.write(`${node.id}Allows`);
  const applyCompiler = new NodeCompiler({ kind: "Apply" }).indent();
  node.compile(applyCompiler);
  const applyJs = applyCompiler.write(`${node.id}Apply`);
  const result = `${js}${allowsJs},
${applyJs},
`;
  if (!node.hasKind("union"))
    return result;
  const optimisticCompiler = new NodeCompiler({
    kind: "Allows",
    optimistic: true
  }).indent();
  node.compile(optimisticCompiler);
  const optimisticJs = optimisticCompiler.write(`${node.id}Optimistic`);
  return `${result}${optimisticJs},
`;
}, `{
`) + "}");

class BaseScope {
  config;
  resolvedConfig;
  name;
  get [arkKind]() {
    return "scope";
  }
  referencesById = {};
  references = [];
  resolutions = {};
  exportedNames = [];
  aliases = {};
  resolved = false;
  nodesByHash = {};
  intrinsic;
  constructor(def, config) {
    this.config = mergeConfigs($ark.config, config);
    this.resolvedConfig = mergeConfigs($ark.resolvedConfig, config);
    this.name = this.resolvedConfig.name ?? `anonymousScope${anonymousScopeCount++}`;
    const aliasEntries = Object.entries(def).map((entry) => this.preparseOwnAliasEntry(...entry));
    for (const [k, v] of aliasEntries) {
      let name = k;
      if (k[0] === "#") {
        name = k.slice(1);
        if (name in this.aliases)
          throwParseError(writeDuplicateAliasError(name));
        this.aliases[name] = v;
      } else {
        if (name in this.aliases)
          throwParseError(writeDuplicateAliasError(k));
        this.aliases[name] = v;
        this.exportedNames.push(name);
      }
      if (!hasArkKind(v, "module") && !hasArkKind(v, "generic") && !isThunk(v)) {
        const preparsed = this.preparseOwnDefinitionFormat(v, { alias: name });
        this.resolutions[name] = hasArkKind(preparsed, "root") ? this.bindReference(preparsed) : this.createParseContext(preparsed).id;
      }
    }
    rawUnknownUnion ??= this.node("union", {
      branches: [
        "string",
        "number",
        "object",
        "bigint",
        "symbol",
        { unit: true },
        { unit: false },
        { unit: undefined },
        { unit: null }
      ]
    }, { prereduced: true });
    this.nodesByHash[rawUnknownUnion.hash] = this.node("intersection", {}, { prereduced: true });
    this.intrinsic = $ark.intrinsic ? flatMorph($ark.intrinsic, (k, v) => k.startsWith("json") ? [] : [k, this.bindReference(v)]) : {};
  }
  cacheGetter(name, value) {
    Object.defineProperty(this, name, { value });
    return value;
  }
  get internal() {
    return this;
  }
  _json;
  get json() {
    if (!this._json)
      this.export();
    return this._json;
  }
  defineSchema(def) {
    return def;
  }
  generic = (...params) => {
    const $ = this;
    return (def, possibleHkt) => new GenericRoot(params, possibleHkt ? new LazyGenericBody(def) : def, $, $, possibleHkt ?? null);
  };
  units = (values, opts) => {
    const uniqueValues = [];
    for (const value of values)
      if (!uniqueValues.includes(value))
        uniqueValues.push(value);
    const branches = uniqueValues.map((unit) => this.node("unit", { unit }, opts));
    return this.node("union", branches, {
      ...opts,
      prereduced: true
    });
  };
  lazyResolutions = [];
  lazilyResolve(resolve, syntheticAlias) {
    const node = this.node("alias", {
      reference: syntheticAlias ?? "synthetic",
      resolve
    }, { prereduced: true });
    if (!this.resolved)
      this.lazyResolutions.push(node);
    return node;
  }
  schema = (schema, opts) => this.finalize(this.parseSchema(schema, opts));
  parseSchema = (schema, opts) => this.node(schemaKindOf(schema), schema, opts);
  preparseNode(kinds, schema, opts) {
    let kind = typeof kinds === "string" ? kinds : schemaKindOf(schema, kinds);
    if (isNode(schema) && schema.kind === kind)
      return schema;
    if (kind === "alias" && !opts?.prereduced) {
      const { reference } = Alias.implementation.normalize(schema, this);
      if (reference.startsWith("$")) {
        const resolution = this.resolveRoot(reference.slice(1));
        schema = resolution;
        kind = resolution.kind;
      }
    } else if (kind === "union" && hasDomain(schema, "object")) {
      const branches = schemaBranchesOf(schema);
      if (branches?.length === 1) {
        schema = branches[0];
        kind = schemaKindOf(schema);
      }
    }
    if (isNode(schema) && schema.kind === kind)
      return schema;
    const impl = nodeImplementationsByKind[kind];
    const normalizedSchema = impl.normalize?.(schema, this) ?? schema;
    if (isNode(normalizedSchema)) {
      return normalizedSchema.kind === kind ? normalizedSchema : throwMismatchedNodeRootError(kind, normalizedSchema.kind);
    }
    return {
      ...opts,
      $: this,
      kind,
      def: normalizedSchema,
      prefix: opts.alias ?? kind
    };
  }
  bindReference(reference) {
    let bound;
    if (isNode(reference)) {
      bound = reference.$ === this ? reference : new reference.constructor(reference.attachments, this);
    } else {
      bound = reference.$ === this ? reference : new GenericRoot(reference.params, reference.bodyDef, reference.$, this, reference.hkt);
    }
    if (!this.resolved) {
      Object.assign(this.referencesById, bound.referencesById);
    }
    return bound;
  }
  resolveRoot(name) {
    return this.maybeResolveRoot(name) ?? throwParseError(writeUnresolvableMessage(name));
  }
  maybeResolveRoot(name) {
    const result = this.maybeResolve(name);
    if (hasArkKind(result, "generic"))
      return;
    return result;
  }
  maybeResolveSubalias(name) {
    return maybeResolveSubalias(this.aliases, name) ?? maybeResolveSubalias(this.ambient, name);
  }
  get ambient() {
    return $ark.ambient;
  }
  maybeResolve(name) {
    const cached = this.resolutions[name];
    if (cached) {
      if (typeof cached !== "string")
        return this.bindReference(cached);
      const v = nodesByRegisteredId[cached];
      if (hasArkKind(v, "root"))
        return this.resolutions[name] = v;
      if (hasArkKind(v, "context")) {
        if (v.phase === "resolving") {
          return this.node("alias", { reference: `$${name}` }, { prereduced: true });
        }
        if (v.phase === "resolved") {
          return throwInternalError(`Unexpected resolved context for was uncached by its scope: ${printable(v)}`);
        }
        v.phase = "resolving";
        const node = this.bindReference(this.parseOwnDefinitionFormat(v.def, v));
        v.phase = "resolved";
        nodesByRegisteredId[node.id] = node;
        nodesByRegisteredId[v.id] = node;
        return this.resolutions[name] = node;
      }
      return throwInternalError(`Unexpected nodesById entry for ${cached}: ${printable(v)}`);
    }
    let def = this.aliases[name] ?? this.ambient?.[name];
    if (!def)
      return this.maybeResolveSubalias(name);
    def = this.normalizeRootScopeValue(def);
    if (hasArkKind(def, "generic"))
      return this.resolutions[name] = this.bindReference(def);
    if (hasArkKind(def, "module")) {
      if (!def.root)
        throwParseError(writeMissingSubmoduleAccessMessage(name));
      return this.resolutions[name] = this.bindReference(def.root);
    }
    return this.resolutions[name] = this.parse(def, {
      alias: name
    });
  }
  createParseContext(input) {
    const id = input.id ?? registerNodeId(input.prefix);
    return nodesByRegisteredId[id] = Object.assign(input, {
      [arkKind]: "context",
      $: this,
      id,
      phase: "unresolved"
    });
  }
  traversal(root) {
    return new Traversal(root, this.resolvedConfig);
  }
  import(...names) {
    return new RootModule(flatMorph(this.export(...names), (alias, value) => [
      `#${alias}`,
      value
    ]));
  }
  precompilation;
  _exportedResolutions;
  _exports;
  export(...names) {
    if (!this._exports) {
      this._exports = {};
      for (const name of this.exportedNames) {
        const def = this.aliases[name];
        this._exports[name] = hasArkKind(def, "module") ? bindModule(def, this) : bootstrapAliasReferences(this.maybeResolve(name));
      }
      for (const node of this.lazyResolutions)
        node.resolution;
      this._exportedResolutions = resolutionsOfModule(this, this._exports);
      this._json = resolutionsToJson(this._exportedResolutions);
      Object.assign(this.resolutions, this._exportedResolutions);
      this.references = Object.values(this.referencesById);
      if (!this.resolvedConfig.jitless) {
        const precompiler = precompileReferences(this.references);
        this.precompilation = precompiler.write(rootScopeFnName, 4);
        bindPrecompilation(this.references, precompiler, this);
      }
      this.resolved = true;
    }
    const namesToExport = names.length ? names : this.exportedNames;
    return new RootModule(flatMorph(namesToExport, (_, name) => [
      name,
      this._exports[name]
    ]));
  }
  resolve(name) {
    return this.export()[name];
  }
  node = (kinds, nodeSchema, opts = {}) => {
    const ctxOrNode = this.preparseNode(kinds, nodeSchema, opts);
    if (isNode(ctxOrNode))
      return this.bindReference(ctxOrNode);
    const hasPreassignedId = ctxOrNode.id !== undefined;
    const ctx = this.createParseContext(ctxOrNode);
    const node = parseNode(ctx);
    const bound = this.bindReference(node);
    if (!hasPreassignedId)
      releaseUnusedContextId(ctx.id, bound);
    else
      nodesByRegisteredId[ctx.id] = bound;
    return bound;
  };
  parse = (def, opts = {}) => this.finalize(this.parseDefinition(def, opts));
  parseDefinition(def, opts = {}) {
    if (hasArkKind(def, "root"))
      return this.bindReference(def);
    const ctxInputOrNode = this.preparseOwnDefinitionFormat(def, opts);
    if (hasArkKind(ctxInputOrNode, "root"))
      return this.bindReference(ctxInputOrNode);
    const hasPreassignedId = ctxInputOrNode.id !== undefined;
    const ctx = this.createParseContext(ctxInputOrNode);
    let node = this.bindReference(this.parseOwnDefinitionFormat(def, ctx));
    if (node.isCyclic)
      node = withId(node, ctx.id);
    if (!hasPreassignedId)
      releaseUnusedContextId(ctx.id, node);
    else
      nodesByRegisteredId[ctx.id] = node;
    return node;
  }
  finalize(node) {
    if (node.isCyclic && hasUnresolvedContextAlias(node))
      return node;
    bootstrapAliasReferences(node);
    if (!node.precompilation && !this.resolvedConfig.jitless)
      precompile(node.references);
    return node;
  }
}

class SchemaScope extends BaseScope {
  parseOwnDefinitionFormat(def, ctx) {
    return parseNode(ctx);
  }
  preparseOwnDefinitionFormat(schema, opts) {
    return this.preparseNode(schemaKindOf(schema), schema, opts);
  }
  preparseOwnAliasEntry(k, v) {
    return [k, v];
  }
  normalizeRootScopeValue(v) {
    return v;
  }
}
var releaseUnusedContextId = (id, node) => {
  if (node.id === id)
    nodesByRegisteredId[id] = node;
  else
    delete nodesByRegisteredId[id];
};
var hasUnresolvedContextAlias = (node) => node.references.some((ref) => ref.hasKind("alias") && ref.reference[0] !== "$" && hasArkKind(nodesByRegisteredId[ref.reference], "context"));
var bootstrapAliasReferences = (resolution) => {
  const aliases = resolution.references.filter((node) => node.hasKind("alias"));
  for (const aliasNode of aliases) {
    addReferences(aliasNode.referencesById, aliasNode.resolution.referencesById);
    for (const ref of resolution.references) {
      if (aliasNode.id in ref.referencesById)
        addReferences(ref.referencesById, aliasNode.referencesById);
    }
  }
  return resolution;
};
var addReferences = (base, references) => {
  for (const id in references)
    base[id] ??= references[id];
};
var resolutionsToJson = (resolutions) => flatMorph(resolutions, (k, v) => [
  k,
  hasArkKind(v, "root") || hasArkKind(v, "generic") ? v.json : hasArkKind(v, "module") ? resolutionsToJson(v) : throwInternalError(`Unexpected resolution ${printable(v)}`)
]);
var maybeResolveSubalias = (base, name) => {
  const dotIndex = name.indexOf(".");
  if (dotIndex === -1)
    return;
  const dotPrefix = name.slice(0, dotIndex);
  const prefixSchema = base[dotPrefix];
  if (prefixSchema === undefined)
    return;
  if (!hasArkKind(prefixSchema, "module"))
    return throwParseError(writeNonSubmoduleDotMessage(dotPrefix));
  const subalias = name.slice(dotIndex + 1);
  const resolution = prefixSchema[subalias];
  if (resolution === undefined)
    return maybeResolveSubalias(prefixSchema, subalias);
  if (hasArkKind(resolution, "root") || hasArkKind(resolution, "generic"))
    return resolution;
  if (hasArkKind(resolution, "module")) {
    return resolution.root ?? throwParseError(writeMissingSubmoduleAccessMessage(name));
  }
  throwInternalError(`Unexpected resolution for alias '${name}': ${printable(resolution)}`);
};
var schemaScope = (aliases, config) => new SchemaScope(aliases, config);
var rootSchemaScope = new SchemaScope({});
var resolutionsOfModule = ($, typeSet) => {
  const result = {};
  for (const k in typeSet) {
    const v = typeSet[k];
    if (hasArkKind(v, "module")) {
      const innerResolutions = resolutionsOfModule($, v);
      const prefixedResolutions = flatMorph(innerResolutions, (innerK, innerV) => [`${k}.${innerK}`, innerV]);
      Object.assign(result, prefixedResolutions);
    } else if (hasArkKind(v, "root") || hasArkKind(v, "generic"))
      result[k] = v;
    else
      throwInternalError(`Unexpected scope resolution ${printable(v)}`);
  }
  return result;
};
var writeUnresolvableMessage = (token) => `'${token}' is unresolvable`;
var writeNonSubmoduleDotMessage = (name) => `'${name}' must reference a module to be accessed using dot syntax`;
var writeMissingSubmoduleAccessMessage = (name) => `Reference to submodule '${name}' must specify an alias`;
rootSchemaScope.export();
var rootSchema = rootSchemaScope.schema;
var node = rootSchemaScope.node;
var defineSchema = rootSchemaScope.defineSchema;
var genericNode = rootSchemaScope.generic;

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/structure/shared.js
var arrayIndexSource = `^(?:0|[1-9]\\d*)$`;
var arrayIndexMatcher = new RegExp(arrayIndexSource);
var arrayIndexMatcherReference = registeredReference(arrayIndexMatcher);

// ../../node_modules/.bun/@ark+schema@0.56.8/node_modules/@ark/schema/out/intrinsic.js
var intrinsicBases = schemaScope({
  bigint: "bigint",
  boolean: [{ unit: false }, { unit: true }],
  false: { unit: false },
  never: [],
  null: { unit: null },
  number: "number",
  object: "object",
  string: "string",
  symbol: "symbol",
  true: { unit: true },
  unknown: {},
  undefined: { unit: undefined },
  Array,
  Date
}, { prereducedAliases: true }).export();
$ark.intrinsic = { ...intrinsicBases };
var intrinsicRoots = schemaScope({
  integer: {
    domain: "number",
    divisor: 1
  },
  lengthBoundable: ["string", Array],
  key: ["string", "symbol"],
  nonNegativeIntegerString: { domain: "string", pattern: arrayIndexSource }
}, { prereducedAliases: true }).export();
Object.assign($ark.intrinsic, intrinsicRoots);
var intrinsicJson = schemaScope({
  jsonPrimitive: [
    "string",
    "number",
    { unit: true },
    { unit: false },
    { unit: null }
  ],
  jsonObject: {
    domain: "object",
    index: {
      signature: "string",
      value: "$jsonData"
    }
  },
  jsonData: ["$jsonPrimitive", "$jsonObject"]
}, { prereducedAliases: true }).export();
var intrinsic = {
  ...intrinsicBases,
  ...intrinsicRoots,
  ...intrinsicJson,
  emptyStructure: node("structure", {}, { prereduced: true })
};
$ark.intrinsic = { ...intrinsic };
// ../../node_modules/.bun/arkregex@0.0.14/node_modules/arkregex/out/regex.js
var regex = (src, flags) => new RegExp(src, flags);
Object.assign(regex, { as: regex });
// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operand/date.js
var isDateLiteral = (value) => typeof value === "string" && value[0] === "d" && (value[1] === "'" || value[1] === '"') && value[value.length - 1] === value[1];
var isValidDate = (d) => d.toString() !== "Invalid Date";
var extractDateLiteralSource = (literal) => literal.slice(2, -1);
var writeInvalidDateMessage = (source) => `'${source}' could not be parsed by the Date constructor`;
var tryParseDate = (source, errorOnFail) => maybeParseDate(source, errorOnFail);
var maybeParseDate = (source, errorOnFail) => {
  const stringParsedDate = new Date(source);
  if (isValidDate(stringParsedDate))
    return stringParsedDate;
  const epochMillis = tryParseNumber(source);
  if (epochMillis !== undefined) {
    const numberParsedDate = new Date(epochMillis);
    if (isValidDate(numberParsedDate))
      return numberParsedDate;
  }
  return errorOnFail ? throwParseError(errorOnFail === true ? writeInvalidDateMessage(source) : errorOnFail) : undefined;
};

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operand/enclosed.js
var regexExecArray = rootSchema({
  proto: "Array",
  sequence: "string",
  required: {
    key: "groups",
    value: ["object", { unit: undefined }]
  }
});
var parseEnclosed = (s, enclosing) => {
  const enclosed = s.scanner.shiftUntilEscapable(untilLookaheadIsClosing[enclosingTokens[enclosing]], enclosing in enclosingRegexTokens ? Backslash : "");
  if (s.scanner.lookahead === "")
    return s.error(writeUnterminatedEnclosedMessage(enclosed, enclosing));
  s.scanner.shift();
  if (enclosing in enclosingRegexTokens) {
    let regex;
    try {
      regex = new RegExp(enclosed);
    } catch (e) {
      throwParseError(String(e));
    }
    s.root = s.ctx.$.node("intersection", {
      domain: "string",
      pattern: enclosed
    }, { prereduced: true });
    if (enclosing === "x/") {
      s.root = s.ctx.$.node("morph", {
        in: s.root,
        morphs: (s) => regex.exec(s),
        declaredOut: regexExecArray
      });
    }
  } else if (isKeyOf(enclosing, enclosingQuote))
    s.root = s.ctx.$.node("unit", { unit: enclosed });
  else {
    const date = tryParseDate(enclosed, writeInvalidDateMessage(enclosed));
    s.root = s.ctx.$.node("unit", { meta: enclosed, unit: date });
  }
};
var enclosingQuote = {
  "'": 1,
  '"': 1
};
var enclosingChar = {
  "/": 1,
  "'": 1,
  '"': 1
};
var enclosingLiteralTokens = {
  "d'": "'",
  'd"': '"',
  "'": "'",
  '"': '"'
};
var enclosingRegexTokens = {
  "/": "/",
  "x/": "/"
};
var enclosingTokens = {
  ...enclosingLiteralTokens,
  ...enclosingRegexTokens
};
var untilLookaheadIsClosing = {
  "'": (scanner) => scanner.lookahead === `'`,
  '"': (scanner) => scanner.lookahead === `"`,
  "/": (scanner) => scanner.lookahead === `/`
};
var enclosingCharDescriptions = {
  '"': "double-quote",
  "'": "single-quote",
  "/": "forward slash"
};
var writeUnterminatedEnclosedMessage = (fragment, enclosingStart) => `${enclosingStart}${fragment} requires a closing ${enclosingCharDescriptions[enclosingTokens[enclosingStart]]}`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/ast/validate.js
var writePrefixedPrivateReferenceMessage = (name) => `Private type references should not include '#'. Use '${name}' instead.`;
var shallowOptionalMessage = "Optional definitions like 'string?' are only valid as properties in an object or tuple";
var shallowDefaultableMessage = "Defaultable definitions like 'number = 0' are only valid as properties in an object or tuple";

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/tokens.js
var terminatingChars = {
  "<": 1,
  ">": 1,
  "=": 1,
  "|": 1,
  "&": 1,
  ")": 1,
  "[": 1,
  "%": 1,
  ",": 1,
  ":": 1,
  "?": 1,
  "#": 1,
  ...whitespaceChars
};
var lookaheadIsFinalizing = (lookahead, unscanned) => lookahead === ">" ? unscanned[0] === "=" ? unscanned[1] === "=" : unscanned.trimStart() === "" || isKeyOf(unscanned.trimStart()[0], terminatingChars) : lookahead === "=" ? unscanned[0] !== "=" : lookahead === "," || lookahead === "?";

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operand/genericArgs.js
var parseGenericArgs = (name, g, s) => _parseGenericArgs(name, g, s, []);
var _parseGenericArgs = (name, g, s, argNodes) => {
  const argState = s.parseUntilFinalizer();
  argNodes.push(argState.root);
  if (argState.finalizer === ">") {
    if (argNodes.length !== g.params.length) {
      return s.error(writeInvalidGenericArgCountMessage(name, g.names, argNodes.map((arg) => arg.expression)));
    }
    return argNodes;
  }
  if (argState.finalizer === ",")
    return _parseGenericArgs(name, g, s, argNodes);
  return argState.error(writeUnclosedGroupMessage(">"));
};
var writeInvalidGenericArgCountMessage = (name, params, argDefs) => `${name}<${params.join(", ")}> requires exactly ${params.length} args (got ${argDefs.length}${argDefs.length === 0 ? "" : `: ${argDefs.join(", ")}`})`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operand/unenclosed.js
var parseUnenclosed = (s) => {
  const token = s.scanner.shiftUntilLookahead(terminatingChars);
  if (token === "keyof")
    s.addPrefix("keyof");
  else
    s.root = unenclosedToNode(s, token);
};
var parseGenericInstantiation = (name, g, s) => {
  s.scanner.shiftUntilNonWhitespace();
  const lookahead = s.scanner.shift();
  if (lookahead !== "<")
    return s.error(writeInvalidGenericArgCountMessage(name, g.names, []));
  const parsedArgs = parseGenericArgs(name, g, s);
  return g(...parsedArgs);
};
var unenclosedToNode = (s, token) => maybeParseReference(s, token) ?? maybeParseUnenclosedLiteral(s, token) ?? s.error(token === "" ? s.scanner.lookahead === "#" ? writePrefixedPrivateReferenceMessage(s.shiftedBy(1).scanner.shiftUntilLookahead(terminatingChars)) : writeMissingOperandMessage(s) : writeUnresolvableMessage(token));
var maybeParseReference = (s, token) => {
  if (s.ctx.args?.[token]) {
    const arg = s.ctx.args[token];
    if (typeof arg !== "string")
      return arg;
    return s.ctx.$.node("alias", { reference: arg }, { prereduced: true });
  }
  const resolution = s.ctx.$.maybeResolve(token);
  if (hasArkKind(resolution, "root"))
    return resolution;
  if (resolution === undefined)
    return;
  if (hasArkKind(resolution, "generic"))
    return parseGenericInstantiation(token, resolution, s);
  return throwParseError(`Unexpected resolution ${printable(resolution)}`);
};
var maybeParseUnenclosedLiteral = (s, token) => {
  const maybeNumber = tryParseWellFormedNumber(token);
  if (maybeNumber !== undefined)
    return s.ctx.$.node("unit", { unit: maybeNumber });
  const maybeBigint = tryParseWellFormedBigint(token);
  if (maybeBigint !== undefined)
    return s.ctx.$.node("unit", { unit: maybeBigint });
};
var writeMissingOperandMessage = (s) => {
  const operator = s.previousOperator();
  return operator ? writeMissingRightOperandMessage(operator, s.scanner.unscanned) : writeExpressionExpectedMessage(s.scanner.unscanned);
};
var writeMissingRightOperandMessage = (token, unscanned = "") => `Token '${token}' requires a right operand${unscanned ? ` before '${unscanned}'` : ""}`;
var writeExpressionExpectedMessage = (unscanned) => `Expected an expression${unscanned ? ` before '${unscanned}'` : ""}`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operand/operand.js
var parseOperand = (s) => s.scanner.lookahead === "" ? s.error(writeMissingOperandMessage(s)) : s.scanner.lookahead === "(" ? s.shiftedBy(1).reduceGroupOpen() : s.scanner.lookaheadIsIn(enclosingChar) ? parseEnclosed(s, s.scanner.shift()) : s.scanner.lookaheadIsIn(whitespaceChars) ? parseOperand(s.shiftedBy(1)) : s.scanner.lookahead === "d" ? s.scanner.nextLookahead in enclosingQuote ? parseEnclosed(s, `${s.scanner.shift()}${s.scanner.shift()}`) : parseUnenclosed(s) : s.scanner.lookahead === "x" ? s.scanner.nextLookahead === "/" ? s.shiftedBy(2) && parseEnclosed(s, "x/") : parseUnenclosed(s) : parseUnenclosed(s);

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/reduce/shared.js
var minComparators = {
  ">": true,
  ">=": true
};
var maxComparators = {
  "<": true,
  "<=": true
};
var invertedComparators = {
  "<": ">",
  ">": "<",
  "<=": ">=",
  ">=": "<=",
  "==": "=="
};
var writeOpenRangeMessage = (min, comparator) => `Left bounds are only valid when paired with right bounds (try ...${comparator}${min})`;
var writeUnpairableComparatorMessage = (comparator) => `Left-bounded expressions must specify their limits using < or <= (was ${comparator})`;
var writeMultipleLeftBoundsMessage = (openLimit, openComparator, limit, comparator) => `An expression may have at most one left bound (parsed ${openLimit}${invertedComparators[openComparator]}, ${limit}${invertedComparators[comparator]})`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operator/bounds.js
var parseBound = (s, start) => {
  const comparator = shiftComparator(s, start);
  if (s.root.hasKind("unit")) {
    if (typeof s.root.unit === "number") {
      s.reduceLeftBound(s.root.unit, comparator);
      s.unsetRoot();
      return;
    }
    if (s.root.unit instanceof Date) {
      const literal = `d'${s.root.description ?? s.root.unit.toISOString()}'`;
      s.unsetRoot();
      s.reduceLeftBound(literal, comparator);
      return;
    }
  }
  return parseRightBound(s, comparator);
};
var comparatorStartChars = {
  "<": 1,
  ">": 1,
  "=": 1
};
var shiftComparator = (s, start) => s.scanner.lookaheadIs("=") ? `${start}${s.scanner.shift()}` : start;
var getBoundKinds = (comparator, limit, root, boundKind) => {
  if (root.extends($ark.intrinsic.number)) {
    if (typeof limit !== "number") {
      return throwParseError(writeInvalidLimitMessage(comparator, limit, boundKind));
    }
    return comparator === "==" ? ["min", "max"] : comparator[0] === ">" ? ["min"] : ["max"];
  }
  if (root.extends($ark.intrinsic.lengthBoundable)) {
    if (typeof limit !== "number") {
      return throwParseError(writeInvalidLimitMessage(comparator, limit, boundKind));
    }
    return comparator === "==" ? ["exactLength"] : comparator[0] === ">" ? ["minLength"] : ["maxLength"];
  }
  if (root.extends($ark.intrinsic.Date)) {
    return comparator === "==" ? ["after", "before"] : comparator[0] === ">" ? ["after"] : ["before"];
  }
  return throwParseError(writeUnboundableMessage(root.expression));
};
var openLeftBoundToRoot = (leftBound) => ({
  rule: isDateLiteral(leftBound.limit) ? extractDateLiteralSource(leftBound.limit) : leftBound.limit,
  exclusive: leftBound.comparator.length === 1
});
var parseRightBound = (s, comparator) => {
  const previousRoot = s.unsetRoot();
  const previousScannerIndex = s.scanner.location;
  s.parseOperand();
  const limitNode = s.unsetRoot();
  const limitToken = s.scanner.sliceChars(previousScannerIndex, s.scanner.location);
  s.root = previousRoot;
  if (!limitNode.hasKind("unit") || typeof limitNode.unit !== "number" && !(limitNode.unit instanceof Date))
    return s.error(writeInvalidLimitMessage(comparator, limitToken, "right"));
  const limit = limitNode.unit;
  const exclusive = comparator.length === 1;
  const boundKinds = getBoundKinds(comparator, typeof limit === "number" ? limit : limitToken, previousRoot, "right");
  for (const kind of boundKinds) {
    s.constrainRoot(kind, comparator === "==" ? { rule: limit } : { rule: limit, exclusive });
  }
  if (!s.branches.leftBound)
    return;
  if (!isKeyOf(comparator, maxComparators))
    return s.error(writeUnpairableComparatorMessage(comparator));
  const lowerBoundKind = getBoundKinds(s.branches.leftBound.comparator, s.branches.leftBound.limit, previousRoot, "left");
  s.constrainRoot(lowerBoundKind[0], openLeftBoundToRoot(s.branches.leftBound));
  s.branches.leftBound = null;
};
var writeInvalidLimitMessage = (comparator, limit, boundKind) => `Comparator ${boundKind === "left" ? invertedComparators[comparator] : comparator} must be ${boundKind === "left" ? "preceded" : "followed"} by a corresponding literal (was ${limit})`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operator/brand.js
var parseBrand = (s) => {
  s.scanner.shiftUntilNonWhitespace();
  const brandName = s.scanner.shiftUntilLookahead(terminatingChars);
  s.root = s.root.brand(brandName);
};

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operator/divisor.js
var parseDivisor = (s) => {
  s.scanner.shiftUntilNonWhitespace();
  const divisorToken = s.scanner.shiftUntilLookahead(terminatingChars);
  const divisor = tryParseInteger(divisorToken, {
    errorOnFail: writeInvalidDivisorMessage(divisorToken)
  });
  if (divisor === 0)
    s.error(writeInvalidDivisorMessage(0));
  s.root = s.root.constrain("divisor", divisor);
};
var writeInvalidDivisorMessage = (divisor) => `% operator must be followed by a non-zero integer literal (was ${divisor})`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operator/operator.js
var parseOperator = (s) => {
  const lookahead = s.scanner.shift();
  return lookahead === "" ? s.finalize("") : lookahead === "[" ? s.scanner.shift() === "]" ? s.setRoot(s.root.rawArray()) : s.error(incompleteArrayTokenMessage) : lookahead === "|" ? s.scanner.lookahead === ">" ? s.shiftedBy(1).pushRootToBranch("|>") : s.pushRootToBranch(lookahead) : lookahead === "&" ? s.pushRootToBranch(lookahead) : lookahead === ")" ? s.finalizeGroup() : lookaheadIsFinalizing(lookahead, s.scanner.unscanned) ? s.finalize(lookahead) : isKeyOf(lookahead, comparatorStartChars) ? parseBound(s, lookahead) : lookahead === "%" ? parseDivisor(s) : lookahead === "#" ? parseBrand(s) : (lookahead in whitespaceChars) ? parseOperator(s) : s.error(writeUnexpectedCharacterMessage(lookahead));
};
var writeUnexpectedCharacterMessage = (char, shouldBe = "") => `'${char}' is not allowed here${shouldBe && ` (should be ${shouldBe})`}`;
var incompleteArrayTokenMessage = `Missing expected ']'`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/shift/operator/default.js
var emptyCollectionDefaults = {
  "[]": () => [],
  "{}": () => ({})
};
var emptyCollectionLiterals = keysOf(emptyCollectionDefaults);
var parseDefault = (s) => {
  const baseNode = s.unsetRoot();
  s.scanner.shiftUntilNonWhitespace();
  const emptyCollection = emptyCollectionLiterals.find((literal) => s.scanner.unscanned.startsWith(literal));
  if (emptyCollection !== undefined) {
    s.scanner.jumpForward(emptyCollection.length);
    return [baseNode, "=", emptyCollectionDefaults[emptyCollection]];
  }
  s.parseOperand();
  const defaultNode = s.unsetRoot();
  if (!defaultNode.hasKind("unit"))
    return s.error(writeNonLiteralDefaultMessage(defaultNode.expression));
  const defaultValue = defaultNode.unit instanceof Date ? () => new Date(defaultNode.unit) : defaultNode.unit;
  return [baseNode, "=", defaultValue];
};
var writeNonLiteralDefaultMessage = (defaultDef) => `Default value '${defaultDef}' must be a literal value`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/string.js
var parseString = (def, ctx) => {
  const aliasResolution = ctx.$.maybeResolveRoot(def);
  if (aliasResolution)
    return aliasResolution;
  if (def.endsWith("[]")) {
    const possibleElementResolution = ctx.$.maybeResolveRoot(def.slice(0, -2));
    if (possibleElementResolution)
      return possibleElementResolution.rawArray();
  }
  const s = new RuntimeState(new Scanner(def), ctx);
  const node = fullStringParse(s);
  if (s.finalizer === ">")
    throwParseError(writeUnexpectedCharacterMessage(">"));
  return node;
};
var fullStringParse = (s) => {
  s.parseOperand();
  let result = parseUntilFinalizer(s).root;
  if (!result) {
    return throwInternalError(`Root was unexpectedly unset after parsing string '${s.scanner.scanned}'`);
  }
  if (s.finalizer === "=")
    result = parseDefault(s);
  else if (s.finalizer === "?")
    result = [result, "?"];
  s.scanner.shiftUntilNonWhitespace();
  if (s.scanner.lookahead) {
    throwParseError(writeUnexpectedCharacterMessage(s.scanner.lookahead));
  }
  return result;
};
var parseUntilFinalizer = (s) => {
  while (s.finalizer === undefined)
    next(s);
  return s;
};
var next = (s) => s.hasRoot() ? s.parseOperator() : s.parseOperand();

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/reduce/dynamic.js
class RuntimeState {
  root;
  branches = {
    prefixes: [],
    leftBound: null,
    intersection: null,
    union: null,
    pipe: null
  };
  finalizer;
  groups = [];
  scanner;
  ctx;
  constructor(scanner, ctx) {
    this.scanner = scanner;
    this.ctx = ctx;
  }
  error(message) {
    return throwParseError(message);
  }
  hasRoot() {
    return this.root !== undefined;
  }
  setRoot(root) {
    this.root = root;
  }
  unsetRoot() {
    const value = this.root;
    this.root = undefined;
    return value;
  }
  constrainRoot(...args) {
    this.root = this.root.constrain(args[0], args[1]);
  }
  finalize(finalizer) {
    if (this.groups.length)
      return this.error(writeUnclosedGroupMessage(")"));
    this.finalizeBranches();
    this.finalizer = finalizer;
  }
  reduceLeftBound(limit, comparator) {
    const invertedComparator = invertedComparators[comparator];
    if (!isKeyOf(invertedComparator, minComparators))
      return this.error(writeUnpairableComparatorMessage(comparator));
    if (this.branches.leftBound) {
      return this.error(writeMultipleLeftBoundsMessage(this.branches.leftBound.limit, this.branches.leftBound.comparator, limit, invertedComparator));
    }
    this.branches.leftBound = {
      comparator: invertedComparator,
      limit
    };
  }
  finalizeBranches() {
    this.assertRangeUnset();
    if (this.branches.pipe) {
      this.pushRootToBranch("|>");
      this.root = this.branches.pipe;
      return;
    }
    if (this.branches.union) {
      this.pushRootToBranch("|");
      this.root = this.branches.union;
      return;
    }
    if (this.branches.intersection) {
      this.pushRootToBranch("&");
      this.root = this.branches.intersection;
      return;
    }
    this.applyPrefixes();
  }
  finalizeGroup() {
    this.finalizeBranches();
    const topBranchState = this.groups.pop();
    if (!topBranchState) {
      return this.error(writeUnmatchedGroupCloseMessage(")", this.scanner.unscanned));
    }
    this.branches = topBranchState;
  }
  addPrefix(prefix) {
    this.branches.prefixes.push(prefix);
  }
  applyPrefixes() {
    while (this.branches.prefixes.length) {
      const lastPrefix = this.branches.prefixes.pop();
      this.root = lastPrefix === "keyof" ? this.root.keyof() : throwInternalError(`Unexpected prefix '${lastPrefix}'`);
    }
  }
  pushRootToBranch(token) {
    this.assertRangeUnset();
    this.applyPrefixes();
    const root = this.root;
    this.root = undefined;
    this.branches.intersection = this.branches.intersection?.rawAnd(root) ?? root;
    if (token === "&")
      return;
    this.branches.union = this.branches.union?.rawOr(this.branches.intersection) ?? this.branches.intersection;
    this.branches.intersection = null;
    if (token === "|")
      return;
    this.branches.pipe = this.branches.pipe?.rawPipeOnce(this.branches.union) ?? this.branches.union;
    this.branches.union = null;
  }
  parseUntilFinalizer() {
    return parseUntilFinalizer(new RuntimeState(this.scanner, this.ctx));
  }
  parseOperator() {
    return parseOperator(this);
  }
  parseOperand() {
    return parseOperand(this);
  }
  assertRangeUnset() {
    if (this.branches.leftBound) {
      return this.error(writeOpenRangeMessage(this.branches.leftBound.limit, this.branches.leftBound.comparator));
    }
  }
  reduceGroupOpen() {
    this.groups.push(this.branches);
    this.branches = {
      prefixes: [],
      leftBound: null,
      union: null,
      intersection: null,
      pipe: null
    };
  }
  previousOperator() {
    return this.branches.leftBound?.comparator ?? this.branches.prefixes[this.branches.prefixes.length - 1] ?? (this.branches.intersection ? "&" : this.branches.union ? "|" : this.branches.pipe ? "|>" : undefined);
  }
  shiftedBy(count) {
    this.scanner.jumpForward(count);
    return this;
  }
}

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/generic.js
var emptyGenericParameterMessage = "An empty string is not a valid generic parameter name";
var parseGenericParamName = (scanner, result, ctx) => {
  scanner.shiftUntilNonWhitespace();
  const name = scanner.shiftUntilLookahead(terminatingChars);
  if (name === "") {
    if (scanner.lookahead === "" && result.length)
      return result;
    return throwParseError(emptyGenericParameterMessage);
  }
  scanner.shiftUntilNonWhitespace();
  return _parseOptionalConstraint(scanner, name, result, ctx);
};
var extendsToken = "extends ";
var _parseOptionalConstraint = (scanner, name, result, ctx) => {
  scanner.shiftUntilNonWhitespace();
  if (scanner.unscanned.startsWith(extendsToken))
    scanner.jumpForward(extendsToken.length);
  else {
    if (scanner.lookahead === ",")
      scanner.shift();
    result.push(name);
    return parseGenericParamName(scanner, result, ctx);
  }
  const s = parseUntilFinalizer(new RuntimeState(scanner, ctx));
  result.push([name, s.root]);
  return parseGenericParamName(scanner, result, ctx);
};
// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/fn.js
class InternalFnParser extends Callable {
  constructor($) {
    const parse = (...signature) => {
      const returnOperatorIndex = signature.indexOf(":");
      const lastParamIndex = returnOperatorIndex === -1 ? signature.length - 1 : returnOperatorIndex - 1;
      const paramDefs = signature.slice(0, lastParamIndex + 1);
      const paramTuple = $.parse(paramDefs).assertHasKind("intersection");
      let returnType = $.intrinsic.unknown;
      if (returnOperatorIndex !== -1) {
        if (returnOperatorIndex !== signature.length - 2)
          return throwParseError(badFnReturnTypeMessage);
        returnType = $.parse(signature[returnOperatorIndex + 1]);
      }
      return (impl) => new InternalTypedFn(impl, paramTuple, returnType);
    };
    const attach = {
      $,
      raw: parse
    };
    super(parse, { attach });
  }
}

class InternalTypedFn extends Callable {
  raw;
  params;
  returns;
  expression;
  constructor(raw, params, returns) {
    const typedName = `typed ${raw.name}`;
    const typed = {
      [typedName]: (...args) => {
        const validatedArgs = params.assert(args);
        const returned = raw(...validatedArgs);
        return returns.assert(returned);
      }
    }[typedName];
    super(typed);
    this.raw = raw;
    this.params = params;
    this.returns = returns;
    let argsExpression = params.expression;
    if (argsExpression[0] === "[" && argsExpression[argsExpression.length - 1] === "]")
      argsExpression = argsExpression.slice(1, -1);
    else if (argsExpression.endsWith("[]"))
      argsExpression = `...${argsExpression}`;
    this.expression = `(${argsExpression}) => ${returns?.expression ?? "unknown"}`;
  }
}
var badFnReturnTypeMessage = `":" must be followed by exactly one return type e.g:
fn("string", ":", "number")(s => s.length)`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/match.js
class InternalMatchParser extends Callable {
  $;
  constructor($) {
    super((...args) => new InternalChainedMatchParser($)(...args), {
      bind: $
    });
    this.$ = $;
  }
  in(def) {
    return new InternalChainedMatchParser(this.$, def === undefined ? undefined : this.$.parse(def));
  }
  at(key, cases) {
    return new InternalChainedMatchParser(this.$).at(key, cases);
  }
  case(when, then) {
    return new InternalChainedMatchParser(this.$).case(when, then);
  }
}

class InternalChainedMatchParser extends Callable {
  $;
  in;
  key;
  branches = [];
  constructor($, In) {
    super((cases) => this.caseEntries(Object.entries(cases).map(([k, v]) => k === "default" ? [k, v] : [this.$.parse(k), v])));
    this.$ = $;
    this.in = In;
  }
  at(key, cases) {
    if (this.key)
      throwParseError(doubleAtMessage);
    if (this.branches.length)
      throwParseError(chainedAtMessage);
    this.key = key;
    return cases ? this.match(cases) : this;
  }
  case(def, resolver) {
    return this.caseEntry(this.$.parse(def), resolver);
  }
  caseEntry(node, resolver) {
    const wrappableNode = this.key ? this.$.parse({ [this.key]: node }) : node;
    const branch = wrappableNode.pipe(resolver);
    this.branches.push(branch);
    return this;
  }
  match(cases) {
    return this(cases);
  }
  strings(cases) {
    return this.caseEntries(Object.entries(cases).map(([k, v]) => k === "default" ? [k, v] : [this.$.node("unit", { unit: k }), v]));
  }
  caseEntries(entries) {
    for (let i = 0;i < entries.length; i++) {
      const [k, v] = entries[i];
      if (k === "default") {
        if (i !== entries.length - 1) {
          throwParseError(`default may only be specified as the last key of a switch definition`);
        }
        return this.default(v);
      }
      if (typeof v !== "function") {
        return throwParseError(`Value for case "${k}" must be a function (was ${domainOf(v)})`);
      }
      this.caseEntry(k, v);
    }
    return this;
  }
  default(defaultCase) {
    if (typeof defaultCase === "function")
      this.case(intrinsic.unknown, defaultCase);
    const schema = {
      branches: this.branches,
      ordered: true
    };
    if (defaultCase === "never" || defaultCase === "assert")
      schema.meta = { onFail: throwOnDefault };
    const cases = this.$.node("union", schema);
    if (!this.in)
      return this.$.finalize(cases);
    let inputValidatedCases = this.in.pipe(cases);
    if (defaultCase === "never" || defaultCase === "assert") {
      inputValidatedCases = inputValidatedCases.configureReferences({
        onFail: throwOnDefault
      }, "self");
    }
    return this.$.finalize(inputValidatedCases);
  }
}
var throwOnDefault = (errors) => errors.throw();
var chainedAtMessage = `A key matcher must be specified before the first case i.e. match.at('foo') or match.in<object>().at('bar')`;
var doubleAtMessage = `At most one key matcher may be specified per expression`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/property.js
var parseProperty = (def, ctx) => {
  if (isArray(def)) {
    if (def[1] === "=")
      return [ctx.$.parseOwnDefinitionFormat(def[0], ctx), "=", def[2]];
    if (def[1] === "?")
      return [ctx.$.parseOwnDefinitionFormat(def[0], ctx), "?"];
  }
  return parseInnerDefinition(def, ctx);
};
var invalidOptionalKeyKindMessage = `Only required keys may make their values optional, e.g. { [mySymbol]: ['number', '?'] }`;
var invalidDefaultableKeyKindMessage = `Only required keys may specify default values, e.g. { value: 'number = 0' }`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/objectLiteral.js
var parseObjectLiteral = (def, ctx) => {
  let spread;
  const structure = {};
  const defEntries = stringAndSymbolicEntriesOf(def);
  for (const [k, v] of defEntries) {
    const parsedKey = preparseKey(k);
    if (parsedKey.kind === "spread") {
      if (!isEmptyObject(structure))
        return throwParseError(nonLeadingSpreadError);
      const operand = ctx.$.parseOwnDefinitionFormat(v, ctx);
      if (operand.equals(intrinsic.object))
        continue;
      if (!operand.hasKind("intersection") || !operand.basis?.equals(intrinsic.object)) {
        return throwParseError(writeInvalidSpreadTypeMessage(operand.expression));
      }
      spread = operand.structure;
      continue;
    }
    if (parsedKey.kind === "undeclared") {
      if (v !== "reject" && v !== "delete" && v !== "ignore")
        throwParseError(writeInvalidUndeclaredBehaviorMessage(v));
      structure.undeclared = v;
      continue;
    }
    const parsedValue = parseProperty(v, ctx);
    const parsedEntryKey = parsedKey;
    if (parsedKey.kind === "required") {
      if (!isArray(parsedValue)) {
        appendNamedProp(structure, "required", {
          key: parsedKey.normalized,
          value: parsedValue
        }, ctx);
      } else {
        appendNamedProp(structure, "optional", parsedValue[1] === "=" ? {
          key: parsedKey.normalized,
          value: parsedValue[0],
          default: parsedValue[2]
        } : {
          key: parsedKey.normalized,
          value: parsedValue[0]
        }, ctx);
      }
      continue;
    }
    if (isArray(parsedValue)) {
      if (parsedValue[1] === "?")
        throwParseError(invalidOptionalKeyKindMessage);
      if (parsedValue[1] === "=")
        throwParseError(invalidDefaultableKeyKindMessage);
    }
    if (parsedKey.kind === "optional") {
      appendNamedProp(structure, "optional", {
        key: parsedKey.normalized,
        value: parsedValue
      }, ctx);
      continue;
    }
    const signature = ctx.$.parseOwnDefinitionFormat(parsedEntryKey.normalized, ctx);
    const normalized = normalizeIndex(signature, parsedValue, ctx.$);
    if (normalized.index)
      structure.index = append(structure.index, normalized.index);
    if (normalized.required)
      structure.required = append(structure.required, normalized.required);
  }
  const structureNode = ctx.$.node("structure", structure);
  return ctx.$.parseSchema({
    domain: "object",
    structure: spread?.merge(structureNode) ?? structureNode
  });
};
var appendNamedProp = (structure, kind, inner, ctx) => {
  structure[kind] = append(structure[kind], ctx.$.node(kind, inner));
};
var writeInvalidUndeclaredBehaviorMessage = (actual) => `Value of '+' key must be 'reject', 'delete', or 'ignore' (was ${printable(actual)})`;
var nonLeadingSpreadError = "Spread operator may only be used as the first key in an object";
var preparseKey = (key) => typeof key === "symbol" ? { kind: "required", normalized: key } : key[key.length - 1] === "?" ? key[key.length - 2] === Backslash ? { kind: "required", normalized: `${key.slice(0, -2)}?` } : {
  kind: "optional",
  normalized: key.slice(0, -1)
} : key[0] === "[" && key[key.length - 1] === "]" ? { kind: "index", normalized: key.slice(1, -1) } : key[0] === Backslash && key[1] === "[" && key[key.length - 1] === "]" ? { kind: "required", normalized: key.slice(1) } : key === "..." ? { kind: "spread" } : key === "+" ? { kind: "undeclared" } : {
  kind: "required",
  normalized: key === "\\..." ? "..." : key === "\\+" ? "+" : key
};
var writeInvalidSpreadTypeMessage = (def) => `Spread operand must resolve to an object literal type (was ${def})`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/tupleExpressions.js
var maybeParseTupleExpression = (def, ctx) => isIndexZeroExpression(def) ? indexZeroParsers[def[0]](def, ctx) : isIndexOneExpression(def) ? indexOneParsers[def[1]](def, ctx) : null;
var parseKeyOfTuple = (def, ctx) => ctx.$.parseOwnDefinitionFormat(def[1], ctx).keyof();
var parseBranchTuple = (def, ctx) => {
  if (def[2] === undefined)
    return throwParseError(writeMissingRightOperandMessage(def[1], ""));
  const l = ctx.$.parseOwnDefinitionFormat(def[0], ctx);
  const r = ctx.$.parseOwnDefinitionFormat(def[2], ctx);
  if (def[1] === "|")
    return ctx.$.node("union", { branches: [l, r] });
  const result = def[1] === "&" ? intersectNodesRoot(l, r, ctx.$) : pipeNodesRoot(l, r, ctx.$);
  if (result instanceof Disjoint)
    return result.throw();
  return result;
};
var parseArrayTuple = (def, ctx) => ctx.$.parseOwnDefinitionFormat(def[0], ctx).rawArray();
var parseMorphTuple = (def, ctx) => {
  if (typeof def[2] !== "function") {
    return throwParseError(writeMalformedFunctionalExpressionMessage("=>", def[2]));
  }
  return ctx.$.parseOwnDefinitionFormat(def[0], ctx).pipe(def[2]);
};
var writeMalformedFunctionalExpressionMessage = (operator, value) => `${operator === ":" ? "Narrow" : "Morph"} expression requires a function following '${operator}' (was ${typeof value})`;
var parseNarrowTuple = (def, ctx) => {
  if (typeof def[2] !== "function") {
    return throwParseError(writeMalformedFunctionalExpressionMessage(":", def[2]));
  }
  return ctx.$.parseOwnDefinitionFormat(def[0], ctx).constrain("predicate", def[2]);
};
var parseMetaTuple = (def, ctx) => ctx.$.parseOwnDefinitionFormat(def[0], ctx).configure(def[2], def[3]);
var defineIndexOneParsers = (parsers) => parsers;
var postfixParsers = defineIndexOneParsers({
  "[]": parseArrayTuple,
  "?": () => throwParseError(shallowOptionalMessage)
});
var infixParsers = defineIndexOneParsers({
  "|": parseBranchTuple,
  "&": parseBranchTuple,
  ":": parseNarrowTuple,
  "=>": parseMorphTuple,
  "|>": parseBranchTuple,
  "@": parseMetaTuple,
  "=": () => throwParseError(shallowDefaultableMessage)
});
var indexOneParsers = { ...postfixParsers, ...infixParsers };
var isIndexOneExpression = (def) => indexOneParsers[def[1]] !== undefined;
var defineIndexZeroParsers = (parsers) => parsers;
var indexZeroParsers = defineIndexZeroParsers({
  keyof: parseKeyOfTuple,
  instanceof: (def, ctx) => {
    if (typeof def[1] !== "function") {
      return throwParseError(writeInvalidConstructorMessage(objectKindOrDomainOf(def[1])));
    }
    const branches = def.slice(1).map((ctor) => typeof ctor === "function" ? ctx.$.node("proto", { proto: ctor }) : throwParseError(writeInvalidConstructorMessage(objectKindOrDomainOf(ctor))));
    return branches.length === 1 ? branches[0] : ctx.$.node("union", { branches });
  },
  "===": (def, ctx) => ctx.$.units(def.slice(1))
});
var isIndexZeroExpression = (def) => indexZeroParsers[def[0]] !== undefined;
var writeInvalidConstructorMessage = (actual) => `Expected a constructor following 'instanceof' operator (was ${actual})`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/tupleLiteral.js
var parseTupleLiteral = (def, ctx) => {
  let sequences = [{}];
  let i = 0;
  while (i < def.length) {
    let spread = false;
    if (def[i] === "..." && i < def.length - 1) {
      spread = true;
      i++;
    }
    const parsedProperty = parseProperty(def[i], ctx);
    const [valueNode, operator, possibleDefaultValue] = !isArray(parsedProperty) ? [parsedProperty] : parsedProperty;
    i++;
    if (spread) {
      if (!valueNode.extends($ark.intrinsic.Array))
        return throwParseError(writeNonArraySpreadMessage(valueNode.expression));
      sequences = sequences.flatMap((base) => valueNode.distribute((branch) => appendSpreadBranch(makeRootAndArrayPropertiesMutable(base), branch)));
    } else {
      sequences = sequences.map((base) => {
        if (operator === "?")
          return appendOptionalElement(base, valueNode);
        if (operator === "=")
          return appendDefaultableElement(base, valueNode, possibleDefaultValue);
        return appendRequiredElement(base, valueNode);
      });
    }
  }
  return ctx.$.parseSchema(sequences.map((sequence) => isEmptyObject(sequence) ? {
    proto: Array,
    exactLength: 0
  } : {
    proto: Array,
    sequence
  }));
};
var appendRequiredElement = (base, element) => {
  if (base.defaultables || base.optionals) {
    return throwParseError(base.variadic ? postfixAfterOptionalOrDefaultableMessage : requiredPostOptionalMessage);
  }
  if (base.variadic) {
    base.postfix = append(base.postfix, element);
  } else {
    base.prefix = append(base.prefix, element);
  }
  return base;
};
var appendOptionalElement = (base, element) => {
  if (base.variadic)
    return throwParseError(optionalOrDefaultableAfterVariadicMessage);
  base.optionals = append(base.optionals, element);
  return base;
};
var appendDefaultableElement = (base, element, value) => {
  if (base.variadic)
    return throwParseError(optionalOrDefaultableAfterVariadicMessage);
  if (base.optionals)
    return throwParseError(defaultablePostOptionalMessage);
  base.defaultables = append(base.defaultables, [[element, value]]);
  return base;
};
var appendVariadicElement = (base, element) => {
  if (base.postfix)
    throwParseError(multipleVariadicMesage);
  if (base.variadic) {
    if (!base.variadic.equals(element)) {
      throwParseError(multipleVariadicMesage);
    }
  } else {
    base.variadic = element.internal;
  }
  return base;
};
var appendSpreadBranch = (base, branch) => {
  const spread = branch.select({ method: "find", kind: "sequence" });
  if (!spread) {
    return appendVariadicElement(base, $ark.intrinsic.unknown);
  }
  if (spread.prefix)
    for (const node of spread.prefix)
      appendRequiredElement(base, node);
  if (spread.optionals)
    for (const node of spread.optionals)
      appendOptionalElement(base, node);
  if (spread.variadic)
    appendVariadicElement(base, spread.variadic);
  if (spread.postfix)
    for (const node of spread.postfix)
      appendRequiredElement(base, node);
  return base;
};
var writeNonArraySpreadMessage = (operand) => `Spread element must be an array (was ${operand})`;
var multipleVariadicMesage = "A tuple may have at most one variadic element";
var requiredPostOptionalMessage = "A required element may not follow an optional element";
var optionalOrDefaultableAfterVariadicMessage = "An optional element may not follow a variadic element";
var defaultablePostOptionalMessage = "A defaultable element may not follow an optional element without a default";

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/parser/definition.js
var parseCache = new WeakMap;
var parseInnerDefinition = (def, ctx) => {
  if (typeof def === "string") {
    if (ctx.args && Object.keys(ctx.args).some((k) => def.includes(k))) {
      return parseString(def, ctx);
    }
    let scopeCache = parseCache.get(ctx.$);
    if (!scopeCache) {
      scopeCache = {};
      parseCache.set(ctx.$, scopeCache);
    }
    return scopeCache[def] ??= parseString(def, ctx);
  }
  return hasDomain(def, "object") ? parseObject(def, ctx) : throwParseError(writeBadDefinitionTypeMessage(domainOf(def)));
};
var parseObject = (def, ctx) => {
  const objectKind = objectKindOf(def);
  switch (objectKind) {
    case undefined:
      if (hasArkKind(def, "root"))
        return def;
      if ("~standard" in def)
        return parseStandardSchema(def, ctx);
      return parseObjectLiteral(def, ctx);
    case "Array":
      return parseTuple(def, ctx);
    case "RegExp":
      return ctx.$.node("intersection", {
        domain: "string",
        pattern: def
      }, { prereduced: true });
    case "Function": {
      const resolvedDef = isThunk(def) ? def() : def;
      if (hasArkKind(resolvedDef, "root"))
        return resolvedDef;
      return throwParseError(writeBadDefinitionTypeMessage("Function"));
    }
    default:
      return throwParseError(writeBadDefinitionTypeMessage(objectKind ?? printable(def)));
  }
};
var parseStandardSchema = (def, ctx) => ctx.$.intrinsic.unknown.pipe((v, ctx) => {
  const result = def["~standard"].validate(v);
  if (!result.issues)
    return result.value;
  for (const { message, path } of result.issues) {
    if (path) {
      if (path.length) {
        ctx.error({
          problem: uncapitalize(message),
          relativePath: path.map((k) => typeof k === "object" ? k.key : k)
        });
      } else {
        ctx.error({
          message
        });
      }
    } else {
      ctx.error({
        message
      });
    }
  }
});
var parseTuple = (def, ctx) => maybeParseTupleExpression(def, ctx) ?? parseTupleLiteral(def, ctx);
var writeBadDefinitionTypeMessage = (actual) => `Type definitions must be strings or objects (was ${actual})`;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/type.js
class InternalTypeParser extends Callable {
  constructor($) {
    const attach = Object.assign({
      errors: ArkErrors,
      hkt: Hkt,
      $,
      raw: $.parse,
      module: $.constructor.module,
      scope: $.constructor.scope,
      declare: $.declare,
      define: $.define,
      match: $.match,
      generic: $.generic,
      schema: $.schema,
      keywords: $.ambient,
      unit: $.unit,
      enumerated: $.enumerated,
      instanceOf: $.instanceOf,
      valueOf: $.valueOf,
      or: $.or,
      and: $.and,
      merge: $.merge,
      pipe: $.pipe,
      fn: $.fn
    }, $.ambientAttachments);
    super((...args) => {
      if (args.length === 1) {
        return $.parse(args[0]);
      }
      if (args.length === 2 && typeof args[0] === "string" && args[0][0] === "<" && args[0][args[0].length - 1] === ">") {
        const paramString = args[0].slice(1, -1);
        const params = $.parseGenericParams(paramString, {});
        return new GenericRoot(params, args[1], $, $, null);
      }
      return $.parse(args);
    }, {
      attach
    });
  }
}

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/scope.js
var $arkTypeRegistry = $ark;

class InternalScope extends BaseScope {
  get ambientAttachments() {
    if (!$arkTypeRegistry.typeAttachments)
      return;
    return this.cacheGetter("ambientAttachments", flatMorph($arkTypeRegistry.typeAttachments, (k, v) => [
      k,
      this.bindReference(v)
    ]));
  }
  preparseOwnAliasEntry(alias, def) {
    const firstParamIndex = alias.indexOf("<");
    if (firstParamIndex === -1) {
      if (hasArkKind(def, "module") || hasArkKind(def, "generic"))
        return [alias, def];
      const qualifiedName = this.name === "ark" ? alias : alias === "root" ? this.name : `${this.name}.${alias}`;
      const config = this.resolvedConfig.keywords?.[qualifiedName];
      if (config)
        def = [def, "@", config];
      return [alias, def];
    }
    if (alias[alias.length - 1] !== ">") {
      throwParseError(`'>' must be the last character of a generic declaration in a scope`);
    }
    const name = alias.slice(0, firstParamIndex);
    const paramString = alias.slice(firstParamIndex + 1, -1);
    return [
      name,
      () => {
        const params = this.parseGenericParams(paramString, { alias: name });
        const generic = parseGeneric(params, def, this);
        return generic;
      }
    ];
  }
  parseGenericParams(def, opts) {
    return parseGenericParamName(new Scanner(def), [], this.createParseContext({
      ...opts,
      def,
      prefix: "generic"
    }));
  }
  normalizeRootScopeValue(resolution) {
    if (isThunk(resolution) && !hasArkKind(resolution, "generic"))
      return resolution();
    return resolution;
  }
  preparseOwnDefinitionFormat(def, opts) {
    return {
      ...opts,
      def,
      prefix: opts.alias ?? "type"
    };
  }
  parseOwnDefinitionFormat(def, ctx) {
    const isScopeAlias = ctx.alias && ctx.alias in this.aliases;
    if (!isScopeAlias && !ctx.args)
      ctx.args = { this: ctx.id };
    const result = parseInnerDefinition(def, ctx);
    if (isArray(result)) {
      if (result[1] === "=")
        return throwParseError(shallowDefaultableMessage);
      if (result[1] === "?")
        return throwParseError(shallowOptionalMessage);
    }
    return result;
  }
  unit = (value) => this.units([value]);
  valueOf = (tsEnum) => this.units(enumValues(tsEnum));
  enumerated = (...values) => this.units(values);
  instanceOf = (ctor) => this.node("proto", { proto: ctor }, { prereduced: true });
  or = (...defs) => this.schema(defs.map((def) => this.parse(def)));
  and = (...defs) => defs.reduce((node, def) => node.and(this.parse(def)), this.intrinsic.unknown);
  merge = (...defs) => defs.reduce((node, def) => node.merge(this.parse(def)), this.intrinsic.object);
  pipe = (...morphs) => this.intrinsic.unknown.pipe(...morphs);
  fn = new InternalFnParser(this);
  match = new InternalMatchParser(this);
  declare = () => ({
    type: this.type
  });
  define(def) {
    return def;
  }
  type = new InternalTypeParser(this);
  static scope = (def, config = {}) => new InternalScope(def, config);
  static module = (def, config = {}) => InternalScope.scope(def, config).export();
}
var scope2 = Object.assign(InternalScope.scope, {
  define: (def) => def
});
var Scope = InternalScope;

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/builtins.js
class MergeHkt extends Hkt {
  description = 'merge an object\'s properties onto another like `Merge(User, { isAdmin: "true" })`';
}
var Merge = genericNode(["base", intrinsic.object], ["props", intrinsic.object])((args) => args.base.merge(args.props), MergeHkt);
var arkBuiltins = Scope.module({
  Key: intrinsic.key,
  Merge
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/Array.js
class liftFromHkt extends Hkt {
}
var liftFrom = genericNode("element")((args) => {
  const nonArrayElement = args.element.exclude(intrinsic.Array);
  const lifted = nonArrayElement.array();
  return nonArrayElement.rawOr(lifted).pipe(liftArray).distribute((branch) => branch.assertHasKind("morph").declareOut(lifted), rootSchema);
}, liftFromHkt);
var arkArray = Scope.module({
  root: intrinsic.Array,
  readonly: "root",
  index: intrinsic.nonNegativeIntegerString,
  liftFrom
}, {
  name: "Array"
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/FormData.js
var value = rootSchema(["string", registry.FileConstructor]);
var parsedFormDataValue = value.rawOr(value.array());
var parsed = rootSchema({
  meta: "an object representing parsed form data",
  domain: "object",
  index: {
    signature: "string",
    value: parsedFormDataValue
  }
});
var arkFormData = Scope.module({
  root: ["instanceof", FormData],
  value,
  parsed,
  parse: rootSchema({
    in: FormData,
    morphs: (data) => {
      const result = {};
      for (const [k, v] of data) {
        if (k in result) {
          const existing = result[k];
          if (typeof existing === "string" || existing instanceof registry.FileConstructor)
            result[k] = [existing, v];
          else
            existing.push(v);
        } else
          result[k] = v;
      }
      return result;
    },
    declaredOut: parsed
  })
}, {
  name: "FormData"
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/TypedArray.js
var TypedArray = Scope.module({
  Int8: ["instanceof", Int8Array],
  Uint8: ["instanceof", Uint8Array],
  Uint8Clamped: ["instanceof", Uint8ClampedArray],
  Int16: ["instanceof", Int16Array],
  Uint16: ["instanceof", Uint16Array],
  Int32: ["instanceof", Int32Array],
  Uint32: ["instanceof", Uint32Array],
  Float32: ["instanceof", Float32Array],
  Float64: ["instanceof", Float64Array],
  BigInt64: ["instanceof", BigInt64Array],
  BigUint64: ["instanceof", BigUint64Array]
}, {
  name: "TypedArray"
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/constructors.js
var omittedPrototypes = {
  Boolean: 1,
  Number: 1,
  String: 1
};
var arkPrototypes = Scope.module({
  ...flatMorph({ ...ecmascriptConstructors, ...platformConstructors }, (k, v) => (k in omittedPrototypes) ? [] : [k, ["instanceof", v]]),
  Array: arkArray,
  TypedArray,
  FormData: arkFormData
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/number.js
var epoch = rootSchema({
  domain: {
    domain: "number",
    meta: "a number representing a Unix timestamp"
  },
  divisor: {
    rule: 1,
    meta: `an integer representing a Unix timestamp`
  },
  min: {
    rule: -8640000000000000,
    meta: `a Unix timestamp after -8640000000000000`
  },
  max: {
    rule: 8640000000000000,
    meta: "a Unix timestamp before 8640000000000000"
  },
  meta: "an integer representing a safe Unix timestamp"
});
var integer = rootSchema({
  domain: "number",
  divisor: 1
});
var number = Scope.module({
  root: intrinsic.number,
  integer,
  epoch,
  safe: rootSchema({
    domain: {
      domain: "number",
      numberAllowsNaN: false
    },
    min: Number.MIN_SAFE_INTEGER,
    max: Number.MAX_SAFE_INTEGER
  }),
  NaN: ["===", Number.NaN],
  Infinity: ["===", Number.POSITIVE_INFINITY],
  NegativeInfinity: ["===", Number.NEGATIVE_INFINITY]
}, {
  name: "number"
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/string.js
var regexStringNode = (regex, description, jsonSchemaFormat) => {
  const schema = {
    domain: "string",
    pattern: {
      rule: regex.source,
      flags: regex.flags,
      meta: description
    }
  };
  if (jsonSchemaFormat)
    schema.meta = { format: jsonSchemaFormat };
  return node("intersection", schema);
};
var stringIntegerRoot = regexStringNode(wellFormedIntegerMatcher, "a well-formed integer string");
var stringInteger = Scope.module({
  root: stringIntegerRoot,
  parse: rootSchema({
    in: stringIntegerRoot,
    morphs: (s, ctx) => {
      const parsed = Number.parseInt(s);
      return Number.isSafeInteger(parsed) ? parsed : ctx.error("an integer in the range Number.MIN_SAFE_INTEGER to Number.MAX_SAFE_INTEGER");
    },
    declaredOut: intrinsic.integer
  })
}, {
  name: "string.integer"
});
var hex = regexStringNode(/^[\dA-Fa-f]+$/, "hex characters only");
var base58 = regexStringNode(/^[1-9A-HJ-NP-Za-km-z]+$/, "base58-encoded");
var base64 = Scope.module({
  root: regexStringNode(/^(?:[\d+/A-Za-z]{4})*(?:[\d+/A-Za-z]{2}==|[\d+/A-Za-z]{3}=)?$/, "base64-encoded"),
  url: regexStringNode(/^(?:[\w-]{4})*(?:[\w-]{2}(?:==|%3D%3D)?|[\w-]{3}(?:=|%3D)?)?$/, "base64url-encoded")
}, {
  name: "string.base64"
});
var preformattedCapitalize = regexStringNode(/^[A-Z].*$/, "capitalized");
var capitalize2 = Scope.module({
  root: rootSchema({
    in: "string",
    morphs: (s) => s.charAt(0).toUpperCase() + s.slice(1),
    declaredOut: preformattedCapitalize
  }),
  preformatted: preformattedCapitalize
}, {
  name: "string.capitalize"
});
var isLuhnValid = (creditCardInput) => {
  const sanitized = creditCardInput.replace(/[ -]+/g, "");
  let sum = 0;
  let digit;
  let tmpNum;
  let shouldDouble = false;
  for (let i = sanitized.length - 1;i >= 0; i--) {
    digit = sanitized.substring(i, i + 1);
    tmpNum = Number.parseInt(digit, 10);
    if (shouldDouble) {
      tmpNum *= 2;
      sum += tmpNum >= 10 ? tmpNum % 10 + 1 : tmpNum;
    } else
      sum += tmpNum;
    shouldDouble = !shouldDouble;
  }
  return !!(sum % 10 === 0 ? sanitized : false);
};
var creditCardMatcher = /^(?:4\d{12}(?:\d{3,6})?|5[1-5]\d{14}|(222[1-9]|22[3-9]\d|2[3-6]\d{2}|27[01]\d|2720)\d{12}|6(?:011|5\d\d)\d{12,15}|3[47]\d{13}|3(?:0[0-5]|[68]\d)\d{11}|(?:2131|1800|35\d{3})\d{11}|6[27]\d{14}|^(81\d{14,17}))$/;
var creditCard = rootSchema({
  domain: "string",
  pattern: {
    meta: "a credit card number",
    rule: creditCardMatcher.source
  },
  predicate: {
    meta: "a credit card number",
    predicate: isLuhnValid
  }
});
var iso8601Matcher = /^([+-]?\d{4}(?!\d{2}\b))((-?)((0[1-9]|1[0-2])(\3([12]\d|0[1-9]|3[01]))?|W([0-4]\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\d|[12]\d{2}|3([0-5]\d|6[1-6])))(T((([01]\d|2[0-3])((:?)[0-5]\d)?|24:?00)([,.]\d+(?!:))?)?(\17[0-5]\d([,.]\d+)?)?([Zz]|([+-])([01]\d|2[0-3]):?([0-5]\d)?)?)?)?$/;
var isParsableDate = (s) => !Number.isNaN(new Date(s).valueOf());
var parsableDate = rootSchema({
  domain: "string",
  predicate: {
    meta: "a parsable date",
    predicate: isParsableDate
  }
}).assertHasKind("intersection");
var epochRoot = stringInteger.root.internal.narrow((s, ctx) => {
  const n = Number.parseInt(s);
  const out = number.epoch(n);
  if (out instanceof ArkErrors) {
    ctx.errors.merge(out);
    return false;
  }
  return true;
}).configure({
  description: "an integer string representing a safe Unix timestamp"
}, "self").assertHasKind("intersection");
var epoch2 = Scope.module({
  root: epochRoot,
  parse: rootSchema({
    in: epochRoot,
    morphs: (s) => new Date(Number.parseInt(s)),
    declaredOut: intrinsic.Date
  })
}, {
  name: "string.date.epoch"
});
var isoRoot = regexStringNode(iso8601Matcher, "an ISO 8601 (YYYY-MM-DDTHH:mm:ss.sssZ) date").internal.assertHasKind("intersection");
var iso = Scope.module({
  root: isoRoot,
  parse: rootSchema({
    in: isoRoot,
    morphs: (s) => new Date(s),
    declaredOut: intrinsic.Date
  })
}, {
  name: "string.date.iso"
});
var stringDate = Scope.module({
  root: parsableDate,
  parse: rootSchema({
    declaredIn: parsableDate,
    in: "string",
    morphs: (s, ctx) => {
      const date = new Date(s);
      if (Number.isNaN(date.valueOf()))
        return ctx.error("a parsable date");
      return date;
    },
    declaredOut: intrinsic.Date
  }),
  iso,
  epoch: epoch2
}, {
  name: "string.date"
});
var email = regexStringNode(/^[\w%+.-]+@[\d.A-Za-z-]+\.[A-Za-z]{2,}$/, "an email address", "email");
var ipv4Segment = "(?:[0-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-5])";
var ipv4Address = `(${ipv4Segment}[.]){3}${ipv4Segment}`;
var ipv4Matcher = new RegExp(`^${ipv4Address}$`);
var ipv6Segment = "(?:[0-9a-fA-F]{1,4})";
var ipv6Matcher = new RegExp("^(" + `(?:${ipv6Segment}:){7}(?:${ipv6Segment}|:)|` + `(?:${ipv6Segment}:){6}(?:${ipv4Address}|:${ipv6Segment}|:)|` + `(?:${ipv6Segment}:){5}(?::${ipv4Address}|(:${ipv6Segment}){1,2}|:)|` + `(?:${ipv6Segment}:){4}(?:(:${ipv6Segment}){0,1}:${ipv4Address}|(:${ipv6Segment}){1,3}|:)|` + `(?:${ipv6Segment}:){3}(?:(:${ipv6Segment}){0,2}:${ipv4Address}|(:${ipv6Segment}){1,4}|:)|` + `(?:${ipv6Segment}:){2}(?:(:${ipv6Segment}){0,3}:${ipv4Address}|(:${ipv6Segment}){1,5}|:)|` + `(?:${ipv6Segment}:){1}(?:(:${ipv6Segment}){0,4}:${ipv4Address}|(:${ipv6Segment}){1,6}|:)|` + `(?::((?::${ipv6Segment}){0,5}:${ipv4Address}|(?::${ipv6Segment}){1,7}|:))` + ")(%[0-9a-zA-Z.]{1,})?$");
var ip = Scope.module({
  root: ["v4 | v6", "@", "an IP address"],
  v4: regexStringNode(ipv4Matcher, "an IPv4 address", "ipv4"),
  v6: regexStringNode(ipv6Matcher, "an IPv6 address", "ipv6")
}, {
  name: "string.ip"
});
var jsonStringDescription = "a JSON string";
var writeJsonSyntaxErrorProblem = (error) => {
  if (!(error instanceof SyntaxError))
    throw error;
  return `must be ${jsonStringDescription} (${error})`;
};
var jsonRoot = rootSchema({
  meta: jsonStringDescription,
  domain: "string",
  predicate: {
    meta: jsonStringDescription,
    predicate: (s, ctx) => {
      try {
        JSON.parse(s);
        return true;
      } catch (e) {
        return ctx.reject({
          code: "predicate",
          expected: jsonStringDescription,
          problem: writeJsonSyntaxErrorProblem(e)
        });
      }
    }
  }
});
var parseJson = (s, ctx) => {
  if (s.length === 0) {
    return ctx.error({
      code: "predicate",
      expected: jsonStringDescription,
      actual: "empty"
    });
  }
  try {
    return JSON.parse(s);
  } catch (e) {
    return ctx.error({
      code: "predicate",
      expected: jsonStringDescription,
      problem: writeJsonSyntaxErrorProblem(e)
    });
  }
};
var json = Scope.module({
  root: jsonRoot,
  parse: rootSchema({
    meta: "safe JSON string parser",
    in: "string",
    morphs: parseJson,
    declaredOut: intrinsic.jsonObject
  })
}, {
  name: "string.json"
});
var preformattedLower = regexStringNode(/^[a-z]*$/, "only lowercase letters");
var lower = Scope.module({
  root: rootSchema({
    in: "string",
    morphs: (s) => s.toLowerCase(),
    declaredOut: preformattedLower
  }),
  preformatted: preformattedLower
}, {
  name: "string.lower"
});
var normalizedForms = ["NFC", "NFD", "NFKC", "NFKD"];
var preformattedNodes = flatMorph(normalizedForms, (i, form) => [
  form,
  rootSchema({
    domain: "string",
    predicate: (s) => s.normalize(form) === s,
    meta: `${form}-normalized unicode`
  })
]);
var normalizeNodes = flatMorph(normalizedForms, (i, form) => [
  form,
  rootSchema({
    in: "string",
    morphs: (s) => s.normalize(form),
    declaredOut: preformattedNodes[form]
  })
]);
var NFC = Scope.module({
  root: normalizeNodes.NFC,
  preformatted: preformattedNodes.NFC
}, {
  name: "string.normalize.NFC"
});
var NFD = Scope.module({
  root: normalizeNodes.NFD,
  preformatted: preformattedNodes.NFD
}, {
  name: "string.normalize.NFD"
});
var NFKC = Scope.module({
  root: normalizeNodes.NFKC,
  preformatted: preformattedNodes.NFKC
}, {
  name: "string.normalize.NFKC"
});
var NFKD = Scope.module({
  root: normalizeNodes.NFKD,
  preformatted: preformattedNodes.NFKD
}, {
  name: "string.normalize.NFKD"
});
var normalize = Scope.module({
  root: "NFC",
  NFC,
  NFD,
  NFKC,
  NFKD
}, {
  name: "string.normalize"
});
var numericRoot = regexStringNode(numericStringMatcher, "a well-formed numeric string");
var stringNumeric = Scope.module({
  root: numericRoot,
  parse: rootSchema({
    in: numericRoot,
    morphs: (s) => Number.parseFloat(s),
    declaredOut: intrinsic.number
  })
}, {
  name: "string.numeric"
});
var regexPatternDescription = "a regex pattern";
var regex2 = rootSchema({
  domain: "string",
  predicate: {
    meta: regexPatternDescription,
    predicate: (s, ctx) => {
      try {
        new RegExp(s);
        return true;
      } catch (e) {
        return ctx.reject({
          code: "predicate",
          expected: regexPatternDescription,
          problem: String(e)
        });
      }
    }
  },
  meta: { format: "regex" }
});
var semverMatcher = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*))?(?:\+([\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*))?$/;
var semver = regexStringNode(semverMatcher, "a semantic version (see https://semver.org/)");
var preformattedTrim = regexStringNode(/^\S.*\S$|^\S?$/, "trimmed");
var trim = Scope.module({
  root: rootSchema({
    in: "string",
    morphs: (s) => s.trim(),
    declaredOut: preformattedTrim
  }),
  preformatted: preformattedTrim
}, {
  name: "string.trim"
});
var preformattedUpper = regexStringNode(/^[A-Z]*$/, "only uppercase letters");
var upper = Scope.module({
  root: rootSchema({
    in: "string",
    morphs: (s) => s.toUpperCase(),
    declaredOut: preformattedUpper
  }),
  preformatted: preformattedUpper
}, {
  name: "string.upper"
});
var isParsableUrl = (s) => URL.canParse(s);
var urlRoot = rootSchema({
  domain: "string",
  predicate: {
    meta: "a URL string",
    predicate: isParsableUrl
  },
  meta: { format: "uri" }
});
var url = Scope.module({
  root: urlRoot,
  parse: rootSchema({
    declaredIn: urlRoot,
    in: "string",
    morphs: (s, ctx) => {
      try {
        return new URL(s);
      } catch {
        return ctx.error("a URL string");
      }
    },
    declaredOut: rootSchema(URL)
  })
}, {
  name: "string.url"
});
var uuid = Scope.module({
  root: [
    "versioned | nil | max",
    "@",
    { description: "a UUID", format: "uuid" }
  ],
  "#nil": "'00000000-0000-0000-0000-000000000000'",
  "#max": "'ffffffff-ffff-ffff-ffff-ffffffffffff'",
  "#versioned": /^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-[1-8][\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/,
  v1: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-1[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv1"),
  v2: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-2[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv2"),
  v3: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-3[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv3"),
  v4: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-4[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv4"),
  v5: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-5[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv5"),
  v6: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-6[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv6"),
  v7: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-7[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv7"),
  v8: regexStringNode(/^[\dA-Fa-f]{8}-[\dA-Fa-f]{4}-8[\dA-Fa-f]{3}-[89ABab][\dA-Fa-f]{3}-[\dA-Fa-f]{12}$/, "a UUIDv8")
}, {
  name: "string.uuid"
});
var string = Scope.module({
  root: intrinsic.string,
  alpha: regexStringNode(/^[A-Za-z]*$/, "only letters"),
  alphanumeric: regexStringNode(/^[\dA-Za-z]*$/, "only letters and digits 0-9"),
  hex,
  base58,
  base64,
  capitalize: capitalize2,
  creditCard,
  date: stringDate,
  digits: regexStringNode(/^\d*$/, "only digits 0-9"),
  email,
  integer: stringInteger,
  ip,
  json,
  lower,
  normalize,
  numeric: stringNumeric,
  regex: regex2,
  semver,
  trim,
  upper,
  url,
  uuid
}, {
  name: "string"
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/ts.js
var arkTsKeywords = Scope.module({
  bigint: intrinsic.bigint,
  boolean: intrinsic.boolean,
  false: intrinsic.false,
  never: intrinsic.never,
  null: intrinsic.null,
  number: intrinsic.number,
  object: intrinsic.object,
  string: intrinsic.string,
  symbol: intrinsic.symbol,
  true: intrinsic.true,
  unknown: intrinsic.unknown,
  undefined: intrinsic.undefined
});
var unknown = Scope.module({
  root: intrinsic.unknown,
  any: intrinsic.unknown
}, {
  name: "unknown"
});
var json2 = Scope.module({
  root: intrinsic.jsonObject,
  stringify: node("morph", {
    in: intrinsic.jsonObject,
    morphs: (data) => JSON.stringify(data),
    declaredOut: intrinsic.string
  })
}, {
  name: "object.json"
});
var object = Scope.module({
  root: intrinsic.object,
  json: json2
}, {
  name: "object"
});

class RecordHkt extends Hkt {
  description = 'instantiate an object from an index signature and corresponding value type like `Record("string", "number")`';
}
var Record = genericNode(["K", intrinsic.key], "V")((args) => ({
  domain: "object",
  index: {
    signature: args.K,
    value: args.V
  }
}), RecordHkt);

class PickHkt extends Hkt {
  description = 'pick a set of properties from an object like `Pick(User, "name | age")`';
}
var Pick = genericNode(["T", intrinsic.object], ["K", intrinsic.key])((args) => args.T.pick(args.K), PickHkt);

class OmitHkt extends Hkt {
  description = 'omit a set of properties from an object like `Omit(User, "age")`';
}
var Omit = genericNode(["T", intrinsic.object], ["K", intrinsic.key])((args) => args.T.omit(args.K), OmitHkt);

class PartialHkt extends Hkt {
  description = "make all named properties of an object optional like `Partial(User)`";
}
var Partial = genericNode(["T", intrinsic.object])((args) => args.T.partial(), PartialHkt);

class RequiredHkt extends Hkt {
  description = "make all named properties of an object required like `Required(User)`";
}
var Required2 = genericNode(["T", intrinsic.object])((args) => args.T.required(), RequiredHkt);

class ExcludeHkt extends Hkt {
  description = 'exclude branches of a union like `Exclude("boolean", "true")`';
}
var Exclude = genericNode("T", "U")((args) => args.T.exclude(args.U), ExcludeHkt);

class ExtractHkt extends Hkt {
  description = 'extract branches of a union like `Extract("0 | false | 1", "number")`';
}
var Extract = genericNode("T", "U")((args) => args.T.extract(args.U), ExtractHkt);
var arkTsGenerics = Scope.module({
  Exclude,
  Extract,
  Omit,
  Partial,
  Pick,
  Record,
  Required: Required2
});

// ../../node_modules/.bun/arktype@2.2.9/node_modules/arktype/out/keywords/keywords.js
var ark = scope2({
  ...arkTsKeywords,
  ...arkTsGenerics,
  ...arkPrototypes,
  ...arkBuiltins,
  string,
  number,
  object,
  unknown
}, { prereducedAliases: true, name: "ark" });
var keywords = ark.export();
Object.assign($arkTypeRegistry.ambient, keywords);
$arkTypeRegistry.typeAttachments = {
  string: keywords.string.root,
  number: keywords.number.root,
  bigint: keywords.bigint,
  boolean: keywords.boolean,
  symbol: keywords.symbol,
  undefined: keywords.undefined,
  null: keywords.null,
  object: keywords.object.root,
  unknown: keywords.unknown.root,
  false: keywords.false,
  true: keywords.true,
  never: keywords.never,
  arrayIndex: keywords.Array.index,
  Key: keywords.Key,
  Record: keywords.Record,
  Array: keywords.Array.root,
  Date: keywords.Date
};
var type = Object.assign(ark.type, $arkTypeRegistry.typeAttachments);
var match = ark.match;
var fn = ark.fn;
var generic2 = ark.generic;
var schema = ark.schema;
var define = ark.define;
var declare2 = ark.declare;
// ../../packages/plugin/src/credentials.ts
var ToolCredentialHandle = type(/^[a-z0-9][a-z0-9._-]{0,63}$/).describe("a lowercase credential handle such as cloudflare or digitalocean");
var LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
var isSecure = (url) => url.protocol === "https:" || url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
var SignInAddress = type("string.url").narrow((address, ctx) => {
  const url = new URL(address);
  return isSecure(url) && url.username === "" && url.password === "" && !/[?#]/.test(address) || ctx.mustBe("an https address with no user, query or fragment, such as https://example.com/oauth/token");
});
var AnswerPath = type(/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/).describe("dot-separated keys of the token answer, such as info.team_name");
var SignIn = type({
  "+": "reject",
  authorize: SignInAddress,
  token: SignInAddress,
  "revoke?": SignInAddress,
  scopes: type("string > 0").array(),
  client: { "+": "reject", register: SignInAddress },
  "account?": { "+": "reject", name: AnswerPath, "id?": AnswerPath }
});
var HttpOrigin = type("string.url").narrow((origin, ctx) => {
  const url = new URL(origin);
  return url.origin === origin && isSecure(url) || ctx.mustBe("an https origin, such as https://api.example.com");
});
var CredentialAnswer = type({
  "+": "reject",
  to: type(/^(GET|POST|PUT|PATCH|DELETE) \/\S*$/).describe("a method and path, such as POST /v2/droplets"),
  "holds?": "string > 0",
  "hides?": "string[]",
  "records?": { "[string]": "unknown" }
});
var HttpCredentialDeclaration = type({
  "+": "reject",
  about: "string > 0",
  origin: HttpOrigin,
  sends: "'bearer'",
  "signIn?": SignIn,
  screen: "string > 0",
  "notNeededWhile?": "string > 0",
  "notNeededMaxAgeMs?": "number > 0",
  "answers?": CredentialAnswer.array()
}).or({
  "+": "reject",
  about: "string > 0",
  origin: HttpOrigin,
  sends: {
    "+": "reject",
    header: type(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/).describe("an HTTP header name"),
    "prefix?": "string > 0"
  },
  screen: "string > 0",
  "notNeededWhile?": "string > 0",
  "notNeededMaxAgeMs?": "number > 0",
  "answers?": CredentialAnswer.array()
});
var SshCredentialDeclaration = type({
  "+": "reject",
  about: "string > 0",
  sends: "'ssh'",
  screen: "string > 0",
  "notNeededWhile?": "string > 0",
  "notNeededMaxAgeMs?": "number > 0"
}).or({
  "+": "reject",
  about: "string > 0",
  sends: "'ssh'",
  provisioned: "true"
});
var CredentialDeclaration = HttpCredentialDeclaration.or(SshCredentialDeclaration);
var Credentials = type.Record(ToolCredentialHandle, CredentialDeclaration).onUndeclaredKey("reject");
// ../../packages/schemas/src/roles.ts
var RoleName = type("string > 0");

// ../../packages/schemas/src/activity.ts
var ActivityTool = type({
  "+": "reject",
  name: "string > 0",
  "subject?": "string > 0",
  running: "boolean",
  at: "string > 0"
});
var CommandProgress = type({
  "+": "reject",
  line: "string > 0",
  at: "string > 0"
});
var AgentActivity = type({
  "+": "reject",
  runId: "string > 0",
  role: RoleName,
  since: "string > 0",
  tools: ActivityTool.array().atMostLength(3),
  "said?": "string > 0",
  "command?": CommandProgress
});
var RunStep = type({
  "+": "reject",
  callId: "string > 0",
  name: "string > 0",
  arguments: "Record<string, unknown>",
  at: "number",
  "result?": { "+": "reject", content: "string", isError: "boolean" }
});
var RunSteps = type({
  "+": "reject",
  status: "string > 0",
  "error?": "string > 0",
  steps: RunStep.array()
});
var ProjectActivity = type({
  "+": "reject",
  agents: AgentActivity.array()
});
var DirectorInstruction = type("string > 0").atMostLength(16384);

// ../../packages/plugin/src/definitions.ts
var Instruction = DirectorInstruction.and("string >= 40");
var Callable2 = type("unknown").narrow((value) => typeof value === "function");
var DirectorShape = type({
  input: Callable2,
  describe: {
    summary: "string",
    when: "string",
    unless: "string",
    fields: "Record<string, unknown>"
  }
});
var IntentShape = type({
  says: "string",
  input: Callable2,
  run: "Function",
  writes: "unknown[]",
  describe: {
    fields: "Record<string, unknown>"
  }
});
var SurfaceShape = DirectorShape.and({ output: Callable2 });
// ../../packages/schemas/src/questions.ts
var Question = type({
  id: /^[a-z0-9][a-z0-9_-]{0,39}$/,
  prompt: "0 < string <= 500"
});
var OpenQuestion = type({
  "+": "reject",
  id: Question.get("id"),
  question: Question.get("prompt"),
  whyItBlocks: "0 < string <= 500",
  suggestedAnswers: type("0 < string <= 200").array().atMostLength(8)
});
var OpenQuestions = OpenQuestion.array().atMostLength(20);

// ../../packages/schemas/src/approaches.ts
var point = type("0 < string <= 160");
var Approach = type({
  "+": "reject",
  id: Question.get("id"),
  name: "0 < string <= 80",
  summary: "0 < string <= 400",
  bestFor: "0 < string <= 200",
  pros: point.array().atLeastLength(1).atMostLength(6),
  cons: point.array().atLeastLength(1).atMostLength(6),
  effort: "'low' | 'medium' | 'high'",
  risks: point.array().atMostLength(5)
});
var ApproachesMeta = type({
  "+": "reject",
  approaches: Approach.array().atLeastLength(2).atMostLength(4),
  "recommended?": Approach.get("id")
});

// ../../packages/schemas/src/artifact-runs.ts
var RunStatus = type("'running' | 'completed' | 'failed' | 'cancelled'");
var InFlightRun = type({
  "+": "reject",
  runId: "string > 0",
  role: RoleName,
  startedAt: "string > 0",
  status: "'running'",
  state: "'working' | 'waiting' | 'approval'",
  "since?": "string > 0",
  "concept?": "string > 0"
});
var FailedRun = type({
  "+": "reject",
  runId: "string > 0",
  role: RoleName,
  endedAt: "string > 0",
  "error?": { "+": "reject", message: "string", "code?": "string" }
});

// ../../packages/schemas/src/artifact.ts
var text = type("string > 0").atMostLength(512);
var sha256 = /^[a-f0-9]{64}$/;
var WriterDocumentKind = type("'product_requirements' | 'build_plan'");
var APP_KIND = "app";
var BUNDLE_KINDS = [
  "design",
  "design_option",
  APP_KIND,
  "approval_package"
];
var BUNDLE_KIND_SET = new Set(BUNDLE_KINDS);
var MATERIAL_KIND = "material";
var DocumentKind = type(new RegExp(`^(?!(?:${[...BUNDLE_KINDS, MATERIAL_KIND].join("|")})$)[a-z][a-z0-9_]{0,63}$`)).describe("a document kind: a short lowercase slug such as build_plan");
var WritableArtifactKind = DocumentKind.or(type.enumerated(...BUNDLE_KINDS));
var content = type("string > 0").atMostLength(256 * 1024);
var DocumentContent = content;
var MAX_APPROVAL_PACKAGE_BYTES = 4 * 1024 * 1024;
var ArtifactKindWrite = type({
  "+": "reject",
  kind: WritableArtifactKind,
  title: text,
  content: "string > 0",
  "openQuestions?": OpenQuestions,
  "approaches?": ApproachesMeta
});
var documentFields = {
  title: text,
  content,
  "openQuestions?": OpenQuestions
};
var WriterDocumentFields = {
  product_requirements: type({
    "+": "reject",
    "kind?": "'product_requirements'",
    ...documentFields
  }),
  build_plan: type({
    "+": "reject",
    "kind?": "'build_plan'",
    ...documentFields
  })
};
var AnyDocumentFields = type({
  "+": "reject",
  kind: DocumentKind,
  ...documentFields
});
var DocumentWrite = type({
  "+": "reject",
  kind: DocumentKind,
  title: text,
  content,
  "openQuestions?": OpenQuestions,
  "approaches?": ApproachesMeta
});
var ApprovalPackageSource = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  sha256
});
var ApprovalPackageManifest = type({
  "+": "reject",
  audience: "string > 0",
  decisionNeeded: "string > 0",
  tone: "string > 0",
  length: "string > 0",
  sources: ApprovalPackageSource.array().atLeastLength(1)
});
var PackageAssignmentRecord = type({
  "+": "ignore",
  assignment: {
    "+": "ignore",
    audience: "string > 0",
    decisionNeeded: "string > 0",
    "tone?": "string",
    "length?": "string",
    sources: ApprovalPackageSource.onUndeclaredKey("ignore").array().atLeastLength(1)
  }
});
var ApprovalPackageBundle = type({
  "+": "reject",
  manifest: ApprovalPackageManifest,
  deck: "Record<string, unknown>",
  pptxBase64: "string > 0",
  pdfBase64: "string > 0",
  "documents?": { "[string]": "string" }
});
var DesignBundle = type({
  "+": "reject",
  files: type({ "[string]": "string" }).narrow((files, ctx) => ("DESIGN.md" in files) && ("designs/index.html" in files) || ctx.mustBe("a bundle with DESIGN.md and designs/index.html"))
});
var DesignConcept = type({
  "+": "reject",
  label: type("string > 0").atMostLength(80),
  direction: type("string > 0").atMostLength(600)
});
var DesignConceptRecord = type({
  "+": "reject",
  runId: "string > 0",
  concept: DesignConcept
});
var AcceptanceChecklist = type({ "+": "reject", markdown: "string" });
var UserManual = type({
  "+": "reject",
  markdown: "string",
  pictures: { "[string]": "string" }
});
var LiveApp = type({
  "+": "reject",
  state: "'not_built' | 'stopped' | 'starting' | 'running' | 'failed'",
  "source?": "'builder' | 'filed' | 'repository'",
  "version?": "number.integer > 0",
  "commit?": "string",
  "phase?": "'installing' | 'starting'",
  "url?": "string",
  "revision?": "number.integer > 0",
  "error?": "string",
  "log?": "string[]",
  "demoLogin?": { "+": "reject", email: "string", password: "string" }
});
var AppBundle = type({
  "+": "reject",
  files: type({ "[string]": "string" }).narrow((files, ctx) => Object.keys(files).length > 0 || ctx.mustBe("a bundle with a file")),
  "binary?": { "[string]": "string" }
});
var AppVersionSource = type("'check' | 'snapshot' | 'import'");
var AppVersionMetadata = type({
  source: AppVersionSource,
  "runId?": "string > 0",
  bytes: "number.integer >= 0"
});
var AppVersion = type({
  "+": "reject",
  version: "number.integer > 0",
  createdAt: "string",
  "source?": AppVersionSource,
  "runId?": "string > 0",
  "bytes?": "number.integer >= 0"
});
var AppSnapshotState = type({
  "+": "reject",
  ready: "true",
  "held?": "true"
}).or({
  "+": "reject",
  ready: "false",
  code: "'forbidden' | 'coder_run_not_found' | 'app_workspace_unavailable'",
  "reason?": "'workspace_missing' | 'workspace_empty'"
});
var AppVersionList = type({
  "+": "reject",
  versions: AppVersion.array(),
  snapshot: AppSnapshotState
});
var ArtifactRef = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  version: "number.integer > 0",
  sha256
});
var AppSnapshotReceipt = type({
  "+": "reject",
  artifact: ArtifactRef,
  filed: "boolean",
  "held?": "true"
});
var ProjectValues = type({
  "+": "reject",
  values: { "[string]": "unknown" }
});
var DocumentApproval = type({
  "+": "reject",
  version: "number.integer > 0"
});
var DocumentApprovalReceipt = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  version: "number.integer > 0",
  "answered?": "string > 0"
});
var ArtifactWrittenFor = type({
  "+": "reject",
  step: "string > 0",
  version: "number.integer > 0",
  at: "string > 0"
});
var FormFactorName = type(/^[a-z][a-z0-9-]{0,39}$/).describe("lowercase words joined by hyphens");
var FormFactorSize = type({
  "+": "reject",
  name: FormFactorName,
  width: "64 <= number.integer <= 4096",
  height: "64 <= number.integer <= 4096"
});
var FormFactorFrame = type({
  "+": "reject",
  html: "string > 0",
  width: "64 <= number.integer <= 8192",
  height: "64 <= number.integer <= 8192",
  left: "0 <= number.integer <= 4096",
  top: "0 <= number.integer <= 4096",
  "radius?": "0 <= number.integer <= 512"
});
var DesignFormFactor = type({
  "+": "reject",
  key: "string > 0",
  label: "string > 0",
  sizes: FormFactorSize.array().atLeastLength(1),
  "basedOn?": "string > 0",
  "frame?": FormFactorFrame
});
var FilesAddress = type({
  "+": "reject",
  url: "string > 0",
  download: "string > 0",
  "shots?": "string[]",
  "formFactors?": DesignFormFactor.array()
});
var ArtifactListItem = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  sha256,
  filedAt: "string > 0",
  "files?": FilesAddress,
  "approvedVersion?": "number.integer > 0",
  "approvedAt?": "string > 0",
  "openQuestionCount?": "number.integer > 0",
  "writtenFor?": ArtifactWrittenFor
});
var ArtifactList = type({
  "+": "reject",
  artifacts: ArtifactListItem.array(),
  inFlight: InFlightRun.array(),
  failed: FailedRun.array(),
  appBuilt: "boolean"
});
var ArtifactContent = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  sha256,
  filedAt: "string > 0",
  content: "string",
  "files?": FilesAddress,
  "pictures?": { "[string]": "string" },
  "openQuestions?": OpenQuestions,
  "approaches?": ApproachesMeta
});
var MaterialReceipt = type({
  "+": "reject",
  materials: ArtifactRef.merge({
    "+": "reject",
    title: "string > 0"
  }).array()
});
var MaterialRemovedReceipt = type({
  "+": "reject",
  artifactId: "string > 0",
  title: "string",
  told: "boolean"
});
var AcceptedMaterials = type({
  "+": "reject",
  mimeTypes: "string[]",
  maxFiles: "number.integer > 0",
  maxFileBytes: "number.integer > 0",
  maxTotalBytes: "number.integer > 0"
});

// ../../packages/plugin/src/form-factors.ts
var SavedFormFactors = type({
  "+": "reject",
  is: FormFactorName,
  "platform?": FormFactorName
}).array().atLeastLength(1);
var WrittenFormFactor = type({
  "+": "reject",
  "basedOn?": FormFactorName,
  "label?": "0 < string <= 60",
  "rules?": "0 < string <= 4000",
  "sizes?": FormFactorSize.array().atLeastLength(1).atMostLength(6).narrow((sizes, ctx) => new Set(sizes.map(({ name }) => name)).size === sizes.length || ctx.mustBe("sizes with a name each of their own")),
  "platforms?": type.Record(FormFactorName, "0 < string <= 2000"),
  "frame?": FormFactorFrame.and({ html: "string <= 12000" })
});
// ../../packages/schemas/src/app-files.ts
var import_ignore = __toESM(require_ignore(), 1);
function hasUnsafePathChar(path) {
  for (let index = 0;index < path.length; index += 1) {
    const code = path.charCodeAt(index);
    if (code === 92 || code < 32)
      return true;
  }
  return false;
}
var AppBuildPath = type("0 < string <= 256").narrow((path, ctx) => !hasUnsafePathChar(path) && path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..") || ctx.mustBe("a path inside the app without a leading or trailing slash, empty, . or .. segments, backslashes or control characters"));
var AppBuildPaths = AppBuildPath.array().atLeastLength(1).atMostLength(8);
var AppBuildRefusal = type.enumerated("app_not_filed", "stack_production_missing", "invalid_stack_production", "app_command_running", "install_failed", "build_failed", "build_timed_out", "build_path_missing", "build_path_is_link", "build_output_too_large");
var AppFolderSave = type({
  "+": "reject",
  files: type({ "[string]": "string" }).narrow((files, ctx) => {
    const paths = Object.keys(files);
    return paths.length > 0 && paths.every((path) => AppBuildPath.allows(path)) || ctx.mustBe("files, each by a plain path inside the folder");
  })
});
var AppFolderSaved = type({ version: "string" });
var AppFolderRefusal = type.enumerated("folder_not_writable", "app_not_filed", "app_being_written");
var INPUTS_DIRECTORY = ".inputs";
var SCRATCH_DIRECTORY = ".scratch";
var BUILDER_DIRECTORY = ".builder";
var SKILLS_DIRECTORY = ".skills";
var BOOKKEEPING_DIRECTORIES = [
  BUILDER_DIRECTORY,
  INPUTS_DIRECTORY,
  SCRATCH_DIRECTORY,
  SKILLS_DIRECTORY
];
var DOCUMENTS_DIRECTORY = "builder-documents";
var AppFolderAdmissionRefusal = type.enumerated("unsupported_server", "missing", "not_directory", "home_or_ancestor", "outside_home", "overlaps_data", "overlaps_project", "not_writable", "not_builders");
var FolderImportRefusal = type.enumerated("project_file_missing", "duplicate_document_kind");
var EXCLUDED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  ".git",
  ...BOOKKEEPING_DIRECTORIES,
  DOCUMENTS_DIRECTORY
]);
var NON_APP_DOCS = new Set([
  "ACCEPTANCE.md",
  "README.md"
]);
var utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
var encoder = new TextEncoder;

// ../../packages/schemas/src/models.ts
var name = type("string > 0").atMostLength(200);
var ProviderStatus = type("'connected' | 'unconfigured' | 'unavailable' | 'refused'");
var testTarget = {
  "+": "reject",
  plugin: name,
  "baseURL?": type("string").atMostLength(2000)
};
var ProviderTest = type({
  ...testTarget,
  secret: type("string > 0").atMostLength(8000)
}).or({ ...testTarget, keyless: "true" });
var ProviderTestResult = type({
  "+": "reject",
  status: ProviderStatus
});
var tokens = type("number.integer > 0");
var customModelFields = {
  "+": "reject",
  id: name,
  "label?": name,
  "contextWindow?": tokens,
  "maxOutputTokens?": tokens,
  "efforts?": type("'low' | 'medium' | 'high' | 'max'").array()
};
var belowContextWindow = (model, ctx) => model.contextWindow === undefined || model.maxOutputTokens === undefined || model.maxOutputTokens < model.contextWindow || ctx.mustBe("an output cap below the context window");
var CustomModel = type(customModelFields).narrow(belowContextWindow);
var ModelLoginPlugin = type("'chatgpt' | 'xai' | 'openrouter' | 'huggingface'");
var CustomApi = type("'openai-compatible' | 'openai-responses' | 'anthropic'");
var customModels = CustomModel.array().atLeastLength(1).atMostLength(50).narrow((models, ctx) => new Set(models.map((model) => model.id)).size === models.length || ctx.mustBe("models with distinct ids"));
var endpoint = {
  "+": "reject",
  api: CustomApi,
  baseURL: type("string.url").atMostLength(2000)
};
var CustomConnection = type({
  ...endpoint,
  secret: type("string > 0").atMostLength(8000)
}).or({ ...endpoint, keyless: "true" });
var CustomProviderCreate = type({
  "+": "reject",
  name,
  models: customModels,
  connection: CustomConnection
});
var CustomProviderUpdate = type({
  "+": "reject",
  name,
  models: customModels,
  "connection?": CustomConnection
});
var CustomProviderReceipt = type({ "+": "reject", id: name });
var Effort = type("'low' | 'medium' | 'high' | 'max'");
var Tier = type("'low' | 'medium' | 'high' | 'max'");
var CatalogShippedModel = type({
  "+": "reject",
  id: name,
  label: name,
  "efforts?": Effort.array()
});
var ModelProvider = type({
  "+": "reject",
  id: name,
  plugin: name,
  kind: "'api_key' | 'login' | 'custom'",
  label: name,
  hint: name,
  baseURL: "string",
  models: CatalogShippedModel.or(CustomModel).array(),
  connections: type({
    "+": "reject",
    id: name,
    name,
    "status?": ProviderStatus,
    credentialSet: "boolean",
    "keyless?": "boolean",
    "note?": "string"
  }).array()
});
var RoleBinding = type({
  "+": "reject",
  provider: name,
  model: name,
  effort: Effort
});
var Tiers = type({
  "+": "reject",
  low: RoleBinding,
  medium: RoleBinding,
  high: RoleBinding,
  max: RoleBinding
});
var ProfileId = type(/^[a-z][a-z0-9_]{0,63}$/);
var RoleTiers = type({ "[string]": Tier });
var CustomProfile = type({
  "+": "reject",
  id: ProfileId,
  label: name,
  tiers: Tiers,
  "roleTiers?": RoleTiers
});
var ModelChoice = type({
  "+": "reject",
  "profile?": ProfileId,
  "custom?": CustomProfile.array().atMostLength(50)
});
var LEGACY_SETTINGS = [
  "coordinator",
  "writer",
  "designer",
  "builder",
  "reviewer"
];
var legacyTiers = (roles) => ({
  low: roles["reviewer"],
  medium: roles["coordinator"],
  high: roles["builder"],
  max: roles["builder"]
});
var LegacyRoleRecord = type("Record<string, unknown>");
var LegacyChoice = type({
  profile: "string",
  overrides: LegacyRoleRecord,
  "custom?": type({
    id: "string",
    label: "string",
    roles: LegacyRoleRecord
  }).array()
});
var SHIPPED_LEGACY_ID = /^(?:([a-z][a-z0-9]*)_)?(?:low|medium|high|max)$/;
var currentProvider = (saved) => saved === "codex" ? "chatgpt" : saved;
var currentProfile = (saved) => saved === "codex_default" ? "chatgpt_default" : saved;
var StoredModelChoice = type("Record<string, unknown>").pipe(migrated, ModelChoice, withCurrentNames);
var ModelPreset = type({
  "+": "reject",
  id: name,
  label: name,
  family: name,
  api: CustomApi,
  contextWindow: tokens,
  "maxOutputTokens?": tokens,
  "efforts?": Effort.array()
});
var ModelCatalog = type({
  "+": "reject",
  providers: ModelProvider.array(),
  "modelPresets?": ModelPreset.array(),
  roles: type({
    "+": "reject",
    id: name,
    label: name,
    hint: name,
    tier: Tier
  }).array(),
  tiers: type({ "+": "reject", id: Tier, label: name }).array(),
  efforts: type({ "+": "reject", id: Effort, label: name }).array(),
  customApis: type({ "+": "reject", id: CustomApi, label: name }).array(),
  "automaticProfile?": name,
  "unresolved?": type({ "+": "reject", code: name, message: name }),
  profiles: type({
    "+": "reject",
    id: name,
    label: name,
    hint: name,
    tiers: Tiers,
    "roleTiers?": RoleTiers,
    available: "boolean"
  }).array()
});
function migrated(raw) {
  if (!("overrides" in raw))
    return raw;
  const legacy = LegacyChoice(raw);
  if (legacy instanceof type.errors)
    return raw;
  const { profile, overrides, custom } = legacy;
  const made = [];
  if (custom !== undefined) {
    for (const { id, label, roles } of custom) {
      made.push({ id, label, tiers: legacyTiers(roles) });
    }
  }
  const shipped = SHIPPED_LEGACY_ID.exec(profile);
  let id = profile;
  if (shipped?.[1] && !made.some((entry) => entry.id === profile)) {
    id = `${currentProvider(shipped[1])}_default`;
  }
  if (LEGACY_SETTINGS.every((setting) => overrides[setting])) {
    const frozenId = id.endsWith("_default") ? `${id}_frozen` : id;
    const label = made.find((entry) => entry.id === profile)?.label ?? frozenId;
    return {
      profile: frozenId,
      custom: [{ id: frozenId, label, tiers: legacyTiers(overrides) }]
    };
  }
  if (made.length > 0)
    return { profile: id, custom: made };
  return { profile: id };
}
function withCurrentNames({ profile, custom }) {
  const bound = (binding) => ({
    ...binding,
    provider: currentProvider(binding.provider)
  });
  return {
    ...profile !== undefined ? { profile: currentProfile(profile) } : {},
    ...custom !== undefined ? {
      custom: custom.map((entry) => ({
        ...entry,
        tiers: {
          low: bound(entry.tiers.low),
          medium: bound(entry.tiers.medium),
          high: bound(entry.tiers.high),
          max: bound(entry.tiers.max)
        }
      }))
    } : {}
  };
}

// ../../packages/schemas/src/project.ts
var ProjectId = type(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
var text2 = type("string > 0").atMostLength(2000);
var AppFolderIsolation = type("'sandbox' | 'none'");
var AppFolderChoice = type({
  "+": "reject",
  "path?": "string > 0",
  "isolation?": AppFolderIsolation
});
var AppFolderInspect = type({ "+": "reject", "path?": "string > 0" });
var AppFolderHolder = type({
  "+": "reject",
  projectId: ProjectId,
  title: text2,
  archived: "boolean",
  relation: "'same' | 'inside' | 'contains'"
});
var AppFolderInspection = type({
  "+": "reject",
  path: "string > 0",
  "refused?": AppFolderAdmissionRefusal,
  "found?": "string > 0",
  "holder?": AppFolderHolder,
  git: "boolean",
  project: "boolean",
  files: "boolean",
  isolation: AppFolderIsolation
});
var ProjectMutation = type.or({
  "+": "reject",
  mutationId: ProjectId,
  idempotencyKey: ProjectId,
  command: "'create_project'",
  payload: {
    "+": "reject",
    "title?": text2,
    "nameFrom?": "string > 0",
    "profile?": ProfileId,
    "problemStatement?": "string > 0",
    "appFolder?": AppFolderChoice
  }
}, {
  "+": "reject",
  mutationId: ProjectId,
  idempotencyKey: ProjectId,
  command: "'rename_project'",
  payload: { "+": "reject", title: text2 }
}, {
  "+": "reject",
  mutationId: ProjectId,
  idempotencyKey: ProjectId,
  command: "'set_isolation'",
  payload: { "+": "reject", isolation: AppFolderIsolation }
}, {
  "+": "reject",
  mutationId: ProjectId,
  idempotencyKey: ProjectId,
  command: "'version_project'",
  payload: { "+": "reject", sourceProjectId: ProjectId, title: text2 }
});
var ProjectLifecycleStatus = type("'active' | 'archived'");
var ProjectRemovalBlocker = type({
  "+": "reject",
  plugin: "string > 0",
  key: "string > 0",
  statement: "string > 0",
  "preRemovalAction?": {
    "+": "reject",
    plugin: "string > 0",
    action: "string > 0"
  }
});
var ProjectRemovalStart = type({ "+": "reject", approved: "string[]" });
var ProjectDeletion = type({
  "+": "reject",
  ignoredBlockers: "string[]",
  "removal?": "string > 0"
});
var ProjectRemovalChanged = type({
  code: "'removal_changed'",
  blockers: ProjectRemovalBlocker.array()
});
var StartedRemovalStatus = type("'removing' | 'blocked' | 'ready'");
var ProjectRemoval = type({
  "+": "reject",
  status: StartedRemovalStatus.or("'none'"),
  "startedAt?": "string > 0",
  signInOpen: "boolean",
  blockers: ProjectRemovalBlocker.array(),
  approved: type({
    "+": "reject",
    key: "string > 0",
    statement: "string > 0",
    done: "boolean"
  }).array()
});
var ProjectView = type({
  "+": "reject",
  projectId: ProjectId,
  tenantId: "string > 0",
  title: text2,
  status: ProjectLifecycleStatus,
  "versionOf?": { "+": "reject", projectId: ProjectId, title: text2 },
  removal: ProjectRemoval,
  "appFolder?": {
    "+": "reject",
    path: "string > 0",
    shortPath: "string > 0",
    isolation: AppFolderIsolation,
    available: "boolean"
  }
});
var ProjectMutationReceipt = type({
  "+": "reject",
  ok: "true",
  mutationId: ProjectId,
  projectId: ProjectId
});
var ProjectStage = type("'idea' | 'building' | 'shipped'");
var ProjectSummary = type({
  "+": "reject",
  projectId: ProjectId,
  tenantId: "string > 0",
  title: text2,
  status: ProjectLifecycleStatus,
  stage: ProjectStage,
  shippedAt: "string | null",
  createdAt: "string > 0",
  updatedAt: "string > 0",
  lastActivityAt: "string > 0",
  "removal?": {
    "+": "reject",
    status: StartedRemovalStatus,
    startedAt: "string > 0"
  }
});
var ProjectSummaryList = type({
  "+": "reject",
  projects: ProjectSummary.array()
});
var ProjectLifecycleReceipt = type({
  "+": "reject",
  ok: "true",
  projectId: ProjectId,
  status: ProjectLifecycleStatus
});
var ProjectShipReceipt = type({
  "+": "reject",
  ok: "true",
  projectId: ProjectId,
  shippedAt: "string | null"
});
var SurfaceStatusIcon = type("'upload' | 'sync' | 'check' | 'alert' | 'off'");
var SurfaceStatus = type({
  "+": "reject",
  label: "string > 0",
  "icon?": SurfaceStatusIcon,
  "tone?": "'neutral' | 'success' | 'warning' | 'needs_you' | 'failed'"
});
var ShownScreen = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  state: "unknown",
  "changesIn?": "number > 0",
  "status?": SurfaceStatus
});
var Removes = type({
  "+": "reject",
  what: "string > 0",
  entered: "string > 0"
});
var ReadyPlanOffer = type({
  "+": "reject",
  handle: "string > 0",
  about: "string > 0",
  groups: "string[]",
  plugins: "string[]",
  "ends?": "string > 0",
  "firstRun?": "string > 0",
  "takeDown?": {
    "+": "reject",
    plugin: "string > 0",
    action: "string > 0",
    "removes?": Removes
  }
});
var AskedScreen = type({
  "+": "reject",
  questionId: "string > 0",
  data: "unknown"
});
var isContainedPath = (path) => path !== "" && !path.startsWith("/") && !path.includes("\\") && !path.includes("\x00") && !path.split("/").includes("..");
var ProjectExportFiles = type({
  "+": "reject",
  files: { "[string]": "string" },
  "binary?": { "[string]": "string" }
}).narrow(({ files, binary }, ctx) => {
  const paths = [...Object.keys(files), ...Object.keys(binary ?? {})];
  return paths.length > 0 && paths.every(isContainedPath) || ctx.mustBe("files, each by a path inside the document's folder");
});
var ProjectExportDocument = ArtifactKindWrite.merge({
  "+": "reject",
  content: "string",
  approved: "boolean",
  "files?": ProjectExportFiles,
  "filedAs?": {
    "+": "reject",
    artifactId: "string > 0",
    version: "number.integer > 0"
  }
}).narrow(({ content, files }, ctx) => content !== "" || files !== undefined || ctx.mustBe("a document with content or files"));
var MATERIAL_FILE_MAX_BYTES = 10 * 1024 * 1024;
var fileBytes = (content) => {
  const base64 = content.slice(content.indexOf(",") + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return base64.length * 3 / 4 - padding;
};
var MaterialFile = type(/^data:[^,]*;base64,/).narrow((content, ctx) => fileBytes(content) <= MATERIAL_FILE_MAX_BYTES || ctx.mustBe(`a file of at most ${MATERIAL_FILE_MAX_BYTES} bytes`));
var MaterialContent = DocumentContent.or(MaterialFile);
var ProjectExportMaterial = ArtifactKindWrite.pick("title").merge({
  content: MaterialContent
});
var ProjectExport = type({
  "+": "reject",
  format: "'corbits-builder.project'",
  version: "1",
  title: text2,
  documents: ProjectExportDocument.array(),
  "materials?": ProjectExportMaterial.array()
});
var ProjectFolderImport = type({
  "+": "reject",
  appFolder: {
    "+": "reject",
    path: "string > 0",
    "isolation?": AppFolderIsolation
  },
  problemStatement: "string > 0"
});
var MAX_PROJECT_FILE_BYTES = 128 * 1024 * 1024;
var ExportSection = type("'planning' | 'design' | 'build'");
var ProjectImportReceipt = type({
  "+": "reject",
  projectId: ProjectId,
  "omitted?": "string[]"
});

// ../../packages/schemas/src/plugin-settings.ts
var isPlainObject = (value) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
var { Json, JsonObject } = scope2({
  JsonObject: [{ "[string]": "Json" }, ":", isPlainObject],
  Json: "string | number | boolean | null | Json[] | JsonObject"
}).export();
var PluginSettingKey = type(/^[a-z][A-Za-z0-9]*$/);
var PluginSettingControl = type.or({ "+": "reject", kind: "'toggle'" }, {
  "+": "reject",
  kind: "'list'",
  properties: {
    "[string]": { "+": "reject", label: "string > 0", "optional?": "true" }
  },
  "identity?": "string > 0"
});
var PluginSettingsDescriptor = type({
  "+": "reject",
  plugin: "string > 0",
  label: "string > 0",
  "description?": "string",
  enabled: "boolean",
  fields: type({
    "+": "reject",
    key: PluginSettingKey,
    label: "string > 0",
    description: "string > 0",
    control: PluginSettingControl,
    default: Json
  }).array()
});
var PluginSettingsValue = type({ "[string]": Json });
var PluginSettingsList = type({
  "+": "reject",
  plugins: PluginSettingsDescriptor.merge({
    saved: {
      "+": "reject",
      value: PluginSettingsValue.or("null"),
      version: "number.integer >= 0"
    },
    invalid: PluginSettingKey.array()
  }).array()
});
var PluginSettingIssue = type({
  "+": "reject",
  path: "(string | number)[]",
  kind: "'required' | 'email' | 'invalid'"
});
var ResolvedPluginSettings = type({
  "[string]": {
    "+": "reject",
    enabled: "boolean",
    values: PluginSettingsValue
  }
});
var WorkAdmission = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  "step?": "string > 0"
});
var WorkStanding = type.or({ "+": "reject", admitted: "true", "settings?": ResolvedPluginSettings }, {
  "+": "reject",
  admitted: "false",
  hint: "string > 0",
  "ask?": "string > 0"
});

// ../../packages/schemas/src/plan.ts
var PlanStepId = type(/^[A-Za-z0-9_-]{1,32}$/);
var PlanMark = type({ "+": "reject", by: "string > 0", at: "string > 0" });
var ReadyPlanHandle = type("string > 0");
var PlanStepStateName = type("'done' | 'failed' | 'running' | 'needs_you' | 'waiting' | 'not_started' | 'skipped' | 'cancelled'");
var ApprovalBefore = type("'design' | 'build'");
var ApprovalGates = type({
  "+": "reject",
  design: "boolean",
  build: "boolean"
});
var PlanStepApproval = type({
  "+": "reject",
  of: type("string > 0").array().atLeastLength(1),
  when: "'required' | 'optional'",
  "before?": ApprovalBefore
});
var ApprovalKind = type(/^[a-z][a-z0-9_]{0,63}$/).narrow((kind) => kind === "design" || DocumentKind.allows(kind)).describe('a document kind (lowercase slug like build_plan, not app or material) or "design"');
var PlanStepApprovalWrite = type({
  "+": "reject",
  of: ApprovalKind.array().atLeastLength(1),
  when: "'required' | 'optional'",
  "before?": ApprovalBefore
});
var PlanStepBody = type({
  "+": "reject",
  title: text2,
  plugin: "string > 0",
  action: "string > 0",
  input: "Record<string, unknown>",
  askFirst: "boolean",
  "goAhead?": PlanMark,
  "cancelled?": PlanMark,
  "optional?": "boolean",
  "approval?": PlanStepApproval,
  "requires?": type("string > 0").array(),
  "after?": PlanStepId,
  "declined?": PlanMark,
  "answered?": PlanMark
});
var StoredPlanChild = PlanStepBody.merge({ "+": "reject", id: PlanStepId });
var PlanChildWrite = PlanStepBody.merge({ "+": "reject", "id?": PlanStepId });
var PlanViewChild = StoredPlanChild.merge({
  "+": "reject",
  state: PlanStepStateName,
  finished: "boolean",
  kind: "'director' | 'surface' | 'check'",
  "summary?": "string > 0",
  "evidence?": "string[]",
  "needs?": "string[]",
  "startedAt?": "string > 0",
  "endedAt?": "string > 0",
  "runId?": "string > 0",
  "checkId?": "string > 0",
  "makes?": "string[]"
});
var StoredPlanGroup = type({
  "+": "reject",
  id: PlanStepId,
  title: text2,
  "plan?": ReadyPlanHandle,
  steps: StoredPlanChild.array()
});
var PlanGroupWrite = type({
  "+": "reject",
  "id?": PlanStepId,
  title: text2,
  "plan?": ReadyPlanHandle,
  steps: PlanChildWrite.array()
});
var PlanViewGroup = type({
  "+": "reject",
  id: PlanStepId,
  title: text2,
  "plan?": ReadyPlanHandle,
  state: PlanStepStateName,
  finished: "boolean",
  "needs?": "string[]",
  steps: PlanViewChild.array()
});
var StoredPlanStep = StoredPlanChild.or(StoredPlanGroup);
var StoredPlan = type({
  "+": "reject",
  steps: StoredPlanStep.array(),
  updatedAt: "string > 0"
});
var PlanStepWrite = PlanChildWrite.or(PlanGroupWrite);
var PlanWrite = type({ "+": "reject", steps: PlanStepWrite.array() });
var PlanView = type({
  "+": "reject",
  steps: PlanViewChild.or(PlanViewGroup).array(),
  updatedAt: "string | null",
  screens: ShownScreen.array(),
  asked: AskedScreen.array()
});
var DiscoverContext = type({
  "+": "reject",
  facts: "string[]",
  personFacts: "string[]",
  approvalGates: ApprovalGates,
  following: "string[]",
  steps: PlanViewChild.or(PlanViewGroup).array(),
  values: { "[string]": "unknown" },
  plugins: ResolvedPluginSettings
});

// ../../packages/schemas/src/installed-workflows.ts
var PortVariable = type(/^[A-Z][A-Z0-9_]*$/);
var AppRun = type({
  "+": "reject",
  command: "string > 0",
  "waitFor?": "/\\S/",
  port: PortVariable,
  extraPorts: PortVariable.array().default(() => [])
});

// ../../packages/plugin/src/stack.ts
var AppFolder = type(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/).narrow((path, ctx) => path.split("/").every((part) => part !== "." && part !== "..") || ctx.mustBe("a folder relative to the app's root, without . or .."));
var AppCommand = type("string > 0").narrow((command, ctx) => !/[\n\r\0]/.test(command) || ctx.mustBe("one line"));
var AppProduction = type({
  "+": "reject",
  install: AppCommand,
  build: AppCommand,
  start: AppCommand,
  port: PortVariable,
  data: AppFolder.array()
});
var AppStarter = type({
  "+": "reject",
  about: "string > 0",
  folder: "string > 0",
  "run?": AppRun,
  "production?": AppProduction,
  setup: "string > 0"
});

// ../../packages/plugin/src/manifest.ts
var Facts = type("string > 0").array();
var Requires = Facts.atLeastLength(1).array().atLeastLength(1);
var LinkValue = type({
  "+": "reject",
  link: type("string.url").and(/^https?:\/\//i).describe("an http or https address")
});
var FileValue = type({
  "+": "reject",
  file: "string > 0",
  "name?": "string > 0"
});
var ValueType = type("'text' | 'json' | 'link' | 'file'");
var ValueDeclaration = type({
  "+": "reject",
  about: "string > 0",
  type: ValueType.or(ValueType.array().atLeastLength(2)),
  "private?": "true"
});
var DesignLook = type({
  "+": "reject",
  id: "string > 0",
  label: "string > 0",
  "theme?": "string > 0",
  direction: "string > 0"
});
var DesignBuilder = type({
  "+": "reject",
  "themes?": "string > 0",
  "formFactors?": "string > 0",
  looks: DesignLook.array().atLeastLength(1),
  "tokens?": { "+": "reject", sets: "string > 0", use: "string > 0" }
});
var SurfaceActionBuilder = type({
  "+": "reject",
  "requires?": Requires,
  "reads?": "string[]",
  "returns?": Facts,
  "host?": "string[]"
});
var DirectorActionBuilder = type({
  "+": "reject",
  "requires?": Requires,
  returns: Facts,
  start: type({ workflow: "string > 0", "[string]": "unknown" }).or({
    "+": "reject",
    agent: "string > 0"
  }),
  "reads?": "string[]",
  writes: type("string[]").default(() => []),
  "provisions?": "string[] > 0",
  "presents?": "string[] > 0",
  "minutes?": "number > 0"
});
var IntentActionBuilder = type({
  "+": "reject",
  "requires?": Requires
});
var Workspace = type({
  "+": "reject",
  kind: "'app' | 'design'"
});
var AgentBuilder = type({
  "+": "reject",
  prompt: "string > 0",
  "skills?": "string > 0",
  "files?": "string > 0",
  "workspace?": "string > 0",
  "inputs?": "string > 0",
  "network?": "'none'"
});
var ReadyPlanActionStep = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  requires: Facts.default(() => []),
  "optional?": "boolean",
  "approval?": PlanStepApprovalWrite,
  "after?": { "+": "reject", plugin: "string > 0", action: "string > 0" },
  "title?": "string > 0",
  "input?": "Record<string, unknown>"
});
var ReadyPlanOutcomeStep = type({
  "+": "reject",
  title: "string > 0",
  kind: DocumentKind,
  requires: Facts.default(() => []),
  "optional?": "boolean",
  "approval?": PlanStepApprovalWrite
});
var ReadyPlanIncludeStep = type({
  "+": "reject",
  include: "string > 0"
});
var ReadyPlanStepBuilder = ReadyPlanActionStep.or(ReadyPlanOutcomeStep);
var ReadyPlanDeclaredStep = ReadyPlanStepBuilder.or(ReadyPlanIncludeStep);
var ReadyPlanDeclared = type({
  "+": "reject",
  handle: "string > 0",
  description: "string > 0",
  when: "string > 0",
  guidance: "string > 0",
  steps: ReadyPlanDeclaredStep.array().atLeastLength(1),
  "takeDown?": { "+": "reject", plugin: "string > 0", action: "string > 0" },
  "firstRun?": "string > 0"
});
var ReadyPlanBuilder = type({
  "+": "reject",
  runs: "'plan'",
  handle: "string > 0",
  description: "string > 0",
  when: "string > 0",
  guidance: "string > 0",
  steps: ReadyPlanStepBuilder.array().atLeastLength(1),
  "takeDown?": { "+": "reject", plugin: "string > 0", action: "string > 0" },
  "firstRun?": "string > 0"
});
var DirectorPlugin = type({
  "+": "reject",
  handle: "string > 0",
  description: "string > 0",
  when: "string > 0",
  "label?": "string > 0",
  "facts?": { "[string]": "string > 0" },
  "values?": { "[string]": ValueDeclaration },
  runs: "'director'",
  "starters?": { "[string]": "string > 0" },
  agents: type({ "[string]": AgentBuilder }).default(() => ({})),
  "appStarters?": { "[string]": AppStarter },
  "design?": DesignBuilder,
  credentials: Credentials.default(() => ({})),
  "pluginSettings?": "string > 0",
  "removal?": "string > 0",
  "toggleable?": "true",
  actions: type({ "[string]": "object" }).default(() => ({})),
  plans: ReadyPlanDeclared.array().default(() => [])
});
// ../../packages/plugin/src/refusals.ts
var parsed2 = (checked) => {
  if (checked instanceof type.errors)
    return;
  return checked;
};
// ../../packages/plugin/src/slots.ts
var UiSlot = type("'inline' | 'composer' | 'corner' | 'rail' | 'stage' | 'canvas' | 'modal'");
var PANE_SLOTS = new Set([
  "stage",
  "canvas",
  "corner",
  "rail"
]);
// ../../packages/publish-contract/src/publish.ts
var PUBLISH_RELEASE = "publish.release";
var PublishRelease = type({
  "+": "reject",
  target: "string > 0",
  url: type("string.url").and(/^https?:\/\//),
  version: "number.integer > 0",
  at: "string.date.iso",
  "replaceable?": "false"
});
var PUBLISH_KEEP = "publish.keep";
var PublishKeep = type({
  "+": "reject",
  link: type("string.url").and(/^https:\/\//),
  until: "string.date.iso",
  place: "string > 0"
});
var PUBLISH_HOLDING = "publish.holding";
var PublishHolding = type({
  "+": "reject",
  target: "string > 0",
  place: "string > 0",
  since: "string.date.iso",
  "costs?": "string > 0"
});
var GoAhead = type({ plan: "string > 0", at: "string.date.iso" });
var PUBLISH_TAKE_DOWN = "publish.take-down";
var PublishTakeDown = type({
  "+": "reject",
  target: "string > 0",
  "release?": "string.date.iso",
  "holding?": "string.date.iso"
});
var PublishTakeDowns = PublishTakeDown.array();
function recordedFor(target, release, holding) {
  return {
    ...release?.target === target ? { release: release.at } : {},
    ...holding?.target === target ? { holding: holding.since } : {}
  };
}
function takeDownStands(answer, target, release, holding) {
  const asked = parsed2(PublishTakeDowns(answer))?.find((each) => each.target === target);
  if (asked === undefined)
    return false;
  const now = recordedFor(target, release, holding);
  return (now.release !== undefined || now.holding !== undefined) && (now.release === undefined || now.release === asked.release) && (now.holding === undefined || now.holding === asked.holding);
}

// src/api.ts
import { createHash } from "crypto";

// src/target.ts
var TERMS_OF_SERVICE = "https://www.cloudflare.com/terms/";
var PRIVACY_POLICY = "https://www.cloudflare.com/privacypolicy/";
var TARGET = "cloudflare";
var TERMS = "cloudflare.terms";
var TERMS_STAND_MS = 60 * 60000;
var SITE = "cloudflare.site";
var CloudflareSite = type({
  "+": "reject",
  account: "string > 0",
  script: "string > 0",
  "database?": "string > 0",
  temporary: "boolean",
  "keepUntil?": "string.date.iso"
});

// src/api.ts
var API = "https://api.cloudflare.com/client/v4";

class CloudflareRefused extends Error {
  status;
  codes;
  constructor(status, codes) {
    super("cloudflare_refused");
    this.status = status;
    this.codes = codes;
    this.name = "CloudflareRefused";
  }
}

class CloudflareUnavailable extends Error {
  constructor(options) {
    super("cloudflare_unavailable", options);
    this.name = "CloudflareUnavailable";
  }
}
var Envelope = type({
  success: "boolean",
  "errors?": type({ code: "number" }).array().or("null"),
  "result?": "unknown"
});
var MAX_ANSWER_BYTES = 4 * 1024 * 1024;
async function call(client, method, path, shape, body, token = client.token) {
  for (;; ) {
    try {
      return await callOnce(client, method, path, shape, body, token);
    } catch (error) {
      if (!(error instanceof CloudflareRefused) || client.again === undefined || !await client.again(error))
        throw error;
    }
  }
}
async function callOnce(client, method, path, shape, body, token) {
  const headers = new Headers;
  if (token !== undefined)
    headers.set("authorization", `Bearer ${token}`);
  let sent;
  if (body instanceof FormData)
    sent = body;
  else if (body !== undefined) {
    headers.set("content-type", "application/json");
    sent = JSON.stringify(body);
  }
  let response;
  let answer;
  try {
    response = await client.fetch(`${API}${path}`, {
      method,
      headers,
      ...sent === undefined ? {} : { body: sent },
      redirect: "manual",
      signal: AbortSignal.any([client.signal, AbortSignal.timeout(120000)])
    });
    const text = await response.text();
    if (text.length > MAX_ANSWER_BYTES)
      throw new Error("answer_too_large");
    answer = JSON.parse(text);
  } catch (error) {
    if (client.signal.aborted)
      throw error;
    throw new CloudflareUnavailable({ cause: error });
  }
  const envelope = Envelope(answer);
  if (envelope instanceof type.errors) {
    if (response.status >= 400 && response.status < 500)
      throw new CloudflareRefused(response.status, []);
    throw new CloudflareUnavailable;
  }
  if (!response.ok || !envelope.success) {
    if (response.status >= 500)
      throw new CloudflareUnavailable;
    throw new CloudflareRefused(response.status, (envelope.errors ?? []).map(({ code }) => code));
  }
  const result = shape(envelope.result);
  if (result instanceof type.errors)
    throw new CloudflareUnavailable;
  return result;
}
var segment = (value) => encodeURIComponent(value);
var scripts = (account, script) => `/accounts/${segment(account)}/workers/scripts/${segment(script)}`;
var Challenge = type({
  challengeToken: "string > 0",
  seed: "string > 0",
  k: "number",
  g: "number",
  "+": "ignore"
});
var requestChallenge = (client) => call(client, "POST", "/provisioning/previews/challenge", Challenge, {});
var Temporary = type({
  account: { id: "string > 0", apiToken: "string > 0", "+": "ignore" },
  claim: { url: "string > 0", expiresAt: "string > 0", "+": "ignore" },
  "+": "ignore"
});
var createTemporaryAccount = (client, challengeToken, checkpoints) => call(client, "POST", "/provisioning/previews", Temporary, {
  termsOfService: TERMS_OF_SERVICE,
  privacyPolicy: PRIVACY_POLICY,
  acceptTermsOfService: "yes",
  challengeToken,
  solution: { checkpoints }
});
var Accounts = type({ id: "string > 0", "+": "ignore" }).array();
var listAccounts = async (client) => (await call(client, "GET", "/accounts?per_page=50", Accounts)).map(({ id }) => id);
var Verified = type({ status: "string", "+": "ignore" });
async function keyActive(client, account) {
  try {
    return (await call(client, "GET", "/user/tokens/verify", Verified)).status === "active";
  } catch (error) {
    if (!(error instanceof CloudflareRefused))
      throw error;
  }
  return (await call(client, "GET", `/accounts/${segment(account)}/tokens/verify`, Verified)).status === "active";
}
var Subdomain = type({ subdomain: "string", "+": "ignore" });
async function accountSubdomain(client, account) {
  try {
    const { subdomain } = await call(client, "GET", `/accounts/${segment(account)}/workers/subdomain`, Subdomain);
    return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain) ? subdomain : undefined;
  } catch (error) {
    if (error instanceof CloudflareRefused && error.status === 404)
      return;
    throw error;
  }
}
var enableWorkersDev = (client, account, script) => call(client, "POST", `${scripts(account, script)}/subdomain`, type("unknown"), { enabled: true, previews_enabled: false });
var Scripts = type({ id: "string", "+": "ignore" }).array();
var scriptNames = async (client, account) => (await call(client, "GET", `/accounts/${segment(account)}/workers/scripts`, Scripts)).map(({ id }) => id);
var deleteScript = (client, account, script) => call(client, "DELETE", scripts(account, script), type("unknown"));
async function uploadScript(client, account, script, metadata, module) {
  const form = new FormData;
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append(module.name, new File([new Uint8Array(module.source)], module.name, {
    type: "application/javascript+module"
  }));
  await call(client, "PUT", scripts(account, script), type("unknown"), form);
}
function assetHash({ path, bytes }) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  return createHash("sha256").update(Buffer.from(bytes).toString("base64") + extension).digest("hex").slice(0, 32);
}
var Session = type({
  jwt: "string > 0",
  "buckets?": type("string").array().array().or("null"),
  "+": "ignore"
});
async function uploadAssets(client, account, script, files) {
  const byHash = new Map(files.map((file) => [assetHash(file), file]));
  const session = await call(client, "POST", `${scripts(account, script)}/assets-upload-session`, Session, {
    manifest: Object.fromEntries(files.map((file) => [
      file.path,
      { hash: assetHash(file), size: file.bytes.byteLength }
    ]))
  });
  const buckets = session.buckets ?? [];
  if (buckets.length === 0)
    return session.jwt;
  let completion;
  for (const bucket of buckets) {
    const form = new FormData;
    for (const hash of bucket) {
      const file = byHash.get(hash);
      if (file === undefined)
        throw new CloudflareUnavailable;
      form.append(hash, new File([Buffer.from(file.bytes).toString("base64")], hash, {
        type: file.contentType
      }));
    }
    const uploaded = await call({ fetch: client.plain, plain: client.plain, signal: client.signal }, "POST", `/accounts/${segment(account)}/workers/assets/upload?base64=true`, type({ "jwt?": "string", "+": "ignore" }).or("null"), form, session.jwt);
    if (uploaded?.jwt)
      completion = uploaded.jwt;
  }
  if (completion === undefined)
    throw new CloudflareUnavailable;
  return completion;
}
var Database = type({ uuid: "string > 0", "+": "ignore" });
var createDatabase = async (client, account, name) => (await call(client, "POST", `/accounts/${segment(account)}/d1/database`, Database, { name })).uuid;
var Query = type({
  "results?": type({ "[string]": "unknown" }).array().or("null"),
  success: "boolean",
  "+": "ignore"
}).array();
var query = (client, account, database, sql, params) => call(client, "POST", `/accounts/${segment(account)}/d1/database/${segment(database)}/query`, Query, params === undefined ? { sql } : { sql, params });

// src/config.ts
var CONFIG_FILE = "wrangler.jsonc";
function parseJsonc(text) {
  let plain = "";
  for (let at = 0;at < text.length; at++) {
    const char = text[at];
    if (char === '"') {
      let end = at + 1;
      while (end < text.length && text[end] !== '"')
        end += text[end] === "\\" ? 2 : 1;
      plain += text.slice(at, end + 1);
      at = end;
    } else if (char === "/" && text[at + 1] === "/") {
      while (at < text.length && text[at] !== `
`)
        at++;
      plain += `
`;
    } else if (char === "/" && text[at + 1] === "*") {
      const end = text.indexOf("*/", at + 2);
      if (end < 0)
        return;
      plain += " ";
      at = end + 1;
    } else
      plain += char;
  }
  let json = "";
  for (let at = 0;at < plain.length; at++) {
    const char = plain[at];
    if (char === '"') {
      let end = at + 1;
      while (end < plain.length && plain[end] !== '"')
        end += plain[end] === "\\" ? 2 : 1;
      json += plain.slice(at, end + 1);
      at = end;
    } else if (char === ",") {
      let next = at + 1;
      while (next < plain.length && /\s/.test(plain[next] ?? ""))
        next++;
      if (plain[next] !== "}" && plain[next] !== "]")
        json += char;
    } else
      json += char;
  }
  try {
    return JSON.parse(json);
  } catch (error) {
    if (error instanceof SyntaxError)
      return;
    throw error;
  }
}
var NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
var DATE = /^\d{4}-\d{2}-\d{2}$/;
var FLAG = /^[a-z0-9_]{1,64}$/;
var IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
var DATABASE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var ROUTE_PATTERN = /^!?\/[!-~]{0,255}$/;
var PLAIN_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
var MAX_PATH = 128;
var NOT_FOUND = ["none", "404-page", "single-page-application"];
var HTML = [
  "auto-trailing-slash",
  "force-trailing-slash",
  "drop-trailing-slash",
  "none"
];
var KNOWN_UNPUBLISHED = new Set([
  "account_id",
  "ai",
  "analytics_engine_datasets",
  "browser",
  "build",
  "containers",
  "dispatch_namespaces",
  "durable_objects",
  "env",
  "hyperdrive",
  "kv_namespaces",
  "limits",
  "migrations",
  "mtls_certificates",
  "placement",
  "queues",
  "r2_buckets",
  "route",
  "routes",
  "rules",
  "secrets_store_secrets",
  "send_email",
  "services",
  "site",
  "tail_consumers",
  "triggers",
  "unsafe",
  "vectorize",
  "version_metadata",
  "workflows"
]);
var TOP = new Set([
  "$schema",
  "name",
  "main",
  "compatibility_date",
  "compatibility_flags",
  "assets",
  "d1_databases",
  "vars",
  "observability",
  "upload_source_maps"
]);
var ASSET_FIELDS = new Set([
  "directory",
  "binding",
  "not_found_handling",
  "html_handling",
  "run_worker_first"
]);
var DATABASE_FIELDS = new Set([
  "binding",
  "database_name",
  "database_id",
  "migrations_dir",
  "migrations_table"
]);
var isRecord2 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var isPath = (value) => typeof value === "string" && value.length <= MAX_PATH && PLAIN_PATH.test(value) && !(AppBuildPath(value) instanceof type.errors);
var overlaps = (one, other) => one === other || one.startsWith(`${other}/`) || other.startsWith(`${one}/`);
function readAssets(given, problems) {
  if (given === undefined)
    return;
  if (!isRecord2(given) || !isPath(given["directory"])) {
    problems.push("assets.directory does not name the built client's folder in letters, digits, dots, dashes, underscores and slashes");
    return;
  }
  if (Object.keys(given).some((key) => !ASSET_FIELDS.has(key)))
    problems.push("assets sets a field Builder does not publish");
  const { binding, not_found_handling, html_handling, run_worker_first } = given;
  if (binding !== undefined && (typeof binding !== "string" || !IDENTIFIER.test(binding)))
    problems.push("assets.binding is not a name such as ASSETS");
  if (not_found_handling !== undefined && (typeof not_found_handling !== "string" || !NOT_FOUND.includes(not_found_handling)))
    problems.push("assets.not_found_handling is not one Cloudflare takes");
  if (html_handling !== undefined && (typeof html_handling !== "string" || !HTML.includes(html_handling)))
    problems.push("assets.html_handling is not one Cloudflare takes");
  const routes = Array.isArray(run_worker_first) && run_worker_first.every((route) => typeof route === "string" && ROUTE_PATTERN.test(route));
  if (run_worker_first !== undefined && typeof run_worker_first !== "boolean" && !routes)
    problems.push("assets.run_worker_first is not true, false or a list of paths such as /api/*");
  const config = {};
  if (typeof not_found_handling === "string")
    config.not_found_handling = not_found_handling;
  if (typeof html_handling === "string")
    config.html_handling = html_handling;
  if (typeof run_worker_first === "boolean" || routes)
    config.run_worker_first = run_worker_first;
  return {
    directory: given["directory"],
    ...typeof binding === "string" ? { binding } : {},
    config
  };
}
function readDatabase(databases, problems) {
  if (!Array.isArray(databases)) {
    problems.push("d1_databases is not a list");
    return;
  }
  if (databases.length > 1) {
    problems.push("d1_databases binds more than one database");
    return;
  }
  const [given] = databases;
  if (given === undefined)
    return;
  if (!isRecord2(given) || typeof given["binding"] !== "string") {
    problems.push("d1_databases[0] has no binding such as DB");
    return;
  }
  const {
    binding,
    database_name,
    migrations_dir = "migrations",
    migrations_table = "d1_migrations"
  } = given;
  const found = problems.length;
  if (Object.keys(given).some((key) => !DATABASE_FIELDS.has(key)))
    problems.push("d1_databases[0] sets a field Builder does not publish");
  if (!IDENTIFIER.test(binding))
    problems.push("d1_databases[0].binding is not a name such as DB");
  if (database_name !== undefined && (typeof database_name !== "string" || !DATABASE_NAME.test(database_name)))
    problems.push("d1_databases[0].database_name is not letters, digits, dashes and underscores");
  if (!isPath(migrations_dir))
    problems.push("d1_databases[0].migrations_dir does not name a folder inside the app in letters, digits, dots, dashes, underscores and slashes");
  if (typeof migrations_table !== "string" || !IDENTIFIER.test(migrations_table))
    problems.push("d1_databases[0].migrations_table is not a table name");
  if (problems.length > found)
    return;
  return {
    binding,
    ...typeof database_name === "string" ? { name: database_name } : {},
    migrations: String(migrations_dir),
    table: String(migrations_table)
  };
}
function readVars(given, problems) {
  const vars = {};
  if (!isRecord2(given)) {
    problems.push("vars is not an object of settings");
    return vars;
  }
  for (const [key, value] of Object.entries(given)) {
    if (!IDENTIFIER.test(key))
      problems.push("vars has a name that is not one");
    else if (typeof value !== "string")
      problems.push("vars has a setting that is not text");
    else
      vars[key] = value;
  }
  return vars;
}
function readWorkersConfig(text) {
  if (text === undefined)
    return { ok: false, problems: [`the app has no ${CONFIG_FILE}`] };
  const parsed = parseJsonc(text);
  if (!isRecord2(parsed))
    return {
      ok: false,
      problems: [`${CONFIG_FILE} is not a JSON object with comments`]
    };
  const problems = [];
  for (const key of Object.keys(parsed))
    if (!TOP.has(key))
      problems.push(KNOWN_UNPUBLISHED.has(key) ? `${CONFIG_FILE} sets ${key}, which Builder does not publish` : `${CONFIG_FILE} sets a field Builder does not publish`);
  const { name, main, compatibility_date, compatibility_flags } = parsed;
  if (typeof name !== "string" || !NAME.test(name))
    problems.push("name is not lowercase letters, digits and dashes of at most 63 characters");
  if (!isPath(main) || !/\.m?js$/.test(main))
    problems.push("main does not name the built worker module (a .js file inside the app, named in letters, digits, dots, dashes, underscores and slashes)");
  if (typeof compatibility_date !== "string" || !DATE.test(compatibility_date))
    problems.push("compatibility_date is not a date such as 2026-11-01");
  const flags = compatibility_flags ?? [];
  if (!Array.isArray(flags) || !flags.every((flag) => typeof flag === "string" && FLAG.test(flag)))
    problems.push("compatibility_flags is not a list of flag names");
  else if (!flags.includes("nodejs_compat"))
    problems.push("compatibility_flags does not hold nodejs_compat");
  const assets = readAssets(parsed["assets"], problems);
  const database = readDatabase(parsed["d1_databases"] ?? [], problems);
  const vars = readVars(parsed["vars"] ?? {}, problems);
  const bindings = [
    ...Object.keys(vars).filter((key) => key !== "NODE_ENV"),
    ...database ? [database.binding] : [],
    ...assets?.binding ? [assets.binding] : []
  ];
  if (new Set(bindings).size !== bindings.length)
    problems.push(`two names the worker reads in ${CONFIG_FILE} are the same`);
  if (assets !== undefined && isPath(main) && overlaps(main, assets.directory))
    problems.push("main lies inside assets.directory, which anyone can read");
  if (assets !== undefined && database !== undefined && overlaps(database.migrations, assets.directory))
    problems.push("d1_databases[0].migrations_dir lies inside assets.directory, which anyone can read");
  if (problems.length > 0)
    return { ok: false, problems };
  return {
    ok: true,
    config: {
      name,
      main,
      compatibilityDate: compatibility_date,
      compatibilityFlags: flags,
      ...assets ? { assets } : {},
      ...database ? { database } : {},
      vars
    }
  };
}

// src/seam.ts
class BuilderUnavailable extends Error {
  constructor(options) {
    super("builder_unavailable", options);
    this.name = "BuilderUnavailable";
  }
}
function waitingWithin(clock, signal, { withinMs, everyMs, from = clock.now() }) {
  return async () => {
    signal.throwIfAborted();
    if (clock.now() - from >= withinMs)
      return false;
    await clock.sleep(everyMs);
    signal.throwIfAborted();
    return true;
  };
}
var failed = (code, fields = {}) => ({ ok: false, code, ...fields });
var Production = AppStarter.get("production");
function declaredProduction(values) {
  const production = values?.["stack.production"];
  if (production === undefined || production === null)
    return;
  return Production(production);
}
var TAKE_DOWN_VALUES = [
  PUBLISH_TAKE_DOWN,
  PUBLISH_RELEASE,
  PUBLISH_HOLDING
];
var PublishRelease2 = type({
  "+": "reject",
  target: "string > 0",
  url: type("string.url").and(/^https?:\/\//),
  version: "string > 0",
  at: "string.date.iso",
  "replaceable?": "false"
});
var takeDownAgreed = (values, target) => takeDownStands(values[PUBLISH_TAKE_DOWN], target, parsed2(PublishRelease2(values[PUBLISH_RELEASE])), parsed2(PublishHolding(values[PUBLISH_HOLDING])));
async function savedNewVersion(hub, folder, version) {
  try {
    const saved = await hub.saveFolder(folder);
    if ("refused" in saved || saved.version === version)
      return;
    return saved.version;
  } catch (error) {
    if (error instanceof BuilderUnavailable)
      return;
    throw error;
  }
}
function settingsFile(opening, settings) {
  const comment = (words) => words.replace(/^/gm, "# ");
  return `${[
    comment(opening),
    ...settings.map(([name, value, about]) => `${comment(about)}
${name}=${value}`)
  ].join(`

`)}
`;
}

// src/app-files.ts
var CONTENT_TYPES = {
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  txt: "text/plain",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  webmanifest: "application/manifest+json",
  wasm: "application/wasm",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg"
};
var extensionOf = (path) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
};
var contentType = (path) => CONTENT_TYPES[extensionOf(path)] ?? "application/octet-stream";
var inside = (folder, path) => path.startsWith(`${folder}/`);
var MIGRATION = /^[A-Za-z0-9_.-]{1,128}\.sql$/;
async function savedApp(hub, values) {
  const production = declaredProduction(values);
  if (production === undefined || production instanceof type.errors)
    return failed("not_publishable");
  const source = await hub.source();
  if (source === undefined)
    return failed("app_not_saved");
  const { files } = source;
  const configText = files.get(CONFIG_FILE);
  const reading = readWorkersConfig(configText === undefined ? undefined : new TextDecoder().decode(configText));
  if (!reading.ok)
    return failed("not_fitted");
  const { config } = reading;
  const migrations = [];
  if (config.database)
    for (const [path, bytes] of files) {
      if (!inside(config.database.migrations, path))
        continue;
      const name = path.slice(config.database.migrations.length + 1);
      if (name.includes("/") || !name.endsWith(".sql"))
        continue;
      if (!MIGRATION.test(name))
        return failed("migration_misnamed");
      migrations.push({ name, sql: new TextDecoder().decode(bytes) });
    }
  migrations.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { version: source.version, production, config, migrations };
}
function publishFolder({
  production,
  config
}) {
  return {
    settings: settingsFile("What publish.sh needs. Builder rewrites this file each time it publishes.", [
      [
        "PUBLISH_INSTALL",
        production.install,
        "How the app installs, run in its folder."
      ],
      [
        "PUBLISH_BUILD",
        production.build,
        "How the app builds, after it installs."
      ],
      [
        "PUBLISH_ASSETS",
        config.assets?.directory ?? "",
        "The folder of built files Cloudflare serves as they are, or nothing when there is none."
      ],
      [
        "PUBLISH_DATABASE",
        config.database ? config.database.name ?? config.name : "",
        "The name of the app's database in the Cloudflare account, or nothing when it has none."
      ]
    ]),
    ...{
      "README.md": `# Publishing to Cloudflare

This folder publishes the app to Cloudflare the way Builder does. It works from any Mac or Linux
computer. Builder rewrites these files each time it publishes.

## What you need

- Node.js. Its \`npx\` fetches Cloudflare's \`wrangler\` tool on the first publish.
- The tools the app builds with, such as Bun.
- A Cloudflare account. Sign in once with \`npx wrangler login\`. Or set \`CLOUDFLARE_API_TOKEN\`, and
  \`CLOUDFLARE_ACCOUNT_ID\` too if the token reaches several accounts.

## Publish

    sh publish.sh

It installs and builds the app, updates its database, and puts it on Cloudflare. It prints the
address people open. If a step fails, it stops there and prints why.

- In the account Builder published to, this updates the app at the same address and keeps what
  people entered.
- In another account, it makes a new copy with an empty database.
- In either, it replaces any app in that account with the same name.

A temporary account Builder made is not yours until you keep it. Keep it from the Publish tab in
Builder first, then sign in to it.

\`settings\` holds how the app installs and builds, and the name of its database.

## Take it down

From the app's folder, run \`npx wrangler delete\`. That removes the app and keeps its database.
`,
      "publish.sh": `#!/bin/sh
# Publishes this app to Cloudflare the same way Builder does, with wrangler and the Cloudflare
# account wrangler is signed in to. See README.md in this folder.
set -euf
# With no input to read, wrangler never stops to ask a question.
exec </dev/null

HERE=$(cd -P -- "$(dirname -- "$0")" >/dev/null && pwd)
WRANGLER=\${WRANGLER:-npx --yes wrangler@4.170.0}

# Reads NAME=value lines into setting_NAME. The value is everything after the first "=", taken as
# it is. Empty lines and lines that start with # are skipped.
while IFS= read -r line || [ -n "$line" ]; do
  case $line in '' | '#'*) continue ;; esac
  name=\${line%%=*}
  case $name in "$line" | '' | [0-9]* | *[!A-Za-z0-9_]*)
    printf '%s\\n' "settings: not a NAME=value line: $line" >&2
    exit 2
    ;;
  esac
  eval "setting_$name=\\\${line#*=}"
done <"$HERE/settings"
ASSETS=\${setting_PUBLISH_ASSETS-}
DATABASE=\${setting_PUBLISH_DATABASE-}

# This folder is two levels below the app's root, where wrangler.jsonc is.
cd -P -- "$HERE/../.."
# wrangler finds the database Builder made by this name, so wrangler.jsonc must use the same
# name. With another name wrangler would make a new, empty database.
if [ -n "$DATABASE" ] && ! grep -q "\\"database_name\\": *\\"$DATABASE\\"" wrangler.jsonc; then
  printf '%s\\n' "wrangler.jsonc: give the database in d1_databases \\"database_name\\": \\"$DATABASE\\"" >&2
  exit 2
fi
sh -c "\${setting_PUBLISH_INSTALL-}"
sh -c "\${setting_PUBLISH_BUILD-}"

# Builder never serves source maps, because they would show anyone the app's source.
if [ -n "$ASSETS" ]; then printf '*.map\\n' >"$ASSETS/.assetsignore"; fi

# The database is made ready first, so the new version never runs against an old schema.
if [ -n "$DATABASE" ]; then
  $WRANGLER d1 info "$DATABASE" >/dev/null 2>&1 || $WRANGLER d1 create "$DATABASE"
  $WRANGLER d1 migrations apply "$DATABASE" --remote
fi
# The worker is already built. It goes up as it is, the way Builder sends it, with no second bundle.
$WRANGLER deploy --no-bundle --var NODE_ENV:production
`
    }
  };
}
var BUILD_CODES = {
  app_not_filed: ["app_not_saved"],
  stack_production_missing: ["not_publishable"],
  invalid_stack_production: ["not_publishable"],
  app_command_running: ["builder_busy"],
  install_failed: ["install_failed"],
  build_failed: ["build_failed"],
  build_timed_out: ["build_timed_out"],
  build_path_missing: ["not_fitted"],
  build_path_is_link: ["not_fitted"],
  build_output_too_large: ["too_large", { limit: "build_size" }]
};
async function builtApp(hub, { version, config }) {
  const built = await hub.build([
    config.main,
    ...config.assets ? [config.assets.directory] : []
  ]);
  if ("refused" in built) {
    const [code, fields] = BUILD_CODES[built.refused];
    return failed(code, fields);
  }
  if (built.version !== version)
    return failed("app_changed");
  const { files } = built;
  const worker = files.get(config.main);
  if (worker === undefined)
    return failed("not_fitted");
  const assets = [];
  const directory = config.assets?.directory;
  if (directory !== undefined) {
    for (const [path, bytes] of files)
      if (inside(directory, path) && extensionOf(path) !== "map") {
        const served = path.slice(directory.length);
        assets.push({ path: served, bytes, contentType: contentType(served) });
      }
  }
  return { worker, assets };
}

// src/challenge.ts
import { createHash as createHash2 } from "crypto";
var MAX_WORK = 64000000;
var MAX_CHECKPOINTS = 1e6;
var SLICE = 1e5;
function solvable({ seed, k, g }) {
  return Number.isSafeInteger(k) && Number.isSafeInteger(g) && k >= 1 && g >= 1 && k <= MAX_CHECKPOINTS && k * g <= MAX_WORK && Buffer.from(seed, "base64url").length === 32;
}
async function solve(work) {
  if (!solvable(work))
    throw new Error("challenge_unsolvable");
  const { k, g } = work;
  const out = Buffer.alloc((k + 1) * 32);
  let current = createHash2("sha256").update(Buffer.from(work.seed, "base64url")).digest();
  current.copy(out, 0);
  let since = 0;
  for (let checkpoint = 1;checkpoint <= k; checkpoint++) {
    for (let round = 0;round < g; round++)
      current = createHash2("sha256").update(current).digest();
    current.copy(out, checkpoint * 32);
    since += g;
    if (since >= SLICE) {
      since = 0;
      await new Promise((resume) => setTimeout(resume, 0));
    }
  }
  return out.toString("base64");
}

// src/codes.ts
var isOutcome = (value) => typeof value === "object" && value !== null && ("ok" in value);

// src/cloudflare.ts
var PERMISSION = {
  account: "Account Settings Read",
  workers: "Workers Scripts Edit",
  database: "D1 Edit"
};
var AUTHENTICATION = 1e4;
var SCRIPT_STARTUP = 10021;
var SCRIPT_TOO_LARGE = 10027;
var LIMITS = {
  temporary: { files: 1000, fileBytes: 5 * 1024 * 1024 },
  own: { files: 20000, fileBytes: 25 * 1024 * 1024 }
};
var WORKER_GZIP_BYTES = 3 * 1024 * 1024;
var ANSWER_WAIT_MS = 120000;
var ANSWER_EVERY_MS = 3000;
var KEEP_FOR_MS = 60 * 60000;
var SETTLES_WITHIN_MS = 60000;
var SETTLE_EVERY_MS = 2000;
var CLOCK_SKEW_MS = 60000;
var siteOf = (values) => parsed2(CloudflareSite(values[SITE]));
var set = (value) => value !== undefined && value !== null;
function outcomeOf(error) {
  if (error instanceof CloudflareUnavailable || error instanceof CloudflareRefused)
    return failed("cloudflare_unavailable");
  return failed("builder_unavailable");
}
var keyRefusal = (error) => error.status === 401 || error.status === 403 || error.codes.includes(AUTHENTICATION);
async function calling(account, permission, run, refused = () => {
  return;
}) {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof CloudflareRefused))
      throw error;
    if (account === "own" && keyRefusal(error))
      return failed("key_refused", { permission: PERMISSION[permission] });
    const outcome = refused(error);
    if (outcome === undefined)
      throw error;
    return outcome;
  }
}
function accepted(deps, values) {
  const at = values[TERMS];
  if (typeof at !== "string")
    return false;
  const since = deps.now().getTime() - new Date(at).getTime();
  return since >= -CLOCK_SKEW_MS && since <= TERMS_STAND_MS;
}
async function chosenAccount(deps, values) {
  const key = await deps.key();
  if (key === undefined) {
    if (accepted(deps, values))
      return { account: "temporary" };
    if (set(values[TERMS]))
      await deps.hub.record({ [TERMS]: null });
    return failed("no_account_chosen");
  }
  const client = { fetch: key, plain: deps.fetch, signal: deps.signal };
  const recorded = siteOf(values)?.account;
  const accounts = await calling("own", "account", () => listAccounts(client));
  if (isOutcome(accounts)) {
    if (recorded === undefined)
      return accounts;
    const active = await calling("own", "account", () => keyActive(client, recorded));
    return active === false ? failed("key_refused") : accounts;
  }
  const id = recorded !== undefined && accounts.includes(recorded) ? recorded : accounts.length === 1 ? accounts[0] : undefined;
  if (id === undefined)
    return accounts.length === 0 ? failed("key_refused", { permission: PERMISSION.account }) : failed("several_accounts");
  const active = await calling("own", "account", () => keyActive(client, id));
  if (isOutcome(active))
    return active;
  if (!active)
    return failed("key_refused");
  return { account: "own", client, id };
}
function beyondLimits(account, { worker, assets }) {
  const limits = LIMITS[account];
  if (assets.length > limits.files)
    return failed("too_large", {
      limit: "files",
      files: assets.length,
      maxFiles: limits.files
    });
  if (assets.some(({ bytes }) => bytes.byteLength > limits.fileBytes))
    return failed("too_large", {
      limit: "file_size",
      maxMb: limits.fileBytes / 1024 / 1024
    });
  if (account === "temporary" && gzipSync(worker).byteLength > WORKER_GZIP_BYTES)
    return failed("too_large", {
      limit: "worker_size",
      maxMb: WORKER_GZIP_BYTES / 1024 / 1024
    });
  return;
}
async function ownDestination({ client, id }, script, site) {
  const subdomain = await calling("own", "workers", () => accountSubdomain(client, id));
  if (isOutcome(subdomain))
    return subdomain;
  if (subdomain === undefined)
    return failed("no_subdomain");
  if (site?.account !== id || site.script !== script) {
    const names = await calling("own", "workers", () => scriptNames(client, id));
    if (isOutcome(names))
      return names;
    if (names.includes(script))
      return failed("name_taken");
  }
  return { account: "own", client, id, subdomain };
}
async function madeTemporaryAccount(deps) {
  const plain = {
    fetch: deps.fetch,
    plain: deps.fetch,
    signal: deps.signal
  };
  const notCreated = () => failed("account_not_created");
  const challenge = await calling("temporary", "account", () => requestChallenge(plain), notCreated);
  if (isOutcome(challenge))
    return challenge;
  if (!solvable(challenge))
    throw new CloudflareUnavailable;
  const proof = await solve(challenge);
  return calling("temporary", "account", () => createTemporaryAccount(plain, challenge.challengeToken, proof), notCreated);
}
var siteFor = (destination, script, database) => ({
  account: destination.id,
  script,
  ...database === undefined ? {} : { database },
  temporary: destination.account === "temporary",
  ...destination.keepUntil === undefined ? {} : { keepUntil: destination.keepUntil }
});
async function recordSurely(deps, values) {
  try {
    await deps.hub.record(values);
  } catch (error) {
    if (!(error instanceof BuilderUnavailable) || deps.signal.aborted)
      throw error;
    await deps.hub.record(values);
  }
}
async function savedKeepLink(deps, made, script) {
  const deadline = new Date(made.claim.expiresAt);
  const keepUntil = (Number.isNaN(deadline.getTime()) ? new Date(deps.now().getTime() + KEEP_FOR_MS) : deadline).toISOString();
  const keep = PublishKeep({
    link: made.claim.url,
    until: keepUntil,
    place: "Cloudflare"
  });
  if (keep instanceof type.errors)
    throw new CloudflareUnavailable;
  await recordSurely(deps, {
    [TERMS]: null,
    [PUBLISH_KEEP]: keep,
    [SITE]: siteFor({ account: "temporary", id: made.account.id, keepUntil }, script, undefined)
  });
  return keepUntil;
}
function untilSettled(deps, madeAt) {
  const settling = waitingWithin({ now: () => deps.now().getTime(), sleep: (ms) => deps.sleep(ms) }, deps.signal, { withinMs: SETTLES_WITHIN_MS, everyMs: SETTLE_EVERY_MS, from: madeAt });
  return async (refusal) => (refusal.status === 401 || refusal.status === 403) && refusal.codes.includes(AUTHENTICATION) && settling();
}
async function temporaryDestination(deps, made, madeAt, keepUntil) {
  const client = {
    fetch: deps.fetch,
    plain: deps.fetch,
    token: made.account.apiToken,
    signal: deps.signal,
    again: untilSettled(deps, madeAt)
  };
  const subdomain = await accountSubdomain(client, made.account.id);
  if (subdomain === undefined)
    throw new CloudflareUnavailable;
  return {
    account: "temporary",
    client,
    id: made.account.id,
    subdomain,
    keepUntil
  };
}
async function readyDatabase(deps, destination, { config, migrations }, site) {
  const declared = config.database;
  if (declared === undefined)
    return;
  const { account, client } = destination;
  const at = destination.id;
  let found = site?.account === at ? site.database : undefined;
  if (found === undefined) {
    const created = await calling(account, "database", () => createDatabase(client, at, declared.name ?? config.name), () => failed("database_not_created"));
    if (isOutcome(created))
      return created;
    found = created;
    await deps.hub.record({ [SITE]: siteFor(destination, config.name, found) });
  }
  const id = found;
  const { table } = declared;
  const applied = await calling(account, "database", async () => {
    await query(client, at, id, `CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`);
    const [listed] = await query(client, at, id, `SELECT name FROM ${table}`);
    const names = new Set;
    for (const row of listed?.results ?? [])
      if (typeof row["name"] === "string")
        names.add(row["name"]);
    return names;
  });
  if (isOutcome(applied))
    return applied;
  for (const { name, sql } of migrations) {
    if (applied.has(name))
      continue;
    const body = sql.trimEnd().replace(/;+$/, "");
    const ran = await calling(account, "database", () => query(client, at, id, `${body};
INSERT INTO ${table} (name) VALUES ('${name}');`), () => failed("migration_failed", { migration: name }));
    if (isOutcome(ran))
      return ran;
  }
  return id;
}
var bindingsOf = (config, version, database) => [
  ...Object.entries(config.vars).filter(([name]) => name !== "NODE_ENV" && name !== "BUILDER_VERSION").map(([name, text]) => ({ type: "plain_text", name, text })),
  { type: "plain_text", name: "NODE_ENV", text: "production" },
  { type: "plain_text", name: "BUILDER_VERSION", text: version },
  ...config.database && database !== undefined ? [{ type: "d1", name: config.database.binding, id: database }] : [],
  ...config.assets?.binding ? [{ type: "assets", name: config.assets.binding }] : []
];
async function upload({ account, client, id }, { config, version }, { worker, assets }, database) {
  const script = config.name;
  const jwt = config.assets ? await calling(account, "workers", () => uploadAssets(client, id, script, assets)) : undefined;
  if (isOutcome(jwt))
    return jwt;
  const module = config.main.slice(config.main.lastIndexOf("/") + 1);
  const uploaded = await calling(account, "workers", async () => {
    await uploadScript(client, id, script, {
      main_module: module,
      compatibility_date: config.compatibilityDate,
      compatibility_flags: config.compatibilityFlags,
      bindings: bindingsOf(config, version, database),
      ...config.assets && jwt !== undefined ? { assets: { jwt, config: config.assets.config } } : {}
    }, { name: module, source: worker });
    await enableWorkersDev(client, id, script);
  }, (error) => error.codes.includes(SCRIPT_STARTUP) ? failed("worker_refused") : error.codes.includes(SCRIPT_TOO_LARGE) ? failed("too_large", { limit: "worker_size" }) : undefined);
  return isOutcome(uploaded) ? uploaded : undefined;
}
async function publishTo(deps, destination, saved, built, site) {
  const database = await readyDatabase(deps, destination, saved, site);
  if (isOutcome(database))
    return database;
  const failure = await upload(destination, saved, built, database);
  if (failure !== undefined)
    return failure;
  return database === undefined ? {} : { database };
}
var answers = (status) => status !== undefined && status !== 404 && status < 500;
async function answersWithin(deps, url, ms) {
  const until = deps.now().getTime() + ms;
  for (;; ) {
    if (answers(await deps.visit(url)))
      return true;
    if (deps.now().getTime() >= until)
      return false;
    await deps.sleep(ANSWER_EVERY_MS);
  }
}
var minutesLeft = (deps, until) => Math.max(0, Math.floor((new Date(until).getTime() - deps.now().getTime()) / 60000));
async function finish(deps, destination, saved, database, values) {
  const script = saved.config.name;
  const url = `https://${script}.${destination.subdomain}.workers.dev/`;
  const release = {
    target: TARGET,
    url,
    version: saved.version,
    at: deps.now().toISOString(),
    ...destination.account === "own" ? {} : { replaceable: false }
  };
  await recordSurely(deps, {
    [SITE]: siteFor(destination, script, database),
    [PUBLISH_RELEASE]: release,
    ...destination.account === "own" ? {
      [PUBLISH_KEEP]: null,
      ...set(values[TERMS]) ? { [TERMS]: null } : {}
    } : {}
  });
  const keep = destination.keepUntil === undefined ? {} : { keepWithinMinutes: minutesLeft(deps, destination.keepUntil) };
  if (!await answersWithin(deps, url, ANSWER_WAIT_MS))
    return failed("not_answering_yet", { url, ...keep });
  return { ok: true, url, ...keep };
}
async function releaseApp(deps) {
  const values = await deps.hub.values([
    "stack.production",
    PUBLISH_RELEASE,
    SITE,
    TERMS
  ]);
  const read = await savedApp(deps.hub, values);
  if (isOutcome(read))
    return read;
  const chosen = await chosenAccount(deps, values);
  if (isOutcome(chosen))
    return chosen;
  const version = await savedNewVersion(deps.hub, publishFolder(read), read.version);
  const saved = version === undefined ? read : { ...read, version };
  const built = await builtApp(deps.hub, saved);
  if (isOutcome(built))
    return built;
  const beyond = beyondLimits(chosen.account, built);
  if (beyond !== undefined)
    return beyond;
  const site = siteOf(values);
  const script = saved.config.name;
  if (chosen.account === "own") {
    const destination = await ownDestination(chosen, script, site);
    if (isOutcome(destination))
      return destination;
    const published = await publishTo(deps, destination, saved, built, site);
    if (isOutcome(published))
      return published;
    return finish(deps, destination, saved, published.database, values);
  }
  const made = await madeTemporaryAccount(deps);
  if (isOutcome(made))
    return made;
  const madeAt = deps.now().getTime();
  let keepUntil;
  try {
    keepUntil = await savedKeepLink(deps, made, script);
  } catch (error) {
    return { ...outcomeOf(error), emptyTemporaryAccount: "unreachable" };
  }
  let reached;
  try {
    const destination = await temporaryDestination(deps, made, madeAt, keepUntil);
    const published = await publishTo(deps, destination, saved, built, site);
    reached = isOutcome(published) ? published : { destination, ...published };
  } catch (error) {
    reached = outcomeOf(error);
  }
  if (isOutcome(reached))
    return { ...reached, emptyTemporaryAccount: "keepable" };
  return finish(deps, reached.destination, saved, reached.database, values);
}
var recordedRelease = (values) => {
  const release = PublishRelease2(values[PUBLISH_RELEASE]);
  return release instanceof type.errors || release.target !== TARGET ? undefined : release;
};
async function statusOf(deps) {
  const release = recordedRelease(await deps.hub.values([PUBLISH_RELEASE]));
  if (release === undefined)
    return { ok: true, state: "not_published" };
  return {
    ok: true,
    state: answers(await deps.visit(release.url)) ? "answering" : "not_answering",
    url: release.url
  };
}
async function unpublishApp(deps) {
  const values = await deps.hub.values([...TAKE_DOWN_VALUES, SITE]);
  if (!takeDownAgreed(values, TARGET))
    return failed("not_agreed");
  const site = siteOf(values);
  if (site === undefined)
    return failed("not_published");
  const key = await deps.key();
  if (key === undefined)
    return failed("needs_own_account", { temporary: site.temporary });
  const client = { fetch: key, plain: deps.fetch, signal: deps.signal };
  const accounts = await calling("own", "account", () => listAccounts(client));
  if (isOutcome(accounts))
    return accounts;
  if (!accounts.includes(site.account))
    return failed("other_account", { temporary: site.temporary });
  const deleted = await calling("own", "workers", () => deleteScript(client, site.account, site.script), (error) => error.status === 404 ? { ok: true } : undefined);
  if (isOutcome(deleted) && !deleted.ok)
    return deleted;
  await deps.hub.record({
    ...recordedRelease(values) === undefined ? {} : { [PUBLISH_RELEASE]: null },
    [PUBLISH_KEEP]: null
  });
  return { ok: true, databaseKept: site.database !== undefined };
}
var handled = (tool) => async (deps) => {
  try {
    return await tool(deps);
  } catch (error) {
    return outcomeOf(error);
  }
};
var release = handled(releaseApp);
var status = handled(statusOf);
var unpublish = handled(unpublishApp);

// src/proxy-fetch.ts
var ORIGIN = "https://api.cloudflare.com";
var NEW_ACCOUNT = "POST /client/v4/provisioning/previews";
var HELD_TOKEN = "held-by-builder";
var HELD_LINK = "https://held-by-builder.invalid/";
function proxiedFetch(proxy) {
  const base = proxy.replace(/\/+$/, "");
  return async (url, init) => {
    if (!url.startsWith(`${ORIGIN}/`))
      return fetch(url, init);
    const path = url.slice(ORIGIN.length);
    const headers = new Headers(init.headers);
    if (headers.get("authorization") === `Bearer ${HELD_TOKEN}`)
      headers.delete("authorization");
    const response = await fetch(`${base}${path}`, { ...init, headers });
    if (`${init.method ?? "GET"} ${path.split("?")[0]}` !== NEW_ACCOUNT || !response.ok)
      return response;
    const body = await response.json();
    if (typeof body !== "object" || body === null || !("result" in body))
      return Response.json(body, response);
    const { result } = body;
    if (result?.account)
      result.account["apiToken"] ??= HELD_TOKEN;
    if (result?.claim)
      result.claim["url"] ??= HELD_LINK;
    return Response.json(body, {
      status: response.status,
      headers: response.headers
    });
  };
}
async function savedKey(proxy, signal) {
  const through = proxiedFetch(proxy);
  const probe = await through(`${ORIGIN}/client/v4/user/tokens/verify`, {
    method: "GET",
    signal
  });
  await probe.body?.cancel();
  return probe.headers.get("x-builder-credential") === "added" ? through : undefined;
}

// src/sandbox-hub.ts
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile
} from "fs/promises";
import { tmpdir } from "os";
import { dirname, join } from "path";
var VALUES_FILE = "out/values.json";
var RELEASE = "publish.release";
var KEEP = "publish.keep";
var COMMAND_MS = 4 * 60000;
var MAX_BUILD_BYTES = 512 * 1024 * 1024;
var shellRunner = async ({ run, cwd }) => {
  const child = Bun.spawn(["sh", "-c", run], {
    cwd,
    stdin: "ignore",
    stdout: 2,
    stderr: 2
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, COMMAND_MS);
  const code = await child.exited;
  clearTimeout(timer);
  return timedOut ? "timeout" : code === 0 ? "ok" : "failed";
};
async function filesUnder(root, folder, into) {
  for (const entry of await readdir(join(root, folder), {
    withFileTypes: true
  })) {
    const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
    if (entry.isSymbolicLink())
      return "build_path_is_link";
    if (entry.isDirectory()) {
      const refused = await filesUnder(root, path, into);
      if (refused !== undefined)
        return refused;
    } else if (entry.isFile()) {
      into.set(path, new Uint8Array(await readFile(join(root, path))));
    }
  }
  return;
}
async function readApp(folder) {
  const files = new Map;
  try {
    const refused = await filesUnder(folder, "", files);
    return refused === undefined ? files : undefined;
  } catch (error) {
    if (error.code === "ENOENT")
      return;
    throw error;
  }
}
function releaseVersion(value, convert) {
  if (typeof value !== "object" || value === null || !("version" in value))
    return value;
  return { ...value, version: convert(value.version) };
}
function sandboxHub({
  workspace,
  version,
  values: given,
  run = shellRunner
}) {
  const values = { ...given };
  const appFolder = join(workspace, ".inputs", "app");
  const saved = String(version);
  const record = async (made) => {
    const file = join(workspace, VALUES_FILE);
    let written = {};
    try {
      const text = JSON.parse(await readFile(file, "utf8"));
      if (typeof text === "object" && text !== null && !Array.isArray(text))
        written = text;
    } catch (error) {
      if (error.code !== "ENOENT")
        throw error;
    }
    for (const [name, value] of Object.entries(made)) {
      values[name] = value;
      if (name === KEEP && value !== null)
        continue;
      written[name] = name === RELEASE ? releaseVersion(value, (each) => Number(each)) : value;
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(written, null, 2)}
`);
  };
  return {
    values: async (names) => Object.fromEntries(names.map((name) => [
      name,
      name === RELEASE ? releaseVersion(values[name] ?? null, String) : values[name] ?? null
    ])),
    record,
    source: async () => {
      const files = await readApp(appFolder);
      return files === undefined ? undefined : { version: saved, files };
    },
    build: async (paths) => {
      const production = (() => {
        const declared = declaredProduction(values);
        return declared instanceof type.errors ? undefined : declared;
      })();
      if (production === undefined)
        return { refused: "stack_production_missing" };
      const copy = await mkdtemp(join(tmpdir(), "cloudflare-publish-"));
      try {
        await cp(appFolder, copy, { recursive: true });
        for (const [command, refusal] of [
          [production.install, "install_failed"],
          [production.build, "build_failed"]
        ]) {
          const ended = await run({ run: command, cwd: copy });
          if (ended === "timeout")
            return { refused: "build_timed_out" };
          if (ended === "failed")
            return { refused: refusal };
        }
        const files = new Map;
        let bytes = 0;
        for (const path of paths) {
          let found;
          try {
            found = await lstat(join(copy, path));
          } catch (error) {
            if (error.code === "ENOENT")
              return { refused: "build_path_missing" };
            throw error;
          }
          if (found.isSymbolicLink())
            return { refused: "build_path_is_link" };
          if (found.isDirectory()) {
            const inside = new Map;
            const refused = await filesUnder(copy, path, inside);
            if (refused !== undefined)
              return { refused };
            for (const [each, data] of inside)
              files.set(each, data);
          } else {
            files.set(path, new Uint8Array(await readFile(join(copy, path))));
          }
        }
        for (const data of files.values())
          bytes += data.byteLength;
        if (bytes > MAX_BUILD_BYTES)
          return { refused: "build_output_too_large" };
        return { version: saved, files };
      } finally {
        await rm(copy, { recursive: true, force: true });
      }
    },
    saveFolder: async () => ({ refused: "folder_not_writable" })
  };
}

// src/publish-cli.ts
var TOOLS = { release, status, unpublish };
var USAGE = "usage: bun publish.js <release|status|unpublish> <cloudflare proxy address> <saved version number> '<project values as JSON>' (or @file)";
var VISIT_TIMEOUT_MS = 1e4;
async function visit(url, signal) {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(VISIT_TIMEOUT_MS)])
    });
    await response.body?.cancel();
    return response.status;
  } catch (error) {
    if (signal.aborted)
      throw error;
    return;
  }
}
function main(argv) {
  const [name, proxy, versionText, valuesText] = argv;
  const tool = name === undefined ? undefined : TOOLS[name];
  if (tool === undefined || proxy === undefined || versionText === undefined || valuesText === undefined || !/^[1-9][0-9]*$/.test(versionText)) {
    console.error(USAGE);
    return process.exit(2);
  }
  let values;
  try {
    values = JSON.parse(valuesText.startsWith("@") ? readFileSync(valuesText.slice(1), "utf8") : valuesText);
  } catch {
    console.error(`the project values are not JSON
${USAGE}`);
    return process.exit(2);
  }
  if (typeof values !== "object" || values === null || Array.isArray(values)) {
    console.error(`the project values must be one JSON object
${USAGE}`);
    return process.exit(2);
  }
  const signal = new AbortController().signal;
  const through = proxiedFetch(proxy);
  const deps = {
    hub: sandboxHub({
      workspace: process.cwd(),
      version: Number(versionText),
      values
    }),
    key: () => savedKey(proxy, signal),
    fetch: through,
    visit: (url) => visit(url, signal),
    sleep: (ms) => Bun.sleep(ms),
    now: () => new Date,
    signal
  };
  return tool(deps).then((outcome) => {
    console.log(JSON.stringify(outcome));
    process.exit(outcome.ok ? 0 : 1);
  });
}
await main(Bun.argv.slice(2));
