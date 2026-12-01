/// <reference types="preact" />
declare namespace JSX {
  // 用别名而不是空接口：`interface Element extends preact.Element {}` 与直接取
  // preact.Element 完全等价，但空接口会触发 @typescript-eslint/no-empty-object-type，
  // 而 ESLint 9 把它当警告——发布门槛要求 0 warning，于是只能用等价的写法。
  type Element = preact.Element;
  interface IntrinsicElements {
    [elemName: string]: unknown;
  }
}
