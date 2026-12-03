"use strict";

const MarkdownIt = require("markdown-it");

// ── HTML & Link Safety ──────────────────────────────────────────────────────

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeLinkUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  const trimmed = raw.trim();
  if (trimmed.startsWith("#")) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:")
      && !parsed.username
      && !parsed.password;
  } catch {
    return false;
  }
}

// ── Lightweight Zero-XSS Syntax Highlighter ─────────────────────────────────

const LANG_ALIASES = Object.freeze({
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  py: "python",
  rb: "ruby",
  rs: "rust",
  golang: "go",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  console: "bash",
  yml: "yaml",
  md: "markdown",
  htm: "html",
  xml: "html",
  c: "cpp",
  cc: "cpp",
  cxx: "cpp",
  h: "cpp",
  hpp: "cpp",
  objc: "swift",
  kt: "java",
  cs: "java",
});

const KEYWORDS_COMMON = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger",
  "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally",
  "for", "from", "function", "if", "implements", "import", "in", "instanceof", "interface",
  "let", "new", "null", "of", "package", "private", "protected", "public", "return",
  "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof",
  "undefined", "var", "void", "while", "with", "yield",
  "def", "elif", "except", " global", "lambda", "nonlocal", "None", "True", "False",
  "pass", "raise", "and", "or", "not", "is", "as", "match",
  "fn", "pub", "mod", "use", "impl", "trait", "struct", "mut", "ref", "where", "Self", "self",
  "func", "chan", "defer", "fallthrough", "go", "goto", "map", "range", "select",
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
  "CREATE", "TABLE", "INDEX", "DROP", "ALTER", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER",
  "ON", "GROUP", "BY", "ORDER", "HAVING", "LIMIT", "OFFSET", "AS", "AND", "OR", "NOT",
  "NULL", "IS", "IN", "EXISTS", "DISTINCT", "UNION", "ALL", "CASE", "WHEN", "THEN", "END",
  "local", "readonly", "fi", "then", "elif", "esac", "done",
]);

const BUILTIN_TYPES = new Set([
  "String", "Number", "Boolean", "Object", "Array", "Promise", "Map", "Set", "WeakMap", "WeakSet",
  "Symbol", "BigInt", "Error", "RegExp", "Date", "Buffer", "URL", "Response", "Request",
  "int", "float", "double", "char", "bool", "usize", "isize", "u8", "u16", "u32", "u64",
  "i8", "i16", "i32", "i64", "f32", "f64", "str", "Vec", "Option", "Result", "Some", "Ok", "Err",
  "any", "unknown", "never", "Record", "Partial", "Pick", "Omit", "Readonly",
]);

function normalizeLang(raw) {
  const clean = String(raw || "").trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9+#._-]/g, "");
  if (!clean) return "";
  return LANG_ALIASES[clean] || clean;
}

function highlightJson(code) {
  const tokenRe = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g;
  let out = "";
  let last = 0;
  let m;
  while ((m = tokenRe.exec(code)) !== null) {
    out += escapeHtml(code.slice(last, m.index));
    if (m[1]) {
      if (m[2]) {
        out += `<span class="tok-prop">${escapeHtml(m[1])}</span>${escapeHtml(m[2])}`;
      } else {
        out += `<span class="tok-str">${escapeHtml(m[1])}</span>`;
      }
    } else if (m[3]) {
      out += `<span class="tok-kw">${escapeHtml(m[3])}</span>`;
    } else {
      out += `<span class="tok-num">${escapeHtml(m[0])}</span>`;
    }
    last = m.index + m[0].length;
  }
  out += escapeHtml(code.slice(last));
  return out;
}

function highlightDiff(code) {
  return code
    .split("\n")
    .map((line) => {
      if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) {
        return `<span class="tok-meta">${escapeHtml(line)}</span>`;
      }
      if (line.startsWith("+")) return `<span class="tok-add">${escapeHtml(line)}</span>`;
      if (line.startsWith("-")) return `<span class="tok-del">${escapeHtml(line)}</span>`;
      return escapeHtml(line);
    })
    .join("\n");
}

