export type PdfModules = [typeof import('pdfjs-dist'), { default: string }, typeof import('pdfjs-dist/web/pdf_viewer.mjs')];
export type PdfModuleLoader = () => Promise<PdfModules>;
interface Imports { core: () => Promise<PdfModules[0]>; worker: () => Promise<PdfModules[1]>; viewer: () => Promise<PdfModules[2]>; styles: () => Promise<unknown>; }
const imports: Imports = { core: () => import('pdfjs-dist'), worker: () => import('pdfjs-dist/build/pdf.worker.min.mjs?url'), viewer: () => import('pdfjs-dist/web/pdf_viewer.mjs'), styles: () => import('pdfjs-dist/web/pdf_viewer.css') };
export async function loadPdfModules(load: Imports = imports): Promise<PdfModules> {
  // The viewer reads globalThis.pdfjsLib during evaluation; core must finish first.
  const pdfjs = await load.core();
  const [worker, viewer] = await Promise.all([load.worker(), load.viewer(), load.styles()]);
  return [pdfjs, worker, viewer];
}
