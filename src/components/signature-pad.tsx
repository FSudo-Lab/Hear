import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

export type SignaturePadHandle = {
  clear: () => void;
  undo: () => void;
  redo: () => void;
  toDataUrl: () => string | null;
  isEmpty: () => boolean;
};

export type SignaturePadState = { empty: boolean; canUndo: boolean; canRedo: boolean };

type Point = { x: number; y: number };
type Stroke = Point[];

/**
 * Draw-with-finger-or-mouse signature box. Exports a trimmed transparent PNG.
 * Each pen-down → pen-up is one stroke, so Undo/Redo step one stroke at a time.
 */
export const SignaturePad = forwardRef<
  SignaturePadHandle,
  { onChange?: (state: SignaturePadState) => void }
>(function SignaturePad({ onChange }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Strokes are kept in CSS pixels so they can be redrawn after undo/redo or a resize.
  const strokes = useRef<Stroke[]>([]);
  const undone = useRef<Stroke[]>([]);
  const current = useRef<Stroke | null>(null);

  const report = () =>
    onChange?.({
      empty: strokes.current.length === 0,
      canUndo: strokes.current.length > 0,
      canRedo: undone.current.length > 0,
    });

  const ctx = () => canvas.current!.getContext("2d")!;

  const drawStroke = (c: CanvasRenderingContext2D, s: Stroke) => {
    c.beginPath();
    c.moveTo(s[0]!.x, s[0]!.y);
    for (const p of s.slice(1)) c.lineTo(p.x, p.y);
    c.stroke();
  };

  const redraw = () => {
    const el = canvas.current!;
    const c = ctx();
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, el.width, el.height);
    c.restore();
    for (const s of strokes.current) drawStroke(c, s);
  };

  useEffect(() => {
    const el = canvas.current!;
    const resize = () => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      el.width = Math.round(r.width * dpr);
      el.height = Math.round(r.height * dpr);
      const c = ctx();
      c.scale(dpr, dpr);
      c.lineCap = "round";
      c.lineJoin = "round";
      c.lineWidth = 2.4;
      c.strokeStyle = "#0F2340";
      redraw();
    };
    resize();
    report();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pos = (e: React.PointerEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: React.PointerEvent) => {
    canvas.current!.setPointerCapture(e.pointerId);
    current.current = [pos(e)];
  };
  const move = (e: React.PointerEvent) => {
    const s = current.current;
    if (!s) return;
    const p = pos(e);
    const prev = s[s.length - 1]!;
    const c = ctx();
    c.beginPath();
    c.moveTo(prev.x, prev.y);
    c.lineTo(p.x, p.y);
    c.stroke();
    s.push(p);
  };
  const up = () => {
    const s = current.current;
    current.current = null;
    // A tap without movement draws nothing, so it is not a stroke.
    if (!s || s.length < 2) return;
    strokes.current.push(s);
    // Drawing something new discards the redo history, as in any editor.
    undone.current = [];
    report();
  };

  const undo = () => {
    const s = strokes.current.pop();
    if (!s) return;
    undone.current.push(s);
    redraw();
    report();
  };
  const redo = () => {
    const s = undone.current.pop();
    if (!s) return;
    strokes.current.push(s);
    redraw();
    report();
  };

  useImperativeHandle(ref, () => ({
    clear() {
      strokes.current = [];
      undone.current = [];
      redraw();
      report();
    },
    undo,
    redo,
    isEmpty: () => strokes.current.length === 0,
    toDataUrl() {
      if (strokes.current.length === 0) return null;
      const el = canvas.current!;
      const { data, width, height } = ctx().getImageData(0, 0, el.width, el.height);
      let minX = width,
        minY = height,
        maxX = 0,
        maxY = 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          if (data[(y * width + x) * 4 + 3]! > 0) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
      if (maxX <= minX) return null;
      const pad = 8,
        w = maxX - minX + pad * 2,
        h = maxY - minY + pad * 2;
      const out = document.createElement("canvas");
      out.width = w;
      out.height = h;
      out.getContext("2d")!.drawImage(el, minX - pad, minY - pad, w, h, 0, 0, w, h);
      return out.toDataURL("image/png");
    },
  }));

  return (
    <canvas
      ref={canvas}
      tabIndex={0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={up}
      onKeyDown={(e) => {
        // Ctrl/Cmd+Z undoes; Ctrl/Cmd+Shift+Z or Ctrl+Y redoes.
        if (!(e.ctrlKey || e.metaKey)) return;
        const k = e.key.toLowerCase();
        if (k === "z" && !e.shiftKey) {
          e.preventDefault();
          undo();
        } else if (k === "y" || (k === "z" && e.shiftKey)) {
          e.preventDefault();
          redo();
        }
      }}
      aria-label="Signature drawing area. Draw your signature with a mouse, finger or stylus. Ctrl+Z undoes a stroke, Ctrl+Y redoes it."
      className="h-40 w-full touch-none cursor-crosshair rounded-xl border-2 border-dashed border-input bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
});
