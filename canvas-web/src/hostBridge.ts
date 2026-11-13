// Messages from the canvas page to the Swift app.
//
// The app registers a WKScriptMessageHandler named "cognifyCanvas"
// (CanvasWebView.swift). In a plain browser (the rendering checks in
// scripts/), messages collect in window.cognifyCanvasMessages instead.

/**
 * One thing the user did to one of Claude's elements (by element ID), as
 * the page measured it. The bridge applies them to Claude's drawing; until
 * Claude's next drawing includes them, the page lays them over it.
 */
export type UserChangeRecord =
  | { kind: "moved"; id: string; x: number; y: number; width: number; height: number; resized: boolean }
  | { kind: "erased"; id: string }
  | { kind: "restored"; id: string }
  | { kind: "relabeled"; id: string; text: string }
  | { kind: "restyled"; id: string; strokeColor: string; backgroundColor: string }
  /** "Clear everything": every Claude element, drawn or not yet, is erased. */
  | { kind: "clearedEverything" };

export type HostMessage =
  | { kind: "ready" }
  | {
      kind: "sceneChanged";
      /** The canvas this scene belongs to ("<chat>#<number>"), whatever is loaded by the time it arrives. */
      canvasKey: string;
      /** Every element, deleted ones flagged (another view merges deletions too). */
      elements: readonly unknown[];
      /** Only files added since the last report (the screenshot goes once). */
      files: Record<string, unknown>;
      /** False when the change was Claude's elements being drawn. */
      changedByUser: boolean;
      /** The scene as a PNG (base64) when the user changed it; empty otherwise or when the canvas is empty. */
      snapshotPngBase64: string;
      /** What the user did to Claude's elements since the last report, in order. */
      userChanges: UserChangeRecord[];
      /** This page's report number: the app acknowledges it (setUserChanges) once it holds these changes. */
      reportNumber: number;
    }
  /** Answer to flushSceneReport(flushId): every report it waited for has been posted. */
  | { kind: "sceneFlushed"; canvasKey: string; flushId: number | null }
  /** The user started or stopped typing text on the canvas: the panel must take the keyboard. */
  | { kind: "textEditingChanged"; isEditing: boolean }
  | { kind: "toolChanged"; tool: string }
  | { kind: "escapePressed" };

declare global {
  interface Window {
    webkit?: { messageHandlers?: { cognifyCanvas?: { postMessage: (message: unknown) => void } } };
    cognifyCanvasMessages?: HostMessage[];
  }
}

export function postToHost(message: HostMessage): void {
  const handler = window.webkit?.messageHandlers?.cognifyCanvas;
  if (handler) {
    // Excalidraw's elements are plain objects, but strip anything a
    // structured clone can't carry (functions, DOM references).
    handler.postMessage(JSON.parse(JSON.stringify(message)));
  } else {
    (window.cognifyCanvasMessages ??= []).push(message);
  }
}
