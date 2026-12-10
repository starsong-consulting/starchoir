declare module 'pdfjs-dist/build/pdf.worker.min.mjs?url' {
  const url: string;
  export default url;
}
declare module 'pdfjs-dist/web/pdf_viewer.css';
declare module 'occt-import-js' {
  const initialize: (options?: { locateFile?: (name: string) => string }) => Promise<{ ReadStepFile: (data: Uint8Array, options: null) => unknown }>;
  export default initialize;
}
declare module 'occt-import-js/dist/occt-import-js.wasm?url' {
  const url: string;
  export default url;
}