function highlightHtmlMarkup(code) {
  const re = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:-]*)([\s\S]*?)(\/?>)/g;
  let out = "";
  let last = 0;
  let m;
  while ((m = re.exec(code)) !== null) {
    out += escapeHtml(code.slice(last, m.index));
    if (m[1]) {
      out += `<span class="tok-cmt">${escapeHtml(m[1])}</span>`;
    } else {
      const attrs = m[3].replace(/([A-Za-z_:][\w:.-]*)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)?/g, (_all, attr, eq, val) => {
        return `<span class="tok-prop">${escapeHtml(attr)}</span>${escapeHtml(eq || "")}${val ? `<span class="tok-str">${escapeHtml(val)}</span>` : ""}`;
      });
      out += `<span class="tok-kw">${escapeHtml(m[2])}</span>${attrs}<span class="tok-kw">${escapeHtml(m[4])}</span>`;
    }
    last = m.index + m[0].length;
  }
  out += escapeHtml(code.slice(last));
  return out;
}

function highlightCodeTokens(code, lang) {
  if (!code) return "";
  if (lang === "json" || lang === "jsonc") return highlightJson(code);
  if (lang === "diff" || lang === "patch") return highlightDiff(code);
  if (lang === "html" || lang === "svg") return highlightHtmlMarkup(code);

  const hashComments = lang === "python" || lang === "bash" || lang === "yaml" || lang === "toml" || lang === "ruby" || lang === "r";
  const dashComments = lang === "sql";
  const parts = [];
  if (hashComments) parts.push("(#[^\\n]*)");
  else if (dashComments) parts.push("(--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)");
  else parts.push("(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)");

  parts.push('("""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|`(?:\\\\.|[^`\\\\])*`|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\')');
  parts.push("(\\b0[xXbBoO][0-9a-fA-F_]+\\b|\\b\\d+(?:_\\d+)*(?:\\.\\d+(?:_\\d+)*)?(?:[eE][+-]?\\d+)?\\b)");
  parts.push("(@[A-Za-z_][\\w.]*)");
  parts.push("(\\b[A-Za-z_$][\\w$]*\\b)(\\s*\\()?");

  const masterRe = new RegExp(parts.join("|"), "g");
  let out = "";
  let last = 0;
  let m;
  while ((m = masterRe.exec(code)) !== null) {
    out += escapeHtml(code.slice(last, m.index));
    const [full, comment, str, num, decorator, ident, callParen] = m;
    if (comment !== undefined) {
      out += `<span class="tok-cmt">${escapeHtml(comment)}</span>`;
    } else if (str !== undefined) {
      out += `<span class="tok-str">${escapeHtml(str)}</span>`;
    } else if (num !== undefined) {
      out += `<span class="tok-num">${escapeHtml(num)}</span>`;
    } else if (decorator !== undefined) {
      out += `<span class="tok-meta">${escapeHtml(decorator)}</span>`;
    } else if (ident !== undefined) {
      const checkSql = lang === "sql" ? ident.toUpperCase() : ident;
      if (KEYWORDS_COMMON.has(ident) || (lang === "sql" && KEYWORDS_COMMON.has(checkSql))) {
        out += `<span class="tok-kw">${escapeHtml(ident)}</span>${escapeHtml(callParen || "")}`;
      } else if (BUILTIN_TYPES.has(ident) || /^[A-Z][A-Za-z0-9_]*$/.test(ident)) {
        out += `<span class="tok-type">${escapeHtml(ident)}</span>${escapeHtml(callParen || "")}`;
      } else if (callParen) {
        out += `<span class="tok-fn">${escapeHtml(ident)}</span>${escapeHtml(callParen)}`;
      } else {
        out += escapeHtml(full);
      }
    } else {
      out += escapeHtml(full);
    }
    last = m.index + full.length;
  }
  out += escapeHtml(code.slice(last));
  return out;
}

// ── Safe Native MathML LaTeX Renderer (Zero External Fonts / Strict CSP) ────

