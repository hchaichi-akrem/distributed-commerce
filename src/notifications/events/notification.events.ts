export const NOTIFICATION_EVENTS = {
  ORDER_CREATED: 'notification.order.created',
  ORDER_STATUS_CHANGED: 'notification.order.status_changed',
  SHIPMENT_STATUS_CHANGED: 'notification.shipment.status_changed',
  PAYMENT_PROCESSED: 'notification.payment.processed',
  LOW_STOCK: 'notification.inventory.low_stock',
} as const;

export interface ShipmentNotificationEvent {
  shipmentId: number;
  historyId: number;
  orderId: number;
  userId: number;
  status:
    | 'PENDING'
    | 'READY_FOR_SHIPMENT'
    | 'SHIPPED'
    | 'IN_TRANSIT'
    | 'OUT_FOR_DELIVERY'
    | 'DELIVERED'
    | 'FAILED'
    | 'RETURNED'
    | 'CANCELLED';
  trackingNumber: string;
  note?: string;
}

export interface OrderNotificationEvent {
  orderId: number;
  userId: number;
  status:
    | 'PENDING'
    | 'CONFIRMED'
    | 'PROCESSING'
    | 'SHIPPED'
    | 'DELIVERED'
    | 'CANCELLED';
}

export interface PaymentNotificationEvent {
  paymentId: number;
  orderId: number;
  userId: number;
  status: 'SUCCEEDED' | 'FAILED';
}

export interface LowStockNotificationEvent {
  productId: number;
  movementId: number;
  productName?: string;
  availableQuantity: number;
  lowStockThreshold: number;
}
