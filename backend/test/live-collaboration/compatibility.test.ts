import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { starterCode } from "../../src/modules/live-collaboration/utils/starter-code.js";

test("starter templates support each interview language and fall back to plain text", () => {
  for (const [language, signature] of Object.entries({
    JavaScript: "function solution()",
    TypeScript: "function solution(): void",
    Python: "def solution():",
    Java: "public void solve()",
    "C++": "void solution()",
    C: "void solution(void)",
    "C#": "public void Solve()",
    Go: "func solution()",
    Rust: "fn solution()",
    Ruby: "def solution",
    PHP: "<?php",
    Kotlin: "fun solution()",
    Swift: "func solution()",
  }))
    assert.ok(starterCode(language).includes(signature), language);
  assert.equal(starterCode(), starterCode("JavaScript"));
  assert.equal(starterCode("Unknown"), "");
});

test("NodeNext can create, edit and dispose local Yjs text", () => {
  const doc = new Y.Doc();
  try {
    const text = doc.getText("code");
    text.insert(0, starterCode("Python"));
    assert.equal(text.toString(), starterCode("Python"));
    text.delete(0, text.length);
    assert.equal(doc.getText("code").toString(), "");
  } finally {
    doc.destroy();
  }
  assert.ok(doc.isDestroyed);
});
