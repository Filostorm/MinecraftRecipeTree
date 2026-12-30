import type {ThemeColor} from '../theme';
import type {CanvasIcons} from './canvasIcons';
import {CanvasPainter, type ItemPicture} from './canvasPainter';
import type {CanvasPictures} from './canvasPictures';
import {
  COMPACT_ITEM_SIZE,
  COMPACT_LABEL_WIDTH,
  SOURCE_EMC_PREVIEW_HEIGHT,
  SOURCE_EMC_PREVIEW_WIDTH,
  SOURCE_HEADER,
  SOURCE_STRUCTURE_PREVIEW_HEIGHT,
  SOURCE_STRUCTURE_PREVIEW_WIDTH,
  recipeImageDisplay,
  type EdgeRect,
  type GraphLayout,
  type LaidNode,
} from './layout';
import {lowDetailRasterGeometry} from './lowDetailRaster';
import {isEmcTransmutationSource, type ItemTreeNode, type SourceTreeNode} from './model';
import type {NodeState} from './nodeStyles';
import type {GraphTransform} from './panGesture';
import {OVERVIEW_MARGIN, nodeBox, stillCovers} from './treeOverview';

export interface OverviewContent {
  graph: GraphLayout;
  supplyEdges: readonly EdgeRect[];
  /** Plain icons in place of the items and recipes as they look close up. */
  plain: boolean;
  itemOf(node: Pick<ItemTreeNode, 'key' | 'tag'>): ItemPicture;
  stateOf(node: LaidNode): NodeState;
  /** The pictures a recipe or mob is shown with, to be drawn over one another. */
  picturesOf(source: SourceTreeNode): readonly string[];
}

/** Text smaller than this on the screen's own pixels is only a grey line, so it is drawn as one. */
const SMALLEST_TEXT = 5;
/** An item in a circle or square needs this many pixels for both to be seen. */
const SMALLEST_BOX = 12;
/** A paint this quick can be repeated for every frame of a zoom. */
const QUICK_MS = 5;
const SETTLE_MS = 90;
/** Pictures arrive one by one; this is how long they are gathered before they are drawn. */
const GATHER_MS = 120;
const PADDING = 6;

/**
 * Draws a tree seen from afar on one canvas. Thousands of nodes as elements of the page take the
 * browser far longer than a frame to move; a canvas is only shifted, and drawn again when it runs
 * out or once zooming has come to rest.
 */
export class TreeOverviewSurface {
  private readonly painter: CanvasPainter;
  private readonly context: CanvasRenderingContext2D;
  private readonly pictures: CanvasPictures;
  private readonly stopListening: () => void;
  private content: OverviewContent | null = null;
  private transform: GraphTransform = {x: 0, y: 0, scale: 1};
  private viewport = {w: 0, h: 0};
  private drawn: GraphTransform | null = null;
  private timer = 0;
  private cost = 0;

  constructor(host: HTMLElement, icons: CanvasIcons, pictures: CanvasPictures) {
    this.pictures = pictures;
    this.painter = new CanvasPainter(host, icons, () => this.paintSoon(GATHER_MS));
    this.context = this.painter.addLayer();
    this.stopListening = pictures.subscribe(() => this.paintSoon(GATHER_MS));
    Object.assign(this.context.canvas.style, {
      inset: 'auto',
      left: `${-OVERVIEW_MARGIN}px`,
      top: `${-OVERVIEW_MARGIN}px`,
      transformOrigin: '0 0',
      willChange: 'transform',
    });
  }

  destroy(): void {
    this.painter.window.clearTimeout(this.timer);
    this.stopListening();
    this.painter.destroy();
  }

  show(content: OverviewContent): void {
    this.content = content;
    this.paint();
  }

  move(transform: GraphTransform, viewport: {w: number; h: number}): void {
    const resized = viewport.w !== this.viewport.w || viewport.h !== this.viewport.h;
    this.transform = transform;
    this.viewport = viewport;
    const zoomed = transform.scale !== this.drawn?.scale;
    if (
      !this.drawn ||
      resized ||
      !stillCovers(this.drawn, transform, viewport) ||
      (zoomed && this.cost < QUICK_MS)
    ) {
      this.paint();
      return;
    }
    this.place();
    if (zoomed) this.paintSoon(SETTLE_MS, true);
  }

