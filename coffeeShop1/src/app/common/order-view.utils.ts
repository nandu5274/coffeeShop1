/** Checks whether an order-item action button (e.g. 'Done' or 'Cancel') is currently in flight. */
export function isOrderItemActionPending(
  pendingMap: Record<string, string>,
  item: any,
  status?: string
): boolean {
  const key = String(item?.id ?? '');
  if (!key) {
    return false;
  }
  const activeStatus = pendingMap[key];
  return status ? activeStatus === status : Boolean(activeStatus);
}

/** Updates the matching order item status in-place within an order details status list. */
export function applyOrderItemStatusUpdate(orders: any[], orderItemResponse: any): void {
  if (!Array.isArray(orders) || !orderItemResponse) {
    return;
  }
  for (const order of orders) {
    if (order?.id == orderItemResponse.order_id && Array.isArray(order.order_items)) {
      order.order_items = order.order_items.map((item: any) =>
        item?.id == orderItemResponse.id
          ? { ...item, status: orderItemResponse.status }
          : item
      );
      return;
    }
  }
}
