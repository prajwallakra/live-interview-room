import type {} from "monaco-editor";

// Turbopack discovers each worker entry through its literal URL.
self.MonacoEnvironment = {
  getWorker(_id, label) {
    if (label === "typescript" || label === "javascript") {
      return new Worker(new URL("monaco-editor/language/typescript/ts.worker.js", import.meta.url), {
        type: "module",
        name: "monaco-typescript",
      });
    }
    return new Worker(new URL("monaco-editor/editor/editor.worker.js", import.meta.url), {
      type: "module",
      name: "monaco-editor",
    });
  },
};
