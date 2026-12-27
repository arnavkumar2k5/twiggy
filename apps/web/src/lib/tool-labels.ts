export interface ToolDisplayMeta {
  label: string;
  runningLabel: string;
  doneLabel: string;
}

export const TOOL_DISPLAY_MAP: Record<string, ToolDisplayMeta> = {
  search_restaurants: {
    label: 'Search restaurants',
    runningLabel: 'Searching restaurants...',
    doneLabel: 'Found matching restaurants',
  },
  get_menu: {
    label: 'Load menu',
    runningLabel: 'Loading menu...',
    doneLabel: 'Menu loaded',
  },
  add_to_cart: {
    label: 'Add to cart',
    runningLabel: 'Adding item to cart...',
    doneLabel: 'Item added to cart',
  },
  view_cart: {
    label: 'View cart',
    runningLabel: 'Checking your cart...',
    doneLabel: 'Cart loaded',
  },
  preview_order: {
    label: 'Preview order',
    runningLabel: 'Preparing order preview...',
    doneLabel: 'Order preview ready',
  },
  place_order: {
    label: 'Place order',
    runningLabel: 'Placing your order...',
    doneLabel: 'Order placed',
  },
  track_order: {
    label: 'Track order',
    runningLabel: 'Fetching order status...',
    doneLabel: 'Order status updated',
  },
  cancel_order: {
    label: 'Cancel order',
    runningLabel: 'Cancelling order...',
    doneLabel: 'Order cancelled',
  },
};

export const CART_MUTATING_TOOLS = new Set(['add_to_cart', 'place_order']);
export const ORDER_MUTATING_TOOLS = new Set(['place_order', 'cancel_order']);

export function getToolDisplayMeta(toolName: string): ToolDisplayMeta {
  return (
    TOOL_DISPLAY_MAP[toolName] ?? {
      label: toolName.replace(/_/g, ' '),
      runningLabel: `Running ${toolName.replace(/_/g, ' ')}...`,
      doneLabel: `${toolName.replace(/_/g, ' ')} completed`,
    }
  );
}
