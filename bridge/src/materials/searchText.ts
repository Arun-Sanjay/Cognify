// Keyword search over material pages (Phase 6): BM25 over stemmed words,
// with a boost for the material's title, required "quoted phrases" and a
// small boost when the query's words appear side by side.
//
// Why keywords and not embeddings (docs/build-plan-phases-5-7-4.md → Phase 6):
// there's no API key for an embedding API and local embedding models are
// heavy, while textbook questions are full of exact terms ("slow start",
// "ssthresh") that keyword search finds well, and Claude rewrites its own
// queries when the first one misses.
//
// Text is compared as stems: lowercased, accents and ligatures folded (PDFs
// are full of "ﬁ"), split on anything that isn't a letter or digit, possessives
// and contractions dropped ("Dijkstra's" → "dijkstra"), English stopwords left
// out of the scoring, and a light suffix stemmer so "routes", "routed",
// "routing" and "route" all meet at "rout".

/** BM25's term-frequency saturation (k1) and length normalisation (b): the usual values. */
export const bm25TermSaturation = 1.2;
export const bm25LengthNormalization = 0.75;

/**
 * Added per query term found in the material's title (or a note section's
 * heading), times that term's IDF. Only pages that match in their text get
 * it, so a book titled "TCP" doesn't lift all of its 800 pages for "tcp".
 */
const titleMatchBoost = 0.6;

/** Added, times the words' IDF, when an unquoted multi-word query appears verbatim ("slow start" as a phrase). */
const adjacentQueryWordsBoost = 0.5;

/** A stem must keep at least this many letters, so "uses" stays "use" and "bed" stays "bed". */
const minimumStemLength = 3;

const englishStopwords = new Set(
  (
    "a about above after again against all am an and any are aren as at be because been before being below between both but by " +
    "can cannot could couldn did didn do does doesn doing don down during each few for from further had hadn has hasn have haven " +
    "having he her here hers herself him himself his how i if in into is isn it its itself just let me more most mustn my myself " +
    "no nor not now of off on once only or other ought our ours ourselves out over own same shan she should shouldn so some such " +
    "than that the their theirs them themselves then there these they this those through to too under until up us very was wasn " +
    "we were weren what when where which while who whom why will with won would wouldn you your yours yourself yourselves " +
    "also may might must shall upon via within without yet"
  ).split(" "),
);

/** The endings left after an apostrophe: "it's", "don't", "we'll", "I'd", "I'm", "they're", "we've". */
const apostropheSuffixes = new Set(["s", "t", "ll", "d", "m", "re", "ve"]);

/** A word starts with a letter or digit; combining marks (decomposed accents) stay inside it. */
const wordPattern = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;

export type SearchToken = {
  stem: string;
  isStopword: boolean;
  /** Where the word is in the original text (for snippets). */
  startOffset: number;
  endOffset: number;
};

export function tokenizeForSearch(text: string): SearchToken[] {
  const tokens: SearchToken[] = [];
  for (const wordMatch of text.matchAll(wordPattern)) {
    const startOffset = wordMatch.index;
    const normalizedWord = normalizeWord(wordMatch[0]);
    if (normalizedWord.length === 0) continue;
    // The "s" of "Dijkstra's" (or the "t" of "don't") belongs to the word before it.
    const characterBefore = text[startOffset - 1];
    if (
      (characterBefore === "'" || characterBefore === "’") &&
      apostropheSuffixes.has(normalizedWord) &&
      /[\p{L}\p{N}]/u.test(text[startOffset - 2] ?? "")
    ) {
      continue;
    }
    const isStopword = englishStopwords.has(normalizedWord);
    tokens.push({
      stem: isStopword ? normalizedWord : stemSearchWord(normalizedWord),
      isStopword,
      startOffset,
      endOffset: startOffset + wordMatch[0].length,
    });
  }
  return tokens;
}

