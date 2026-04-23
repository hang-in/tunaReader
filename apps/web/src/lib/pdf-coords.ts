import type { PDFPageProxy } from 'pdfjs-dist';

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Convert DOM pixel rect (relative to the page element) to PDF point coordinates.
 * Uses the viewport's convertToPdfPoint for each corner, then normalizes to (x0≤x1, y0≤y1).
 */
export function domRectToPdf(
  domRect: DOMRect,
  pageRect: DOMRect,
  viewport: ReturnType<PDFPageProxy['getViewport']>,
): Rect {
  const [x0, y0] = viewport.convertToPdfPoint(
    domRect.left - pageRect.left,
    domRect.top - pageRect.top,
  );
  const [x1, y1] = viewport.convertToPdfPoint(
    domRect.right - pageRect.left,
    domRect.bottom - pageRect.top,
  );
  return {
    x0: Math.min(x0, x1),
    y0: Math.min(y0, y1),
    x1: Math.max(x0, x1),
    y1: Math.max(y0, y1),
  };
}

/**
 * Convert PDF point rect to DOM pixel coordinates using viewport.
 */
export function pdfRectToDom(
  rect: Rect,
  viewport: ReturnType<PDFPageProxy['getViewport']>,
): { left: number; top: number; width: number; height: number } {
  const [ax, ay] = viewport.convertToViewportPoint(rect.x0, rect.y0);
  const [bx, by] = viewport.convertToViewportPoint(rect.x1, rect.y1);
  const left = Math.min(ax, bx);
  const top = Math.min(ay, by);
  return {
    left,
    top,
    width: Math.abs(bx - ax),
    height: Math.abs(by - ay),
  };
}
