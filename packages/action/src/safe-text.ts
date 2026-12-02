export function safeText(value: string): string {
  const chars = Array.from(value);
  return `${chars.slice(0, 300).join("")}${chars.length > 300 ? "…" : ""}`
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@/g, "@\u200b")
    .replace(/[\\`*_{}[\]()#+.!|~:/-]/g, "\\$&");
}
