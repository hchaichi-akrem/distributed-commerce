-- Keep delivery keys even when a user deletes a notification.
CREATE TABLE "NotificationDelivery" (
    "userId" INTEGER NOT NULL,
    "eventKey" TEXT NOT NULL,
    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("userId", "eventKey"),
    CONSTRAINT "NotificationDelivery_userId_fkey" FOREIGN KEY ("userId")
      REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Preserve deduplication for existing notification events without changing them.
INSERT INTO "NotificationDelivery" ("userId", "eventKey")
SELECT DISTINCT "userId", "data"->>'eventKey'
FROM "Notification"
WHERE jsonb_typeof("data"->'eventKey') = 'string'
ON CONFLICT DO NOTHING;