  private place(): void {
    if (!this.drawn) return;
    const {x, y, scale} = this.transform;
    const grown = scale / this.drawn.scale;
    const left = x + OVERVIEW_MARGIN - grown * (this.drawn.x + OVERVIEW_MARGIN);
    const top = y + OVERVIEW_MARGIN - grown * (this.drawn.y + OVERVIEW_MARGIN);
    this.context.canvas.style.transform = `translate(${left}px, ${top}px) scale(${grown})`;
  }

  /** `again` starts the wait over, for a paint that is only worth it once things are at rest. */
  private paintSoon(wait: number, again = false): void {
    if (this.timer !== 0 && !again) return;
    this.painter.window.clearTimeout(this.timer);
    // However much there is to draw, most of the time is left for everything else.
    this.timer = this.painter.window.setTimeout(() => this.paint(), Math.max(wait, this.cost * 4));
  }

  private paint(): void {
    const {content, context, painter, viewport} = this;
    painter.window.clearTimeout(this.timer);
    this.timer = 0;
    if (!content || viewport.w <= 0 || viewport.h <= 0) return;
    const started = painter.window.performance.now();
    const ratio = Math.min(2, painter.window.devicePixelRatio || 1);
    const width = viewport.w + 2 * OVERVIEW_MARGIN;
    const height = viewport.h + 2 * OVERVIEW_MARGIN;
    painter.pixelRatio = ratio;
    painter.clear(context, width, height);
    context.canvas.style.width = `${width}px`;
    context.canvas.style.height = `${height}px`;

    // From here on everything is drawn in the units of the graph.
    const {scale} = this.transform;
    const left = Math.round((this.transform.x + OVERVIEW_MARGIN) * ratio);
    const top = Math.round((this.transform.y + OVERVIEW_MARGIN) * ratio);
    this.drawn = {x: left / ratio - OVERVIEW_MARGIN, y: top / ratio - OVERVIEW_MARGIN, scale};
    painter.pixelRatio = scale * ratio;
    context.setTransform(painter.pixelRatio, 0, 0, painter.pixelRatio, left, top);
    const seen = {
      left: -left / painter.pixelRatio,
      top: -top / painter.pixelRatio,
      right: (width * ratio - left) / painter.pixelRatio,
      bottom: (height * ratio - top) / painter.pixelRatio,
    };

    // From afar the lines outnumber everything else, and at full strength would cover it.
    const strength = Math.min(1, scale / 0.42);
    this.lines(content.graph.edges, 'borderLight', 0.15 + 0.85 * strength, seen);
    if (!content.plain) this.lines(content.supplyEdges, 'accentAlt', 0.06 + 0.3 * strength, seen);
    const wanted: {uri: string; away: number}[] = [];
    const middle = {x: (seen.left + seen.right) / 2, y: (seen.top + seen.bottom) / 2};
    for (const node of content.graph.nodes) {
      if (
        node.item.id === 'root' ||
        node.x > seen.right ||
        node.y > seen.bottom ||
        node.x + node.w < seen.left ||
        node.y + node.h < seen.top
      ) {
        continue;
      }
      const item = content.itemOf(node.item);
      painter.requestIcon(item);
      if (content.plain) {
        this.chip(node, item);
        continue;
      }
      if (node.radial || node.w === COMPACT_ITEM_SIZE) this.compactNode(content, node, item);
      else if (node.kind === 'item') this.itemNode(content, node, item);
      else {
        this.recipeNode(content, node, item);
        const away = Math.hypot(node.x - middle.x, node.y - middle.y);
        for (const uri of content.picturesOf(node.source!)) wanted.push({uri, away});
      }
    }
    wanted.sort((one, other) => one.away - other.away);
    this.pictures.want(wanted.map(({uri}) => uri));
    this.place();
    this.cost = painter.window.performance.now() - started;
  }

  private lines(
    edges: readonly EdgeRect[],
    color: ThemeColor,
    alpha: number,
    seen: {left: number; top: number; right: number; bottom: number},
  ): void {
    const {context, painter} = this;
    context.globalAlpha = alpha;
    context.strokeStyle = painter.theme[color];
    context.lineWidth = Math.max(2, 0.9 / painter.pixelRatio);
    let count = 0;
    context.beginPath();
    for (const {x, y, w, h, angle} of edges) {
      const isTall = !angle && h > w;
      const half = (isTall ? h : w) / 2;
      const across = isTall ? 0 : Math.cos(angle ?? 0) * half;
      const down = isTall ? half : Math.sin(angle ?? 0) * half;
      const centerX = x + w / 2;
      const centerY = y + h / 2;
      if (
        centerX - Math.abs(across) > seen.right ||
        centerX + Math.abs(across) < seen.left ||
        centerY - Math.abs(down) > seen.bottom ||
        centerY + Math.abs(down) < seen.top
      ) {
        continue;
      }
      context.moveTo(centerX - across, centerY - down);
      context.lineTo(centerX + across, centerY + down);
      count += 1;
      // One path with thousands of crossing lines takes much longer than many short ones.
      if (count % 64 === 0) {
        context.stroke();
        context.beginPath();
      }
    }
    context.stroke();
    context.globalAlpha = 1;
  }

