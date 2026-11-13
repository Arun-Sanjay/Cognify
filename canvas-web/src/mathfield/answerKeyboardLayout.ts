// The keys of the field's compact maths keyboard, for students who don't
// know LaTeX (plan §3 "Maths input"). Four rows, about ten keys each:
// structures, functions, symbols and relations, then matrices and editing.
// The same things can be typed: "/" makes a fraction, "^" a power, "sqrt",
// "pi", "<=", ">=" and "+-" turn into √, π, ≤, ≥ and ± (MathLive's inline
// shortcuts); the keyboard is for finding them.
//
// An insert is MathLive LaTeX with its argument marks:
//   #@  what's just before the caret (or the selection): "x" then x² squares x;
//   #0  the selection, or an empty box when nothing is selected;
//   #?  an empty box to fill in; the caret goes to the first one.
//
// Pure data: scripts/tests check every insert is valid LaTeX.

/** A MathLive command a key runs instead of inserting. */
export type AnswerKeyCommand = "deleteBackward" | "moveToPreviousChar" | "moveToNextChar" | "addRowAfter" | "addColumnAfter";

export type AnswerKey = {
  /** Stable name, for the page's checks and the key's data-key attribute. */
  id: string;
  /** What the key shows: LaTeX drawn by MathLive, or plain text when `labelIsText`. */
  label: string;
  labelIsText?: boolean;
  /** Spoken and tooltip name, in words a student would use. */
  title: string;
  /** Exactly one of these: LaTeX to insert, or a command to run. */
  insert?: string;
  command?: AnswerKeyCommand;
  /** Drawn quieter: editing keys, not maths. */
  isSecondary?: boolean;
  /** A tall label (a matrix) drawn small to fit the key. */
  drawsLabelSmall?: boolean;
  /** Columns the key takes (1 unless said); every row adds up to answerKeyboardColumnCount. */
  columnSpan?: number;
};

/** The keyboard's grid (mathfield.css draws the same number of columns). */
export const answerKeyboardColumnCount = 10;

export const answerKeyboardRows: readonly (readonly AnswerKey[])[] = [
  [
    { id: "fraction", label: "\\frac{\\square}{\\square}", title: "Fraction", insert: "\\frac{#@}{#?}" },
    { id: "square", label: "\\square^2", title: "Squared", insert: "#@^2" },
    { id: "power", label: "\\square^{\\square}", title: "Power", insert: "#@^{#?}" },
    { id: "square-root", label: "\\sqrt{\\square}", title: "Square root", insert: "\\sqrt{#0}" },
    { id: "nth-root", label: "\\sqrt[\\square]{\\square}", title: "Root", insert: "\\sqrt[#?]{#0}" },
    { id: "brackets", label: "(\\square)", title: "Brackets", insert: "\\left(#0\\right)" },
    { id: "absolute-value", label: "|\\square|", title: "Absolute value", insert: "\\left|#0\\right|" },
    { id: "pi", label: "\\pi", title: "Pi", insert: "\\pi" },
    { id: "e", label: "e", title: "e (Euler's number)", insert: "e" },
    { id: "infinity", label: "\\infty", title: "Infinity", insert: "\\infty" },
  ],
  [
    { id: "sin", label: "\\sin", title: "Sine", insert: "\\sin\\left(#0\\right)" },
    { id: "cos", label: "\\cos", title: "Cosine", insert: "\\cos\\left(#0\\right)" },
    { id: "tan", label: "\\tan", title: "Tangent", insert: "\\tan\\left(#0\\right)" },
    { id: "arcsin", label: "\\sin^{-1}", title: "Inverse sine", insert: "\\sin^{-1}\\left(#0\\right)" },
    { id: "arccos", label: "\\cos^{-1}", title: "Inverse cosine", insert: "\\cos^{-1}\\left(#0\\right)" },
    { id: "arctan", label: "\\tan^{-1}", title: "Inverse tangent", insert: "\\tan^{-1}\\left(#0\\right)" },
    { id: "ln", label: "\\ln", title: "Natural log", insert: "\\ln\\left(#0\\right)" },
    { id: "log", label: "\\log", title: "Log", insert: "\\log\\left(#0\\right)" },
    { id: "log-base", label: "\\log_{\\square}", title: "Log to a base", insert: "\\log_{#?}\\left(#0\\right)" },
    { id: "exponential", label: "e^{\\square}", title: "e to the power", insert: "e^{#?}" },
  ],
  [
    { id: "plus-minus", label: "\\pm", title: "Plus or minus", insert: "\\pm" },
    { id: "times", label: "\\times", title: "Times", insert: "\\times" },
    { id: "divide", label: "\\div", title: "Divided by", insert: "\\div" },
    { id: "less-or-equal", label: "\\le", title: "Less than or equal to", insert: "\\le" },
    { id: "greater-or-equal", label: "\\ge", title: "Greater than or equal to", insert: "\\ge" },
    { id: "not-equal", label: "\\ne", title: "Not equal to", insert: "\\ne" },
    { id: "theta", label: "\\theta", title: "Theta", insert: "\\theta" },
    { id: "subscript", label: "\\square_{\\square}", title: "Subscript", insert: "#@_{#?}" },
    { id: "degrees", label: "\\square^{\\circ}", title: "Degrees", insert: "#@^{\\circ}" },
    { id: "comma", label: ",", title: "Comma", insert: "," },
  ],
  [
    { id: "matrix-2", label: "\\begin{pmatrix}\\square&\\square\\\\\\square&\\square\\end{pmatrix}", title: "2 by 2 matrix", drawsLabelSmall: true, insert: "\\begin{pmatrix}#0 & #?\\\\ #? & #?\\end{pmatrix}" },
    { id: "matrix-3", label: "\\begin{pmatrix}\\cdot&\\cdot&\\cdot\\\\\\cdot&\\cdot&\\cdot\\\\\\cdot&\\cdot&\\cdot\\end{pmatrix}", title: "3 by 3 matrix", drawsLabelSmall: true, insert: "\\begin{pmatrix}#0 & #? & #?\\\\ #? & #? & #?\\\\ #? & #? & #?\\end{pmatrix}" },
    { id: "determinant", label: "\\begin{vmatrix}\\square&\\square\\\\\\square&\\square\\end{vmatrix}", title: "Determinant", drawsLabelSmall: true, insert: "\\begin{vmatrix}#0 & #?\\\\ #? & #?\\end{vmatrix}" },
    { id: "add-row", label: "+ row", labelIsText: true, title: "Add a matrix row below", command: "addRowAfter", isSecondary: true },
    { id: "add-column", label: "+ col", labelIsText: true, title: "Add a matrix column after", command: "addColumnAfter", isSecondary: true },
    { id: "left", label: "←", labelIsText: true, title: "Move left", command: "moveToPreviousChar", isSecondary: true },
    { id: "right", label: "→", labelIsText: true, title: "Move right", command: "moveToNextChar", isSecondary: true },
    { id: "delete", label: "⌫", labelIsText: true, title: "Delete", command: "deleteBackward", isSecondary: true, columnSpan: 3 },
  ],
];

/** Every key, row by row. */
export const allAnswerKeys: readonly AnswerKey[] = answerKeyboardRows.flat();

/**
 * The LaTeX an insert would put in an empty field: the argument marks
 * become empty boxes. For checks and previews; MathLive does the real thing.
 */
export function insertAsStandaloneLatex(insert: string): string {
  return insert.replace(/#[@0?]/g, "\\placeholder{}");
}
