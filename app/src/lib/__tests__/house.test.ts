import {
  computeTransition,
  departureTypeOf,
  FURNITURE_SPOTS,
  isOnUbuntuMat,
  isUbuntuAlone,
  MAGNET_SPOTS,
  solitudeTypeOf,
  spaceAt,
  TRAIL_H,
  TRAIL_STUB_W,
  TRAIL_STUB_X,
  TRAIL_Y,
  UBUNTU_MAT_SPOT,
  type Positions,
} from '../house';

const pos = (overrides: Partial<Positions>): Positions => ({
  greg: 'salon',
  fiona: 'salon',
  ubuntu: 'salon',
  ...overrides,
});

describe('solitudeTypeOf', () => {
  it('is `away` when both humans are outside', () => {
    expect(solitudeTypeOf(pos({ greg: 'dehors', fiona: 'dehors' }))).toBe('away');
  });

  it('is `away` when both humans are on the landing', () => {
    expect(solitudeTypeOf(pos({ greg: 'couloir_ext', fiona: 'couloir_ext' }))).toBe('away');
  });

  it('is `away` with one human outside and one on the landing', () => {
    expect(solitudeTypeOf(pos({ greg: 'dehors', fiona: 'couloir_ext' }))).toBe('away');
  });

  it('is `in_home` (semi-alone) when a human stays in another room', () => {
    expect(solitudeTypeOf(pos({ greg: 'dehors', fiona: 'bureau' }))).toBe('in_home');
    expect(solitudeTypeOf(pos({ greg: 'chambre', fiona: 'bureau' }))).toBe('in_home');
  });
});

describe('isUbuntuAlone', () => {
  it('is alone when no human shares his room', () => {
    expect(isUbuntuAlone(pos({ greg: 'bureau', fiona: 'dehors' }))).toBe(true);
  });

  it('is not alone when a human is in the same room', () => {
    expect(isUbuntuAlone(pos({ greg: 'salon', fiona: 'dehors' }))).toBe(false);
  });

  it('is never alone on a walk (outside)', () => {
    expect(isUbuntuAlone(pos({ ubuntu: 'dehors', greg: 'bureau', fiona: 'bureau' }))).toBe(false);
  });
});

describe('departureTypeOf', () => {
  it('is `duo` when both humans left', () => {
    expect(departureTypeOf(pos({ greg: 'dehors', fiona: 'couloir_ext' }))).toBe('duo');
  });

  it('is `solo_greg` when only Greg left', () => {
    expect(departureTypeOf(pos({ greg: 'dehors', fiona: 'bureau' }))).toBe('solo_greg');
  });

  it('is `solo_fiona` when only Fiona left', () => {
    expect(departureTypeOf(pos({ greg: 'salon', fiona: 'couloir_ext' }))).toBe('solo_fiona');
  });

  it('falls back to `duo` for a semi-alone departure from inside', () => {
    expect(departureTypeOf(pos({ greg: 'bureau', fiona: 'chambre' }))).toBe('duo');
  });
});

describe('snap points (MAGNET_SPOTS)', () => {
  it('every zone (outside and landing included) has at least one point', () => {
    const spaces = new Set(MAGNET_SPOTS.map((s) => spaceAt(s.x, s.y)));
    for (const space of [
      'bureau',
      'chambre',
      'salon',
      'sdb',
      'wc',
      'couloir_int',
      'balcon',
      'dehors',
      'couloir_ext',
    ]) {
      expect(spaces).toContain(space);
    }
  });

  it('outside, all points are on the path, centered on its width', () => {
    const outdoor = MAGNET_SPOTS.filter((s) => spaceAt(s.x, s.y) === 'dehors');
    expect(outdoor.length).toBeGreaterThan(5);
    for (const s of outdoor) {
      const onHorizontal = s.y === TRAIL_Y + TRAIL_H / 2;
      const onStub =
        s.x === TRAIL_STUB_X + TRAIL_STUB_W / 2 && s.y > TRAIL_Y && s.y < 401;
      expect(onHorizontal || onStub).toBe(true);
    }
  });

  it('the center of Ubuntu’s mat is a snap point', () => {
    expect(
      MAGNET_SPOTS.some((s) => s.x === UBUNTU_MAT_SPOT.x && s.y === UBUNTU_MAT_SPOT.y)
    ).toBe(true);
  });
});

describe('mat and bed points (FURNITURE_SPOTS)', () => {
  it('no point outside or on the landing', () => {
    for (const s of FURNITURE_SPOTS) {
      const space = spaceAt(s.x, s.y);
      expect(space).not.toBe('dehors');
      expect(space).not.toBe('couloir_ext');
    }
  });

  it('never on the office rug, the bed or the couch', () => {
    const forbidden = [
      { x: 24, y: 473 }, // office rug
      { x: 152, y: 505 }, // bed (pillow)
      { x: 152, y: 528 }, // bed (foot)
      { x: 330, y: 552 }, // couch top
      { x: 330, y: 565 }, // couch middle
      { x: 330, y: 578 }, // couch bottom
    ];
    for (const f of forbidden) {
      expect(FURNITURE_SPOTS.some((s) => s.x === f.x && s.y === f.y)).toBe(false);
    }
  });
});

describe('isOnUbuntuMat', () => {
  it('recognizes the mat at its default position', () => {
    expect(isOnUbuntuMat(UBUNTU_MAT_SPOT.x, UBUNTU_MAT_SPOT.y)).toBe(true);
    // The top couch seat, just below, is not the mat.
    expect(isOnUbuntuMat(330, 552)).toBe(false);
  });

  it('follows the mat when it is moved', () => {
    const moved = { x: 120, y: 500 };
    expect(isOnUbuntuMat(120, 500, moved)).toBe(true);
    expect(isOnUbuntuMat(UBUNTU_MAT_SPOT.x, UBUNTU_MAT_SPOT.y, moved)).toBe(false);
  });
});

describe('computeTransition', () => {
  it('detects the start of alone time with the right type', () => {
    const prev = pos({});
    const next = pos({ greg: 'couloir_ext', fiona: 'couloir_ext' });
    const t = computeTransition(prev, next);
    expect(t.aloneStarted).toBe(true);
    expect(t.solitudeType).toBe('away');
  });

  it('detects the switch to semi-alone when humans change rooms', () => {
    const prev = pos({});
    const next = pos({ greg: 'chambre', fiona: 'bureau' });
    const t = computeTransition(prev, next);
    expect(t.aloneStarted).toBe(true);
    expect(t.solitudeType).toBe('in_home');
  });

  it('detects the end of alone time when a human comes back', () => {
    const prev = pos({ greg: 'dehors', fiona: 'dehors' });
    const next = pos({ greg: 'salon', fiona: 'dehors' });
    const t = computeTransition(prev, next);
    expect(t.aloneEnded).toBe(true);
  });
});
