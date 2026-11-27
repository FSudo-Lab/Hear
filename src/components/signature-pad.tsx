import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

export type SignaturePadHandle = {
  clear: () => void;
  toDataUrl: () => string | null;
  isEmpty: () => boolean;
};

/** Draw-with-finger-or-mouse signature box. Exports a trimmed transparent PNG. */
export const SignaturePad = forwardRef<SignaturePadHandle, { onChange?: (empty: boolean) => void }>(
  function SignaturePad({ onChange }, ref) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const last = useRef<{ x: number; y: number } | null>(null);
    const [empty, setEmpty] = useState(true);

    useEffect(() => {
      const el = canvas.current!;
      const resize = () => {
        const r = el.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        el.width = Math.round(r.width * dpr);
        el.height = Math.round(r.height * dpr);
        const ctx = el.getContext("2d")!;
        ctx.scale(dpr, dpr);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = "#0F2340";
        setEmpty(true);
        onChange?.(true);
      };
      resize();
      window.addEventListener("resize", resize);
      return () => window.removeEventListener("resize", resize);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const pos = (e: React.PointerEvent) => {
      const r = canvas.current!.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: React.PointerEvent) => {
      canvas.current!.setPointerCapture(e.pointerId);
      drawing.current = true;
      last.current = pos(e);
    };
    const move = (e: React.PointerEvent) => {
      if (!drawing.current || !last.current) return;
      const ctx = canvas.current!.getContext("2d")!;
      const p = pos(e);
      ctx.beginPath();
      ctx.moveTo(last.current.x, last.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      last.current = p;
      if (empty) {
        setEmpty(false);
        onChange?.(false);
      }
    };
    const up = () => {
      drawing.current = false;
      last.current = null;
    };

    useImperativeHandle(
      ref,
      () => ({
        clear() {
          const el = canvas.current!;
          el.getContext("2d")!.clearRect(0, 0, el.width, el.height);
          setEmpty(true);
          onChange?.(true);
        },
        isEmpty: () => empty,
        toDataUrl() {
          if (empty) return null;
          const el = canvas.current!;
          const ctx = el.getContext("2d")!;
          const { data, width, height } = ctx.getImageData(0, 0, el.width, el.height);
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
      }),
      [empty, onChange],
    );

    return (
      <canvas
        ref={canvas}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
        aria-label="Signature drawing area. Draw your signature with a mouse, finger or stylus."
        className="h-40 w-full touch-none cursor-crosshair rounded-xl border-2 border-dashed border-input bg-white"
      />
    );
  },
);
