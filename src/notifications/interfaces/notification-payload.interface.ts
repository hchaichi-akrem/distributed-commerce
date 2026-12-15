import type { NotificationType } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';

export interface NotificationPayload {
  type: NotificationType;
  title: string;
  message: string;
  data?: Prisma.InputJsonObject;
  eventKey?: string;
}
