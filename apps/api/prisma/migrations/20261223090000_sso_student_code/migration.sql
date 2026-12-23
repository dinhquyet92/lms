-- Mã sinh viên/cán bộ từ IdP (OIDC_CODE_CLAIM), duy nhất, để nối tài khoản SSO theo mã thay vì email
ALTER TABLE "User" ADD COLUMN "studentCode" TEXT;
CREATE UNIQUE INDEX "User_studentCode_key" ON "User"("studentCode");
