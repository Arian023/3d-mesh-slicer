import "./app.css";
import "m3-svelte/etc/styles.css";
import "m3-svelte/etc/recommended-styles.css";
import "m3-svelte/etc/layer";
import App from "./App.svelte";
import { mount } from "svelte";

const app = mount(App, {
  target: document.getElementById("app")!,
});

export default app;
