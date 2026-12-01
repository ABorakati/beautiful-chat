const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve, dirname } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

function loadTs(relPath, mocks = {}) {
  const cache = new Map();
  function load(target) {
    const filename = resolve(__dirname, "..", target);
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = { exports: {} };
    cache.set(filename, mod);
    const source = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    const localRequire = (id) => {
      if (id in mocks) return mocks[id];
      if (id.startsWith(".")) {
        const base = resolve(dirname(filename), id);
        for (const ext of [".ts", ".tsx"]) {
          try {
            readFileSync(base + ext, "utf8");
            return load(base + ext);
          } catch {
            // Try next extension.
          }
        }
        return new Proxy({}, { get: (_, key) => key });
      }
      return createRequire(filename)(id);
    };
    runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
      localRequire,
      mod,
      mod.exports,
    );
    return mod.exports;
  }
  return load(relPath);
}

const { parseAskHtml, extractAskQuestion, buildToolCalloutData } = loadTs(
  "client/tool-call-data.ts",
);

test("parseAskHtml: basic radio form with question, value->id, opt-N fallback, checked, and disabled", () => {
  const html = `
    <form>
      <p>Which database should we use? Pick the primary store for production.</p>
      <label><input type="radio" name="db" value="postgres" checked> PostgreSQL</label>
      <label><input type="radio" name="db"> SQLite</label>
      <label><input type="radio" name="db" value="mysql" disabled> MySQL (unavailable)</label>
      <label><input type="text" name="other" value="custom"> Other</label>
    </form>
  `;

  assert.deepEqual(parseAskHtml(html), {
    question: "Which database should we use?",
    options: [
      { id: "postgres", label: "PostgreSQL", recommended: true },
      { id: "opt-1", label: "SQLite" },
    ],
  });
});

test("parseAskHtml: checkbox form parses multiple options and checked recommendations", () => {
  const html = `
    <form>
      <p>Select targets to build</p>
      <label><input type="checkbox" name="t" value="web" checked="checked"> Web bundle</label>
      <label><input type="checkbox" name="t" value="ios"> iOS app</label>
      <label><input type="checkbox" name="t" value="legacy" disabled="disabled"> Legacy target</label>
    </form>
  `;

  assert.deepEqual(parseAskHtml(html), {
    question: "Select targets to build",
    options: [
      { id: "web", label: "Web bundle", recommended: true },
      { id: "ios", label: "iOS app" },
    ],
  });
});

test("parseAskHtml: attribute values containing checked or disabled do not false-positive", () => {
  const html = `
    <form>
      <p>Pick a state:</p>
      <label><input type="radio" name="state" value="checked"> Checked state</label>
      <label><input type="radio" name="state" value="disabled"> Disabled state</label>
      <label><input type="radio" name="state" value=disabled> Unquoted disabled value</label>
      <label><input type="radio" name="state" value=checked> Unquoted checked value</label>
      <label><input type="radio" name="state" value="meta" data-checked="true" aria-disabled="true" title="disabled checked"> Metadata attrs</label>
      <label><input type="radio" name="state" value="both" value="ignored" checked> Real checked</label>
    </form>
  `;

  assert.deepEqual(parseAskHtml(html), {
    question: "Pick a state:",
    options: [
      { id: "checked", label: "Checked state" },
      { id: "disabled", label: "Disabled state" },
      { id: "disabled", label: "Unquoted disabled value" },
      { id: "checked", label: "Unquoted checked value" },
      { id: "meta", label: "Metadata attrs" },
      { id: "both", label: "Real checked", recommended: true },
    ],
  });
});

test("parseAskHtml: single-pass entity decoding in question, labels, and attribute values without double-decoding", () => {
  const html = `
    <form>
      <p>Use &lt;foo&gt;, &amp;lt;bar&amp;gt;, Bob&#39;s &#x27;opt&#X27;, &#8217;curly&#8217; &#x2014; right?</p>
      <label><input type="radio" value="a&amp;lt;b"> Literal &amp;lt;tag&amp;gt; &amp; &quot;quotes&quot;</label>
      <label><input type="radio" value="it&#39;s&#x2014;ok"> It&#8217;s &#x27;fine&#x27;&nbsp;now</label>
      <label><input type="radio" value="safe"> Bad entities &#99999999; &#xD800; &#0; stay intact</label>
    </form>
  `;

  assert.deepEqual(parseAskHtml(html), {
    question: "Use <foo>, &lt;bar&gt;, Bob's 'opt', \u2019curly\u2019 \u2014 right?",
    options: [
      { id: "a&lt;b", label: 'Literal &lt;tag&gt; & "quotes"' },
      { id: "it's\u2014ok", label: "It\u2019s 'fine' now" },
      { id: "safe", label: "Bad entities &#99999999; &#xD800; &#0; stay intact" },
    ],
  });
});

