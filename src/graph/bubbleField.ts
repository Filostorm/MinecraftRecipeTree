/** An item on the bubble map. */
export interface Bubble {
  id: string;
  /** How much of the map it takes, measured against the others. */
  size: number;
  /** The bubble it belongs beside, and comes out of when it is new. */
  from?: string;
}

/** Two bubbles with a line between them. */
export interface Tie {
  into: string;
  from: string;
}

/** A bubble where it is right now, measured from the middle of the map. */
export interface PlacedBubble {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** On its way to another place, over the others. */
  readonly isTravelling: boolean;
}

export interface BubbleRoom {
  width: number;
  height: number;
}

interface Body {
  id: string;
  x: number;
  y: number;
  /** Where it was a moment ago, which is how fast it is going. */
  lastX: number;
  lastY: number;
  radius: number;
  targetRadius: number;
  /** How far from the middle it belongs: the larger ones come first. */
  home: number;
  /** How much of what all of them take lies further in, from none to all of it. */
  rank: number;
  isTravelling: boolean;
  /** How fast it may travel by now. */
  pace: number;
  /** How far the others and it make room for each other, from not at all to entirely. */
  grip: number;
  left: number;
}

/** How much of the room the bubbles and the gaps between them cover once they lie close. */
const PACKED = 0.8;
/** With only a few of them, bubbles would otherwise be blown up over the whole screen. */
const LARGEST_RADIUS = 104;
const LARGEST_SHARE = 0.17;
/** Bubbles stand far apart when there is much room for each, and close in a crowd. */
const gapBetween = (count: number, {width, height}: BubbleRoom) =>
  Math.min(30, Math.max(1.5, 0.127 * Math.sqrt((width * height) / count)));

const GROWTH = 0.14;
/** Home is a little further in than there is room for, which keeps the bubbles together. */
const SNUG = 0.92;
const FRICTION = 0.22;
/** A crowd lets nobody through, so whoever has further to go than this does so above the others. */
const FAR = 44;
/** The others give way to one that goes past this much of them, and stay in their order. */
const OVERTAKEN = 0.1;
const LANDED = 6;
/** Or a speck caught between two large bubbles would shoot off the map. */
const TOP_SPEED = 3;
const COLD = 0.012;
/** How much of a stir a change makes, against that of everything finding its place. */
const STIR = 0.45;
/** An overlap nobody can see is not worth another round. */
const CLOSE_ENOUGH = 0.25;
const ROUNDS = 3;

interface Tempo {
  /** How strongly the bubbles are drawn to their homes, and what is left of that each time. */
  pull: number;
  cooling: number;
  /** Which part of the way those that travel take at once, up to which length, and how soon. */
  stride: number;
  longestStride: number;
  pickingUp: number;
  /** How quickly the others make room for one that has landed. */
  grip: number;
}

const FOR_THE_EYE: Tempo = {
  pull: 0.004,
  cooling: 0.972,
  stride: 0.075,
  longestStride: 9,
  pickingUp: 0.6,
  grip: 0.09,
};
/** Ends up in nearly the same places after a quarter of the work. */
const UNSEEN: Tempo = {
  pull: 0.012,
  cooling: 0.9,
  stride: 1,
  longestStride: Infinity,
  pickingUp: Infinity,
  grip: 1,
};

/** Spreads out directions evenly, however many there are. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** How many directions a bubble looks for its first place in, and how far they are apart. */
const DIRECTIONS = 96;
const DIRECTION = (2 * Math.PI) / DIRECTIONS;
/** What staying beside the bubble it belongs to is worth, against being close to the middle. */
const NEARNESS = 0.6;

/** Bubbles that differ no more than this may trade places without upsetting the order. */
const ALIKE = 0.55;
const TRADES = 12;

interface Location {
  /** How far from the middle it is. */
  distance: number;
  /** The way further out, longer the faster the distance grows along it. */
  outX: number;
  outY: number;
}

/**
 * The outline the bubbles gather in: that of the screen, with its corners rounded off. It is the
 * curve |x/a|³ + |y/b|³ = d³, where `d` is the distance from the middle as the bubbles see it. The
 * area within a distance is that of a circle with such a radius.
 */
