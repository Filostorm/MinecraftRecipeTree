import {itemIconFallbackColor} from '../components/itemIconFallback';
import {darkTheme, resolvedThemeColor, type ThemeColor} from '../theme';
import type {CanvasIcons} from './canvasIcons';
import type {MapRect} from './treeMap';
import type {MapContent, MapText} from './treeMapLabels';
import type {ItemLook} from './treeMapLook';

/** What the page's theme gives a canvas, which has no styles of its own to follow it with. */
export type CanvasTheme = Record<ThemeColor, string> & {font: string};

const THEME_COLORS = Object.keys(darkTheme) as ThemeColor[];

export type ItemPicture = Pick<ItemLook, 'name' | 'icon' | 'iconKey'>;

/** What all canvases have in common: item pictures, text that fits, and the theme. */
export class CanvasPainter {
  pixelRatio = 1;
  theme: CanvasTheme;
  private readonly host: HTMLElement;
  private readonly icons: CanvasIcons;
  private readonly onChange: () => void;
  private readonly stopListening: () => void;
  private readonly themeObserver: MutationObserver;
  private readonly layers: CanvasRenderingContext2D[] = [];
  private readonly textWidths = new Map<string, number>();

  /** `onChange` is called when what was painted is out of date: a new theme, or more pictures. */
  constructor(host: HTMLElement, icons: CanvasIcons, onChange: () => void) {
    this.host = host;
    this.icons = icons;
    this.onChange = onChange;
    this.theme = this.readTheme();
    this.stopListening = icons.subscribe(onChange);
    // The theme and the font are switched by an attribute of the page, which repaints everything
    // on it but a canvas. A font also shows up late the first time.
    const {documentElement, fonts} = host.ownerDocument;
    this.themeObserver = new (this.window as Window & typeof globalThis).MutationObserver(
      this.applyTheme,
    );
    this.themeObserver.observe(documentElement, {
      attributes: true,
      attributeFilter: ['data-mrt-theme', 'data-mrt-font'],
    });
    fonts.addEventListener('loadingdone', this.applyTheme);
  }

  destroy(): void {
    this.stopListening();
    this.themeObserver.disconnect();
    this.host.ownerDocument.fonts.removeEventListener('loadingdone', this.applyTheme);
    for (const {canvas} of this.layers) canvas.remove();
  }

  get window(): Window {
    return this.host.ownerDocument.defaultView!;
  }

  /** Puts a canvas over the whole host, above those added before. */
  addLayer(): CanvasRenderingContext2D {
    const canvas = this.host.ownerDocument.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
    });
    this.host.appendChild(canvas);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The browser gave no canvas to draw the map on.');
    this.layers.push(context);
    return context;
  }

  /** `scale` is how much larger than its layout the host is shown. */
  sharpenFor(scale: number): void {
    this.pixelRatio = Math.min(3, (this.window.devicePixelRatio || 1) * scale);
  }

  /** An empty canvas of this size, which is then drawn on in the units of the layout. */
  clear(context: CanvasRenderingContext2D, width: number, height: number): void {
    const w = Math.max(1, Math.round(width * this.pixelRatio));
    const h = Math.max(1, Math.round(height * this.pixelRatio));
    if (context.canvas.width !== w || context.canvas.height !== h) {
      context.canvas.width = w;
      context.canvas.height = h;
    }
    context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
  }

  /** Pictures load in the order they are asked for. */
  requestIcon({icon, iconKey, name}: ItemPicture): void {
    if (icon) this.icons.request({uri: icon, itemKey: iconKey, label: name});
  }

  content(
    context: CanvasRenderingContext2D,
    {icon, name, value}: MapContent,
    look: ItemLook,
    nameColor: string,
    valueColor: string,
    withText = true,
  ): void {
    if (icon) this.icon(context, icon, look);
    if (!withText) return;
    if (name) this.text(context, name, look.name, 500, nameColor);
    // Half a number is a wrong number, so this one is never cut short.
    if (value) this.text(context, value, look.value, 700, valueColor, false);
  }

  icon(
    context: CanvasRenderingContext2D,
    {x, y, w}: MapRect,
    {icon, iconKey, name}: ItemPicture,
  ): void {
    const snap = (at: number) => Math.round(at * this.pixelRatio) / this.pixelRatio;
    const result = icon
      ? this.icons.draw(context, icon, snap(x), snap(y), w, this.pixelRatio)
      : 'failed';
    if (result !== 'failed') return;
    context.fillStyle = itemIconFallbackColor(iconKey);
    context.beginPath();
    context.roundRect(x, y, w, w, w * 0.12);
    context.fill();
    if (w < 12) return;
    context.fillStyle = '#ffffff';
    context.font = `700 ${w * 0.55}px ${this.theme.font}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(name.trim().charAt(0).toUpperCase() || '?', x + w / 2, y + w * 0.54);
  }

  text(
    context: CanvasRenderingContext2D,
    {x, y, w, h, size, align}: MapText,
    text: string,
    weight: number,
    color: string,
    canShorten = true,
  ): void {
    context.font = `${weight} ${size}px ${this.theme.font}`;
    const shown = canShorten ? this.fitText(context, text, w) : text;
    if (!shown) return;
    context.fillStyle = color;
    context.textAlign = align;
    context.textBaseline = 'middle';
    const left = align === 'center' ? x + w / 2 : align === 'right' ? x + w : x;
    context.fillText(shown, left, y + h * 0.53);
  }

  /** The text over at most so many lines; the last of them takes, and may cut short, the rest. */
  lines(
    context: CanvasRenderingContext2D,
    text: string,
    room: number,
    size: number,
    weight: number,
    most: number,
  ): string[] {
    context.font = `${weight} ${size}px ${this.theme.font}`;
    const lines: string[] = [];
    let line = '';
    const words = text.split(' ');
    for (const [index, word] of words.entries()) {
      const longer = line ? `${line} ${word}` : word;
      if (!line || this.widthOf(context, longer) <= room) {
        line = longer;
        continue;
      }
      if (lines.length === most - 1) {
        line = [line, ...words.slice(index)].join(' ');
        break;
      }
      lines.push(line);
      line = word;
    }
    return [...lines, line];
  }

  private widthOf(context: CanvasRenderingContext2D, text: string): number {
    const key = `${context.font}\n${text}`;
    let width = this.textWidths.get(key);
    if (width === undefined) {
      width = context.measureText(text).width;
      this.textWidths.set(key, width);
    }
    return width;
  }

  /** The text, shortened with an ellipsis where it has to be, or nothing if that leaves too little. */
  private fitText(context: CanvasRenderingContext2D, text: string, room: number): string {
    if (this.widthOf(context, text) <= room) return text;
    let fits = 0;
    let over = text.length;
    while (over - fits > 1) {
      const middle = (fits + over) >> 1;
      if (this.widthOf(context, `${text.slice(0, middle).trimEnd()}…`) <= room) fits = middle;
      else over = middle;
    }
    return fits < 3 ? '' : `${text.slice(0, fits).trimEnd()}…`;
  }

  private readTheme(): CanvasTheme {
    const colors = THEME_COLORS.map(name => [name, resolvedThemeColor(name)]);
    return {
      ...(Object.fromEntries(colors) as Record<ThemeColor, string>),
      font: this.window.getComputedStyle(this.host).fontFamily || 'sans-serif',
    };
  }

  private readonly applyTheme = (): void => {
    this.theme = this.readTheme();
    this.textWidths.clear();
    this.onChange();
  };
}
