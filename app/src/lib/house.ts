import type { DepartureType, Person, SolitudeType, Space } from '@/lib/types';

/**
 * Map geometry ("map" frame in fixed units, scaled on
 * screen) and family life rules. True to the real apartment:
 *
 *   OUTSIDE  (forest, L-shaped path along the balcony)
 *   BALCONY  (concrete); the living room spills onto it on the right
 *   OFFICE | BEDROOM |      LIVING ROOM
 *   BATH   |      HALLWAY / WC / LIVING ROOM (open space)
 *   OUTER HALLWAY (landing, black carpet)
 *
 * The apartment is standardized on a grid of COL×COL squares (16 px,
 * the width of a parquet plank): 22 columns wide in total,
 * i.e. office (6) + bedroom (5) + kitchen (5) + living room (6), and rows
 * anchored on the top of the house (y=449). All room
 * boundaries fall on the grid:
 *
 *   x=0    x=96    x=176    x=256      x=352
 *   | office | bedroom | kitchen | living |     office 5 rows (0-4)
 *   |bath|hall.|       | wc(4×2)|             bath+wc from row 5
 *   x=0  x=64 x=96    x=176   x=240
 *
 *   Balcony: 3 rows (y=401..449), living room bay: 2 (y=417..449).
 *   Bedroom: 7 rows (bottom y=561). Bathroom: 4 rows (y=545..609), which
 *   touches the landing wall. Bottom of the apartment = row 10 (y=609).
 */

/** Side of a grid square (width of a parquet plank). */
export const COL = 16;
/** The map is exactly 22 columns wide. */
export const GRID_COLS = 22;

export const MAP_W = GRID_COLS * COL; // 352
/** Bottom of the map: 3-cell landing under the apartment (rows 10-12). */
export const MAP_H = 657;

/** Horizontal boundaries of the top bands (on the grid). */
export const OUTSIDE_BOTTOM = 401; // top of the balcony (3 rows)
export const BALCONY_BOTTOM = 449;
/** Bottom of the apartment (wall with the landing), grid row 10. */
export const FLAT_BOTTOM = 609;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ------------------------------------------------------------ Game grid

/** Top of the house = grid row 0 (the balcony is in rows -3..-1). */
export const GRID_TOP = 449;

/** Center of the cell (col, row) in map coordinates. */
export function cellCenter(col: number, row: number): { x: number; y: number } {
  return { x: col * COL + COL / 2, y: GRID_TOP + row * COL + COL / 2 };
}

/**
 * A cell is furnished or hidden behind a 3D wall (so not usable).
 * Wall faces rise 1.5 cells above their base: the
 * fully covered row on the north side is no longer usable.
 */
function isFurnished(col: number, row: number): boolean {
  // Balcony behind the continuous facade (French windows included).
  if (row === -1 && col <= 15) return true;
  // Balcony row hidden by the bay's top wall.
  if (row === -3 && col >= 16) return true;
  if (row === 0 && col <= 2) return true; // office desk (3 wide)
  if (row === 5 && col <= 3) return true; // row hidden by the bathroom wall
  if (row === 6 && col <= 3) return true; // shower (4×1.5 at the top of the bathroom)
  if ((row === 8 || row === 9) && col <= 3) return true; // bathtub (rows 8-9)
  if (col >= 8 && col <= 10 && row === 6) return true; // wall under the bed (the bed is usable)
  if (col === 11 && row >= 0 && row <= 6) return true; // kitchen column + WC bowl
  if (col === 12 && row === 5) return true; // WC bowl overhang
  if (row === 4 && col >= 11 && col <= 13) return true; // row hidden by the WC wall
  if (row === 6 && col === 12) return true; // behind the extended wall under the bed
  if (col === 14 && row >= 4 && row <= 6) return true; // plant table
  if (col === 21 && (row === 2 || row === 3)) return true; // lamp cabinet
  if (col >= 17 && col <= 20 && (row === -1 || row === 0)) return true; // white table
  if (col >= 17 && col <= 18 && (row === 7 || row === 8)) return true; // coffee table
  return false;
}