class Outline {
  private readonly a: number;
  private readonly b: number;
  private readonly location: Location = {distance: 0, outX: 0, outY: 0};

  constructor({width, height}: BubbleRoom) {
    const aspect = Math.min(2.4, Math.max(1 / 2.4, width / height));
    const area = 3.533 / Math.PI;
    this.a = Math.sqrt(aspect / area);
    this.b = Math.sqrt(1 / (aspect * area));
  }

  distanceTo(x: number, y: number): number {
    const across = Math.abs(x) / this.a;
    const down = Math.abs(y) / this.b;
    return Math.cbrt(across * across * across + down * down * down);
  }

  /** Tells where a point is. It is always the same answer, filled in anew, to keep this quick. */
  locate(x: number, y: number): Readonly<Location> {
    const {a, b, location} = this;
    const distance = this.distanceTo(x, y);
    // From the very middle, every way leads out.
    const across = distance === 0 ? 0 : x / a / distance;
    const down = distance === 0 ? 1 : y / b / distance;
    location.distance = distance;
    location.outX = (across * Math.abs(across)) / a;
    location.outY = (down * Math.abs(down)) / b;
    return location;
  }
}

/** How large to draw each bubble, for all of them to fill the room between them. */
export function bubbleRadii(
  sizes: readonly number[],
  {width, height}: BubbleRoom,
  gap: number,
): number[] {
  const roots = sizes.map(size => Math.sqrt(size));
  // Each takes a disc that reaches halfway to its neighbour, so with `unit` as the radius of a
  // size of one: sum((unit * root + gap / 2) ** 2) * pi = room.
  const room = (width * height * PACKED * PACKED) / Math.PI;
  const areas = sizes.reduce((sum, size) => sum + size, 0);
  const edges = gap * roots.reduce((sum, root) => sum + root, 0);
  const corners = (sizes.length * gap * gap) / 4 - room;
  const unit = (Math.sqrt(Math.max(0, edges * edges - 4 * areas * corners)) - edges) / (2 * areas);
  const largestRadius = Math.min(LARGEST_RADIUS, Math.min(width, height) * LARGEST_SHARE);
  const largest = roots.reduce((most, root) => Math.max(most, root), 0);
  const scale = Math.max(0.1, Math.min(unit, largestRadius / largest));
  return roots.map(root => root * scale);
}

/**
 * Bubbles that gather around the largest one, the smaller the further out, push each other aside
 * when they grow, and come to rest. Nothing about it is random: the same bubbles always end up in
 * the same places.
 */
export class BubbleField {
  private bodies: Body[] = [];
  private leaving: Body[] = [];
  private byId = new Map<string, Body>();
  /** The same bodies from left to right, which hardly changes from one moment to the next. */
  private sorted: Body[] = [];
  private outline = new Outline({width: 1, height: 1});
  private room: BubbleRoom = {width: 0, height: 0};
  private gap = 0;
  private heat = 0;
  private isResting = true;
  /** Until all of them have found their first place. */
  private isOpening = false;

  /** In the order they were given. */
  get bubbles(): readonly PlacedBubble[] {
    return this.bodies;
  }

  /** Those that are on their way out. */
  get departing(): readonly PlacedBubble[] {
    return this.leaving;
  }

  find(id: string): PlacedBubble | undefined {
    return this.byId.get(id);
  }

  /** The radius a bubble is growing or shrinking to. */
  targetOf(id: string): number {
    return this.byId.get(id)?.targetRadius ?? 0;
  }