const LATEX_SYMBOLS = Object.freeze({
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
  lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ",
  varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ",
  varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  infty: "∞", partial: "∂", nabla: "∇", forall: "∀", exists: "∃", nexists: "∄",
  emptyset: "∅", varnothing: "∅", ell: "ℓ", hbar: "ℏ", Re: "ℜ", Im: "ℑ", aleph: "ℵ",
  pm: "±", mp: "∓", times: "×", div: "÷", cdot: "⋅", cdots: "⋯", ldots: "…", dots: "…", vdots: "⋮", ddots: "⋱",
  ast: "∗", star: "⋆", circ: "∘", bullet: "•", oplus: "⊕", otimes: "⊗", odot: "⊙",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡",
  sim: "∼", simeq: "≃", cong: "≅", propto: "∝", ll: "≪", gg: "≫",
  in: "∈", notin: "∉", ni: "∋", subset: "⊂", supset: "⊃", subseteq: "⊆", supseteq: "⊇",
  cup: "∪", cap: "∩", setminus: "∖", land: "∧", lor: "∨", lnot: "¬", neg: "¬",
  to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔",
  Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", iff: "⟺", implies: "⟹",
  mapsto: "↦", uparrow: "↑", downarrow: "↓", nearrow: "↗", searrow: "↘",
  perp: "⊥", parallel: "∥", angle: "∠", triangle: "△", degree: "°", prime: "′",
  langle: "⟨", rangle: "⟩", lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋",
  Vert: "‖", vert: "|", mid: "∣", colon: ":",
});

const LATEX_OPERATORS = new Set([
  "sum", "prod", "coprod", "int", "iint", "iiint", "oint",
  "bigcup", "bigcap", "bigoplus", "bigotimes", "bigvee", "bigwedge",
  "lim", "limsup", "liminf", "sup", "inf", "max", "min", "arg", "det", "dim", "gcd", "hom", "ker",
  "lg", "ln", "log", "Pr", "sec", "sin", "cos", "tan", "cot", "csc", "sinh", "cosh", "tanh", "arcsin", "arccos", "arctan",
]);

const BIG_OPERATOR_GLYPHS = Object.freeze({
  sum: "∑", prod: "∏", coprod: "∐", int: "∫", iint: "∬", iiint: "∭", oint: "∮",
  bigcup: "⋃", bigcap: "⋂", bigoplus: "⨁", bigotimes: "⨂", bigvee: "⋁", bigwedge: "⋀",
});

const BLACKBOARD_MAP = Object.freeze({
  A: "𝔸", B: "𝔹", C: "ℂ", D: "𝔻", E: "𝔼", F: "𝔽", G: "𝔾", H: "ℍ", I: "𝕀", J: "𝕁",
  K: "𝕂", L: "𝕃", M: "𝕄", N: "ℕ", O: "𝕆", P: "ℙ", Q: "ℚ", R: "ℝ", S: "𝕊", T: "𝕋",
  U: "𝕌", V: "𝕍", W: "𝕎", X: "𝕏", Y: "𝕐", Z: "ℤ",
});

const CALLIGRAPHIC_MAP = Object.freeze({
  A: "𝒜", B: "ℬ", C: "𝒞", D: "𝒟", E: "ℰ", F: "ℱ", G: "𝒢", H: "ℋ", I: "ℐ", J: "𝒥",
  K: "𝒦", L: "ℒ", M: "ℳ", N: "𝒩", O: "𝒪", P: "𝒫", Q: "𝒬", R: "ℛ", S: "𝒮", T: "𝒯",
  U: "𝒰", V: "𝒱", W: "𝒲", X: "𝒳", Y: "𝒴", Z: "𝒵",
});

const ACCENT_OVER_MAP = Object.freeze({
  hat: "^", widehat: "^", bar: "¯", overline: "¯", vec: "→", overrightarrow: "→",
  tilde: "~", widetilde: "~", dot: "˙", ddot: "¨", check: "ˇ", acute: "´", grave: "`",
});

function createLatexScanner(src) {
  let pos = 0;
  const len = src.length;
  return {
    eof: () => pos >= len,
    peek: () => src[pos] || "",
    next: () => src[pos++] || "",
    pos: () => pos,
    setPos: (p) => { pos = p; },
    skipSpaces() {
      while (pos < len && /\s/.test(src[pos])) pos += 1;
    },
    readCommand() {
      if (src[pos] !== "\\") return "";
      pos += 1;
      if (pos >= len) return "";
      if (!/[A-Za-z]/.test(src[pos])) {
        return src[pos++];
      }
      let start = pos;
      while (pos < len && /[A-Za-z]/.test(src[pos])) pos += 1;
      return src.slice(start, pos);
    },
    readRawBraces() {
      this.skipSpaces();
      if (src[pos] !== "{") return null;
      pos += 1;
      let depth = 1;
      const start = pos;
      while (pos < len && depth > 0) {
        if (src[pos] === "\\") {
          pos += 2;
          continue;
        }
        if (src[pos] === "{") depth += 1;
        else if (src[pos] === "}") depth -= 1;
        pos += 1;
      }
      return src.slice(start, Math.max(start, pos - 1));
    },
    readRawBracket() {
      this.skipSpaces();
      if (src[pos] !== "[") return null;
      pos += 1;
      let depth = 1;
      const start = pos;
      while (pos < len && depth > 0) {
        if (src[pos] === "\\") {
          pos += 2;
          continue;
        }
        if (src[pos] === "[") depth += 1;
        else if (src[pos] === "]") depth -= 1;
        pos += 1;
      }
      return src.slice(start, Math.max(start, pos - 1));
    },
  };
}

