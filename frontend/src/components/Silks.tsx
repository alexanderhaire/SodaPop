/**
 * Racing silks, drawn from a stable's colours. Every stable has a set from
 * the moment it is created, so a horse without a photograph still has a face.
 */

import { useId, type ReactNode } from "react";
import type { Silks } from "@sodapop/shared";

const INK = "#1d1b18";

// Geometry, in a 120 × 132 box.
const TORSO = "M43 43 Q60 53 77 43 L87 49 L85 124 Q60 129 35 124 L33 49 Z";
const LEFT_SLEEVE = "M34 48 L11 68 Q5 73 6 81 L10 106 L25 103 L24 82 L35 72 Z";
const RIGHT_SLEEVE = "M86 48 L109 68 Q115 73 114 81 L110 106 L95 103 L96 82 L85 72 Z";
const CAP_DOME = "M42 30 C42 9 78 9 78 30 Z";
const CAP_PEAK = "M76 26 L96 30 Q100 34 95 34 L76 32 Z";

function star(cx: number, cy: number, outer: number): string {
  const inner = outer * 0.42;
  const points: string[] = [];
  for (let index = 0; index < 10; index += 1) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = (Math.PI / 5) * index - Math.PI / 2;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return points.join(" ");
}

/** Staggered grid points inside a box. */
function lattice(x0: number, x1: number, y0: number, y1: number, stepX: number, stepY: number): [number, number][] {
  const points: [number, number][] = [];
  let row = 0;
  for (let y = y0; y <= y1; y += stepY) {
    for (let x = x0 + (row % 2 === 0 ? 0 : stepX / 2); x <= x1; x += stepX) points.push([x, y]);
    row += 1;
  }
  return points;
}

function bodyPattern(silks: Silks): ReactNode {
  const fill = silks.bodyAccent;
  switch (silks.bodyPattern) {
    case "plain":
      return null;
    case "hoops":
      return [54, 72, 90, 108].map((y) => <rect key={y} x="28" y={y} width="64" height="9" fill={fill} />);
    case "stripes":
      return [39, 51, 63, 75].map((x) => <rect key={x} x={x} y="40" width="6" height="90" fill={fill} />);
    case "chevrons":
      return [0, 22, 44].map((offset) => (
        <path key={offset} d={`M30 ${56 + offset} L60 ${74 + offset} L90 ${56 + offset}`} fill="none" stroke={fill} strokeWidth="8" />
      ));
    case "sash":
      return <path d="M30 40 L46 40 L92 114 L92 130 L78 130 L30 54 Z" fill={fill} />;
    case "cross_sashes":
      return (
        <>
          <path d="M30 40 L46 40 L92 114 L92 130 L78 130 L30 54 Z" fill={fill} />
          <path d="M90 40 L74 40 L28 114 L28 130 L42 130 L90 54 Z" fill={fill} />
        </>
      );
    case "diamonds":
      return lattice(36, 86, 52, 124, 16, 13).map(([x, y]) => (
        <path key={`${x}-${y}`} d={`M${x} ${y - 7} L${x + 6} ${y} L${x} ${y + 7} L${x - 6} ${y} Z`} fill={fill} />
      ));
    case "spots":
      return lattice(38, 86, 54, 124, 14, 12).map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="3.6" fill={fill} />);
    case "stars":
      return lattice(40, 84, 60, 120, 20, 20).map(([x, y]) => <polygon key={`${x}-${y}`} points={star(x, y, 6.5)} fill={fill} />);
    case "halves":
      return <rect x="60" y="38" width="34" height="94" fill={fill} />;
    case "quarters":
      return (
        <>
          <rect x="60" y="38" width="34" height="46" fill={fill} />
          <rect x="26" y="84" width="34" height="48" fill={fill} />
        </>
      );
    case "yoke":
      return <path d="M28 38 H92 V60 Q60 76 28 60 Z" fill={fill} />;
    case "disc":
      return <circle cx="60" cy="86" r="15" fill={fill} />;
  }
}

function sleevePattern(silks: Silks): ReactNode {
  const fill = silks.sleeveAccent;
  switch (silks.sleevePattern) {
    case "plain":
      return null;
    case "hoops":
      return [60, 74, 88].map((y) => <rect key={y} x="0" y={y} width="120" height="7" fill={fill} />);
    case "armlet":
      return <rect x="0" y="78" width="120" height="10" fill={fill} />;
    case "chevrons":
      return [0, 16].map((offset) => (
        <g key={offset} fill="none" stroke={fill} strokeWidth="6">
          <path d={`M2 ${68 + offset} L17 ${80 + offset} L36 ${66 + offset}`} />
          <path d={`M118 ${68 + offset} L103 ${80 + offset} L84 ${66 + offset}`} />
        </g>
      ));
    case "spots":
      return (
        [
          [26, 62],
          [14, 76],
          [20, 92],
        ] as const
      ).flatMap(([x, y]) => [
        <circle key={`l-${x}-${y}`} cx={x} cy={y} r="3.4" fill={fill} />,
        <circle key={`r-${x}-${y}`} cx={120 - x} cy={y} r="3.4" fill={fill} />,
      ]);
  }
}

function capPattern(silks: Silks): ReactNode {
  const fill = silks.capAccent;
  switch (silks.capPattern) {
    case "plain":
      return null;
    case "hoops":
      return [17, 24].map((y) => <rect key={y} x="40" y={y} width="40" height="3.5" fill={fill} />);
    case "quarters":
      return <rect x="60" y="8" width="20" height="24" fill={fill} />;
    case "star":
      return <polygon points={star(60, 22, 6)} fill={fill} />;
  }
}

export function SilksIcon({ silks, className, title }: { silks: Silks; className?: string; title?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const outline = { fill: "none", stroke: INK, strokeWidth: 1.6, strokeLinejoin: "round" as const };
  return (
    <svg viewBox="0 0 120 132" className={className} role={title ? "img" : "presentation"} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs>
        <clipPath id={`${id}-torso`}>
          <path d={TORSO} />
        </clipPath>
        <clipPath id={`${id}-sleeves`}>
          <path d={LEFT_SLEEVE} />
          <path d={RIGHT_SLEEVE} />
        </clipPath>
        <clipPath id={`${id}-cap`}>
          <path d={CAP_DOME} />
        </clipPath>
      </defs>

      {/* sleeves sit behind the body */}
      <path d={LEFT_SLEEVE} fill={silks.sleeves} />
      <path d={RIGHT_SLEEVE} fill={silks.sleeves} />
      <g clipPath={`url(#${id}-sleeves)`}>{sleevePattern(silks)}</g>
      <path d={LEFT_SLEEVE} {...outline} />
      <path d={RIGHT_SLEEVE} {...outline} />

      <path d={TORSO} fill={silks.body} />
      <g clipPath={`url(#${id}-torso)`}>{bodyPattern(silks)}</g>
      <path d={TORSO} {...outline} />
      {/* the front seam and buttons */}
      <path d="M60 51 V125" stroke={INK} strokeWidth="0.9" strokeOpacity="0.45" />

      <path d={CAP_PEAK} fill={silks.cap} {...{ stroke: INK, strokeWidth: 1.6, strokeLinejoin: "round" as const }} />
      <path d={CAP_DOME} fill={silks.cap} />
      <g clipPath={`url(#${id}-cap)`}>{capPattern(silks)}</g>
      <path d={CAP_DOME} {...outline} />
      <circle cx="60" cy="13.2" r="2.4" fill={silks.capAccent} stroke={INK} strokeWidth="1.2" />
    </svg>
  );
}
