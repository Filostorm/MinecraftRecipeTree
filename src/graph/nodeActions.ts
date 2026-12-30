import {useRef} from 'react';
import {Platform, type GestureResponderEvent} from 'react-native';
import type {ItemTreeNode} from './model';

/** Where on the page a node was right-clicked or held, for the menu that opens there. */
export interface NodeActionPointer {
  clientX?: number;
  clientY?: number;
  pageX?: number;
  pageY?: number;
}

type NodeActionEvent = GestureResponderEvent | (NodeActionPointer & {
  nativeEvent?: NodeActionPointer;
  preventDefault?: () => void;
  stopPropagation?: () => void;
});

function nodeActionPointer(event?: NodeActionEvent): NodeActionPointer | undefined {
  if (!event) return undefined;
  const native = 'nativeEvent' in event ? event.nativeEvent : undefined;
  const source = (native ?? event) as NodeActionPointer;
  return {
    clientX: source.clientX,
    clientY: source.clientY,
    pageX: source.pageX,
    pageY: source.pageY,
  };
}

/** How deep in the tree a node sits, as reported with taps. */
export function nodeDepthBucket(
  node: ItemTreeNode,
): 'root' | 'depth-1' | 'depth-2' | 'depth-3-plus' {
  if (node.id === 'root' || node.ancestors.length === 0) return 'root';
  if (node.ancestors.length === 1) return 'depth-1';
  if (node.ancestors.length === 2) return 'depth-2';
  return 'depth-3-plus';
}

/**
 * Taps, long presses and right clicks on one node. A long press also ends in a press, which must
 * not then act on the node as a tap.
 */
export function useNodeActionHandlers(
  onPress: () => void,
  onActions: (pointer?: NodeActionPointer) => void,
) {
  const longPressedRef = useRef(false);
  const press = () => {
    if (longPressedRef.current) {
      longPressedRef.current = false;
      return;
    }
    onPress();
  };
  const longPress = (event: GestureResponderEvent) => {
    longPressedRef.current = true;
    onActions(nodeActionPointer(event));
  };
  const contextMenuProps =
    Platform.OS === 'web'
      ? ({
          onContextMenu: (event: NodeActionEvent) => {
            event.preventDefault?.();
            event.stopPropagation?.();
            onActions(nodeActionPointer(event));
          },
        } as object)
      : {};
  return {press, longPress, contextMenuProps};
}