function wrapMrow(nodes) {
  if (!nodes.length) return "<mrow></mrow>";
  if (nodes.length === 1) return nodes[0];
  return `<mrow>${nodes.join("")}</mrow>`;
}

function parseMatrixBody(raw, envName, depth) {
  const rows = [];
  let curRow = [];
  let buf = "";
  let braceDepth = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "\\" && raw[i + 1] === "\\") {
      if (braceDepth === 0) {
        curRow.push(buf);
        rows.push(curRow);
        curRow = [];
        buf = "";
        i += 1;
        continue;
      }
    }
    if (ch === "\\" && i + 1 < raw.length) {
      buf += ch + raw[i + 1];
      i += 1;
      continue;
    }
    if (ch === "{") braceDepth += 1;
    else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
    if (ch === "&" && braceDepth === 0) {
      curRow.push(buf);
      buf = "";
      continue;
    }
    buf += ch;
  }
  if (buf.trim() || curRow.length) {
    curRow.push(buf);
    rows.push(curRow);
  }
  const mtrs = rows.map((cols) => {
    const mtds = cols.map((cell) => `<mtd>${latexFragmentToMathML(cell.trim(), false, depth + 1)}</mtd>`).join("");
    return `<mtr>${mtds}</mtr>`;
  }).join("");
  const table = `<mtable>${mtrs}</mtable>`;
  if (envName === "pmatrix") return `<mrow><mo>(</mo>${table}<mo>)</mo></mrow>`;
  if (envName === "bmatrix") return `<mrow><mo>[</mo>${table}<mo>]</mo></mrow>`;
  if (envName === "Bmatrix") return `<mrow><mo>{</mo>${table}<mo>}</mo></mrow>`;
  if (envName === "vmatrix") return `<mrow><mo>|</mo>${table}<mo>|</mo></mrow>`;
  if (envName === "Vmatrix") return `<mrow><mo>‖</mo>${table}<mo>‖</mo></mrow>`;
  if (envName === "cases") return `<mrow><mo>{</mo>${table}</mrow>`;
  return table;
}

