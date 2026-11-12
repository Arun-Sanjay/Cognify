import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./styles.css";
import { CanvasApp } from "./CanvasApp";

createRoot(document.getElementById("root")!).render(<CanvasApp />);