/**
 * Cells usable by avatars: the balcony (rows -3..-1, living room bay
 * included) and the whole inside (rows 0-9) except furniture. Outside
 * and the landing have no grid: avatars fall back to the zone anchor there.
 */
const WALKABLE_CELLS: { col: number; row: number; x: number; y: number }[] = [];
for (let row = -3; row <= 9; row++) {
  for (let col = 0; col < GRID_COLS; col++) {
    if (isFurnished(col, row)) continue;
    WALKABLE_CELLS.push({ col, row, ...cellCenter(col, row) });
  }
}

// --------------------------------------------- Movable map objects

export interface Spot {
  x: number;
  y: number;
}

/** Ubuntu's 2×1 gray mat. */
export const UBUNTU_MAT_W = 2 * COL;
export const UBUNTU_MAT_H = COL;
/** Default mat position: half a tile above the couch. */
export const UBUNTU_MAT_SPOT: Spot = { x: 21 * COL, y: GRID_TOP + 5 * COL };

/** Ubuntu's blue bed (round, drawn in pixel art in MapObject). */
export const BASKET_W = 22;
export const BASKET_H = 18;
/** Default bed position: the living room, near the white table. */
export const BASKET_HOME: Spot = { x: 296, y: 489 };

// ------------------------------------------------------- Outdoor path

/** L-shaped path: horizontal branch along the balcony + building exit. */
export const TRAIL_Y = 309;
export const TRAIL_H = 30;
export const TRAIL_STUB_X = 288;
export const TRAIL_STUB_W = 30;

// ------------------------------------------------------- Snap points

/**
 * Cells covered by a special rule (usable furniture or rug):
 * excluded from the generic grid, replaced by dedicated points.
 */
function hasSpecialSpots(col: number, row: number): boolean {
  if (col <= 2 && row >= 0 && row <= 2) return true; // office dark gray rug
  if (col >= 8 && col <= 10 && row >= 1 && row <= 5) return true; // bed
  if (col >= 20 && row >= 4 && row <= 9) return true; // couch + Ubuntu's mat
  return false;
}

/** Generic indoor grid: every other cell in each direction
 * (a point "in the middle of 4" of the old tight grid). */
const INDOOR_GRID_SPOTS: Spot[] = [];
for (const c of WALKABLE_CELLS) {
  if (((c.col % 2) + 2) % 2 !== 0) continue;
  if (((c.row % 2) + 2) % 2 !== 0) continue;
  if (hasSpecialSpots(c.col, c.row)) continue;
  INDOOR_GRID_SPOTS.push({ x: c.x, y: c.y });
}

/** Floor points of rooms with an odd number of rows (otherwise no point). */
const BATH_WC_SPOTS: Spot[] = [
  { x: 2 * COL, y: cellCenter(0, 7).y }, // bathroom (row 7)
  { x: 13.5 * COL, y: GRID_TOP + 6 * COL }, // wc
];

/** Spots on usable furniture: reserved for avatars. */
const FURNITURE_SURFACE_SPOTS: Spot[] = [
  { x: 1.5 * COL, y: GRID_TOP + 1.5 * COL }, // center of the office rug
  { x: 140, y: 516 }, // bed, left side
  { x: 164, y: 516 }, // bed, right side
  { x: 330, y: 552 }, // couch, top seat
  { x: 330, y: 565 }, // couch, middle seat
  { x: 330, y: 578 }, // couch, bottom seat
];

/**
 * Outdoor points: ONLY on the path (not in the grass), each
 * centered on the path's width, plus the landing row.
 */
const TRAIL_CENTER_Y = TRAIL_Y + TRAIL_H / 2; // 324
const TRAIL_STUB_CENTER_X = TRAIL_STUB_X + TRAIL_STUB_W / 2; // 303
const OUTDOOR_SPOTS: Spot[] = [];
// Horizontal branch: points in the middle of the path, up to the exit.
for (let x = 16; x < TRAIL_STUB_X; x += 2 * COL) {
  OUTDOOR_SPOTS.push({ x, y: TRAIL_CENTER_Y });
}
// Vertical branch (building exit): the corner + one point below.
OUTDOOR_SPOTS.push({ x: TRAIL_STUB_CENTER_X, y: TRAIL_CENTER_Y });
OUTDOOR_SPOTS.push({ x: TRAIL_STUB_CENTER_X, y: TRAIL_CENTER_Y + 2 * COL });
// Landing (black carpet, at the bottom): a row of points in the middle.
for (let x = 8; x <= 328; x += 2 * COL) {
  OUTDOOR_SPOTS.push({ x, y: 633 });
}

