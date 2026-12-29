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

const {
  extractDaemonUserImages,
  findPromptImagesForMessage,
} = loadTs("client/components/prompt-images-live.tsx", {
  react: {
    useCallback: (fn) => fn,
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useState: (v) => [v, () => {}],
    useSyncExternalStore: (_, get) => get(),
  },
  "react-native": { Platform: { OS: "web" } },
  "@getpaseo/plugin/client": {
    usePaseo: () => ({}),
    useRpc: () => async () => ({ dataUri: null }),
  },
  "../../shared/image-rpc": { imageRpc: {} },
});

test("extractDaemonUserImages reads UploadedImage[] paths and direct URIs (#17/#58)", () => {
  const item = {
    type: "user_message",
    text: "Check this screenshot",
    messageId: "msg-1",
    images: [
      {
        id: "img-1",
        fileName: "screen.png",
        mimeType: "image/png",
        size: 12345,
        path: "/home/user/.paseo/uploads/screen.png",
      },
      {
        id: "img-2",
        fileName: "dup.png",
        mimeType: "image/png",
        size: 12345,
        path: "/home/user/.paseo/uploads/screen.png",
      },
    ],
  };

  assert.deepEqual(extractDaemonUserImages(item), [
    { path: "/home/user/.paseo/uploads/screen.png" },
  ]);

  const inlineItem = {
    type: "user_message",
    text: "Pasted",
    images: ["data:image/png;base64,AAAA"],
  };
  assert.deepEqual(extractDaemonUserImages(inlineItem), [
    { uri: "data:image/png;base64,AAAA" },
  ]);
});

test("findPromptImagesForMessage matches by messageId, clientMessageId, and timestamp/text fallback (#17)", () => {
  const t0 = Date.parse("2026-12-14T10:00:00Z");
  const snapshot = {
    entries: [
      {
        at: t0,
        text: "same text",
        messageId: "m-1",
        clientMessageId: "c-1",
        sources: [{ path: "/uploads/one.png" }],
      },
      {
        at: t0 + 60_000,
        text: "same text",
        messageId: "m-2",
        clientMessageId: "c-2",
        sources: [{ path: "/uploads/two.png" }],
      },
    ],
  };

  // Exact messageId match wins regardless of timestamp
  assert.deepEqual(
    findPromptImagesForMessage(snapshot, {
      text: "different",
      timestampMs: 0,
      messageId: "m-2",
    }),
    [{ path: "/uploads/two.png" }],
  );

  // Exact clientMessageId match works before provider assigns messageId
  assert.deepEqual(
    findPromptImagesForMessage(snapshot, {
      text: "different",
      timestampMs: 0,
      clientMessageId: "c-1",
    }),
    [{ path: "/uploads/one.png" }],
  );

  // Fallback by text + closest timestamp within window
  assert.deepEqual(
    findPromptImagesForMessage(snapshot, {
      text: "same text",
      timestampMs: t0 + 60_500,
    }),
    [{ path: "/uploads/two.png" }],
  );

  // Outside timestamp window returns empty (avoids attaching to wrong turn)
  assert.deepEqual(
    findPromptImagesForMessage(snapshot, {
      text: "same text",
      timestampMs: t0 + 300_000,
    }),
    [],
  );
});

test("extractPromptImages reports hasAttachments and mixed non-image attachments as unrenderable (#65)", () => {
  const { extractPromptImages } = loadTs("client/prompt-images.ts");

  // Plain text prompt stays with the enhanced bubble.
  assert.deepEqual(extractPromptImages({ type: "user_message", text: "hello" }), {
    uris: [],
    hasUnrenderable: false,
  });

  // Upstream Paseo PR #11609 flag forces fallback to the native row.
  assert.deepEqual(
    extractPromptImages({ type: "user_message", text: "see file", hasAttachments: true }),
    { uris: [], hasUnrenderable: true },
  );

  // Even when images[] also carries a URI, hasAttachments: true could include a non-image file.
  assert.deepEqual(
    extractPromptImages({
      type: "user_message",
      text: "see both",
      hasAttachments: true,
      images: ["data:image/png;base64,AAAA"],
    }),
    { uris: ["data:image/png;base64,AAAA"], hasUnrenderable: true },
  );

  // Non-image uploaded_file alone falls back to the host.
  assert.deepEqual(
    extractPromptImages({
      type: "user_message",
      text: "read notes",
      attachments: [
        {
          type: "uploaded_file",
          id: "f-1",
          fileName: "notes.md",
          mimeType: "text/markdown",
          size: 42,
          path: "/home/user/.paseo/uploads/notes.md",
        },
      ],
    }),
    { uris: [], hasUnrenderable: true },
  );

  // Image URI + non-image attachment must NOT mask the missing file attachment.
  assert.deepEqual(
    extractPromptImages({
      type: "user_message",
      text: "screenshot and notes",
      images: ["data:image/png;base64,AAAA"],
      attachments: [
        {
          type: "uploaded_file",
          id: "f-1",
          fileName: "notes.md",
          mimeType: "text/markdown",
          size: 42,
          path: "/home/user/.paseo/uploads/notes.md",
        },
      ],
    }),
    { uris: ["data:image/png;base64,AAAA"], hasUnrenderable: true },
  );

  // Inline-only image attachments stay renderable in the enhanced bubble.
  assert.deepEqual(
    extractPromptImages({
      type: "user_message",
      text: "paste",
      images: [{ mimeType: "image/png", data: "AAAA" }],
    }),
    { uris: ["data:image/png;base64,AAAA"], hasUnrenderable: false },
  );
  assert.deepEqual(
    extractPromptImages({
      type: "user_message",
      text: "empty",
      images: [],
      attachments: [],
    }),
    { uris: [], hasUnrenderable: false },
  );
});

test("extractPromptImages leaves Paseo 0.23 image uploads to the enhanced bubble", () => {
  const { extractPromptImages } = loadTs("client/prompt-images.ts");
  const upload = { id: "u1", fileName: "shot.png", mimeType: "image/png", size: 10, path: "/uploads/u1/shot.png" };
  const unrenderable = (extra) =>
    extractPromptImages({ type: "user_message", text: "look", ...extra }).hasUnrenderable;

  assert.equal(unrenderable({ images: [upload] }), false);
  // The path is empty on the client that just sent the prompt.
  assert.equal(unrenderable({ images: [{ ...upload, path: "" }] }), false);
  assert.equal(unrenderable({ images: [upload], hasAttachments: true }), true);
  assert.equal(unrenderable({ images: [{ ...upload, mimeType: "application/pdf" }] }), true);
});
