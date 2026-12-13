import { memo, type ReactElement } from 'react';
import Svg, { Defs, G, Image as SvgImage, Line, Pattern, Polygon, Rect } from 'react-native-svg';

import {
  COL,
  FLAT_BOTTOM,
  MAP_H,
  MAP_W,
  OUTSIDE_BOTTOM,
  TRAIL_H,
  TRAIL_STUB_W,
  TRAIL_STUB_X,
  TRAIL_Y,
} from '@/lib/house';

/**
 * The apartment floor plan in pixel-art SVG, standardized on a grid of
 * 16×16 squares (COL = width of a parquet plank). The map is
 * exactly 22 columns: office (6) + bedroom (5) + kitchen (5) + living room (6).
 * Rows are anchored on HOUSE_TOP (row 0 = top of the house):
 *
 *   Columns                           Rows
 *   cols 0-5   office                 balcony rows -3..-1 (3 cells)
 *   cols 6-10  bedroom                living room bay -2..-1 (2 cells)
 *   cols 11-15 kitchen (living area)  office 0-4 (5, wardrobe 4×1 row 4)
 *   cols 16-21 living room + bay      office hallway 4-5 (2 cells)
 *   cols 0-3   bathroom               bedroom 0-6 (7 cells)
 *   cols 4-5   office hallway         bathroom rows 6-9 (4), wc rows 5-6
 *   cols 11-14 WC (4×2)               bottom of the apartment = row 10
 */

// Grid: row 0 at the top of the house, columns from the left edge.
const HOUSE_TOP = 449;
const CX = (c: number) => c * COL;
const RY = (r: number) => HOUSE_TOP + r * COL;

// Vertical landmarks (all on the grid).
const WET_TOP = RY(5); // 529 — top of the WC
const BATH_TOP = RY(6); // 545 — top of the bathroom (1 row less)
const BATH_BOT = RY(10); // 609 — bottom of the bathroom = bottom of the apartment
const BEDROOM_BOT = RY(7); // 561 — bottom of the bedroom and the WC
const EXT_TOP = RY(-2); // 417 — living room bay: 2 cells onto the balcony

// Vertical column boundaries.
const BEDROOM_L = CX(6); // 96 — office | bedroom
const KITCHEN_L = CX(11); // 176 — bedroom | kitchen/living room
const LIVING_L = CX(16); // 256 — kitchen | living room, and left edge of the bay
const BATH_R = CX(4); // 64 — bathroom | office hallway
const WC_R = CX(14); // 224 — right edge of the WC (3 cells long)
const BED_L = CX(8); // 128 — free space (2 cols) | bed (3 cols)

interface Palette {
  grass: string;
  grassLight: string;
  treeDark: string;
  tree: string;
  treeLight: string;
  trunk: string;
  path: string;
  pathEdge: string;
  concrete: string;
  concreteLine: string;
  railing: string;
  wall: string;
  parquet: string;
  parquetLine: string;
  officeFloor: string;
  carpet: string;
  carpetLine: string;
  doormat: string;
  tile: string;
  tileAlt: string;
  merisier: string;
  merisierDark: string;
  merisierLight: string;
  outline: string;
  woodLight: string;
  fence: string;
  slate: string;
  stone: string;
  wallFace: string;
  wallFaceLight: string;
  beigeRug: string;
  beigeRugEdge: string;
  greyRug: string;
  greyRugEdge: string;
  sofaLight: string;
  tub: string;
  water: string;
  porcelain: string;
  wood: string;
  screen: string;
  mattress: string;
  pillow: string;
  blanket: string;
  sofa: string;
  sofaDark: string;
  window: string;
  flower1: string;
  flower2: string;
}

const DAY: Palette = {
  grass: '#78C050',
  grassLight: '#86CC5E',
  treeDark: '#2E6828',
  tree: '#3E8834',
  treeLight: '#54A448',
  trunk: '#7A4A28',
  path: '#D8B078',
  pathEdge: '#BC9258',
  concrete: '#C2C2C6',
  concreteLine: '#A9A9AE',
  railing: '#7E7E88',
  wall: '#3F3F46',
  parquet: '#D8C098',
  parquetLine: '#C2A878',
  officeFloor: '#B8AC9C',
  carpet: '#2E2E36',
  carpetLine: '#3A3A44',
  doormat: '#8A6030',
  tile: '#CFE8EC',
  tileAlt: '#BEDDE2',
  merisier: '#9C5A38',
  merisierDark: '#7E4628',
  merisierLight: '#B4744A',
  outline: '#2E2E38',
  woodLight: '#96603A',
  fence: '#93382F',
  slate: '#63636D',
  stone: '#F2F2EE',
  wallFace: '#E8E8E2',
  wallFaceLight: '#F8F8F4',
  beigeRug: '#B49A6A',
  beigeRugEdge: '#D0BC90',
  greyRug: '#A8A8B0',
  greyRugEdge: '#8E8E98',
  sofaLight: '#C6C6CC',
  tub: '#F4F4F0',
  water: '#7EC8E0',
  porcelain: '#FFFFFF',
  wood: '#7A4A28',
  screen: '#2870C0',
  mattress: '#F0ECE0',
  pillow: '#FFFFFF',
  blanket: '#4870B8',
  sofa: '#4870B8',
  sofaDark: '#38548C',
  window: '#A8D8E8',
  flower1: '#E8E060',
  flower2: '#E88088',
};