  /** What to show from now on. Among bubbles of one size, the first goes furthest in. */
  show(bubbles: readonly Bubble[], room: BubbleRoom, ties: readonly Tie[] = []): void {
    let hasChanged = this.resize(room);
    // Nobody knows their places yet while they are still opening up, so a new room starts them over.
    const isFirst = this.bodies.length === 0 || (this.isOpening && hasChanged);
    this.gap = gapBetween(bubbles.length, room);
    const radii = bubbleRadii(
      bubbles.map(({size}) => size),
      room,
      this.gap,
    );
    const before = this.byId;
    this.byId = new Map();
    const staying = new Set<string>();
    this.bodies = bubbles.map(({id, from}, index) => {
      const origin = from === undefined ? undefined : this.byId.get(from) ?? before.get(from);
      const body = before.get(id) ?? emerge(id, index, origin);
      if (Math.abs(body.targetRadius - radii[index]) > 0.01) hasChanged = true;
      body.targetRadius = radii[index];
      this.byId.set(id, body);
      staying.add(id);
      return body;
    });
    for (const [id, body] of before) {
      if (staying.has(id)) continue;
      this.leaving.push(body);
      hasChanged = true;
    }
    this.sorted = [...this.bodies];
    const inward = this.bodies
      .map((body, index) => ({body, from: bubbles[index].from}))
      .sort((one, other) => other.body.targetRadius - one.body.targetRadius);
    const areaOf = (body: Body) => (body.targetRadius + this.gap / 2) ** 2 / SNUG;
    const total = this.bodies.reduce((sum, body) => sum + areaOf(body), 0);
    let covered = 0;
    for (const {body} of inward) {
      const rank = covered / total;
      const hasMoved = !before.has(body.id) || Math.abs(rank - body.rank) > OVERTAKEN;
      body.rank = rank;
      body.home = covered === 0 ? 0 : Math.sqrt(covered + areaOf(body) / 2);
      covered += areaOf(body);
      if (isFirst || !hasMoved || Math.abs(this.awayFromHome(body)) <= FAR) continue;
      if (!body.isTravelling) body.pace = 0;
      body.isTravelling = true;
      body.grip = 0;
    }
    if (isFirst) {
      this.arrange(inward);
      if (ties.length > 0) this.untangle(ties);
      this.isOpening = true;
      this.heat = 1;
    } else if (hasChanged) {
      this.heat = Math.max(this.heat, STIR);
    } else {
      return;
    }
    this.isResting = false;
  }

  /** Moves everything on by a sixtieth of a second, and says whether there is more to come. */
  tick(): boolean {
    return this.advance(FOR_THE_EYE);
  }

  /** Skips the way there. */
  settle(mostTicks = 400): void {
    for (const body of this.bodies) body.radius = body.targetRadius;
    this.leaving = [];
    for (let ticks = 0; ticks < mostTicks && this.advance(UNSEEN); ticks += 1);
  }

  private advance(tempo: Tempo): boolean {
    if (this.isResting) return false;
    this.heat *= tempo.cooling;
    let isGrowing = false;
    let isSettling = false;
    for (const body of this.bodies) {
      const growth = body.targetRadius - body.radius;
      if (Math.abs(growth) > 0.05) {
        body.radius += growth * GROWTH;
        isGrowing = true;
      } else {
        body.radius = body.targetRadius;
      }
      const {x, y} = body;
      const {distance, outX, outY} = this.outline.locate(x, y);
      const away = distance - body.home;
      if (body.isTravelling) {
        isSettling = true;
        const steepness = Math.hypot(outX, outY);
        const wanted = (away / steepness) * tempo.stride;
        body.pace = Math.min(tempo.longestStride, body.pace + tempo.pickingUp);
        const stride = Math.max(-body.pace, Math.min(body.pace, wanted));
        body.lastX = body.x -= (outX / steepness) * stride;
        body.lastY = body.y -= (outY / steepness) * stride;
        body.isTravelling = Math.abs(away) > LANDED;
        continue;
      }
      if (body.grip < 1) {
        isSettling = true;
        body.grip = Math.min(1, body.grip + tempo.grip * (1.05 - body.grip));
      }
      const pull = this.heat * tempo.pull * away;
      const speed = Math.hypot(x - body.lastX, y - body.lastY);
      const glide = (1 - FRICTION) * (speed > TOP_SPEED ? TOP_SPEED / speed : 1);
      body.x += (x - body.lastX) * glide - outX * pull;
      body.y += (y - body.lastY) * glide - outY * pull;
      body.lastX = x;
      body.lastY = y;
    }
    // The others only make room while there is some stir among them.
    if (isSettling) this.heat = Math.max(this.heat, STIR / 2);
    for (const body of this.leaving) body.radius *= 1 - GROWTH * 1.5;
    this.leaving = this.leaving.filter(({radius}) => radius > 0.4);

    let overlap = 0;
    for (let round = 0; round < ROUNDS; round += 1) {
      overlap = this.separate();
      if (overlap < CLOSE_ENOUGH) break;
    }
    this.isResting =
      !isGrowing && !isSettling && this.leaving.length === 0 && this.heat <= COLD && overlap <= CLOSE_ENOUGH;
    if (this.isResting) this.isOpening = false;
    return !this.isResting;
  }