function readSingleAtom(sc, displayMode, depth) {
  sc.skipSpaces();
  if (sc.eof()) return { xml: "<mrow></mrow>", underOver: false };
  const ch = sc.peek();

  if (ch === "{") {
    const inner = sc.readRawBraces() ?? "";
    return { xml: latexFragmentToMathML(inner, displayMode, depth + 1), underOver: false };
  }

  if (ch === "\\") {
    const cmd = sc.readCommand();
    if (!cmd) return { xml: "<mrow></mrow>", underOver: false };

    if (cmd === "{" || cmd === "}" || cmd === "%" || cmd === "$" || cmd === "&" || cmd === "#" || cmd === "_") {
      return { xml: `<mo>${escapeHtml(cmd)}</mo>`, underOver: false };
    }
    if (cmd === "," || cmd === ";" || cmd === ":" || cmd === "!" || cmd === "quad" || cmd === "qquad" || cmd === " ") {
      const width = cmd === "qquad" ? "2em" : cmd === "quad" ? "1em" : cmd === "!" ? "0em" : "0.28em";
      return { xml: `<mspace width="${width}"></mspace>`, underOver: false };
    }
    if (cmd === "\\") {
      return { xml: `<mspace linebreak="newline"></mspace>`, underOver: false };
    }
    if (cmd === "left") {
      sc.skipSpaces();
      let leftDelim = sc.peek() === "\\" ? sc.readCommand() : sc.next();
      if (leftDelim === ".") leftDelim = "";
      else if (LATEX_SYMBOLS[leftDelim]) leftDelim = LATEX_SYMBOLS[leftDelim];
      const innerNodes = [];
      let rightDelim = "";
      while (!sc.eof()) {
        sc.skipSpaces();
        const save = sc.pos();
        if (sc.peek() === "\\") {
          const maybeRight = sc.readCommand();
          if (maybeRight === "right") {
            sc.skipSpaces();
            rightDelim = sc.peek() === "\\" ? sc.readCommand() : sc.next();
            if (rightDelim === ".") rightDelim = "";
            else if (LATEX_SYMBOLS[rightDelim]) rightDelim = LATEX_SYMBOLS[rightDelim];
            break;
          }
          sc.setPos(save);
        }
        innerNodes.push(readScriptedAtom(sc, displayMode, depth + 1));
      }
      return {
        xml: `<mrow>${leftDelim ? `<mo stretchy="true">${escapeHtml(leftDelim)}</mo>` : ""}${innerNodes.join("")}${rightDelim ? `<mo stretchy="true">${escapeHtml(rightDelim)}</mo>` : ""}</mrow>`,
        underOver: false,
      };
    }
    if (cmd === "begin") {
      const envName = (sc.readRawBraces() || "").trim();
      const endTag = `\\end{${envName}}`;
      let body = "";
      while (!sc.eof()) {
        const restPos = sc.pos();
        let matched = true;
        for (let i = 0; i < endTag.length; i += 1) {
          if (sc.eof() || sc.next() !== endTag[i]) {
            matched = false;
            break;
          }
        }
        if (matched) break;
        sc.setPos(restPos);
        body += sc.next();
      }
      return { xml: parseMatrixBody(body, envName, depth + 1), underOver: false };
    }
    if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac" || cmd === "cfrac") {
      const num = readSingleAtom(sc, displayMode, depth + 1).xml;
      const den = readSingleAtom(sc, displayMode, depth + 1).xml;
      return { xml: `<mfrac>${num}${den}</mfrac>`, underOver: false };
    }
    if (cmd === "binom") {
      const top = readSingleAtom(sc, displayMode, depth + 1).xml;
      const bot = readSingleAtom(sc, displayMode, depth + 1).xml;
      return { xml: `<mrow><mo>(</mo><mfrac linethickness="0">${top}${bot}</mfrac><mo>)</mo></mrow>`, underOver: false };
    }
    if (cmd === "sqrt") {
      const deg = sc.readRawBracket();
      const rad = readSingleAtom(sc, displayMode, depth + 1).xml;
      if (deg !== null) {
        return { xml: `<mroot>${rad}${latexFragmentToMathML(deg, false, depth + 1)}</mroot>`, underOver: false };
      }
      return { xml: `<msqrt>${rad}</msqrt>`, underOver: false };
    }
    if (cmd === "text" || cmd === "textrm" || cmd === "textbf" || cmd === "textit" || cmd === "mbox" || cmd === "operatorname") {
      const rawText = sc.readRawBraces() ?? "";
      if (cmd === "operatorname") {
        return { xml: `<mo>${escapeHtml(rawText)}</mo>`, underOver: displayMode };
      }
      const weight = cmd === "textbf" ? ` mathvariant="bold"` : "";
      return { xml: `<mtext${weight}>${escapeHtml(rawText)}</mtext>`, underOver: false };
    }
    if (cmd === "mathbb") {
      const raw = (sc.readRawBraces() ?? "").trim();
      const mapped = Array.from(raw).map((c) => BLACKBOARD_MAP[c] || c).join("");
      return { xml: `<mi>${escapeHtml(mapped)}</mi>`, underOver: false };
    }
    if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm") {
      const raw = sc.readRawBraces() ?? "";
      return { xml: `<mstyle mathvariant="bold">${latexFragmentToMathML(raw, displayMode, depth + 1)}</mstyle>`, underOver: false };
    }
    if (cmd === "mathcal") {
      const raw = (sc.readRawBraces() ?? "").trim();
      const mapped = Array.from(raw).map((c) => CALLIGRAPHIC_MAP[c] || c).join("");
      return { xml: `<mi>${escapeHtml(mapped)}</mi>`, underOver: false };
    }
    if (cmd === "mathrm" || cmd === "mathsf" || cmd === "mathtt") {
      const raw = sc.readRawBraces() ?? "";
      const variant = cmd === "mathtt" ? "monospace" : cmd === "mathsf" ? "sans-serif" : "normal";
      return { xml: `<mstyle mathvariant="${variant}">${latexFragmentToMathML(raw, displayMode, depth + 1)}</mstyle>`, underOver: false };
    }
    if (ACCENT_OVER_MAP[cmd]) {
      const base = readSingleAtom(sc, displayMode, depth + 1).xml;
      return { xml: `<mover accent="true">${base}<mo>${escapeHtml(ACCENT_OVER_MAP[cmd])}</mo></mover>`, underOver: false };
    }
    if (cmd === "underline") {
      const base = readSingleAtom(sc, displayMode, depth + 1).xml;
      return { xml: `<munder>${base}<mo>_</mo></munder>`, underOver: false };
    }
    if (BIG_OPERATOR_GLYPHS[cmd]) {
      return { xml: `<mo largeop="true">${escapeHtml(BIG_OPERATOR_GLYPHS[cmd])}</mo>`, underOver: displayMode };
    }
    if (LATEX_OPERATORS.has(cmd)) {
      const isLim = cmd === "lim" || cmd === "limsup" || cmd === "liminf" || cmd === "max" || cmd === "min" || cmd === "sup" || cmd === "inf";
      return { xml: `<mo movablelimits="true">${escapeHtml(cmd)}</mo>`, underOver: displayMode && isLim };
    }
    if (LATEX_SYMBOLS[cmd]) {
      const glyph = LATEX_SYMBOLS[cmd];
      const isLetter = /^[α-ωΑ-Ωℓℏℜℑℵ]$/.test(glyph);
      return { xml: isLetter ? `<mi>${escapeHtml(glyph)}</mi>` : `<mo>${escapeHtml(glyph)}</mo>`, underOver: false };
    }
    return { xml: `<mi>${escapeHtml(cmd)}</mi>`, underOver: false };
  }

  if (/\d/.test(ch)) {
    let num = "";
    while (!sc.eof() && /[\d.]/.test(sc.peek())) num += sc.next();
    return { xml: `<mn>${escapeHtml(num)}</mn>`, underOver: false };
  }

  if (/[A-Za-z]/.test(ch)) {
    return { xml: `<mi>${escapeHtml(sc.next())}</mi>`, underOver: false };
  }

  const chNext = sc.next();
  if (/[\u4e00-\u9fff]/.test(chNext)) {
    let cjk = chNext;
    while (!sc.eof() && /[\u4e00-\u9fff]/.test(sc.peek())) cjk += sc.next();
    return { xml: `<mtext>${escapeHtml(cjk)}</mtext>`, underOver: false };
  }
  const opChar = chNext === "-" ? "−" : chNext;
  return { xml: `<mo>${escapeHtml(opChar)}</mo>`, underOver: false };
}

