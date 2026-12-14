import { useEffect, useRef, useState } from "react";
import { downloadFile } from "../lib/download";

type F = { name: string; mime: string; url?: string; path: string; label: string };

export default function Lightbox({ files, start, onClose }: { files: F[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const [dir, setDir] = useState<"l" | "r" | "">("");
  const touchX = useRef<number | null>(null);
  const n = files.length;

  const go = (d: number) => {
    if (n < 2) return;
    setDir(d > 0 ? "r" : "l");
    setI((x) => (x + d + n) % n);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  });

  const f = files[i];

  return (
    <div
      className="lb"
      onClick={onClose}
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
        touchX.current = null;
      }}
    >
      <div className="lb-top" onClick={(e) => e.stopPropagation()}>
        <span className="lb-count">
          {i + 1} / {n}
        </span>
        <span className="lb-name">
          [{f.label}] {f.name}
        </span>
        <div className="spacer" />
        {f.url && (
          <a className="lb-btn" href={f.url} target="_blank" rel="noreferrer">
            Otvori u novom tabu
          </a>
        )}
        <button className="lb-btn" onClick={() => downloadFile(f.path, f.name)}>
          Preuzmi
        </button>
        <button className="lb-btn" onClick={onClose}>
          Zatvori ✕
        </button>
      </div>

      <div className="lb-stage" onClick={(e) => e.stopPropagation()}>
        {n > 1 && (
          <button className="lb-nav prev" onClick={() => go(-1)} aria-label="Prethodni">
            ‹
          </button>
        )}
        <div key={i} className={`lb-slide ${dir}`}>
          {!f.url ? (
            <div className="muted">Učitavam...</div>
          ) : f.mime.startsWith("image/") ? (
            <img src={f.url} alt={f.name} />
          ) : f.mime === "application/pdf" ? (
            <iframe src={f.url} title={f.name} />
          ) : (
            <div className="muted">Pregled nije moguć — preuzmi fajl.</div>
          )}
        </div>
        {n > 1 && (
          <button className="lb-nav next" onClick={() => go(1)} aria-label="Sljedeći">
            ›
          </button>
        )}
      </div>

      {n > 1 && (
        <div className="lb-strip" onClick={(e) => e.stopPropagation()}>
          {files.map((x, k) => (
            <button
              key={x.path}
              className={k === i ? "on" : ""}
              onClick={() => {
                setDir(k > i ? "r" : "l");
                setI(k);
              }}
            >
              {x.mime.startsWith("image/") && x.url ? <img src={x.url} alt="" /> : <span>PDF</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
