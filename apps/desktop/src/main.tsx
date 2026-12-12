import { createRoot } from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { App } from "./App";

// No StrictMode: its double-mounted effects would detach and re-attach every
// terminal, and the two requests can race in the bridge.
createRoot(document.getElementById("root")!).render(<App />);