function readScriptedAtom(sc, displayMode, depth) {
  if (depth > 24) return "<mrow></mrow>";
  const base = readSingleAtom(sc, displayMode, depth);
  let sub = null;
  let sup = null;

  while (!sc.eof()) {
    sc.skipSpaces();
    const next = sc.peek();
    if (next === "_" && sub === null) {
      sc.next();
      sub = readSingleAtom(sc, false, depth + 1).xml;
    } else if (next === "^" && sup === null) {
      sc.next();
      sup = readSingleAtom(sc, false, depth + 1).xml;
    } else if (next === "'") {
      sc.next();
      const primes = ["′"];
      while (sc.peek() === "'") { sc.next(); primes.push("′"); }
      sup = `<mo>${primes.join("")}</mo>`;
    } else {
      break;
    }
  }

  if (sub && sup) {
    return base.underOver
      ? `<munderover>${base.xml}${sub}${sup}</munderover>`
      : `<msubsup>${base.xml}${sub}${sup}</msubsup>`;
  }
  if (sub) {
    return base.underOver
      ? `<munder>${base.xml}${sub}</munder>`
      : `<msub>${base.xml}${sub}</msub>`;
  }
  if (sup) {
    return base.underOver
      ? `<mover>${base.xml}${sup}</mover>`
      : `<msup>${base.xml}${sup}</msup>`;
  }
  return base.xml;
}

function latexFragmentToMathML(latex, displayMode = false, depth = 0) {
  if (!latex || depth > 24) return "<mrow></mrow>";
  const sc = createLatexScanner(latex);
  const nodes = [];
  while (!sc.eof()) {
    sc.skipSpaces();
    if (sc.eof()) break;
    if (sc.peek() === "}") { sc.next(); break; }
    nodes.push(readScriptedAtom(sc, displayMode, depth));
  }
  return wrapMrow(nodes);
}

