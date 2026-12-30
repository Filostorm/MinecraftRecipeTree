import type {BubbleField, BubbleRoom} from './bubbleField';
import type {BubbleMap} from './bubbleMap';
import type {NodeActionPointer} from './nodeActions';
import type {IndexedItem} from './treeMapIndex';

/** How the map shows one item. */
export interface ItemLook {
  name: string;
  /** How many of it. */
  value: string;
  fill: string;
  ink: string;
  /** The key its picture goes by, and the address of that picture when it has one. */
  iconKey: string;
  icon?: string;
}

/** How the bubble map shows one item. */
export interface BubbleLook extends ItemLook {
  /** Which part of it there still is to get: all of it, or nothing once a recipe makes it. */
  open: number;
  /** It can be given a recipe. */
  canOpen: boolean;
}

/** What the map says about an item while the pointer rests on it. */
export interface MapNote {
  value: string;
  name: string;
  details: string[];
}

export interface BubbleCanvasProps {
  map: BubbleMap;
  /** Where the bubbles are, which outlives the canvas so that they are still there next time. */
  field: BubbleField;
  room: BubbleRoom;
  /** Describes the map to someone who cannot see it. */
  label: string;
  lookOf(item: IndexedItem): BubbleLook;
  noteOf(item: IndexedItem): MapNote;
  chosen: IndexedItem | null;
  /** How much of the map, from its top, can be seen; a card may cover the rest. */
  clearHeight: number;
  onChoose(item: IndexedItem | null): void;
  onMenu(item: IndexedItem, pointer?: NodeActionPointer): void;
  onGrab?(isGrabbed: boolean): void;
}
