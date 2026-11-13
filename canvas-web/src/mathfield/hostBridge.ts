// Messages from the maths field page to the Swift app (protocol.ts).
//
// The app registers a WKScriptMessageHandler named "cognifyMathField"
// (MathAnswerField.swift). In a plain browser there is none: messages
// collect in window.cognifyMathFieldMessages (scripts/checkMathField.mjs reads
// them), and with ?debug=1 every message is also logged to the console,
// handler or not.

import { MATH_FIELD_PROTOCOL_VERSION, type PageMessage } from "./protocol.ts";

export const mathFieldMessageHandlerName = "cognifyMathField";

/** A posted message: the page's message with the protocol version on it. */
export type PostedPageMessage = PageMessage & { v: number };

/** WebKit's message handlers. Not declared on Window: the canvas page declares its own shape there. */
type WebKitMessageHandlers = { webkit?: { messageHandlers?: Record<string, { postMessage: (message: unknown) => void } | undefined> } };

declare global {
  interface Window {
    cognifyMathFieldMessages?: PostedPageMessage[];
  }
}

export function makeHostPoster(options: { logsMessages: boolean }): (message: PageMessage) => void {
  return (message) => {
    const posted: PostedPageMessage = { v: MATH_FIELD_PROTOCOL_VERSION, ...message };
    if (options.logsMessages) console.log(`[cognify-mathfield] → app ${JSON.stringify(posted)}`);
    const handler = (window as unknown as WebKitMessageHandlers).webkit?.messageHandlers?.[mathFieldMessageHandlerName];
    if (handler) {
      handler.postMessage(posted);
    } else {
      (window.cognifyMathFieldMessages ??= []).push(posted);
    }
  };
}