/** Lowercase, with accents removed and compatibility characters (ligatures, full-width letters) folded. */
function normalizeWord(word: string): string {
  return word.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
}

/**
 * A light English stemmer: plural "s"/"es"/"ies", then "ing"/"ed"/"ied",
 * then a final "e", each only when the stem keeps at least three letters.
 * Not Porter: it never conflates unrelated words, it only brings a word's
 * common forms together. Words with digits ("802", "ipv6") are left alone.
 */
export function stemSearchWord(word: string): string {
  if (word.length <= minimumStemLength || /\d/.test(word)) return word;
  let stem = word;

  if (stem.endsWith("ies") && stem.length - 3 >= minimumStemLength - 1) {
    stem = `${stem.slice(0, -3)}y`; // policies → policy
  } else if (/(?:s|x|z|ch|sh)es$/.test(stem) && stem.length - 2 >= minimumStemLength) {
    stem = stem.slice(0, -2); // boxes → box, classes → class, caches → cach(e)
  } else if (stem.endsWith("s") && !/(?:ss|us|is)$/.test(stem) && stem.length - 1 >= minimumStemLength) {
    stem = stem.slice(0, -1); // windows → window; but loss, status, analysis stay
  }

  if (stem.endsWith("ing") && stem.length - 3 >= minimumStemLength) {
    stem = undoubleFinalConsonant(stem.slice(0, -3)); // routing → rout, stopping → stop
  } else if (stem.endsWith("ied") && stem.length - 3 >= minimumStemLength - 1) {
    stem = `${stem.slice(0, -3)}y`; // applied → apply
  } else if (stem.endsWith("ed") && !stem.endsWith("eed") && stem.length - 2 >= minimumStemLength) {
    stem = undoubleFinalConsonant(stem.slice(0, -2)); // routed → rout, transmitted → transmit; speed stays
  }

  // route → rout, so it meets routing/routed/routes.
  if (stem.endsWith("e") && stem.length - 1 >= minimumStemLength) stem = stem.slice(0, -1);
  return stem;
}

/** "stopp" → "stop", "transmitt" → "transmit"; but "fall", "pass", "buzz" keep their pair. */
function undoubleFinalConsonant(stem: string): string {
  const lastCharacter = stem[stem.length - 1];
  if (stem.length - 1 >= minimumStemLength && lastCharacter === stem[stem.length - 2] && /[bcdfghjkmnpqrtvwxy]/.test(lastCharacter)) {
    return stem.slice(0, -1);
  }
  return stem;
}

// MARK: - Pages

export type SearchablePage = {
  /** How often each stem (stopwords left out) appears in the page's text. */
  termFrequencies: Map<string, number>;
  /** The page's length for BM25: its number of non-stopword words. */
  termCount: number;
  /** Every stem in order, stopwords included, as " a b c ", so a phrase is a substring test. */
  stemSequence: string;
  /** Stems of the material's title (and a note section's heading), for the title boost. */
  titleStems: Set<string>;
};

export function makeSearchablePage(text: string, titleText: string): SearchablePage {
  const termFrequencies = new Map<string, number>();
  const tokens = tokenizeForSearch(text);
  let termCount = 0;
  for (const token of tokens) {
    if (token.isStopword) continue;
    termCount += 1;
    termFrequencies.set(token.stem, (termFrequencies.get(token.stem) ?? 0) + 1);
  }
  const titleStems = new Set(tokenizeForSearch(titleText).filter((token) => !token.isStopword).map((token) => token.stem));
  return { termFrequencies, termCount, stemSequence: makeStemSequence(tokens), titleStems };
}

function makeStemSequence(tokens: SearchToken[]): string {
  return tokens.length === 0 ? " " : ` ${tokens.map((token) => token.stem).join(" ")} `;
}

// MARK: - Queries

