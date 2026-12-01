/**
 * 浏览器 API 的 Node.js 侧类型声明。
 *
 * tsconfig.node.json 面向命令行工具（Node 20/22），不包含 DOM lib。
 * `src/core/audit.ts` 用到了 indexedDB / IDBDatabase，这些在 Node 侧不存在。
 * 主 tsconfig（含 DOM lib）正常编译；node 侧需要这些声明才能通过 skipLibCheck。
 * 运行时 Node 不会调用它们——audit.ts 里 typeof indexedDB === 'undefined'
 * 会直接 return，所以这些声明只是骗过编译器。
 */

/*
 * 只禁 `no-var`：这里的 `declare var` 是给编译器看的全局声明，
 * 换成 `declare const` 后 `audit.ts` 的 `typeof indexedDB === 'undefined'`
 * 会被判成恒假（编译器认为 const 一定已声明），运行时的守卫就失去意义。
 * `@typescript-eslint/no-namespace` 曾在禁用列表里但没有命名空间，
 * 属于「抄来的指令」，ESLint 9 会为它报 unused directive。
 */
/* eslint-disable no-var */

declare var indexedDB: {
  open(
    name: string,
    version?: number,
  ): IDBRequest<IDBDatabase>;
};

declare interface IDBDatabase {
  objectStoreNames: DOMStringList;
  createObjectStore(
    name: string,
    options?: { keyPath?: string },
  ): IDBObjectStore;
  transaction(
    storeName: string,
    mode?: string,
  ): IDBTransaction;
}

declare interface IDBRequest<T> {
  result: T | null;
  error: DOMException | null;
  onerror: ((ev: Event) => void) | null;
  onsuccess: ((ev: Event) => void) | null;
  onupgradeneeded: ((ev: IDBUpgradeNeededEvent) => void) | null;
}

declare interface IDBObjectStore {
  createIndex(name: string, keyPath: string): void;
  get(key: unknown): IDBRequest<unknown>;
  getAll(): IDBRequest<unknown[]>;
  put(value: unknown, key?: unknown): IDBRequest<IDBValidKey>;
  delete(key: unknown): IDBRequest<void>;
  clear(): IDBRequest<void>;
}

declare interface IDBTransaction {
  store: IDBObjectStore;
  objectStore(name: string): IDBObjectStore;
}

declare interface IDBCursor {
  continue(): void;
  advance(count: number): void;
  delete(): IDBRequest<void>;
  update(value: unknown): IDBRequest<void>;
  key: unknown;
  value: unknown;
}

declare interface IDBKeyRange {
  lower: unknown;
  upper: unknown;
  lowerOpen: boolean;
  upperOpen: boolean;
}

declare interface IDBIndex {
  name: string;
  keyPath: string | object[];
  multiEntry: boolean;
  unique: boolean;
  get(key: unknown): IDBRequest<unknown>;
  getAll(): IDBRequest<unknown[]>;
  openCursor(range?: IDBKeyRange): IDBRequest<IDBCursor>;
}

declare interface DOMStringList {
  contains(name: string): boolean;
  item(index: number): string | null;
  [index: number]: string;
}

declare interface DOMException {
  name: string;
  message: string;
  code: number;
}

type IDBValidKey = string | number | Date | ArrayBuffer | Uint8Array;
declare interface IDBUpgradeNeededEvent {
  target: { result: IDBDatabase };
}
