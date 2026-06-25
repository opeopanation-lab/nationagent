-- CreateTable
CREATE TABLE "MarketplaceApp" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "manifestUrl" TEXT NOT NULL,
    "manifest" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "installedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MarketplaceApp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "MarketplaceApp_userId_idx" ON "MarketplaceApp"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketplaceApp_userId_slug_key" ON "MarketplaceApp"("userId", "slug");
