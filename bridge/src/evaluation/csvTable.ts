// A small CSV reader for the evaluation's spreadsheets (the pilot's marks
// sheet, the learner model's evidence export). RFC 4180: comma-separated,
// fields in double quotes may hold commas, line breaks and "" for a quote.
//
// Also copes with what spreadsheets actually save: a UTF-8 byte-order mark
// (Excel's "CSV UTF-8"), CRLF line ends, blank lines, and semicolon- or
// tab-separated files (Excel in locales that use a decimal comma), detected
// from the header line.

export interface CsvRecord {
  /** 1-based line where the record starts in the file, for error messages. */
  lineNumber: number;
  fields: string[];
}

export interface CsvTable {
  /** Header names as written, trimmed. */
  header: string[];
  records: CsvRecord[];
  delimiter: "," | ";" | "\t";
}

export function parseCsv(text: string): CsvTable {
  const withoutByteOrderMark = text.startsWith("﻿") ? text.slice(1) : text;
  const delimiter = detectDelimiter(withoutByteOrderMark);
  const records = splitRecords(withoutByteOrderMark, delimiter).filter((record) => record.fields.some((field) => field.trim() !== ""));
  if (records.length === 0) return { header: [], records: [], delimiter };
  const [headerRecord, ...dataRecords] = records;
  return { header: headerRecord.fields.map((field) => field.trim()), records: dataRecords, delimiter };
}

function detectDelimiter(text: string): "," | ";" | "\t" {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  if (firstLine.includes(",")) return ",";
  if (firstLine.includes(";")) return ";";
  if (firstLine.includes("\t")) return "\t";
  return ",";
}

function splitRecords(text: string, delimiter: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let insideQuotes = false;
  let lineNumber = 1;
  let recordStartLine = 1;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (insideQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          insideQuotes = false;
        }
      } else {
        if (character === "\n") lineNumber += 1;
        field += character;
      }
      continue;
    }
    if (character === '"' && field.trim() === "") {
      field = "";
      insideQuotes = true;
    } else if (character === delimiter) {
      fields.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      fields.push(field);
      records.push({ lineNumber: recordStartLine, fields });
      fields = [];
      field = "";
      lineNumber += 1;
      recordStartLine = lineNumber;
    } else {
      field += character;
    }
  }
  if (field !== "" || fields.length > 0) {
    fields.push(field);
    records.push({ lineNumber: recordStartLine, fields });
  }
  return records;
}

/** "Max Score", "max-score" and "max_score" all become "max_score", so headers match however they were typed. */
export function normalizeHeaderName(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s\-]+/g, "_");
}
