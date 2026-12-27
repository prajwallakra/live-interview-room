// For first-time initialization only. An empty existing document is a valid draft.
const templates = new Map<string, string>([
  ["JavaScript", "function solution() {\n  // Write your solution here\n}\n"],
  ["TypeScript", "function solution(): void {\n  // Write your solution here\n}\n"],
  ["Python", "def solution():\n    pass\n"],
  [
    "Java",
    "class Solution {\n    public void solve() {\n        // Write your solution here\n    }\n}\n",
  ],
  ["C++", "void solution() {\n    // Write your solution here\n}\n"],
  ["C", "void solution(void) {\n    // Write your solution here\n}\n"],
  ["C#", "class Solution {\n    public void Solve() {\n        // Write your solution here\n    }\n}\n"],
  ["Go", "package main\n\nfunc solution() {\n    // Write your solution here\n}\n"],
  ["Rust", "fn solution() {\n    // Write your solution here\n}\n"],
  ["Ruby", "def solution\n  # Write your solution here\nend\n"],
  ["PHP", "<?php\n\nfunction solution() {\n    // Write your solution here\n}\n"],
  ["Kotlin", "fun solution() {\n    // Write your solution here\n}\n"],
  ["Swift", "func solution() {\n    // Write your solution here\n}\n"],
]);

export function starterCode(language = "JavaScript"): string {
  return templates.get(language) ?? "";
}

export function supportsLanguage(language: string) {
  return templates.has(language);
}