/**
 * AVATAR snap points: the whole map; inside (spaced grid +
 * bathroom/wc + Ubuntu's mat + furniture spots) and outside (forest,
 * path, landing).
 */
export const MAGNET_SPOTS: Spot[] = [
  ...INDOOR_GRID_SPOTS,
  ...BATH_WC_SPOTS,
  ...FURNITURE_SURFACE_SPOTS,
  UBUNTU_MAT_SPOT,
  ...OUTDOOR_SPOTS,
];

/**
 * Points where the mat and the bed can go: inside only (never
 * outside or on the landing), and never on the office rug, the bed or
 * the couch.
 */
export const FURNITURE_SPOTS: Spot[] = [
  ...INDOOR_GRID_SPOTS,
  ...BATH_WC_SPOTS,
  UBUNTU_MAT_SPOT,
];

/**
 * Hit-test rectangles, ORDERED: the first one containing the point wins
 * (small rooms before big ones, the living room bay before the balcony).
 * The living room appears twice: its main part + its bay onto the
 * balcony. The union tiles the whole map.
 */
export const ZONE_RECTS: { space: Space; rect: Rect }[] = [
  { space: 'wc', rect: { x: 11 * COL, y: 529, w: 3 * COL, h: 2 * COL } },
  { space: 'sdb', rect: { x: 0, y: 545, w: 4 * COL, h: 4 * COL } },
  { space: 'chambre', rect: { x: 6 * COL, y: 449, w: 5 * COL, h: 7 * COL } },
  // The office goes down to the bathroom wall (hidden row 5 included).
  { space: 'bureau', rect: { x: 0, y: 449, w: 6 * COL, h: 6 * COL } },
  // Hallway: cols 4-5 along the bathroom + under the bedroom (rows 7-9).
  { space: 'couloir_int', rect: { x: 4 * COL, y: 529, w: 2 * COL, h: 5 * COL } },
  { space: 'couloir_int', rect: { x: 6 * COL, y: 561, w: 5 * COL, h: 3 * COL } },
  // Living room bay onto the balcony (before the balcony in the order).
  { space: 'salon', rect: { x: 16 * COL, y: 417, w: 6 * COL, h: 2 * COL } },
  { space: 'salon', rect: { x: 11 * COL, y: 449, w: 11 * COL, h: 10 * COL } },
  { space: 'balcon', rect: { x: 0, y: OUTSIDE_BOTTOM, w: MAP_W, h: BALCONY_BOTTOM - OUTSIDE_BOTTOM } },
  { space: 'dehors', rect: { x: 0, y: 0, w: MAP_W, h: OUTSIDE_BOTTOM } },
  { space: 'couloir_ext', rect: { x: 0, y: FLAT_BOTTOM, w: MAP_W, h: MAP_H - FLAT_BOTTOM } },
];

export const SPACE_LABELS: Record<Space, string> = {
  dehors: 'DEHORS',
  balcon: 'BALCON',
  bureau: 'BUREAU',
  chambre: 'CHAMBRE',
  salon: 'SALON',
  sdb: 'SDB',
  couloir_int: 'COULOIR',
  couloir_ext: 'PALIER',
  wc: 'WC',
};

/**
 * Anchor point (avatar center) per person and per zone: everyone has
 * their fixed spot so avatars never overlap.
 */
