/**
 * Turning a person's typing into a LIKE pattern safely.
 *
 * ### Why this exists as a shared function
 *
 * Two callers now build a pattern from user input — the customer-name lookup
 * and the insight history's search — and the customers service carried the
 * only copy, private to itself. A second copy is how one of them quietly
 * loses the escaping, and the failure mode is nasty: an unescaped `%` is a SQL
 * wildcard, so a search for `%` matches every row instead of none. Proved
 * against the live database: with the escape, `\%` matched only the one row
 * that contains a percent sign; without it, the same term matched rows that
 * contain no percent sign at all.
 *
 * ### The three characters
 *
 * `\` first, then `%` and `_` — the two SQL LIKE wildcards, plus the escape
 * character itself, which has to be escaped before the others are added or it
 * would double-escape them.
 *
 * ### What the caller still has to do
 *
 * PostgREST translates `*` to `%`, so the CONTAINS pattern is `*term*` — this
 * function does not add the wildcards, because the customer lookup wants an
 * exact match and the search wants a contains. And a pattern that goes inside
 * an `or=(...)` expression has to be double-quoted, because a comma in the
 * term would otherwise be read as the expression's separator.
 */

/** Escapes the LIKE metacharacters so the term matches literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * The contains-pattern for a search term: `*term*`, escaped, and quoted for
 * safe use inside a PostgREST `or=(...)` expression.
 *
 * Double quotes cannot survive inside a quoted `or` value, and they carry no
 * meaning in a substring search, so they are dropped rather than encoded.
 */
export function containsPattern(term: string): string {
  const escaped = escapeLikePattern(term.replace(/"/g, ''));
  return `"*${escaped}*"`;
}