const NIGHT: Palette = {
  grass: '#38583A',
  grassLight: '#406442',
  treeDark: '#1C3820',
  tree: '#264C2A',
  treeLight: '#325C36',
  trunk: '#4A3020',
  path: '#8A7450',
  pathEdge: '#6E5A40',
  concrete: '#60606A',
  concreteLine: '#50505A',
  railing: '#3C3C46',
  wall: '#26262C',
  parquet: '#6E5C42',
  parquetLine: '#5E4C36',
  officeFloor: '#5E5850',
  carpet: '#212129',
  carpetLine: '#2B2B35',
  doormat: '#5E401E',
  tile: '#5E7880',
  tileAlt: '#526A72',
  merisier: '#5E3622',
  merisierDark: '#48291A',
  merisierLight: '#6E4630',
  outline: '#14141C',
  woodLight: '#553520',
  fence: '#57221C',
  slate: '#33333B',
  stone: '#AAAAA4',
  wallFace: '#8E8E8A',
  wallFaceLight: '#A2A29E',
  beigeRug: '#5A4E36',
  beigeRugEdge: '#6A5C40',
  greyRug: '#55555E',
  greyRugEdge: '#46464E',
  sofaLight: '#6E6E78',
  tub: '#B8BCB4',
  water: '#4E90A8',
  porcelain: '#D8D8D0',
  wood: '#4A3020',
  screen: '#88C8F0',
  mattress: '#B8B4A8',
  pillow: '#D8D8D0',
  blanket: '#32508A',
  sofa: '#324E80',
  sofaDark: '#263A60',
  // Night-blue windows (no yellow light on behind the panes).
  window: '#2A3C64',
  flower1: '#A8A050',
  flower2: '#986068',
};

function Tree({ x, y, p }: { x: number; y: number; p: Palette }) {
  return (
    <G>
      <Rect x={x + 10} y={y + 30} width={8} height={10} fill={p.trunk} />
      <Rect x={x} y={y + 18} width={28} height={14} fill={p.treeDark} />
      <Rect x={x + 2} y={y + 8} width={24} height={12} fill={p.tree} />
      <Rect x={x + 6} y={y} width={16} height={10} fill={p.treeLight} />
    </G>
  );
}

function Flower({ x, y, color }: { x: number; y: number; color: string }) {
  return <Rect x={x} y={y} width={5} height={5} fill={color} />;
}

/** Height of the wall faces: one and a half cells. */
const WALL_H = COL + COL / 2; // 24

/** Partition seen from above: white line (by default, the width of a groove). */
function WallV({
  x,
  y,
  h,
  p,
  w = 1.5,
}: {
  x: number;
  y: number;
  h: number;
  p: Palette;
  w?: number;
}) {
  return <Rect x={x} y={y} width={w} height={h} fill={p.wallFace} />;
}

/**
 * Glazed French window: ONE door 1.4 cells wide and 1.2 high,
 * resting on the floor (a bit of white wall remains above). Used for the
 * bedroom and the kitchen.
 */
function GlassDoor({ x, base, p }: { x: number; base: number; p: Palette }) {
  return (
    <G>
      <Rect x={x} y={base - 19} width={22} height={19} fill={p.outline} />
      <Rect x={x + 1} y={base - 18} width={20} height={17} fill={p.window} />
      <Rect x={x + 3} y={base - 15} width={7} height={4} fill={p.porcelain} />
      <Rect x={x + 17} y={base - 10} width={2} height={4} fill={p.railing} />
    </G>
  );
}

/**
 * Visible face of a horizontal wall (Pokémon-style 3D relief): the white
 * wall rises 1.5 cells ABOVE its baseline (`base` = where it
 * touches the floor of the room to the south) and hides what is behind. Dark
 * cap on top, lit edge, dark line at floor level.
 */
function WallFace({ x, base, w, p }: { x: number; base: number; w: number; p: Palette }) {
  return (
    <G>
      <Rect x={x} y={base - WALL_H} width={w} height={WALL_H} fill={p.wallFace} />
      <Rect x={x} y={base - WALL_H} width={w} height={3} fill={p.wallFaceLight} />
    </G>
  );
}

/**
 * Sprite drawn pixel by pixel: each character of the grid is a
 * one-map-unit pixel ('.' = transparent). Lets us faithfully recreate
 * detailed Game Boy Advance-style furniture.
 */
