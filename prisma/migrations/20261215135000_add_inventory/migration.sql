-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('INITIAL', 'RESTOCK', 'RESERVATION', 'RELEASE', 'DEDUCTION', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "StockReservationStatus" AS ENUM ('RESERVED', 'RELEASED', 'DEDUCTED');

-- CreateTable
CREATE TABLE "Inventory" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "reservedQuantity" INTEGER NOT NULL DEFAULT 0,
    "lowStockThreshold" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Inventory_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Inventory_quantity_check" CHECK ("quantity" >= 0),
    CONSTRAINT "Inventory_reservedQuantity_check" CHECK ("reservedQuantity" >= 0),
    CONSTRAINT "Inventory_reserved_lte_quantity_check" CHECK ("reservedQuantity" <= "quantity")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "referenceId" INTEGER,
    "reason" TEXT,
    "createdBy" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockReservation" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "StockReservationStatus" NOT NULL DEFAULT 'RESERVED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockReservation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockReservation_quantity_check" CHECK ("quantity" > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "Inventory_productId_key" ON "Inventory"("productId");
CREATE INDEX "Inventory_quantity_idx" ON "Inventory"("quantity");
CREATE INDEX "StockMovement_productId_createdAt_idx" ON "StockMovement"("productId", "createdAt");
CREATE INDEX "StockMovement_type_idx" ON "StockMovement"("type");
CREATE INDEX "StockMovement_referenceId_idx" ON "StockMovement"("referenceId");
CREATE UNIQUE INDEX "StockReservation_orderId_productId_key" ON "StockReservation"("orderId", "productId");
CREATE INDEX "StockReservation_orderId_status_idx" ON "StockReservation"("orderId", "status");
CREATE INDEX "StockReservation_productId_status_idx" ON "StockReservation"("productId", "status");

-- AddForeignKeys
ALTER TABLE "Inventory" ADD CONSTRAINT "Inventory_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Safe staged initialization:
-- Copy existing Product.stock once; never overwrite an Inventory row on retry.
-- Existing order creation decremented Product.stock, so no active reservations are fabricated.
INSERT INTO "Inventory" ("productId", "quantity", "reservedQuantity", "lowStockThreshold", "updatedAt")
SELECT p."id", GREATEST(p."stock", 0), 0, 5, CURRENT_TIMESTAMP
FROM "Product" p
WHERE NOT EXISTS (SELECT 1 FROM "Inventory" i WHERE i."productId" = p."id")
ON CONFLICT ("productId") DO NOTHING;

-- Create INITIAL movements only for Inventory rows initialized by this migration.
INSERT INTO "StockMovement" ("productId", "type", "quantity", "reason", "createdAt")
SELECT p."id", 'INITIAL', GREATEST(p."stock", 0), 'Migrated existing Product.stock; legacy reservations are not fabricated', CURRENT_TIMESTAMP
FROM "Product" p
WHERE EXISTS (SELECT 1 FROM "Inventory" i WHERE i."productId" = p."id")
  AND NOT EXISTS (
    SELECT 1 FROM "StockMovement" m
    WHERE m."productId" = p."id" AND m."type" = 'INITIAL'
  );
