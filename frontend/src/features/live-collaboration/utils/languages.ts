export const languages = {
  JavaScript: "javascript",
  TypeScript: "typescript",
  Python: "python",
  Java: "java",
  "C++": "cpp",
  C: "c",
  "C#": "csharp",
  Go: "go",
  Rust: "rust",
  Ruby: "ruby",
  PHP: "php",
  Kotlin: "kotlin",
  Swift: "swift",
} as const;

export function languageId(name: string) {
  return Object.hasOwn(languages, name) ? languages[name as keyof typeof languages] : "plaintext";
}