  /** How much further out it is than it belongs. */
  private awayFromHome({x, y, home}: Body): number {
    return this.outline.distanceTo(x, y) - home;
  }

  private resize(room: BubbleRoom): boolean {
    const {width, height} = this.room;
    if (width === room.width && height === room.height) return false;
    this.room = {...room};
    this.outline = new Outline(room);
    for (const body of this.bodies) {
      body.lastX = body.x *= room.width / width;
      body.lastY = body.y *= room.height / height;
    }
    return true;
  }

  /**
   * A first place for every bubble to grow at. From the largest to the smallest, each goes where
   * it is close both to the middle and to the ones it belongs beside that have their place.
   */
  private arrange(inward: readonly {body: Body; from?: string}[]): void {
    const directions = Array.from({length: DIRECTIONS}, (_, index) => {
      const [x, y] = [Math.cos(index * DIRECTION), Math.sin(index * DIRECTION)];
      // How much the distance grows with each step that way.
      return {x, y, steepness: this.outline.distanceTo(x, y)};
    });
    /** How far out the bubbles placed so far reach, in every direction. */
    const reach = new Float64Array(DIRECTIONS);
    /** By the bubble that is still to come, one that comes out of it and is there already. */
    const waiting = new Map<string, Body>();
    const placed = new Set<string>();
    inward.forEach(({body, from}, index) => {
      placed.add(body.id);
      const parent = from !== undefined && placed.has(from) ? this.byId.get(from) : undefined;
      if (from !== undefined && !parent && !waiting.has(from)) waiting.set(from, body);
      const beside = parent ?? waiting.get(body.id);
      const radius = body.targetRadius + this.gap / 2;
      if (index === 0) {
        place(body, 0, 0);
        directions.forEach(({steepness}, direction) => {
          reach[direction] = radius * steepness;
        });
        return;
      }
      let best = {x: 0, y: 0, distance: 0, direction: 0, spread: 0, cost: Infinity};
      for (let direction = 0; direction < DIRECTIONS; direction += 1) {
        const way = directions[direction];
        const thickness = radius * way.steepness;
        let distance = reach[direction] + thickness;
        // Seen from the middle, a bubble covers more directions the closer it is.
        const breadth = Math.asin(Math.min(1, thickness / distance)) / DIRECTION;
        const spread = Math.min(DIRECTIONS / 2 - 1, Math.floor(breadth));
        for (let offset = -spread; offset <= spread; offset += 1) {
          const covered = reach[(direction + offset + DIRECTIONS) % DIRECTIONS];
          distance = Math.max(distance, covered + thickness);
        }
        const x = (way.x * distance) / way.steepness;
        const y = (way.y * distance) / way.steepness;
        const away = beside ? Math.hypot(x - beside.x, y - beside.y) : 0;
        const cost = distance + NEARNESS * away;
        if (cost < best.cost) best = {x, y, distance, direction, spread, cost};
      }
      for (let offset = -best.spread; offset <= best.spread; offset += 1) {
        const direction = (best.direction + offset + DIRECTIONS) % DIRECTIONS;
        reach[direction] = best.distance + radius * directions[direction].steepness;
      }
      place(body, best.x, best.y);
    });
  }

