# LMS bán khóa học (bản demo)

Bản demo của nền tảng LMS theo tài liệu "Thiết kế kiến trúc nền tảng LMS bán khóa học": một ứng dụng lõi NestJS chia module, giao diện Next.js, PostgreSQL qua Prisma, hàng đợi BullMQ trên Valkey/Redis, thanh toán VNPay.

Bản này để xem tính năng, chưa dùng cho người học thật. Những gì giả lập được ghi rõ ở cuối.

## Có gì trong demo

**Ba chế độ khóa học**
- Miễn phí: đăng ký tài khoản, bấm Học ngay.
- Trả phí: mua lẻ qua VNPay hoặc chuyển khoản; mã giảm giá, kể cả mã 100%.
- Riêng tư: không hiện ở danh mục, chỉ người được cấp theo dự án, mã kích hoạt hoặc lời mời mới thấy.

**Thanh toán**
- VNPay: tạo URL có chữ ký HMAC-SHA512, IPN kiểm tra chữ ký, số tiền, khóa dòng đơn hàng, trả `RspCode` đúng tài liệu; IPN lặp lại không xử lý lại; Return URL chỉ đọc trạng thái.
- Chuyển khoản: đơn chờ, nội dung chuyển khoản là mã đơn, kế toán xác nhận trong back-office.
- Hợp đồng dự án: không qua cổng; thanh toán ghi nhận ngoài hệ thống, LMS chỉ lưu trạng thái để đối chiếu.

**Dự án doanh nghiệp (B2B)**
- Dự án gắn với đơn vị: các khóa, số suất, ngày bắt đầu và kết thúc, số hợp đồng.
- Thêm người học bằng file Excel (tạo tài khoản và gửi email đặt mật khẩu), lời mời qua email, hoặc mã kích hoạt 16 ký tự (chỉ lưu băm, dùng một lần).
- Mỗi lần kích hoạt trừ một suất, khóa dòng dự án để không vượt suất; hết hạn thì quyền học tự hết.
- Báo cáo tiến độ nhóm, xuất Excel; quản lý đơn vị chỉ thấy dự án của mình.

**Học**
- Trang học có mục lục, tiến độ, đánh dấu hoàn thành.
- Video HLS mã hóa AES-128: URL danh sách phát có chữ ký hết hạn sau 5 phút; khóa giải mã chỉ trả khi có phiên đăng nhập và còn quyền học.

**Kỹ thuật**
- Một dịch vụ cấp quyền học (`EnrollmentService`) cho mọi nguồn, cấp lũy đẳng.
- Transactional outbox: sự kiện ghi cùng giao dịch, worker đẩy sang BullMQ (`FOR UPDATE SKIP LOCKED`), mỗi bộ xử lý chạy đúng một lần (`ProcessedEvent`).
- Phiên lưu ở máy chủ (cookie httpOnly chỉ chứa token ngẫu nhiên, DB lưu băm), mật khẩu Argon2id, phân quyền theo vai trò, chống CSRF bằng header tùy biến cộng SameSite, giới hạn tần suất đăng nhập và nhập mã, helmet, kiểm tra dữ liệu đầu vào.
- Nhật ký kiểm toán cho xác nhận tiền, tạo dự án, cấp và thu hồi quyền.

## Cấu trúc

```
apps/api     NestJS 12 (ESM), Prisma 7, PostgreSQL, BullMQ
  src/modules/identity     đăng ký, đăng nhập, phiên, đặt mật khẩu
  src/modules/catalog      khóa học, chế độ truy cập
  src/modules/enrollment   dịch vụ cấp quyền học
  src/modules/learning     trang học, tiến độ, video HLS
  src/modules/commerce     đơn hàng, VNPay, chuyển khoản, mã giảm giá
  src/modules/projects     dự án B2B, Excel, lời mời, mã kích hoạt, báo cáo
  src/modules/admin        tổng quan, nhật ký, hộp thư mô phỏng
  src/worker.ts            tiến trình nền: outbox relay, xử lý sự kiện, hết hạn dự án
  prisma/                  schema, migration, dữ liệu mẫu
  scripts/smoke.mjs        kiểm thử đầu-cuối 49 bước qua HTTP
apps/web     Next.js 16: trang công khai, trang học, back-office
```

## Chạy trên máy

Cần Node 22, pnpm 10, ffmpeg (để tạo video mẫu), PostgreSQL 16 trở lên và Valkey hoặc Redis.

```bash
docker compose up -d                 # hoặc dùng PostgreSQL/Valkey có sẵn
cp apps/api/.env.example apps/api/.env   # sửa DATABASE_URL nếu cần
pnpm install
pnpm --filter @lms/api exec prisma migrate deploy
pnpm --filter @lms/api exec prisma generate
pnpm db:seed                         # dữ liệu mẫu, mật khẩu chung Demo@1234
pnpm build

# ba tiến trình
pnpm --filter @lms/api start:prod    # API, cổng 4000
pnpm --filter @lms/api start:worker  # worker
pnpm --filter @lms/web start         # web, cổng 3000

pnpm test                            # kiểm thử đơn vị (VNPay)
pnpm smoke                           # kiểm thử đầu-cuối (cần API và worker đang chạy)
```

Mở http://localhost:3000. Tài khoản mẫu (mật khẩu `Demo@1234`):

| Vai trò | Email |
|---|---|
| Người học | hocvien@demo.vn |
| Quản trị | admin@demo.vn |
| Kế toán | ketoan@demo.vn |
| Giảng viên | giangvien@demo.vn |
| Quản lý đơn vị ABC | quanly@abc.vn |

Mã kích hoạt thử: `ABCD-EFGH-JKLM-2028`, `ABCD-EFGH-JKLM-2029`. Mã giảm giá: `GIAM20`, `TANG100`.

## Những gì đang giả lập

- **VNPay**: mặc định `VNPAY_MODE=mock`, trang `/mock-vnpay` đóng vai cổng: nhận URL có chữ ký, gọi IPN về API bằng HTTP với tham số ký thật, rồi chuyển về Return URL. Có mã TMN và Hash Secret sandbox thì đặt `VNPAY_MODE=sandbox` cùng `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, và đăng ký IPN URL `https://<api>/payments/vnpay/ipn` với VNPay; API phải có địa chỉ công khai để VNPay gọi được.
- **Email**: worker ghi vào bảng `OutgoingEmail`, xem ở back-office mục Hộp thư mô phỏng.
- **Kho file**: video lưu ở thư mục `storage/` cục bộ. Trên máy Dell dùng UniMinIO (giao diện S3) cho demo, SeaweedFS hoặc Garage khi chạy thật.
- **Hóa đơn điện tử**: worker mới ghi log ở bước Billing, chưa nối nhà cung cấp.
- **Back-office** nằm chung ứng dụng web ở `/admin`; API vẫn kiểm tra vai trò ở mọi lời gọi. Khi chạy thật tách riêng sau VPN.
- Chưa có: phiên bản khóa học (CourseVersion), bài kiểm tra, chứng chỉ, soạn bài trong back-office, chuyển mã video tự động, đối soát VNPay hằng ngày, CDN.