function PixelSprite({
  x,
  y,
  grid,
  colors,
  scale = 1,
}: {
  x: number;
  y: number;
  grid: string[];
  colors: Record<string, string>;
  scale?: number;
}) {
  const px: ReactElement[] = [];
  grid.forEach((row, j) => {
    // Merges adjacent pixels of the same color into a single run
    // (avoids anti-aliasing seams between small rects).
    let start = -1;
    for (let i = 0; i <= row.length; i++) {
      const c = i < row.length ? row[i] : '.';
      if (start >= 0 && (c === '.' || c !== row[start])) {
        px.push(
          <Rect
            key={`${start}-${j}`}
            x={x + start * scale}
            y={y + j * scale}
            width={(i - start) * scale}
            height={scale + 0.12}
            fill={colors[row[start]]}
          />
        );
        start = -1;
      }
      if (start < 0 && c !== '.') start = i;
    }
  });
  return <G>{px}</G>;
}

/**
 * The vintage office PC, replicated from the player's room sprite in
 * Gen 3: big cream monitor with a dark screen, unit with a floppy slot.
 * (It sits on the office desk, drawn separately.)
 */
/**
 * Detailed shower (32×12, scale 2 → 4×1.5 cells): tray with a white
 * rim, tiled back, chrome column and head, drain, water drops.
 */
/**
 * Crazy-paving shower floor: irregular polygonal stones
 * (points relative to the floor's top-left corner) on light grout.
 * `c` indexes the stone tone in the component.
 */
const SHOWER_STONES: { pts: number[][]; c: number }[] = [
  // Back row: small stones (far)
  { pts: [[0, 0], [6, 0], [5, 5], [0, 6]], c: 0 },
  { pts: [[8, 0], [14, 0], [13, 5], [7, 6]], c: 1 },
  { pts: [[16, 0], [21, 0], [22, 6], [15, 6]], c: 2 },
  { pts: [[23, 0], [29, 0], [28, 5], [24, 6]], c: 0 },
  { pts: [[31, 0], [37, 0], [36, 6], [30, 6]], c: 1 },
  { pts: [[39, 0], [44, 0], [45, 5], [38, 6]], c: 3 },
  { pts: [[46, 0], [52, 0], [51, 6], [47, 6]], c: 0 },
  { pts: [[54, 0], [59, 0], [60, 5], [53, 6]], c: 2 },
  { pts: [[61, 0], [64, 0], [64, 6], [62, 6]], c: 1 },
  // Middle row: medium stones
  { pts: [[0, 8], [8, 7], [9, 13], [0, 14]], c: 1 },
  { pts: [[11, 7], [20, 8], [19, 14], [10, 14]], c: 3 },
  { pts: [[22, 8], [31, 7], [32, 13], [21, 14]], c: 0 },
  { pts: [[33, 7], [42, 8], [43, 14], [34, 14]], c: 2 },
  { pts: [[45, 8], [53, 7], [54, 13], [44, 14]], c: 1 },
  { pts: [[56, 7], [64, 8], [64, 14], [55, 14]], c: 0 },
  // Front row: big stones (near)
  { pts: [[0, 16], [13, 15], [12, 24], [0, 24]], c: 2 },
  { pts: [[15, 15], [29, 16], [30, 24], [14, 24]], c: 0 },
  { pts: [[31, 16], [46, 15], [45, 24], [32, 24]], c: 1 },
  { pts: [[48, 15], [64, 16], [64, 24], [47, 24]], c: 3 },
];

/** Bunch of pink tulips: two glossy flowers, stems and leaves,
 * rimmed terracotta pot. */
const FLOWERS_PINK_GRID = [
  '.KKK....KKK.',
  'KPPPK..KPPPK',
  'KPWPK..KPWPK',
  'KPPPK..KPPPK',
  '.KKKG..GKKK.',
  '..KGKggKGK..',
  '..gKGKKGKg..',
  '...KGGGGK...',
  '..KKKKKKKK..',
  '..KRRRRRRK..',
  '..KrrrrrrK..',
  '...KrrrrK...',
  '....KKKK....',
];

/** White daisies with yellow hearts, leafy stems, ceramic pot. */
const FLOWERS_WHITE_GRID = [
  '..KKK...KKK.',
  '.KWWWK.KWWWK',
  '.KWYWK.KWYWK',
  '.KWWWK.KWWWK',
  '..KKK...KKK.',
  '...KG...GK..',
  '..ggKG.KGgg.',
  '...KGGGGGK..',
  '..KKKKKKKK..',
  '..KRRRRRRK..',
  '..KrrrrrrK..',
  '...KrrrrK...',
  '....KKKK....',
];

/** Detailed potted plant: two-green foliage, terracotta pot. */
const PLANT_GRID = [
  '...KK.KK...',
  '..KGGKGGK..',
  '.KGgGGGgGK.',
  '.KGGgGgGGK.',
  '..KGGGGGK..',
  '...KKKKK...',
  '..KRRRRRK..',
  '..KrrrrrK..',
  '...KrrrK...',
  '....KKK....',
];

