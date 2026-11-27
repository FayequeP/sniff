export const SECRET_NAME =
  /(?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))/i;
export const OMITTED = "[redacted]";

export function redactSecrets(value: string): string {
  return value
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/g, OMITTED)
    .replace(/\b(Bearer\s+|Basic\s+)[^\s"']+/gi, `$1${OMITTED}`)
    .replace(/\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|sk-[\w-]{12,}|AKIA[\w]{16})\b/g, OMITTED)
    .replace(
      /((?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))[\w-]*\s*["']?\s*[:=]\s*["'`])[^"'`\r\n]*(["'`])/gi,
      `$1${OMITTED}$2`,
    )
    .replace(
      /((?:secret|password|passwd|token|api[_-]?key|private[_-]?key|credential|authorization|cookie|session[_-]?(?:id|key))[\w-]*\s*[:=]\s*)[^\s,"'`;&}]+/gi,
      `$1${OMITTED}`,
    )
    .replace(/([a-z][\w+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, `$1${OMITTED}@`);
}
