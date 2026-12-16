BEGIN;

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_CREATED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_SHIPPED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_IN_TRANSIT';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_OUT_FOR_DELIVERY';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_DELIVERED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_FAILED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_RETURNED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SHIPMENT_CANCELLED';

CREATE TYPE "ShipmentStatus" AS ENUM (
  'PENDING',
  'READY_FOR_SHIPMENT',
  'SHIPPED',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'FAILED',
  'RETURNED',
  'CANCELLED'
);

CREATE TABLE "Shipment" (
  "id" SERIAL NOT NULL,
  "orderId" INTEGER NOT NULL,
  "trackingNumber" TEXT NOT NULL,
  "carrier" TEXT NOT NULL,
  "status" "ShipmentStatus" NOT NULL DEFAULT 'PENDING',
  "shippingAddress" JSONB NOT NULL,
  "estimatedDeliveryAt" TIMESTAMP(3),
  "shippedAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Shipment_orderId_key" ON "Shipment"("orderId");
CREATE UNIQUE INDEX "Shipment_trackingNumber_key" ON "Shipment"("trackingNumber");
CREATE INDEX "Shipment_status_idx" ON "Shipment"("status");
CREATE INDEX "Shipment_carrier_idx" ON "Shipment"("carrier");
CREATE INDEX "Shipment_createdAt_idx" ON "Shipment"("createdAt");
CREATE INDEX "Shipment_orderId_idx" ON "Shipment"("orderId");

ALTER TABLE "Shipment"
  ADD CONSTRAINT "Shipment_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ShipmentStatusHistory" (
  "id" SERIAL NOT NULL,
  "shipmentId" INTEGER NOT NULL,
  "previousStatus" "ShipmentStatus",
  "newStatus" "ShipmentStatus" NOT NULL,
  "note" TEXT,
  "changedBy" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShipmentStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ShipmentStatusHistory_shipmentId_createdAt_idx"
  ON "ShipmentStatusHistory"("shipmentId", "createdAt");
CREATE INDEX "ShipmentStatusHistory_changedBy_idx"
  ON "ShipmentStatusHistory"("changedBy");

ALTER TABLE "ShipmentStatusHistory"
  ADD CONSTRAINT "ShipmentStatusHistory_shipmentId_fkey"
  FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ShipmentStatusHistory"
  ADD CONSTRAINT "ShipmentStatusHistory_changedBy_fkey"
  FOREIGN KEY ("changedBy") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