const PC_GRID = [
  '....KKKKKKKKKK....',
  '..KKWWWWWWWWWWKK..',
  '..KWWWWWWWWWWWWK..',
  '..KWKKKKKKKKKKWK..',
  '..KWKBBBBBBBBKWK..',
  '..KWKBLLBBBBBKWK..',
  '..KWKBLBBBBBBKWK..',
  '..KWKBBBBBBBBKWK..',
  '..KWKKKKKKKKKKWK..',
  '..KWWWWWWWWWWWWK..',
  '..KSWWWWWWWWWWSK..',
  '...KKKKKKKKKKKK...',
  '..KWWWWWWWWWWWWK..',
  '..KWSDDDDDDDDSWK..',
  '..KWWWWWWWWWWWWK..',
  '..KKKKKKKKKKKKKK..',
];

/**
 * 16×16 tile checkerboard aligned on the global grid (columns in x,
 * rows anchored on HOUSE_TOP in y), clipped to the room's edges.
 */
function CheckerTiles({
  x0,
  x1,
  y0,
  y1,
  fill,
}: {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  fill: string;
}) {
  const cells: ReactElement[] = [];
  const firstRow = Math.floor((y0 - HOUSE_TOP) / COL);
  const lastRow = Math.ceil((y1 - HOUSE_TOP) / COL);
  for (let c = x0 / COL; c < x1 / COL; c++) {
    for (let r = firstRow; r < lastRow; r++) {
      if ((c + r) % 2 !== 0) continue;
      const top = Math.max(y0, HOUSE_TOP + r * COL);
      const bot = Math.min(y1, HOUSE_TOP + (r + 1) * COL);
      if (bot <= top) continue;
      cells.push(
        <Rect key={`${c}-${r}`} x={c * COL} y={top} width={COL} height={bot - top} fill={fill} />
      );
    }
  }
  return <G>{cells}</G>;
}

// L-shaped path: geometry shared with the snap points (house.ts).

