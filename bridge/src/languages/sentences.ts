// Sentence ends in English, Kannada and Hindi (explanation-pipeline.md §6
// rule 4). Hindi ends a sentence with । (danda), sometimes ॥, as well as
// "."; Kannada uses the full stop. Without the dandas a Hindi sentence isn't
// checked by the answer guard, or spoken, until 220 characters or a newline.
//
// The boundary is the app's (`SpokenSentenceSplitter` in
// SpokenReplyTextFilter.swift, shared by both voices): . ! ? … । or ॥, with
// any closing quotes or brackets, followed by whitespace; or a line break. So
// the guard judges exactly the sentences the voice will speak. A full stop
// inside a number (2.5) or an abbreviation without a space after it (ಲ.ಸಾ.ಅ)
// isn't an end.

/** The boundary, for a streaming caller (the answer guard's stream): `g`, so use it with matchAll. */
export const sentenceBoundaryPattern = /[.!?…।॥]["'”’)\]]*\s+|\n+/g;

/**
 * Where each complete sentence ends, as offsets into `text`. While text is
 * still streaming, the unfinished rest isn't a sentence yet; at the end of a
 * reply (`isEnd`) it is.
 */
export function sentenceEndOffsets(text: string, isEnd = false): number[] {
  const ends = [...text.matchAll(sentenceBoundaryPattern)].map((match) => match.index + match[0].length);
  if (isEnd && text.length > (ends.at(-1) ?? 0) && text.slice(ends.at(-1) ?? 0).trim().length > 0) ends.push(text.length);
  return ends;
}

/** The sentences of a finished text, trimmed, empty ones dropped. Mixed scripts are fine: "यह भिन्न है। Next, x = 2.5 here. ಸರಿ." */
export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  for (const end of sentenceEndOffsets(text, true)) {
    const sentence = text.slice(start, end).trim();
    if (sentence) sentences.push(sentence);
    start = end;
  }
  return sentences;
}
