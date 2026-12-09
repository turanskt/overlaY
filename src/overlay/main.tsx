import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import "./style.css";
import { connect } from "./bridge";
import { App } from "./App";

const bridge = await connect();
createRoot(document.getElementById("root")!).render(<App bridge={bridge} />);
