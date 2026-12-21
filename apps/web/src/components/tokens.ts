/// <reference types="vite/client" />
// The text of tokens.css, for the palette on the overview of the blocks:
// read from the stylesheet itself, so the palette shows what the blocks
// really get. Only the overview brings this in; the app does not.
export { default as colourTokens } from "../styles/tokens.css?raw";