export const SLOTS: Record<Space, Record<Person, { x: number; y: number }>> = {
  // Outside: everyone on the path (the snap points are there).
  dehors: {
    greg: { x: 80, y: 324 },
    fiona: { x: 176, y: 324 },
    ubuntu: { x: 240, y: 324 },
  },
  balcon: {
    greg: { x: 60, y: 409 },
    fiona: { x: 148, y: 409 },
    ubuntu: { x: 218, y: 411 },
  },
  bureau: {
    greg: { x: 34, y: 484 },
    fiona: { x: 70, y: 480 },
    ubuntu: { x: 76, y: 514 },
  },
  sdb: {
    greg: { x: 40, y: 566 },
    fiona: { x: 24, y: 572 },
    ubuntu: { x: 56, y: 570 },
  },
  chambre: {
    greg: { x: 124, y: 500 },
    fiona: { x: 156, y: 478 },
    ubuntu: { x: 124, y: 552 },
  },
  salon: {
    greg: { x: 228, y: 504 },
    fiona: { x: 252, y: 470 },
    ubuntu: { x: 296, y: 540 },
  },
  wc: {
    greg: { x: 216, y: 542 },
    fiona: { x: 212, y: 533 },
    ubuntu: { x: 214, y: 553 },
  },
  couloir_int: {
    greg: { x: 92, y: 568 },
    fiona: { x: 134, y: 572 },
    ubuntu: { x: 166, y: 570 },
  },
  couloir_ext: {
    greg: { x: 80, y: 648 },
    fiona: { x: 180, y: 646 },
    ubuntu: { x: 276, y: 650 },
  },
};

/**
 * Is the point (x, y) on Ubuntu's small gray mat, wherever it is
 * placed on the map? Each arrival on it is tracked as an activity.
 */
export function isOnUbuntuMat(x: number, y: number, mat: Spot = UBUNTU_MAT_SPOT): boolean {
  return Math.abs(x - mat.x) <= UBUNTU_MAT_W / 2 && Math.abs(y - mat.y) <= UBUNTU_MAT_H / 2;
}

/** Zone containing the point (x, y), in map coordinates. */
export function spaceAt(x: number, y: number): Space {
  for (const { space, rect } of ZONE_RECTS) {
    if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) return space;
  }
  return 'salon';
}

export type Positions = Record<Person, Space>;

export const DEFAULT_POSITIONS: Positions = {
  greg: 'salon',
  fiona: 'salon',
  ubuntu: 'salon',
};

/**
 * Is Ubuntu alone? True if he is in the house (not on a walk)
 * with no human in the same space.
 */
export function isUbuntuAlone(positions: Positions): boolean {
  if (positions.ubuntu === 'dehors') return false;
  return positions.greg !== positions.ubuntu && positions.fiona !== positions.ubuntu;
}

/** A human has left the apartment (outside or on the landing). */
function isOut(space: Space): boolean {
  return space === 'dehors' || space === 'couloir_ext';
}

/**
 * Alone type: `away` (really alone) if both humans have left
 * the apartment (outside or landing), `in_home` (semi-alone) if they are in
 * other rooms.
 */
export function solitudeTypeOf(positions: Positions): SolitudeType {
  if (isOut(positions.greg) && isOut(positions.fiona)) return 'away';
  return 'in_home';
}

/**
 * Departure type, inferred from positions at the SOLO tap: who left
 * the apartment. If nobody went out (semi-alone session started from
 * inside), it counts as leaving together.
 */
export function departureTypeOf(positions: Positions): DepartureType {
  const gregOut = isOut(positions.greg);
  const fionaOut = isOut(positions.fiona);
  if (gregOut && !fionaOut) return 'solo_greg';
  if (fionaOut && !gregOut) return 'solo_fiona';
  return 'duo';
}

export interface Transition {
  /** Ubuntu just went out → walk starts. */
  walkStarted: boolean;
  /** Ubuntu just came back → walk ends. */
  walkEnded: boolean;
  /** Ubuntu just ended up alone. */
  aloneStarted: boolean;
  /** Someone just rejoined Ubuntu. */
  aloneEnded: boolean;
  solitudeType: SolitudeType;
}

/** Compares two map states and describes what just happened. */
export function computeTransition(prev: Positions, next: Positions): Transition {
  const wasAlone = isUbuntuAlone(prev);
  const alone = isUbuntuAlone(next);
  return {
    walkStarted: prev.ubuntu !== 'dehors' && next.ubuntu === 'dehors',
    walkEnded: prev.ubuntu === 'dehors' && next.ubuntu !== 'dehors',
    aloneStarted: !wasAlone && alone,
    aloneEnded: wasAlone && !alone,
    solitudeType: solitudeTypeOf(next),
  };
}