  private box(node: LaidNode, state: NodeState): void {
    const {context, painter} = this;
    const {fill, border, borderWidth, dash, radius} = nodeBox(node, state);
    const line = Math.max(borderWidth, 1 / painter.pixelRatio);
    context.beginPath();
    const [x, y, w, h] = [node.x + line / 2, node.y + line / 2, node.w - line, node.h - line];
    if (radius * painter.pixelRatio < 1.5) context.rect(x, y, w, h);
    else context.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
    context.fillStyle = painter.theme[fill];
    context.fill();
    context.strokeStyle = painter.theme[border];
    context.lineWidth = line;
    if (dash) context.setLineDash(dash === 'dashed' ? [line * 4, line * 3] : [line, line * 2]);
    context.stroke();
    if (dash) context.setLineDash([]);
  }

  private words(
    text: string,
    x: number,
    y: number,
    w: number,
    size: number,
    color: ThemeColor,
    {weight = 400, align = 'left' as 'left' | 'center'} = {},
  ): void {
    const {context, painter} = this;
    if (size * painter.pixelRatio >= SMALLEST_TEXT) {
      painter.text(context, {x, y, w, h: size * 1.25, size, align}, text, weight, painter.theme[color]);
      return;
    }
    const length = Math.min(w, text.length * size * 0.5);
    context.globalAlpha = 0.28;
    context.fillStyle = painter.theme[color];
    context.fillRect(align === 'center' ? x + (w - length) / 2 : x, y + size * 0.35, length, size * 0.5);
    context.globalAlpha = 1;
  }

  private chip(node: LaidNode, item: ItemPicture): void {
    const {context, painter} = this;
    const chip = lowDetailRasterGeometry(node, {x: 0, y: 0, scale: 1});
    context.fillStyle = painter.theme.panelAlt;
    context.fillRect(chip.left, chip.top, chip.width, chip.height);
    context.strokeStyle = painter.theme[node.kind === 'source' ? 'accent' : 'borderLight'];
    context.lineWidth = Math.max(2, 1 / painter.pixelRatio);
    context.strokeRect(chip.left, chip.top, chip.width, chip.height);
    painter.icon(context, {x: chip.iconLeft, y: chip.iconTop, w: chip.iconSize, h: chip.iconSize}, item);
  }

  private compactNode(content: OverviewContent, node: LaidNode, item: ItemPicture): void {
    const {x, y, w, h} = node;
    // Too small for a box with a picture in it, the picture alone tells more.
    const isTiny = w * this.drawn!.scale < SMALLEST_BOX;
    if (!isTiny) this.box(node, content.stateOf(node));
    const side = isTiny ? w : 32;
    const icon = {x: x + (w - side) / 2, y: y + (h - side) / 2, w: side, h: side};
    this.painter.icon(this.context, icon, item);
    // Between grey lines all around, icons are easier to tell apart than with them.
    if (9 * this.painter.pixelRatio < SMALLEST_TEXT) return;
    const labelX = x + (w - COMPACT_LABEL_WIDTH) / 2;
    this.words(item.name, labelX, y + h + 4, COMPACT_LABEL_WIDTH, 9, 'textDim', {
      weight: 600,
      align: 'center',
    });
  }

