import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cssVars } from '../lib/cssVars';
import { cx } from '../lib/cx';
import { cachedImageDark, measureImageDark, useDarkStageMode } from '../lib/imageLuma';
import { renderIso } from '../lib/iso';
import type { Part, ShapeDef } from '../data/types';

/** `.thumb`: the 4:3 millimetre-grid ground with the part's isometric render (Orca2.thumbSVG, lib/iso.ts).
    `geometry` is a shape name or definition; without one (or with a CSS-variable colour) a neutral block is drawn.
    `lazy` paints the render once the thumb scrolls near the viewport; until then the grid ground is the placeholder. */
export function Thumb({ geometry, image, color = 'var(--filament-grey)', rotate, shape = 'wide', lazy, className, onDarkChange, children }: {
  geometry?: string | ShapeDef; /** a real preview image; wins over the drawn shape */ image?: string; color?: string; rotate?: number; shape?: 'sq' | 'wide' | 'std'; lazy?: boolean; className?: string; onDarkChange?: (dark: boolean) => void; children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(!lazy);
  const [broken, setBroken] = useState(false);
  const [isDark, setIsDark] = useState(() => cachedImageDark(image) ?? false);
  const [darkStageMode] = useDarkStageMode();
  const reportDark = useRef(onDarkChange);
  reportDark.current = onDarkChange;

  useEffect(() => {
    setBroken(false);
    const cached = cachedImageDark(image) ?? false;
    setIsDark(cached);
    reportDark.current?.(cached);
  }, [image]);
  const showImg = !!image && !broken;
  useEffect(() => {
    if (seen || !ref.current) return;
    if (typeof IntersectionObserver !== 'function') { setSeen(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  const iso = useMemo(() => (seen && !showImg && geometry && !color.startsWith('var(') ? renderIso(geometry, { color, rotate }) : null), [seen, showImg, geometry, color, rotate]);
  return (
    <div ref={ref} className={cx('thumb', shape === 'sq' && 'sq', className)} data-stage={showImg && isDark ? darkStageMode : undefined} style={cssVars({ '--swatch': iso ? undefined : color })}>
      {showImg ? (seen && (
        <img src={image} alt="" loading="lazy" crossOrigin="anonymous"
          onLoad={(e) => {
            const dark = measureImageDark(e.currentTarget, image);
            setIsDark(dark);
            reportDark.current?.(dark);
          }}
          onError={() => setBroken(true)} />
      )) : iso ? (
        <svg viewBox={`0 0 ${iso.w} ${iso.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <ellipse className="iso-shadow" cx={iso.shadow.cx} cy={iso.shadow.cy} rx={iso.shadow.rx} ry={iso.shadow.ry} />
          {iso.faces.map((f, i) => f.edge === 'none' ? <polygon key={i} points={f.points} fill={f.fill} />
            : f.edge === 'self' ? <polygon key={i} points={f.points} fill={f.fill} stroke={f.fill} strokeWidth={0.6} />
              : <polygon key={i} points={f.points} fill={f.fill} stroke={iso.edge} strokeWidth={0.7} strokeLinejoin="round" strokeOpacity={0.55} />)}
        </svg>
      ) : !geometry && (
        <svg className="iso" viewBox="0 0 240 180" aria-hidden="true">
          <path className="t" d="M120 48 176 78 120 108 64 78z" />
          <path className="l" d="M64 78 120 108v44L64 122z" />
          <path className="r" d="M176 78 120 108v44l56-30z" />
        </svg>
      )}
      {children}
    </div>
  );
}

/** A part's thumbnail: its shape in its filament colour. */
export function PartThumb({ part, shape = 'wide', lazy, className, children }: { part: Part; shape?: 'sq' | 'wide' | 'std'; lazy?: boolean; className?: string; children?: ReactNode }) {
  return <Thumb geometry={part.real ? undefined : part.shape} image={part.image} color={part.color} rotate={part.rotate} shape={shape} lazy={lazy} className={className}>{children}</Thumb>;
}