  /**
   * Lets bubbles of much the same size trade places for as long as that brings those with a line
   * between them closer together, so that fewer lines cross.
   */
  private untangle(ties: readonly Tie[]): void {
    const {bodies} = this;
    const radii = bodies.map(({radius}) => radius);
    this.heat = 1;
    this.isResting = false;
    this.settle();

    const neighbours = new Map<Body, Body[]>(bodies.map(body => [body, []]));
    for (const {into, from} of ties) {
      const [one, other] = [this.byId.get(into), this.byId.get(from)];
      if (!one || !other) continue;
      neighbours.get(one)!.push(other);
      neighbours.get(other)!.push(one);
    }
    const lengthAt = (body: Body, {x, y}: Body, traded: Body) =>
      neighbours.get(body)!.reduce(
        // A line between the two that trade stays as long as it was.
        (sum, end) => (end === traded ? sum : sum + Math.hypot(end.x - x, end.y - y)),
        0,
      );
    const trade = (one: Body, other: Body): boolean => {
      const [small, large] =
        one.targetRadius < other.targetRadius ? [one, other] : [other, one];
      // The largest of all keeps the middle.
      if (large.home === 0 || small.targetRadius < large.targetRadius * ALIKE) return false;
      const now = lengthAt(one, one, other) + lengthAt(other, other, one);
      const then = lengthAt(one, other, other) + lengthAt(other, one, one);
      if (then >= now - 1) return false;
      const {x, y} = one;
      place(one, other.x, other.y);
      place(other, x, y);
      return true;
    };
    const tradeAll = (): boolean => {
      let hasTraded = false;
      bodies.forEach((one, index) => {
        for (const other of bodies.slice(index + 1)) hasTraded = trade(one, other) || hasTraded;
      });
      return hasTraded;
    };
    for (let round = 0; round < TRADES && tradeAll(); round += 1) {
      // Those that differ in size make a little room, which may open up better places.
      this.heat = STIR;
      this.isResting = false;
      this.settle();
    }
    bodies.forEach((body, index) => {
      body.radius = radii[index];
    });
  }

  /** Pushes apart whatever overlaps, the smaller one further. Returns the worst overlap found. */
  private separate(): number {
    const {sorted, gap} = this;
    for (let index = 0; index < sorted.length; index += 1) {
      const body = sorted[index];
      body.left = body.x - body.radius - gap / 2;
      let position = index;
      while (position > 0 && sorted[position - 1].left > body.left) {
        sorted[position] = sorted[position - 1];
        position -= 1;
      }
      sorted[position] = body;
    }
    let worst = 0;
    for (let index = 0; index < sorted.length; index += 1) {
      const one = sorted[index];
      if (one.isTravelling) continue;
      const right = one.x + one.radius + gap / 2;
      for (let next = index + 1; next < sorted.length; next += 1) {
        const other = sorted[next];
        if (other.left >= right) break;
        // Nearly all of them are above or below, so that comes before anything else.
        const dy = other.y - one.y;
        const reach = one.radius + other.radius + gap;
        if (dy >= reach || dy <= -reach || other.isTravelling) continue;
        const apart = reach * Math.min(one.grip, other.grip);
        const dx = other.x - one.x;
        const squared = dx * dx + dy * dy;
        if (squared >= apart * apart) continue;
        const distance = Math.sqrt(squared) || 0.01;
        const overlap = apart - distance;
        if (overlap > worst) worst = overlap;
        const share = giveWay(one, other);
        const pushX = (dx / distance) * overlap;
        const pushY = (dy / distance) * overlap;
        one.x -= pushX * share;
        one.y -= pushY * share;
        other.x += pushX * (1 - share);
        other.y += pushY * (1 - share);
      }
    }
    return worst;
  }
}

function place(body: Body, x: number, y: number): void {
  body.x = x;
  body.y = y;
  body.lastX = x;
  body.lastY = y;
}

/** A new bubble, with nothing to it yet. */
function emerge(id: string, index: number, from: Body | undefined): Body {
  // Not all from one and the same point, or they could not tell which way to push each other.
  const x = (from?.x ?? 0) + Math.cos(index * GOLDEN_ANGLE);
  const y = (from?.y ?? 0) + Math.sin(index * GOLDEN_ANGLE);
  return {
    id,
    x,
    y,
    lastX: x,
    lastY: y,
    radius: 0,
    targetRadius: 0,
    home: 0,
    rank: 0,
    isTravelling: false,
    pace: 0,
    grip: 1,
    left: 0,
  };
}

/** Which part of the way apart falls to `one`, by how large the other is. */
function giveWay(one: Body, other: Body): number {
  const weight = one.radius * one.radius;
  const otherWeight = other.radius * other.radius;
  return weight + otherWeight === 0 ? 0.5 : otherWeight / (weight + otherWeight);
}
