export const NOTIFICATION_EVENTS = {
  ORDER_CREATED: 'notification.order.created',
  ORDER_STATUS_CHANGED: 'notification.order.status_changed',
  PAYMENT_PROCESSED: 'notification.payment.processed',
  LOW_STOCK: 'notification.inventory.low_stock',
} as const;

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