function renderLatexToHtml(latex, displayMode = false) {
  const trimmed = String(latex || "").trim();
  if (!trimmed) return "";
  if (trimmed.length > 8000) {
    return displayMode
      ? `<pre class="math-fallback">${escapeHtml(trimmed)}</pre>`
      : `<code class="math-fallback">${escapeHtml(trimmed)}</code>`;
  }
  try {
    const inner = latexFragmentToMathML(trimmed, displayMode, 0);
    const math = `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${displayMode ? "block" : "inline"}">${inner}</math>`;
    if (displayMode) {
      return `<div class="math-block" data-latex="${escapeHtml(trimmed)}">${math}</div>`;
    }
    return `<span class="math-inline" data-latex="${escapeHtml(trimmed)}">${math}</span>`;
  } catch {
    return displayMode
      ? `<pre class="math-fallback">${escapeHtml(trimmed)}</pre>`
      : `<code class="math-fallback">${escapeHtml(trimmed)}</code>`;
  }
}

// ── markdown-it Math & Studio Code Plugins ──────────────────────────────────

function installMathRules(md) {
  // Inline math: $...$ (strict currency-safe rules) and \(...\)
  // Placed AFTER "backticks" so `$HOME` / `$PATH` inside inline code spans are
  // never misinterpreted as math, and BEFORE "emphasis" so `_` and `*` inside
  // formulas are never mangled into <em>.
  md.inline.ruler.after("backticks", "math_inline", (state, silent) => {
    const src = state.src;
    const start = state.pos;

    // \( ... \)
    if (src[start] === "\\" && src[start + 1] === "(") {
      const end = src.indexOf("\\)", start + 2);
      if (end < 0) return false;
      const content = src.slice(start + 2, end);
      if (!content.trim()) return false;
      if (!silent) {
        const token = state.push("math_inline", "math", 0);
        token.content = content;
      }
      state.pos = end + 2;
      return true;
    }

    // \[ ... \] written inline inside a paragraph
    if (src[start] === "\\" && src[start + 1] === "[") {
      const end = src.indexOf("\\]", start + 2);
      if (end < 0) return false;
      const content = src.slice(start + 2, end);
      if (!content.trim()) return false;
      if (!silent) {
        const token = state.push("math_block_inline", "math", 0);
        token.content = content;
      }
      state.pos = end + 2;
      return true;
    }

    if (src[start] !== "$") return false;

    // $$ ... $$ inline/single-line display math
    if (src[start + 1] === "$") {
      if (src[start + 2] === "$") return false;
      const end = src.indexOf("$$", start + 2);
      if (end < 0) return false;
      const content = src.slice(start + 2, end);
      if (!content.trim()) return false;
      if (!silent) {
        const token = state.push("math_block_inline", "math", 0);
        token.content = content;
      }
      state.pos = end + 2;
      return true;
    }

    // Single $ ... $ — avoid currency ($100 and $200):
    // 1) Opening $ must not be preceded by backslash or alphanumeric/digit, and not followed by whitespace.
    if (start > 0 && /[0-9A-Za-z\\]/.test(src[start - 1])) return false;
    const afterOpen = src[start + 1];
    if (!afterOpen || /\s/.test(afterOpen)) return false;

    let match = start + 1;
    while ((match = src.indexOf("$", match)) !== -1) {
      let backslashes = 0;
      let k = match - 1;
      while (k >= 0 && src[k] === "\\") { backslashes += 1; k -= 1; }
      if (backslashes % 2 === 1) { match += 1; continue; }
      if (src[match + 1] === "$") { match += 2; continue; }
      // Closing $ cannot be preceded by whitespace or followed immediately by a digit (currency guard)
      if (!/\s/.test(src[match - 1]) && !/[0-9]/.test(src[match + 1] || "")) {
        const content = src.slice(start + 1, match);
        if (content.includes("\n") || /^\d+(?:[.,]\d+)?\s/.test(content)) return false;
        if (!silent) {
          const token = state.push("math_inline", "math", 0);
          token.content = content;
        }
        state.pos = match + 1;
        return true;
      }
      match += 1;
    }
    return false;
  });

  // Block math: $$ ... $$ and \[ ... \]
  md.block.ruler.after("blockquote", "math_block", (state, startLine, endLine, silent) => {
    let pos = state.bMarks[startLine] + state.tShift[startLine];
    let max = state.eMarks[startLine];
    const lineText = state.src.slice(pos, max).trim();
    const isDollar = lineText.startsWith("$$");
    const isBracket = !isDollar && lineText.startsWith("\\[");
    if (!isDollar && !isBracket) return false;

    const openMarker = isDollar ? "$$" : "\\[";
    const closeMarker = isDollar ? "$$" : "\\]";

    if (silent) return true;

    // Single-line $$ ... $$ or \[ ... \]
    const restFirst = lineText.slice(openMarker.length);
    if (restFirst.endsWith(closeMarker) && restFirst.length >= closeMarker.length) {
      const inner = restFirst.slice(0, -closeMarker.length);
      if (inner.trim() || !isDollar) {
        const token = state.push("math_block", "math", 0);
        token.block = true;
        token.content = inner;
        token.map = [startLine, startLine + 1];
        state.line = startLine + 1;
        return true;
      }
    }

    let nextLine = startLine;
    let found = false;
    const lines = [state.src.slice(pos, max).replace(/^\s*(\$\$|\\\[)/, "")];

    for (nextLine = startLine + 1; nextLine < endLine; nextLine += 1) {
      pos = state.bMarks[nextLine] + state.tShift[nextLine];
      max = state.eMarks[nextLine];
      const rawLine = state.src.slice(pos, max);
      const trimmed = rawLine.trim();
      if (trimmed.endsWith(closeMarker)) {
        const idx = rawLine.lastIndexOf(closeMarker);
        lines.push(rawLine.slice(0, idx));
        found = true;
        break;
      }
      lines.push(rawLine);
    }

    if (!found) return false;
    state.line = nextLine + 1;
    const token = state.push("math_block", "math", 0);
    token.block = true;
    token.content = lines.join("\n");
    token.map = [startLine, state.line];
    return true;
  }, { alt: ["paragraph", "reference", "blockquote", "list"] });

  md.renderer.rules.math_inline = (tokens, idx) => renderLatexToHtml(tokens[idx].content, false);
  md.renderer.rules.math_block_inline = (tokens, idx) => renderLatexToHtml(tokens[idx].content, true);
  md.renderer.rules.math_block = (tokens, idx) => renderLatexToHtml(tokens[idx].content, true) + "\n";
}

function createChatMarkdownRenderer({ studioCodeChrome = false } = {}) {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
    breaks: false,
  }).disable("image");

  md.validateLink = isSafeLinkUrl;

  const defaultLinkOpen = md.renderer.rules.link_open || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    tokens[idx].attrSet("rel", "noopener noreferrer");
    tokens[idx].attrSet("target", "_blank");
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  const defaultTableOpen = md.renderer.rules.table_open || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  const defaultTableClose = md.renderer.rules.table_close || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  if (studioCodeChrome) {
    md.renderer.rules.table_open = (tokens, idx, options, env, self) => `<div class="md-table-wrap">${defaultTableOpen(tokens, idx, options, env, self)}`;
    md.renderer.rules.table_close = (tokens, idx, options, env, envSelf) => `${defaultTableClose(tokens, idx, options, env, envSelf)}</div>`;
  }

  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const rawInfo = String(token.info || "").trim();
    const lang = normalizeLang(rawInfo);
    const rawCode = token.content || "";
    const highlighted = highlightCodeTokens(rawCode, lang);

    if (!studioCodeChrome) {
      return `<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ""}>${highlighted}</code></pre>\n`;
    }

    const displayLang = lang || "text";
    return [
      `<div class="md-codeblock" data-lang="${escapeHtml(displayLang)}">`,
      `<div class="md-codehead">`,
      `<span class="md-codelang">${escapeHtml(displayLang)}</span>`,
      `<button type="button" class="md-codecopy" data-copy-code="1">Copy</button>`,
      `</div>`,
      `<pre><code class="language-${escapeHtml(displayLang)}">${highlighted}</code></pre>`,
      `</div>\n`,
    ].join("");
  };

  installMathRules(md);

  return {
    render(text) {
      return md.render(typeof text === "string" ? text : "");
    },
  };
}

module.exports = {
  escapeHtml,
  isSafeLinkUrl,
  normalizeLang,
  highlightCodeTokens,
  renderLatexToHtml,
  createChatMarkdownRenderer,
};