  private itemNode(content: OverviewContent, node: LaidNode, item: ItemPicture): void {
    const state = content.stateOf(node);
    this.box(node, state);
    const {x, y, w, h} = node;
    this.painter.icon(this.context, {x: x + 9, y: y + (h - 32) / 2, w: 32, h: 32}, item);
    const room = w - 74;
    const lines =
      11 * this.painter.pixelRatio >= SMALLEST_TEXT
        ? this.painter.lines(this.context, item.name, room, 11, 400, 2)
        : [item.name];
    let lineY = y + (h - lines.length * 14 - 12) / 2;
    for (const line of lines) {
      this.words(line, x + 48, lineY, room, 11, 'text');
      lineY += 14;
    }
    const {item: wanted} = node;
    const note =
      wanted.retentionMode === 'durability'
        ? `tool · ${String(wanted.retentionUses ?? '?')} uses`
        : wanted.nonConsumed
          ? 'tool/catalyst'
          : state.byproductCoverage
            ? 'byproduct'
            : '';
    const glyph = state.deferredDuplicate ? '⇥' : state.terminal ? '·' : '▸';
    this.words(note ? `${glyph}  ${note}` : glyph, x + 48, lineY + 1, room, 10, 'textDim');
  }

  private recipeNode(content: OverviewContent, node: LaidNode, item: ItemPicture): void {
    this.box(node, content.stateOf(node));
    const {context, painter} = this;
    const source = node.source!;
    const {x, y, w} = node;
    painter.icon(context, {x: x + PADDING, y: y + 12, w: 16, h: 16}, item);
    const title =
      source.kind === 'mob' ? 'Mob drop' : source.kind === 'block' ? 'Mining' : source.catTitle ?? '';
    this.words(item.name, x + 27, y + 8, w - 75, 11, 'text', {weight: 600});
    this.words(title, x + 27, y + 21, w - 75, 9, 'textDim');

    const top = y + SOURCE_HEADER + 4;
    const pictures = content.picturesOf(source);
    if (source.kind === 'recipe' && source.recipe) {
      const inWell = isEmcTransmutationSource(source)
        ? {w: SOURCE_EMC_PREVIEW_WIDTH, h: SOURCE_EMC_PREVIEW_HEIGHT}
        : source.recipe.structure
          ? {w: SOURCE_STRUCTURE_PREVIEW_WIDTH, h: SOURCE_STRUCTURE_PREVIEW_HEIGHT}
          : null;
      const size = inWell ?? recipeImageDisplay(source.recipe);
      const left = x + (w - size.w) / 2;
      const isDrawn = !inWell && this.pictureStack(pictures, left, top, size.w, size.h);
      if (isDrawn) return;
      context.fillStyle = painter.theme.well;
      context.fillRect(left, top, size.w, size.h);
      if (inWell) this.flow(content, source, item, left, top, size);
      return;
    }
    if (source.kind === 'mob' && source.mob) {
      this.pictureStack(pictures, x + 10, top + 2, 56, 56, true);
      this.words(source.mob.n, x + 72, top + 22, w - 82, 12, 'text');
    } else if (source.blockKey) {
      const block = content.itemOf({key: source.blockKey});
      painter.requestIcon(block);
      painter.icon(context, {x: x + 10, y: top + 2, w: 32, h: 32}, block);
      this.words(block.name, x + 50, top + 10, w - 60, 12, 'text');
    }
  }

  /** What goes in and what comes out, for a recipe that has no picture of its own. */
  private flow(
    content: OverviewContent,
    source: SourceTreeNode,
    result: ItemPicture,
    x: number,
    y: number,
    {w, h}: {w: number; h: number},
  ): void {
    const inputs = source.inputs.slice(0, 4).map(input => content.itemOf(input));
    const side = 32;
    const step = side + 8;
    let left = x + (w - (inputs.length + 2) * step) / 2;
    const top = y + (h - side) / 2;
    for (const input of inputs) {
      this.painter.requestIcon(input);
      this.painter.icon(this.context, {x: left, y: top, w: side, h: side}, input);
      left += step;
    }
    this.words('→', left, y + h / 2 - 10, side, 16, 'textDim', {align: 'center'});
    this.painter.icon(this.context, {x: left + step, y: top, w: side, h: side}, result);
  }

  /** Draws pictures over one another once all of them are there; a mob's holds many side by side. */
  private pictureStack(
    uris: readonly string[],
    x: number,
    y: number,
    w: number,
    h: number,
    isStrip = false,
  ): boolean {
    const pictures = uris.map(uri => this.pictures.get(uri));
    if (pictures.length === 0) return false;
    for (const picture of pictures) if (typeof picture === 'string') return false;
    for (const picture of pictures as HTMLImageElement[]) {
      const width = isStrip ? picture.naturalHeight : picture.naturalWidth;
      this.context.imageSmoothingEnabled = w * this.painter.pixelRatio < width;
      this.context.drawImage(picture, 0, 0, width, picture.naturalHeight, x, y, w, h);
    }
    return true;
  }
}
