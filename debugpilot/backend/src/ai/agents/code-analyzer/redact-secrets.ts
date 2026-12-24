const REDACTED = '[REDACTED]';

const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

/** Tokens that are recognisable by themselves. */
const KNOWN_TOKENS = [
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(?:gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,})/g,
  /\b(?:sk|pk|rk)[-_](?:live[-_]|test[-_]|or-|ant-|proj-)?[\w-]{16,}/g,
  /\bxox[abeoprs]-[\w-]{10,}/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g,
];

const SECRET_NAME =
  '(?:password|passwd|passphrase|pwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential)';

/**
 * Masks secrets written into code or error messages. Line breaks are kept, so
 * line numbers stay right. Works by pattern, so it cannot find every secret.
 */
export function redactSecrets(text: string): string {
  let result = text.replace(PRIVATE_KEY, (key) =>
    key.replace(/[^\r\n]+/g, REDACTED),
  );
  for (const pattern of KNOWN_TOKENS) {
    result = result.replace(pattern, REDACTED);
  }
  return (
    result
      // scheme://user:password@host
      .replace(
        /(\b[a-z][\w+.-]{1,30}:\/\/[^\s:@/]{0,200}:)[^\s@/]{1,200}@/gi,
        `$1${REDACTED}@`,
      )
      .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${REDACTED}`)
      // password = "...", "apiKey": "...", token: string = '...'
      .replace(
        new RegExp(
          `(${SECRET_NAME}[\\w-]{0,40}["'\`]?\\]?\\s{0,5}(?::\\s{0,5}\\w{1,20}\\s{0,5})?(?:=>|:=|[:=])\\s{0,5})(["'\`])(?:(?!\\2)[^\\\\\\r\\n]|\\\\.){4,}\\2`,
          'gi',
        ),
        `$1$2${REDACTED}$2`,
      )
      // DB_PASSWORD=..., unless the value is only a reference to a variable
      .replace(
        /\b([A-Z][A-Z0-9_]{0,60}(?:PASSWORD|SECRET|TOKEN|API_KEY)[A-Z0-9_]{0,20}=)(?!["'`$[]|process\.|os\.|env)[^\s;,)]{4,}/g,
        `$1${REDACTED}`,
      )
  );
}
