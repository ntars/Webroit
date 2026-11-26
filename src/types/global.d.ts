/// <reference types="preact" />
declare namespace JSX {
  interface Element extends preact.Element {}
  interface IntrinsicElements {
    [elemName: string]: unknown;
  }
}
