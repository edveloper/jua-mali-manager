/**
 * Names as they should be written down.
 *
 * Shops type in capitals. A real catalogue reads "ALL SEASONS 750ML", "4TH
 * STREET", "AMARULA 750ML", and the same shop's customers arrive as "john doe".
 * On a receipt, an invoice or a report that looks like shouting on one line and
 * carelessness on the next.
 *
 * The hard part is knowing when not to touch it. "KCB" is not a mis-typed
 * "Kcb", and somebody who wrote "iPhone charger" meant that. So two guards:
 *
 *   A string that already mixes upper and lower is left exactly alone, because
 *   mixed case is evidence somebody chose it.
 *
 *   A short all-capitals string is left alone, because that is what an acronym
 *   looks like and there is no way to tell KRA from a shouted word.
 *
 * Everything else was typed with caps lock on or not at all, and gets tidied.
 */

const SMALL = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet',
  'at', 'by', 'in', 'of', 'on', 'to', 'up', 'as', 'from', 'into',
  'over', 'with', 'without', 'per', 'na', 'ya', 'wa', 'za',
]);

/** Below this, an all-capitals string is assumed to be an acronym. */
const ACRONYM_LENGTH = 4;

const capitaliseWord = (word: string): string => {
  if (!word) return word;

  /*
   * A size keeps its unit in lower case: 750ML reads as 750ml, not 750Ml.
   * Done before anything else because the digits make it unambiguous, which
   * nothing else about casing is.
   */
  if (/^\d/.test(word)) return word.toLowerCase();

  // Hyphens and slashes join words that each need their own capital:
  // "nice-n-lovely", "bar/liquor".
  if (/[-/]/.test(word)) {
    return word
      .split(/([-/])/)
      .map((part) => (part === '-' || part === '/' ? part : capitaliseWord(part)))
      .join('');
  }

  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
};

export const toTitleCase = (input: string): string => {
  const value = (input ?? '').trim();
  if (!value) return value;

  const hasUpper = /[A-Z]/.test(value);
  const hasLower = /[a-z]/.test(value);

  // Somebody chose this. Leave it.
  if (hasUpper && hasLower) return value;

  // Short and shouted is an acronym until proven otherwise: KRA, KCB, EABL.
  if (hasUpper && value.replace(/[^A-Za-z]/g, '').length <= ACRONYM_LENGTH) return value;

  const words = value.split(/\s+/);

  return words
    .map((word, i) => {
      const bare = word.replace(/[^A-Za-z]/g, '').toLowerCase();
      const isEdge = i === 0 || i === words.length - 1;

      // A joining word keeps its lower case unless it opens or closes the name,
      // so "Bar and Grill" rather than "Bar And Grill".
      if (!isEdge && SMALL.has(bare)) return word.toLowerCase();

      return capitaliseWord(word);
    })
    .join(' ');
};
