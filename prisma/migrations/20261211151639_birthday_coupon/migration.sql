-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "customerId" TEXT;

-- CreateTable
CREATE TABLE "BirthdayCoupon" (
    "businessId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "active" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BirthdayCoupon_pkey" PRIMARY KEY ("businessId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Coupon_customerId_startsAt_key" ON "Coupon"("customerId", "startsAt");

-- AddForeignKey
ALTER TABLE "BirthdayCoupon" ADD CONSTRAINT "BirthdayCoupon_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

