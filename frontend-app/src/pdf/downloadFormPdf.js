/**
 * Build the PDF in the browser and download it. pdfmake (about 2 MB with
 * its fonts) loads only on the first download, never with the rest of the app.
 */
import { buildFormPdfDefinition, pdfFileName } from "./buildFormPdf";

let pdfMakePromise = null;

function loadPdfMake() {
  if (!pdfMakePromise) {
    pdfMakePromise = Promise.all([
      import("pdfmake/build/pdfmake"),
      import("pdfmake/build/vfs_fonts"),
    ]).then(([pm, fonts]) => {
      const pdfMake = pm.default || pm;
      const f = fonts.default || fonts;
      pdfMake.vfs = (f.pdfMake && f.pdfMake.vfs) || f.vfs || f;
      return pdfMake;
    }).catch((err) => {
      pdfMakePromise = null;
      throw err;
    });
  }
  return pdfMakePromise;
}

/**
 * The finished document. A file with more than one form opens with a cover
 * that gives each form's first page, which is known only once the pages are
 * laid out: so it is laid out once to find them, then again with them.
 */
export async function finalDefinition(pdfMake, meta, forms) {
  const first = buildFormPdfDefinition(meta, forms);
  if (forms.length < 2) return first;
  await new Promise((resolve) => { pdfMake.createPdf(first).getBuffer(resolve); });
  return buildFormPdfDefinition({ ...meta, pageNumbers: first.formStartPages() }, forms);
}

export async function downloadFormPdf(meta, forms) {
  const pdfMake = await loadPdfMake();
  const doc = await finalDefinition(pdfMake, meta, forms);
  await new Promise((resolve) => {
    pdfMake.createPdf(doc).download(pdfFileName(meta, forms), resolve);
  });
}