export type ParsedSearchQuery = {
  /** The distinct non-stopword stems of the whole query (quoted phrases included), scored with BM25. */
  terms: string[];
  /** Each "quoted phrase" as a stem sequence (" slow start "): a page must contain every one. */
  requiredPhrases: string[];
  /** The unquoted words as one stem sequence, for the side-by-side boost; null for fewer than two words. */
  unquotedSequence: string | null;
  /** The stems of the unquoted words in that sequence (their IDFs size the boost). */
  unquotedSequenceTerms: string[];
};

/** Straight or curly double quotes mark a phrase; an unpaired quote is ignored. */
export function parseSearchQuery(query: string): ParsedSearchQuery {
  const straightenedQuery = query.replace(/[“”„‟″]/g, '"');
  const requiredPhrases: string[] = [];
  const terms = new Set<string>();

  const unquotedText = straightenedQuery.replace(/"([^"]*)"/g, (_quotedText, phraseText: string) => {
    const phraseTokens = tokenizeForSearch(phraseText);
    if (phraseTokens.length > 0) requiredPhrases.push(makeStemSequence(phraseTokens));
    for (const token of phraseTokens) if (!token.isStopword) terms.add(token.stem);
    return " ";
  });

  const unquotedTokens = tokenizeForSearch(unquotedText.replace(/"/g, " "));
  for (const token of unquotedTokens) if (!token.isStopword) terms.add(token.stem);

  // "the slow start" should still reward "slow start": trim stopwords at the ends, keep inner ones ("speed of light").
  let firstWordIndex = 0;
  let lastWordIndex = unquotedTokens.length - 1;
  while (firstWordIndex <= lastWordIndex && unquotedTokens[firstWordIndex].isStopword) firstWordIndex += 1;
  while (lastWordIndex >= firstWordIndex && unquotedTokens[lastWordIndex].isStopword) lastWordIndex -= 1;
  const sequenceTokens = unquotedTokens.slice(firstWordIndex, lastWordIndex + 1);

  return {
    terms: [...terms],
    requiredPhrases,
    unquotedSequence: sequenceTokens.length >= 2 ? makeStemSequence(sequenceTokens) : null,
    unquotedSequenceTerms: [...new Set(sequenceTokens.filter((token) => !token.isStopword).map((token) => token.stem))],
  };
}

export function isEmptySearchQuery(query: ParsedSearchQuery): boolean {
  return query.terms.length === 0 && query.requiredPhrases.length === 0;
}

// MARK: - Ranking

export type RankedPage = { pageIndex: number; score: number };

/**
 * Okapi BM25 over the given pages (their statistics are the corpus), plus
 * the title and side-by-side boosts. Pages missing a required phrase, or
 * matching nothing, are left out. Best first; ties keep the pages' order.
 */
export function rankSearchablePages(pages: SearchablePage[], query: ParsedSearchQuery): RankedPage[] {
  if (pages.length === 0 || isEmptySearchQuery(query)) return [];
  const averagePageLength = Math.max(1, pages.reduce((totalLength, page) => totalLength + page.termCount, 0) / pages.length);
  const inverseDocumentFrequencyByTerm = new Map<string, number>();
  for (const term of query.terms) {
    const documentFrequency = pages.reduce((count, page) => count + (page.termFrequencies.has(term) ? 1 : 0), 0);
    inverseDocumentFrequencyByTerm.set(term, Math.log(1 + (pages.length - documentFrequency + 0.5) / (documentFrequency + 0.5)));
  }

  const rankedPages: RankedPage[] = [];
  pages.forEach((page, pageIndex) => {
    if (!query.requiredPhrases.every((phrase) => page.stemSequence.includes(phrase))) return;

    let score = 0;
    for (const term of query.terms) {
      const termFrequency = page.termFrequencies.get(term) ?? 0;
      if (termFrequency === 0) continue;
      const lengthNormalization = 1 - bm25LengthNormalization + bm25LengthNormalization * (page.termCount / averagePageLength);
      score +=
        inverseDocumentFrequencyByTerm.get(term)! *
        ((termFrequency * (bm25TermSaturation + 1)) / (termFrequency + bm25TermSaturation * lengthNormalization));
    }
    // A query of only stopwords in quotes ("to be") still finds the pages that have it.
    if (query.terms.length === 0) score = query.requiredPhrases.length;
    if (score <= 0) return;

    for (const term of query.terms) {
      if (page.titleStems.has(term)) score += titleMatchBoost * inverseDocumentFrequencyByTerm.get(term)!;
    }
    if (query.unquotedSequence && page.stemSequence.includes(query.unquotedSequence)) {
      for (const term of query.unquotedSequenceTerms) score += adjacentQueryWordsBoost * (inverseDocumentFrequencyByTerm.get(term) ?? 0);
    }
    rankedPages.push({ pageIndex, score });
  });
  return rankedPages.sort((firstPage, secondPage) => secondPage.score - firstPage.score || firstPage.pageIndex - secondPage.pageIndex);
}

// MARK: - Snippets

/**
 * About `maximumLength` characters of the page around its best match: the
 * stretch holding the most different query terms (then the most matches),
 * cut at word boundaries, with "…" where it was cut.
 */
export function makeSearchSnippet(text: string, query: ParsedSearchQuery, maximumLength = 300): string {
  if (text.length <= maximumLength) return collapseWhitespace(text);
  const queryTerms = new Set(query.terms);
  const matchingTokens = tokenizeForSearch(text).filter((token) => !token.isStopword && queryTerms.has(token.stem));

  let windowStartOffset = 0;
  if (matchingTokens.length > 0) {
    // Leave a fifth of the snippet before the first match, for context.
    const leadInLength = Math.floor(maximumLength * 0.2);
    let bestDistinctTermCount = -1;
    let bestMatchCount = -1;
    let bestFirstMatchOffset = matchingTokens[0].startOffset;
    for (let firstMatchIndex = 0; firstMatchIndex < matchingTokens.length; firstMatchIndex++) {
      const windowEndOffset = matchingTokens[firstMatchIndex].startOffset + maximumLength - leadInLength;
      const termsInWindow = new Set<string>();
      let matchCount = 0;
      for (let matchIndex = firstMatchIndex; matchIndex < matchingTokens.length && matchingTokens[matchIndex].endOffset <= windowEndOffset; matchIndex++) {
        termsInWindow.add(matchingTokens[matchIndex].stem);
        matchCount += 1;
      }
      if (termsInWindow.size > bestDistinctTermCount || (termsInWindow.size === bestDistinctTermCount && matchCount > bestMatchCount)) {
        bestDistinctTermCount = termsInWindow.size;
        bestMatchCount = matchCount;
        bestFirstMatchOffset = matchingTokens[firstMatchIndex].startOffset;
      }
    }
    windowStartOffset = Math.max(0, bestFirstMatchOffset - leadInLength);
    // Begin on a word: skip ahead to the next space, if there's one before the match.
    if (windowStartOffset > 0) {
      const nextSpaceOffset = text.slice(windowStartOffset, bestFirstMatchOffset).search(/\s/);
      if (nextSpaceOffset !== -1) windowStartOffset += nextSpaceOffset + 1;
    }
  }

  let windowEndOffset = Math.min(text.length, windowStartOffset + maximumLength);
  if (windowEndOffset < text.length) {
    const lastSpaceOffset = text.slice(windowStartOffset, windowEndOffset).search(/\s\S*$/);
    if (lastSpaceOffset > maximumLength / 2) windowEndOffset = windowStartOffset + lastSpaceOffset;
  }
  const snippetText = collapseWhitespace(text.slice(windowStartOffset, windowEndOffset));
  return `${windowStartOffset > 0 ? "…" : ""}${snippetText}${windowEndOffset < text.length ? "…" : ""}`;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
