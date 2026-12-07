import { render } from "preact";
import { App } from "./App";
import "./styles.css";

const el = document.getElementById("app")!;
render(<App publicId={el.dataset.publicId ?? ""} preview={el.dataset.preview === "1"} />, el);