export const HouseMap = memo(function HouseMap({ night }: { night: boolean }) {
  const p = night ? NIGHT : DAY;

  return (
    <Svg width="100%" height="100%" viewBox={`0 0 ${MAP_W} ${MAP_H}`}>
      {/* ---------------- Outside: big forest + L-shaped path ---------------- */}
      <Rect x={0} y={0} width={MAP_W} height={OUTSIDE_BOTTOM} fill={p.grass} />
      {Array.from({ length: 9 }).map((_, col) =>
        Array.from({ length: 11 }).map((_, row) =>
          (col + row) % 2 === 0 ? (
            <Rect
              key={`g${col}-${row}`}
              x={col * 40}
              y={row * 40}
              width={Math.min(40, MAP_W - col * 40)}
              height={Math.min(40, OUTSIDE_BOTTOM - row * 40)}
              fill={p.grassLight}
            />
          ) : null
        )
      )}
      {/* Horizontal branch of the path: edge to edge */}
      <Rect x={0} y={TRAIL_Y} width={TRAIL_STUB_X + TRAIL_STUB_W} height={TRAIL_H} fill={p.path} />
      <Rect x={0} y={TRAIL_Y} width={TRAIL_STUB_X + TRAIL_STUB_W} height={3} fill={p.pathEdge} />
      <Rect x={0} y={TRAIL_Y + TRAIL_H - 3} width={TRAIL_STUB_X} height={3} fill={p.pathEdge} />
      {/* Vertical branch: building exit, on the right. Its left edge
          goes up to the bottom edge of the horizontal branch to close
          the inner right angle (otherwise a pixel is missing in the corner). */}
      <Rect x={TRAIL_STUB_X} y={TRAIL_Y + 3} width={TRAIL_STUB_W} height={OUTSIDE_BOTTOM - TRAIL_Y - 3} fill={p.path} />
      <Rect x={TRAIL_STUB_X} y={TRAIL_Y + TRAIL_H - 3} width={3} height={OUTSIDE_BOTTOM - TRAIL_Y - TRAIL_H + 3} fill={p.pathEdge} />
      <Rect x={TRAIL_STUB_X + TRAIL_STUB_W - 3} y={TRAIL_Y + 3} width={3} height={OUTSIDE_BOTTOM - TRAIL_Y - 3} fill={p.pathEdge} />
      {/* One row of trees above the path, one below; only
          grass above */}
      <Tree x={4} y={265} p={p} />
      <Tree x={64} y={265} p={p} />
      <Tree x={124} y={265} p={p} />
      <Tree x={184} y={265} p={p} />
      <Tree x={244} y={265} p={p} />
      <Tree x={306} y={265} p={p} />
      <Tree x={4} y={341} p={p} />
      <Tree x={64} y={341} p={p} />
      <Tree x={124} y={341} p={p} />
      <Tree x={184} y={341} p={p} />
      <Tree x={244} y={341} p={p} />
      <Tree x={320} y={341} p={p} />
      {/* Flowers */}
      <Flower x={60} y={80} color={p.flower1} />
      <Flower x={170} y={140} color={p.flower2} />
      <Flower x={280} y={70} color={p.flower1} />
      <Flower x={110} y={200} color={p.flower2} />
      <Flower x={230} y={190} color={p.flower1} />
      <Flower x={320} y={150} color={p.flower2} />
      <Flower x={30} y={160} color={p.flower2} />

      {/* ---------------- Balcony (concrete, 3 rows of cells) ---------------- */}
      <Rect x={0} y={OUTSIDE_BOTTOM} width={MAP_W} height={HOUSE_TOP - OUTSIDE_BOTTOM} fill={p.concrete} />
      {/* Slabs aligned on the grid (2 columns wide) */}
      {[-2, -1].map((r) => (
        <Line
          key={`cj${r}`}
          x1={0}
          y1={RY(r)}
          x2={MAP_W}
          y2={RY(r)}
          stroke={p.concreteLine}
          strokeWidth={2}
        />
      ))}
      {Array.from({ length: 21 }).map((_, i) => (
        <Line
          key={`cv${i}`}
          x1={(i + 1) * COL}
          y1={OUTSIDE_BOTTOM}
          x2={(i + 1) * COL}
          y2={HOUSE_TOP}
          stroke={p.concreteLine}
          strokeWidth={2}
        />
      ))}
      {/* Dark red railing one cell high: handrail + tight
          bars */}
      <Rect x={0} y={OUTSIDE_BOTTOM - COL} width={MAP_W} height={1.5} fill={p.fence} />
      {Array.from({ length: 88 }).map((_, i) => (
        <Rect
          key={`fb${i}`}
          x={i * 4}
          y={OUTSIDE_BOTTOM - COL + 1.5}
          width={1}
          height={COL - 3}
          fill={p.fence}
        />
      ))}
      <Rect x={MAP_W - 1} y={OUTSIDE_BOTTOM - COL + 1.5} width={1} height={COL - 3} fill={p.fence} />
      <Rect x={0} y={OUTSIDE_BOTTOM - 1.5} width={MAP_W} height={1.5} fill={p.fence} />

      {/* ---------------- Floors ---------------- */}
      {/* Shared parquet: the whole apartment (office included) + bay */}
      <Rect x={0} y={HOUSE_TOP} width={MAP_W} height={FLAT_BOTTOM - HOUSE_TOP} fill={p.parquet} />
      <Rect x={LIVING_L} y={EXT_TOP} width={MAP_W - LIVING_L} height={HOUSE_TOP - EXT_TOP} fill={p.parquet} />
      {/* Bathroom + WC: 16×16 checkerboard tiles aligned on the grid */}
      <Rect x={0} y={BATH_TOP} width={BATH_R} height={BATH_BOT - BATH_TOP} fill={p.tile} />
      <CheckerTiles x0={0} x1={BATH_R} y0={BATH_TOP} y1={BATH_BOT} fill={p.tileAlt} />
      <Rect x={KITCHEN_L} y={WET_TOP} width={WC_R - KITCHEN_L} height={BEDROOM_BOT - WET_TOP} fill={p.tile} />
      <CheckerTiles x0={KITCHEN_L} x1={WC_R} y0={WET_TOP} y1={BEDROOM_BOT} fill={p.tileAlt} />
      {/* Landing (black carpet) */}
      <Rect x={0} y={FLAT_BOTTOM} width={MAP_W} height={MAP_H - FLAT_BOTTOM} fill={p.carpet} />

      {/* ---------------- Parquet planks (one per column) ----------------
          Drawn before the rugs (which cover them) and interrupted on
          the bathroom and WC tiles. */}
      {Array.from({ length: 21 }).map((_, i) => {
        const x = (i + 1) * COL;
        const top = x >= LIVING_L ? EXT_TOP : HOUSE_TOP;
        const segments: [number, number][] =
          x <= BATH_R
            ? [[top, WET_TOP]]
            : x >= KITCHEN_L && x < WC_R
              ? [
                  [top, WET_TOP],
                  [BEDROOM_BOT, FLAT_BOTTOM],
                ]
              : [[top, FLAT_BOTTOM]];
        return segments.map(([y1, y2], j) => (
          <Line
            key={`gc${i}-${j}`}
            x1={x}
            y1={y1}
            x2={x}
            y2={y2}
            stroke={p.parquetLine}
            strokeWidth={1.5}
          />
        ));
      })}

      {/* ---------------- Rugs ---------------- */}
      {/* Living room: 5×6 beige rug, border + ultra-fine woven checkerboard (2 px) */}
      <Defs>
        <Pattern
          id="rugCheck"
          x={CX(17) + 3}
          y={RY(4) + 3}
          width={4}
          height={4}
          patternUnits="userSpaceOnUse">
          <Rect x={0} y={0} width={4} height={4} fill={p.beigeRug} />
          <Rect x={0} y={0} width={2} height={2} fill={p.beigeRugEdge} />
          <Rect x={2} y={2} width={2} height={2} fill={p.beigeRugEdge} />
        </Pattern>
      </Defs>
      <Rect x={CX(17)} y={RY(4)} width={5 * COL} height={6 * COL} fill={p.beigeRug} />
      <Rect
        x={CX(17) + 1.5}
        y={RY(4) + 1.5}
        width={5 * COL - 3}
        height={6 * COL - 3}
        fill="url(#rugCheck)"
      />
      {/* Ubuntu's small gray mat is a separate component (UbuntuMat):
          it moves on the map during Overall sessions */}

      {/* Office: plain 3×3 dark gray rug, no border or pattern */}
      <Rect x={0} y={RY(0)} width={3 * COL} height={3 * COL} fill={p.greyRugEdge} />

      {/* ------------- Wall faces (2 cells, above the base) ------- */}
      {/* Balcony-side facade: continuous white wall, with one French window
          for the bedroom and one for the kitchen (same component) */}
      <WallFace x={0} base={HOUSE_TOP} w={LIVING_L} p={p} />
      <GlassDoor x={101} base={HOUSE_TOP} p={p} />
      <GlassDoor x={213} base={HOUSE_TOP} p={p} />
      {/* Office: two big adjoining windows (a single pair of
          borders, central joint), centered on the top half */}
      <Rect x={CX(1)} y={HOUSE_TOP - 21} width={4 * COL} height={12} fill={p.outline} />
      <Rect x={CX(1) + 1} y={HOUSE_TOP - 20} width={4 * COL - 2} height={10} fill={p.window} />
      <Rect x={CX(1) + 31} y={HOUSE_TOP - 20} width={2} height={10} fill={p.outline} />
      <Rect x={CX(1) + 4} y={HOUSE_TOP - 18} width={9} height={3} fill={p.porcelain} />
      <Rect x={CX(1) + 36} y={HOUSE_TOP - 18} width={9} height={3} fill={p.porcelain} />
      {/* White back wall of the bay: three adjoining French windows,
          left-aligned */}
      <WallFace x={LIVING_L} base={EXT_TOP} w={MAP_W - LIVING_L} p={p} />
      {/* Wall return on the left side of the bay: white line of 3,
          centered on the boundary, from the top of the wall to the facade */}
      <WallV
        x={LIVING_L - 1.5}
        y={EXT_TOP - WALL_H}
        h={HOUSE_TOP - EXT_TOP + WALL_H}
        w={3}
        p={p}
      />
      <GlassDoor x={271} base={EXT_TOP} p={p} />
      <GlassDoor x={293} base={EXT_TOP} p={p} />
      <GlassDoor x={315} base={EXT_TOP} p={p} />

      {/* ---------------- Furniture (3D pixel art, dark outlines) --------- */}
      {/* Office: white desk 3 cells wide, metal legs
          (the PC is drawn after the walls, it overlaps them) */}
      <Rect x={0} y={RY(0)} width={3 * COL} height={14} rx={2} fill={p.outline} />
      <Rect x={1} y={RY(0) + 1} width={3 * COL - 2} height={8} fill={p.porcelain} />
      <Rect x={1} y={RY(0) + 9} width={3 * COL - 2} height={4} fill={p.sofaLight} />
      {[3, 39].map((lx) => (
        <G key={`dl${lx}`}>
          <Rect x={lx} y={RY(0) + 13} width={5} height={7} rx={1} fill={p.outline} />
          <Rect x={lx + 1} y={RY(0) + 13} width={3} height={6} fill={p.greyRugEdge} />
        </G>
      ))}

      {/* (No more wardrobe in the office: bare parquet in front of the bathroom wall) */}

      {/* Shower: just the 4×1.5 crazy-paving floor (stones + grout),
          outlined by a very thin silver frame */}
      <Rect x={0} y={BATH_TOP} width={4 * COL} height={24} fill={p.sofaLight} />
      {SHOWER_STONES.map(({ pts, c }, i) => (
        <Polygon
          key={`st${i}`}
          points={pts.map(([sx, sy]) => `${sx},${BATH_TOP + sy}`).join(' ')}
          fill={p.stone}
        />
      ))}

      {/* Bathtub: the provided pixel-art sprite, shown as is */}
      <SvgImage
        x={1}
        y={FLAT_BOTTOM - 31}
        width={62}
        height={30}
        preserveAspectRatio="xMidYMid meet"
        href={require('../../assets/images/bathtub.png')}
      />

      {/* 3×4 bed (rows 2-5): the provided pixel-art sprite, as is;
          the bottom wall hides 0.5 cell of it */}
      <SvgImage
        x={BED_L}
        y={RY(6) - 61}
        width={48}
        height={61}
        preserveAspectRatio="xMidYMid meet"
        href={require('../../assets/images/bed.png')}
      />

      {/* WC: drawn after the walls (see "Tall furniture") */}

      {/* 1×2 wooden cabinet above the couch, just off the rug, with a
          big round white lamp (same wood as the coffee table) */}
      <Rect x={CX(21)} y={RY(2)} width={COL} height={2 * COL} rx={3} fill={p.outline} />
      <Rect x={CX(21) + 1} y={RY(2) + 1} width={COL - 2} height={2 * COL - 6} rx={2} fill={p.woodLight} />
      <Rect x={CX(21) + 1} y={RY(2) + 27} width={COL - 2} height={4} rx={1} fill={p.wood} />
      <Rect x={CX(21) + 3} y={RY(2) + 3} width={COL - 6} height={2} fill={p.merisierLight} />

      {/* Enlarged couch (3 seats, rows 5.5-9): thin table-like edges,
          back against the wall, armrests, two seams (three seats),
          shaded front and legs */}
      <Rect x={CX(20) + 2} y={RY(6) + 52} width={5} height={6} rx={1} fill={p.outline} />
      <Rect x={CX(20) + 25} y={RY(6) + 52} width={5} height={6} rx={1} fill={p.outline} />
      <Rect x={CX(20) - 2} y={RY(6) - 8} width={2 * COL + 2} height={62} rx={4} fill={p.outline} />
      <Rect x={CX(20) - 1} y={RY(6) - 7} width={2 * COL} height={60} rx={3} fill={p.sofaLight} />
      <Rect x={CX(20) + 22} y={RY(6) - 6} width={10} height={54} rx={3} fill={p.greyRug} />
      <Rect x={CX(20) + 26} y={RY(6) - 4} width={2} height={50} fill={p.sofaLight} />
      <Rect x={CX(20) - 1} y={RY(6) - 7} width={24} height={8} rx={3} fill={p.greyRug} />
      <Rect x={CX(20) - 1} y={RY(6) + 40} width={24} height={8} rx={3} fill={p.greyRug} />
      <Rect x={CX(20) + 1} y={RY(6) + 14} width={21} height={2} fill={p.greyRugEdge} />
      <Rect x={CX(20) + 1} y={RY(6) + 27} width={21} height={2} fill={p.greyRugEdge} />
      <Rect x={CX(20) - 1} y={RY(6) + 48} width={2 * COL} height={5} rx={1} fill={p.greyRugEdge} />

      {/* 2×2 coffee table: wooden top on legs (3D) */}
      <Rect x={CX(17) + 2} y={RY(7) + 24} width={5} height={7} rx={1} fill={p.outline} />
      <Rect x={CX(17) + 25} y={RY(7) + 24} width={5} height={7} rx={1} fill={p.outline} />
      <Rect x={CX(17) + 3} y={RY(7) + 25} width={3} height={5} fill={p.wood} />
      <Rect x={CX(17) + 26} y={RY(7) + 25} width={3} height={5} fill={p.wood} />
      <Rect x={CX(17)} y={RY(7)} width={2 * COL} height={26} rx={3} fill={p.outline} />
      <Rect x={CX(17) + 1} y={RY(7) + 1} width={30} height={19} rx={2} fill={p.woodLight} />
      <Rect x={CX(17) + 1} y={RY(7) + 20} width={30} height={5} rx={1} fill={p.wood} />
      <Rect x={CX(17) + 3} y={RY(7) + 3} width={26} height={2} fill={p.merisierLight} />

      {/* Kitchen: plain white countertop with a gray border, with the
          induction hob, a light gray square with 4 rings */}
      <Rect x={KITCHEN_L} y={RY(0)} width={COL} height={4 * COL} rx={2} fill={p.greyRugEdge} />
      <Rect x={KITCHEN_L + 1} y={RY(0) + 1} width={COL - 2} height={4 * COL - 2} rx={2} fill={p.porcelain} />
      <Rect x={KITCHEN_L + 3.5} y={RY(1) + 6} width={9} height={9} rx={1} fill={p.sofaLight} />
      {[
        [1.5, 1.5],
        [5, 1.5],
        [1.5, 5],
        [5, 5],
      ].map(([dx, dy]) => (
        <Rect
          key={`feu${dx}-${dy}`}
          x={KITCHEN_L + 3.5 + dx}
          y={RY(1) + 6 + dy}
          width={2.5}
          height={2.5}
          rx={1.25}
          fill="none"
          stroke={p.greyRugEdge}
          strokeWidth={0.8}
        />
      ))}

      {/* Big 4×2 white table: rounded top, legs, potted plant */}
      <Rect x={CX(17) + 2} y={RY(-1) + 24} width={5} height={7} rx={1} fill={p.outline} />
      <Rect x={CX(17) + 57} y={RY(-1) + 24} width={5} height={7} rx={1} fill={p.outline} />
      <Rect x={CX(17) + 3} y={RY(-1) + 24} width={3} height={6} fill={p.greyRugEdge} />
      <Rect x={CX(17) + 58} y={RY(-1) + 24} width={3} height={6} fill={p.greyRugEdge} />
      <Rect x={CX(17)} y={RY(-1)} width={4 * COL} height={26} rx={4} fill={p.outline} />
      <Rect x={CX(17) + 1} y={RY(-1) + 1} width={62} height={20} rx={3} fill={p.tub} />
      <Rect x={CX(17) + 1} y={RY(-1) + 21} width={62} height={4} rx={2} fill={p.sofaLight} />
      <PixelSprite
        x={CX(17) + 27}
        y={RY(-1) + 4}
        grid={PLANT_GRID}
        colors={{
          K: p.outline,
          G: p.treeLight,
          g: p.tree,
          R: p.merisierLight,
          r: p.merisier,
        }}
      />

      {/* Faces drawn AFTER the furniture they hide by 0.5 cell:
          white walls of the bathroom and WC (over the wardrobe, the kitchen unit
          and the bottom of the column), bottom wall of the bedroom (over the bed) */}
      {/* Shower wall: solid slate, thick white edge on top */}
      <Rect x={0} y={BATH_TOP - WALL_H} width={BATH_R} height={WALL_H} fill={p.slate} />
      <Rect x={0} y={BATH_TOP - WALL_H} width={BATH_R} height={3} fill={p.wallFace} />
      <WallFace x={KITCHEN_L} base={WET_TOP} w={WC_R - KITCHEN_L} p={p} />
      {/* Right edge of the WC: line of 3 along the room and the white wall */}
      <WallV x={WC_R - 1.5} y={WET_TOP - WALL_H} h={WALL_H + BEDROOM_BOT - WET_TOP} w={3} p={p} />
      {/* 1×3 white table against the WC wall, three different plants */}
      <Rect x={WC_R} y={RY(4)} width={COL} height={3 * COL - 2} rx={3} fill={p.outline} />
      <Rect x={WC_R + 1} y={RY(4) + 1} width={COL - 2} height={3 * COL - 8} rx={2} fill={p.tub} />
      <Rect x={WC_R + 1} y={RY(4) + 41} width={COL - 2} height={4} rx={1} fill={p.sofaLight} />
      <Rect x={WC_R + 3} y={RY(7) - 3} width={2} height={5} rx={1} fill={p.greyRugEdge} />
      <Rect x={WC_R + 11} y={RY(7) - 3} width={2} height={5} rx={1} fill={p.greyRugEdge} />
      {/* 1. bushy potted plant */}
      <PixelSprite
        x={WC_R + 2}
        y={RY(4) + 3}
        grid={PLANT_GRID}
        colors={{
          K: p.outline,
          G: p.treeLight,
          g: p.tree,
          R: p.merisierLight,
          r: p.merisier,
        }}
      />
      {/* 2. bunch of pink tulips (overlaps the pot of the plant above) */}
      <PixelSprite
        x={WC_R + 2}
        y={RY(5) - 6}
        grid={FLOWERS_PINK_GRID}
        colors={{
          K: p.outline,
          P: p.flower2,
          W: p.porcelain,
          G: p.tree,
          g: p.treeLight,
          R: p.merisierLight,
          r: p.merisier,
        }}
      />
      {/* 3. white daisies with yellow hearts */}
      <PixelSprite
        x={WC_R + 2}
        y={RY(6) - 8}
        grid={FLOWERS_WHITE_GRID}
        colors={{
          K: p.outline,
          W: p.porcelain,
          Y: p.flower1,
          G: p.tree,
          g: p.treeLight,
          R: p.sofaLight,
          r: p.greyRug,
        }}
      />
      {/* WC: against the top wall, raised by one cell; the extended wall
          drawn afterwards hides their bottom part */}
      <SvgImage
        x={KITCHEN_L + 2}
        y={WET_TOP - 15}
        width={23}
        height={28}
        preserveAspectRatio="xMidYMid meet"
        href={require('../../assets/images/toilets.png')}
      />
      {/* White wall under the bed, extended to 5 cells (up to under the WC) */}
      <WallFace x={BED_L} base={BEDROOM_BOT} w={5 * COL} p={p} />

      {/* ---------------- Walls ---------------- */}
      {/* Facade and top walls: drawn as 3D faces above (WallFace) */}

      {/* Office / bedroom partition (no door): line of 3, centered on
          the parquet groove */}
      <WallV x={BEDROOM_L - 1.5} y={HOUSE_TOP} h={BEDROOM_BOT - HOUSE_TOP} w={3} p={p} />

      {/* Bedroom / kitchen+WC partition: line of 3, centered on the groove */}
      <WallV x={KITCHEN_L - 1.5} y={HOUSE_TOP} h={BEDROOM_BOT - HOUSE_TOP - 24} w={3} p={p} />

      {/* Office → hallway: the door fills the whole opening (no wall) */}

      {/* Bathroom, right edge: line of 3 centered on the groove;
          from the bottom: 1 cell of wall, 2 cells of door, then wall up to the
          top of the shower's white wall */}
      <WallV x={BATH_R - 1.5} y={BATH_TOP - WALL_H} h={WALL_H + COL} w={3} p={p} />
      <WallV x={BATH_R - 1.5} y={RY(9)} h={BATH_BOT - RY(9)} w={3} p={p} />

      {/* WC and outer walls: no line, the floors are enough */}

      {/* ---------------- Tall furniture (over the walls) ---------------- */}
      {/* Gen 3 vintage PC (×1.5), centered on the office desk */}
      <PixelSprite
        x={10}
        y={RY(0) - 18}
        scale={1.5}
        grid={PC_GRID}
        colors={{
          K: p.outline,
          W: p.porcelain,
          S: p.sofaLight,
          B: p.sofaDark,
          L: p.window,
          D: p.greyRugEdge,
          T: p.tub,
          V: p.treeLight,
          M: p.railing,
        }}
      />
    </Svg>
  );
});