test("parseAskHtml: handles uppercase HTML tags and attributes", () => {
  const html = `
    <FORM>
      <P>DEPLOY TO PRODUCTION?</P>
      <LABEL><INPUT TYPE="RADIO" NAME="GO" VALUE="yes" CHECKED> Yes, ship it</LABEL>
      <LABEL><INPUT TYPE="RADIO" NAME="GO" VALUE="no"> Hold off</LABEL>
      <LABEL><INPUT TYPE="RADIO" NAME="GO" VALUE="skip" DISABLED> Disabled option</LABEL>
    </FORM>
  `;

  assert.deepEqual(parseAskHtml(html), {
    question: "DEPLOY TO PRODUCTION?",
    options: [
      { id: "yes", label: "Yes, ship it", recommended: true },
      { id: "no", label: "Hold off" },
    ],
  });
});

test("parseAskHtml: falls back to <legend> when no <p> intro text is found", () => {
  const legendOnly = `
    <form>
      <fieldset>
        <legend>Choose release channel. Extra detail here.</legend>
        <label><input type="radio" value="stable" checked> Stable</label>
        <label><input type="radio" value="beta"> Beta</label>
      </fieldset>
    </form>
  `;
  assert.deepEqual(parseAskHtml(legendOnly), {
    question: "Choose release channel.",
    options: [
      { id: "stable", label: "Stable", recommended: true },
      { id: "beta", label: "Beta" },
    ],
  });

  const emptyPWithLegend = `
    <form>
      <p>   </p>
      <fieldset>
        <LEGEND>Pick a theme</LEGEND>
        <label><input type="radio" value="dark"> Dark</label>
      </fieldset>
    </form>
  `;
  assert.deepEqual(parseAskHtml(emptyPWithLegend), {
    question: "Pick a theme",
    options: [{ id: "dark", label: "Dark" }],
  });

  const bothPAndLegend = `
    <form>
      <p>Intro paragraph wins</p>
      <fieldset>
        <legend>Legend is secondary</legend>
        <label><input type="radio" value="a"> Option A</label>
      </fieldset>
    </form>
  `;
  assert.deepEqual(parseAskHtml(bothPAndLegend), {
    question: "Intro paragraph wins",
    options: [{ id: "a", label: "Option A" }],
  });
});

test("parseAskHtml: empty or non-ask HTML returns null", () => {
  assert.equal(parseAskHtml(""), null);
  assert.equal(parseAskHtml("   "), null);
  assert.equal(parseAskHtml("<div>Just some markup without p, legend, or inputs</div>"), null);
  assert.equal(parseAskHtml("<form><p>   </p><fieldset><legend></legend></fieldset></form>"), null);
  assert.equal(
    parseAskHtml('<form><input type="text" value="abc"><input type="submit" value="Go"></form>'),
    null,
  );
  assert.equal(
    parseAskHtml('<form><label><input type="radio-button" value="x">Not a radio</label></form>'),
    null,
  );
});

test("extractAskQuestion: preserves legacy inputs and prefers valid html over legacy fields", () => {
  // Legacy questions[] array
  assert.deepEqual(
    extractAskQuestion({
      questions: [
        {
          question: "Continue with migration?",
          recommended: 1,
          options: [
            { id: "cancel", label: "Cancel" },
            { label: "Proceed", description: "Runs schema migration" },
          ],
        },
      ],
    }),
    {
      question: "Continue with migration?",
      options: [
        { id: "cancel", label: "Cancel", description: undefined, recommended: false },
        { id: "opt-1", label: "Proceed", description: "Runs schema migration", recommended: true },
      ],
    },
  );

  // Legacy top-level question string
  assert.deepEqual(
    extractAskQuestion({
      question: "Confirm deletion?",
      options: [{ id: "y", label: "Yes" }],
    }),
    {
      question: "Confirm deletion?",
      options: [{ id: "y", label: "Yes", description: undefined, recommended: false }],
    },
  );

  // Valid HTML takes precedence over legacy fields
  assert.deepEqual(
    extractAskQuestion({
      html: '<form><p>From HTML?</p><label><input type="radio" value="h1" checked> HTML Choice</label></form>',
      question: "Legacy question",
      options: [{ id: "l1", label: "Legacy Choice" }],
    }),
    {
      question: "From HTML?",
      options: [{ id: "h1", label: "HTML Choice", recommended: true }],
    },
  );

  // Empty/non-ask HTML falls back to legacy fields
  assert.deepEqual(
    extractAskQuestion({
      html: "<form></form>",
      questions: [
        {
          question: "Fallback legacy question?",
          options: [{ id: "ok", label: "OK" }],
        },
      ],
    }),
    {
      question: "Fallback legacy question?",
      options: [{ id: "ok", label: "OK", description: undefined, recommended: false }],
    },
  );
});

test("buildToolCalloutData: maps omp {html} ask payload into ask callout data", () => {
  const callout = buildToolCalloutData({
    name: "ask",
    status: "running",
    detail: {
      input: {
        html: '<form><p>Pick a runtime?</p><label><input type="radio" value="node" checked> Node.js</label><label><input type="radio" value="bun"> Bun</label></form>',
      },
    },
  });

  assert.equal(callout.tool, "ask");
  assert.equal(callout.title, "Pick a runtime?");
  assert.deepEqual(callout.askOptions, [
    { id: "node", label: "Node.js", recommended: true },
    { id: "bun", label: "Bun" },
  ]);
});
