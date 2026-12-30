import {
  ITEM_ICON_LOAD_TIMEOUT_MS,
  itemIconRetryDelayMs,
  shouldRetryItemIconLoad,
  type ItemIconFailureReason,
} from '../components/itemIconLoading.ts';

/** Pictures larger than this are stored smaller: nothing on a canvas shows them any bigger. */
const CELL = 64;
const THUMB = 16;
/** Keeps a neighbour's edge from bleeding in where a picture is drawn smaller. */
const GAP = 2;
const COLUMNS = 24;
const MOST_AT_ONCE = 24;

interface IconSheet {
  full: CanvasRenderingContext2D;
  thumbs: CanvasRenderingContext2D;
  used: number;
}

interface StoredIcon {
  sheet: IconSheet;
  column: number;
  row: number;
  w: number;
  h: number;
}

export interface CanvasIcon {
  uri: string;
  itemKey: string;
  label: string;
}

interface RequestedIcon extends CanvasIcon {
  attempts: number;
}

function createSheet(document: Document): IconSheet {
  const surface = (cell: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = COLUMNS * (cell + GAP);
    canvas.height = COLUMNS * (cell + GAP);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The browser gave no canvas to keep item pictures on.');
    context.imageSmoothingQuality = 'high';
    return context;
  };
  return {full: surface(CELL), thumbs: surface(THUMB), used: 0};
}

/**
 * Item pictures for the canvases that draw thousands of them. They are gathered on a few large
 * sheets, because a canvas draws many pieces of one picture far faster than many pictures, and each
 * is kept in a small size too, since shrinking pixel art on every draw makes it crawl.
 */
export class CanvasIcons {
  private readonly document: Document;
  private readonly sheets: IconSheet[] = [];
  private readonly stored = new Map<string, StoredIcon | 'waiting' | 'failed'>();
  private readonly listeners = new Set<() => void>();
  private readonly queue: RequestedIcon[] = [];
  private loading = 0;
  private announcing = false;
  private readonly onFailure: (icon: CanvasIcon) => void;

  constructor(document: Document, onFailure: (icon: CanvasIcon) => void) {
    this.document = document;
    this.onFailure = onFailure;
  }

  /** Called whenever more pictures have arrived, at most once a frame. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Asks for a picture unless that was done before. They load in the order they are asked for. */
  request(icon: CanvasIcon): void {
    if (this.stored.has(icon.uri)) return;
    this.stored.set(icon.uri, 'waiting');
    this.queue.push({...icon, attempts: 0});
    this.loadNext();
  }

  /** Draws a picture, and says whether it could: not while it is loading or when it is missing. */
  draw(
    context: CanvasRenderingContext2D,
    uri: string,
    x: number,
    y: number,
    side: number,
    pixelRatio: number,
  ): 'drawn' | 'waiting' | 'failed' {
    const icon = this.stored.get(uri) ?? 'waiting';
    if (icon === 'waiting' || icon === 'failed') return icon;
    const longest = Math.max(icon.w, icon.h);
    const pixels = side * pixelRatio;
    const small = pixels <= THUMB;
    const cell = small ? THUMB : CELL;
    const stored = small ? THUMB / longest : 1;
    const w = (side * icon.w) / longest;
    const h = (side * icon.h) / longest;
    // Enlarged, pixel art keeps its hard edges; made smaller, it has to be averaged.
    context.imageSmoothingEnabled = pixels < longest && pixels !== THUMB;
    context.drawImage(
      (small ? icon.sheet.thumbs : icon.sheet.full).canvas,
      icon.column * (cell + GAP),
      icon.row * (cell + GAP),
      icon.w * stored,
      icon.h * stored,
      x + (side - w) / 2,
      y + (side - h) / 2,
      w,
      h,
    );
    return 'drawn';
  }

  private loadNext(): void {
    while (this.loading < MOST_AT_ONCE && this.queue.length > 0) this.load(this.queue.shift()!);
  }

  private load(icon: RequestedIcon): void {
    const window = this.document.defaultView!;
    const image = this.document.createElement('img');
    this.loading += 1;
    const finish = (problem?: ItemIconFailureReason) => {
      window.clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      this.loading -= 1;
      if (!problem) {
        this.stored.set(icon.uri, this.store(image));
        this.announce();
      } else {
        image.removeAttribute('src');
        this.tryAgain(icon, problem);
      }
      this.loadNext();
    };
    const timer = window.setTimeout(() => finish('timeout'), ITEM_ICON_LOAD_TIMEOUT_MS);
    image.decoding = 'async';
    image.onload = () => finish();
    image.onerror = () => finish('error');
    image.src = icon.uri;
  }

  private tryAgain(icon: RequestedIcon, problem: ItemIconFailureReason): void {
    icon.attempts += 1;
    if (!shouldRetryItemIconLoad(icon.attempts, problem)) {
      this.stored.set(icon.uri, 'failed');
      this.onFailure(icon);
      this.announce();
      return;
    }
    this.document.defaultView!.setTimeout(() => {
      this.queue.push(icon);
      this.loadNext();
    }, itemIconRetryDelayMs(icon.attempts));
  }

  private store(image: HTMLImageElement): StoredIcon {
    let sheet = this.sheets[this.sheets.length - 1];
    if (!sheet || sheet.used === COLUMNS * COLUMNS) {
      sheet = createSheet(this.document);
      this.sheets.push(sheet);
    }
    const column = sheet.used % COLUMNS;
    const row = Math.floor(sheet.used / COLUMNS);
    sheet.used += 1;
    const scale = Math.min(1, CELL / Math.max(image.naturalWidth, image.naturalHeight));
    const icon = {
      sheet,
      column,
      row,
      w: Math.max(1, Math.round(image.naturalWidth * scale)),
      h: Math.max(1, Math.round(image.naturalHeight * scale)),
    };
    const thumb = THUMB / Math.max(icon.w, icon.h);
    sheet.full.drawImage(image, column * (CELL + GAP), row * (CELL + GAP), icon.w, icon.h);
    sheet.thumbs.drawImage(
      image,
      column * (THUMB + GAP),
      row * (THUMB + GAP),
      icon.w * thumb,
      icon.h * thumb,
    );
    return icon;
  }

  private announce(): void {
    if (this.announcing) return;
    this.announcing = true;
    this.document.defaultView?.requestAnimationFrame(() => {
      this.announcing = false;
      for (const listener of [...this.listeners]) listener();
    });
  }
}

let shared: {datasetIdentity: string; icons: CanvasIcons} | null = null;

/** The pictures of one pack, kept while it is open so that going back to a canvas shows them. */
export function canvasIconsFor(
  datasetIdentity: string,
  onFailure: (icon: CanvasIcon) => void,
): CanvasIcons {
  if (shared?.datasetIdentity !== datasetIdentity) {
    shared = {datasetIdentity, icons: new CanvasIcons(document, onFailure)};
  }
  return shared.icons;
}
