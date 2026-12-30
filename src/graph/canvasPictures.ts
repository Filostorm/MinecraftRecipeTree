const MOST_AT_ONCE = 16;
const MOST_KEPT = 1_500;

type Stored = HTMLImageElement | 'waiting' | 'failed';

/**
 * Recipe pictures for the overview of a tree, which can show thousands at a time. Only what is
 * wanted last is loaded: whatever was scrolled past before its turn came is dropped.
 */
export class CanvasPictures {
  private readonly document: Document;
  private readonly onFailure: (uri: string) => void;
  private readonly stored = new Map<string, Stored>();
  private readonly listeners = new Set<() => void>();
  private wanted: string[] = [];
  private loading = 0;

  constructor(document: Document, onFailure: (uri: string) => void) {
    this.document = document;
    this.onFailure = onFailure;
  }

  /** Called for every picture that arrives. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** What is on screen now, the most important first. */
  want(uris: readonly string[]): void {
    const isNew = new Set(uris);
    if (this.stored.size > MOST_KEPT) {
      for (const [uri, picture] of this.stored) {
        if (picture !== 'waiting' && !isNew.has(uri)) this.stored.delete(uri);
        if (this.stored.size <= MOST_KEPT) break;
      }
    }
    this.wanted = [...isNew].filter(uri => !this.stored.has(uri)).reverse();
    this.loadNext();
  }

  get(uri: string): Stored {
    return this.stored.get(uri) ?? 'waiting';
  }

  private loadNext(): void {
    while (this.loading < MOST_AT_ONCE && this.wanted.length > 0) this.load(this.wanted.pop()!);
  }

  private load(uri: string): void {
    const image = this.document.createElement('img');
    this.loading += 1;
    this.stored.set(uri, 'waiting');
    const finish = (result: Stored) => {
      image.onload = null;
      image.onerror = null;
      this.loading -= 1;
      this.stored.set(uri, result);
      if (result === 'failed') this.onFailure(uri);
      for (const listener of [...this.listeners]) listener();
      this.loadNext();
    };
    image.decoding = 'async';
    image.onload = () => finish(image);
    image.onerror = () => finish('failed');
    image.src = uri;
  }
}

let shared: {datasetIdentity: string; pictures: CanvasPictures} | null = null;

/** The recipe pictures of one pack, kept while it is open. */
export function canvasPicturesFor(datasetIdentity: string): CanvasPictures {
  if (shared?.datasetIdentity !== datasetIdentity) {
    const pictures = new CanvasPictures(document, uri =>
      console.error('A recipe picture failed to load for the overview of the tree.', {uri}),
    );
    shared = {datasetIdentity, pictures};
  }
  return shared.pictures;
}
