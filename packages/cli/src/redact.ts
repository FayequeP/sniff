export const REDACTED = "[redacted]";
export const TRUNCATED = "…[truncated]";

export function redactSecrets(value: string): string {
  return value
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/g, REDACTED)
    .replace(/\b(Bearer\s+|Basic\s+)[^\s"']+/gi, `$1${REDACTED}`)
    .replace(/\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|sk-[\w-]{12,}|AKIA[\w]{16})\b/g, REDACTED)
    .replace(
      /((?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))[\w-]*\s*["']?\s*[:=]\s*["'`])[^"'`\r\n]*(["'`])/gi,
      `$1${REDACTED}$2`,
    )
    .replace(
      /((?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))[\w-]*\s*[:=]\s*)[^\s,"'`;&}]+/gi,
      `$1${REDACTED}`,
    )
    .replace(/([a-z][\w+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, `$1${REDACTED}@`);
}

export function redactEnvironment(value: string): string {
  const values = Object.entries(process.env)
    .filter(
      ([name, text]) =>
        text &&
        (text.length >= 8 ||
          /secret|token|password|passwd|credential|authorization|cookie|(?:^|[_-])key(?:$|[_-])|session[_-]?(?:id|key)/i.test(
            name,
          )),
    )
    .map(([, text]) => text as string)
    .sort((a, b) => b.length - a.length);
  let result = redactSecrets(value);
  for (const text of new Set(values)) result = result.replaceAll(text, REDACTED);
  return result;
}
