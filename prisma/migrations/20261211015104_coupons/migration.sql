-- DropIndex
DROP INDEX "Coupon_businessId_idx";

-- DropIndex
DROP INDEX "CouponRedemption_couponId_idx";

-- AlterTable: the default only fills rows that already exist; Prisma sets it from here on
ALTER TABLE "Coupon" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Coupon" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "Coupon_businessId_expiresAt_idx" ON "Coupon"("businessId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CouponRedemption_couponId_customerId_key" ON "CouponRedemption"("couponId", "customerId");

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponRedemption" ADD CONSTRAINT "CouponRedemption_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
