# LMS bán khóa học (bản demo)

Bản demo của nền tảng LMS theo tài liệu "Thiết kế kiến trúc nền tảng LMS bán khóa học": một ứng dụng lõi NestJS chia module, trang học viên và back-office bằng Next.js, PostgreSQL qua Prisma, hàng đợi BullMQ trên Valkey/Redis, thanh toán VNPay.

Bản này để xem tính năng, chưa dùng cho người học thật. Những gì giả lập được ghi rõ ở cuối. Kế hoạch và rà soát chi tiết ở [docs/KE-HOACH.md](docs/KE-HOACH.md).

## Có gì trong demo

**Trang học viên** (cổng 3000, dựng ở máy chủ cho SEO)
- Trang chủ, tìm kiếm có bộ lọc lĩnh vực, trình độ, giá; tìm được khi gõ không dấu hoặc sai chính tả nhẹ (unaccent và trigram của PostgreSQL).
- Trang khóa học: mục tiêu, yêu cầu, nội dung theo chương, bài học thử, dữ liệu cấu trúc Course (JSON-LD), sitemap.
- Giỏ hàng nhiều khóa, combo giá ưu đãi, thanh toán VNPay hoặc chuyển khoản có mã VietQR, mã giảm giá, xuất hóa đơn công ty; đơn hết hạn có nút thanh toán lại.
- Khóa của tôi: tiếp tục bài đang học, phần trăm hoàn thành, chứng chỉ.
- Trang học kiểu Udemy: video HLS có hình mờ email người học, phụ đề và bản chép lời bấm để tua, xem tiếp từ chỗ dừng, mục lục có tiến độ, bài đọc có định dạng, tài liệu đính kèm tải về, ghi chú theo giây, hỏi đáp, bài kiểm tra tính giờ với 7 loại câu (một đáp án, nhiều đáp án, đúng sai, điền khuyết, ghép đôi, sắp xếp, tự luận ngắn), bài tập nộp tệp hoặc bài viết, xem điểm và nhận xét, xin phúc khảo, trang Điểm của tôi.
- Điều kiện mở bài: học tuần tự, bài tiên quyết, chương mở theo ngày; bài chưa mở hiện lý do.
- Hoàn thành bài do máy chủ quyết định: video phải xem thật đủ tỉ lệ giảng viên đặt (mặc định 90%, tua tới không được tính); bài đọc có thể đặt thời gian đọc tối thiểu.
- Nhật ký học tập theo xAPI 1.0.3 (mở bài, hoàn thành, làm bài, đạt, chưa đạt), học viên tải được trong dữ liệu cá nhân.
- Tài khoản: quản lý thiết bị đăng nhập (tối đa 3), tải dữ liệu cá nhân, yêu cầu xóa tài khoản.
- Tiếp cận theo WCAG 2.2 AA: dùng được hoàn toàn bằng bàn phím, có liên kết bỏ qua tới nội dung, dàn lại ở màn hình 320px, bài kiểm tra tính giờ có thể được cộng thêm thời gian cho người cần hỗ trợ (kiểm tra bằng axe-core trên 40 trang).
- Bài dạng gói SCORM 1.2, SCORM 2004 hoặc cmi5 chạy trong khung, giữ vị trí học lần sau.
- Công thức toán trong bài đọc: viết LaTeX (`$...$`, `$$...$$`) trong Markdown, máy chủ dựng bằng KaTeX (có MathML cho trình đọc màn hình), trình soạn có nút chèn và xem trước. Dùng được cả trong câu hỏi, đáp án và giải thích của bài kiểm tra.
- Tra cứu chứng chỉ công khai bằng mã hoặc mã QR in trên PDF; mỗi chứng chỉ có huy hiệu số Open Badges 3.0 đã ký, tải về được.

**Back-office** (ứng dụng riêng, cổng 3001, khi chạy thật đặt sau VPN)
- Tổng quan: doanh thu 30 ngày, việc cần làm (chuyển khoản chờ xác nhận, giao dịch lệch, câu hỏi chưa trả lời, yêu cầu xóa dữ liệu).
- Khóa học: trình soạn chương, bài video, bài đọc (Markdown có thanh công cụ, chèn ảnh, xem trước), bài kiểm tra, tài liệu đính kèm; đổi thứ tự chương, chuyển bài giữa các chương; điều kiện hoàn thành từng bài; bài kiểm tra 7 loại câu, xáo đề, điểm từng phần, rút đề từ ngân hàng câu hỏi theo nhãn và độ khó; ngân hàng câu hỏi nhập, xuất QTI 3.0 (nhận cả QTI 2.1) và Excel, thống kê tỉ lệ làm đúng; bài tập chấm theo tiêu chí; trọng số điểm, bài tiên quyết, học tuần tự, hẹn ngày mở chương, điểm tổng tối thiểu để nhận chứng chỉ; sổ điểm tải Excel; đặt giá và chế độ truy cập; xuất bản thành phiên bản không đổi, xem lịch sử phiên bản; nhật ký học tập của khóa, tải statement xAPI.
- Học liệu theo chuẩn: tải gói SCORM 1.2, 2004, cmi5 vào bài; xuất, nhập khóa dạng Common Cartridge 1.3 (.imscc); tài liệu thư viện số đi theo gói dưới dạng liên kết web (không chép tệp), công thức đi theo dạng MathML; khi nhập, MathML (kể cả không có chú thích LaTeX) được đổi lại thành LaTeX.
- Liên thông thư viện số DSpace: giảng viên tìm tài liệu trên thư viện (REST API của DSpace 7 trở lên, hoặc OAI-PMH với DSpace 5, 6) và gắn vào bài kèm ghi chú, bắt buộc đọc; học viên xem Dublin Core, mở tài liệu trên thư viện theo đúng quyền thư viện đặt, có danh mục tài liệu cả khóa; nhật ký xAPI ghi lượt xem tài liệu.
- Nối UniLib: chỉ cần địa chỉ cổng thư viện (`LIBRARY_UNILIB_URL`), LMS tự đọc `/.well-known/unilib`; khi thư viện đổi danh mục học liệu của học phần, giảng viên thấy tài liệu mới gợi ý gắn vào bài (webhook `readinglist.updated`, LMS không tự gắn); bài gói SCORM, cmi5 nhập được gói từ thư viện.
- Kết nối LTI 1.3 Advantage: Moodle, Canvas, Blackboard nhúng khóa của LMS, giáo viên chọn khóa bằng Deep Linking, điểm tự gửi về sổ điểm của nền tảng, danh sách lớp đồng bộ.
- Kho xAPI (LRS) 1.0.3 có khóa truy cập cho hệ thống bên ngoài; tùy chọn chuyển nhật ký học tập sang LRS khác.
- Thư viện video: tải lên (kho S3: trình duyệt gửi thẳng lên kho), worker chuyển mã HLS 360p và 720p, mã hóa AES-128; thêm phụ đề WebVTT hoặc SRT theo ngôn ngữ.
- Chấm bài: chấm câu tự luận, chấm bài tập theo tiêu chí, giải quyết phúc khảo.
- Hỏi đáp: trả lời câu hỏi của học viên.
- Đơn hàng, hóa đơn, nhật ký: phân trang, lọc theo trạng thái, cách trả, mã đơn hay email, khoảng ngày; xác nhận chuyển khoản, hoàn tiền (thu hồi quyền học, chứng chỉ, huy hiệu).
- Mã giảm giá (phần trăm hoặc số tiền, đơn tối thiểu, theo khóa, theo thời gian, số lượt), combo khóa học, báo cáo doanh thu theo ngày, tháng và theo khóa, tải Excel.
- Giao dịch ngân hàng: nhận báo có tiền về từ SePay, tự ghi nhận đơn chuyển khoản đúng mã và số tiền, khoản chưa khớp để kế toán gắn tay.
- Đối soát VNPay: chạy theo ngày, xem giao dịch lệch, ghi nhận thanh toán theo kết quả tra cứu cổng.
- Hóa đơn điện tử, dự án doanh nghiệp (báo cáo tiến độ, nhập Excel, lời mời, mã kích hoạt), người dùng và vai trò, yêu cầu dữ liệu cá nhân, hộp thư mô phỏng, nhật ký thao tác.
- Mỗi vai trò chỉ thấy phần của mình: giảng viên (nội dung), kế toán (bán hàng), quản lý đơn vị (dự án của đơn vị), quản trị (tất cả).

**Ba chế độ khóa học**
- Miễn phí: đăng ký tài khoản, bấm Học ngay.
- Trả phí: mua lẻ qua VNPay hoặc chuyển khoản; mã giảm giá, kể cả mã 100%.
- Riêng tư: không hiện ở danh mục, chỉ người được cấp theo dự án, mã kích hoạt hoặc lời mời mới thấy.

**Thanh toán**
- VNPay: URL có chữ ký HMAC-SHA512; IPN kiểm tra chữ ký, số tiền, khóa dòng đơn hàng, trả `RspCode` đúng tài liệu; IPN lặp lại không xử lý lại; Return URL chỉ đọc trạng thái.
- Đơn có hạn thanh toán (VNPay 15 phút, chuyển khoản 3 ngày), hết hạn thì nhả lượt mã giảm giá. Mã giảm giá trừ lượt bằng câu lệnh có điều kiện nên không vượt số lượt khi nhiều người dùng cùng lúc.
- Chuyển khoản: mã VietQR (chuẩn EMVCo của NAPAS) sinh tại chỗ, có sẵn số tiền và nội dung là mã đơn; tự ghi nhận qua webhook SePay khi bật, không thì kế toán xác nhận.
- Giá combo và mã giảm chia về từng dòng đơn, nên báo cáo theo khóa cộng lại bằng tiền thu thật.
- Đối soát: mỗi sáng worker tra từng đơn VNPay của ngày hôm trước ở phía cổng (querydr) và ghi lại chỗ lệch.
- Hoàn tiền: ghi bút toán âm, thu hồi quyền học, phát sự kiện cho các bước sau.
- Hợp đồng dự án: không qua cổng; LMS lưu trạng thái đã thanh toán để đối chiếu.

**Dự án doanh nghiệp (B2B)**
- Dự án gắn với đơn vị: các khóa, số suất, ngày bắt đầu và kết thúc, số hợp đồng.
- Thêm người học bằng file Excel (tạo tài khoản, gửi email đặt mật khẩu), lời mời qua email, hoặc mã kích hoạt 16 ký tự (chỉ lưu băm, dùng một lần).
- Mỗi lần kích hoạt trừ một suất, khóa dòng dự án để không vượt suất; hết hạn thì quyền học tự hết.
- Báo cáo tiến độ nhóm theo phiên bản khóa đang bán, xuất Excel; quản lý đơn vị chỉ thấy dự án của mình.

**Học, kiểm tra, chứng chỉ**
- Phiên bản khóa học: giảng viên sửa bản nháp, xuất bản tạo phiên bản mới; người đang học không bị ảnh hưởng khi đang soạn, tiến độ giữ nguyên qua các phiên bản.
- Nhịp tiến độ xem video mỗi 15 giây ghi vào Valkey, worker gộp xuống PostgreSQL mỗi 30 giây.
- Bài kiểm tra: giờ tính ở máy chủ, tự lưu, nộp lũy đẳng, đáp án không gửi về trình duyệt trước khi nộp, giới hạn số lượt.
- Hoàn thành khóa thì worker cấp chứng chỉ PDF tiếng Việt có mã QR và gửi email.
- Video HLS mã hóa AES-128: URL có chữ ký hết hạn sau 5 phút, khóa giải mã chỉ trả khi có phiên đăng nhập và còn quyền học.

**Kỹ thuật**
- Một dịch vụ cấp quyền học (`EnrollmentService`) cho mọi nguồn, cấp lũy đẳng.
- Transactional outbox: sự kiện ghi cùng giao dịch, worker đẩy sang BullMQ (`FOR UPDATE SKIP LOCKED`), mỗi bộ xử lý chạy đúng một lần (`ProcessedEvent`). Việc lỗi hết số lần thử vào hàng chờ lỗi, quản trị chạy lại được; việc kẹt tự phát lại; trang quản trị báo khi worker không chạy.
- Adapter cho dịch vụ bên ngoài: cổng thanh toán, email (hộp thư mô phỏng hoặc SMTP), kho file (thư mục, hoặc S3: SeaweedFS khi chạy thật, UniMinIO, AWS S3), hóa đơn điện tử.
- Phiên lưu ở máy chủ (cookie httpOnly `__Host-` chỉ chứa token ngẫu nhiên, DB lưu băm), tối đa 3 thiết bị, mật khẩu Argon2id (chặn mật khẩu phổ biến), phân quyền theo vai trò, chống CSRF bằng header tùy biến cộng SameSite, giới hạn tần suất theo tài khoản (bộ đếm trong Valkey), khóa đăng nhập 15 phút sau 10 lần sai, helmet, kiểm tra dữ liệu đầu vào.
- Xác thực hai lớp TOTP cho nhân viên (bắt buộc khi chạy thật, phiên 12 giờ), xác minh email trước khi đăng nhập (trang đăng ký không lộ email nào đã có tài khoản), quên và đổi mật khẩu (đăng xuất các thiết bị khác).
- Luồng tiền: mỗi người một đơn chờ cho một khóa, đơn trả trùng được đánh dấu để hoàn; chuyển khoản cần số tiền, mã giao dịch ngân hàng và hai người (ghi nhận, duyệt), không tự xác nhận đơn của mình; mã giảm giá giới hạn lượt theo người; tra cứu VNPay kiểm chữ ký phản hồi; hóa đơn có dòng chiết khấu, thuế suất, hủy khi hoàn tiền.
- Nhập tệp zip (gói SCORM, Common Cartridge, QTI, Excel) đếm dung lượng giải nén thật, không tin số liệu tệp tự khai; LTI chỉ mở khóa quản trị chọn cho từng nền tảng và không gọi ra địa chỉ nội bộ.
- Dữ liệu cá nhân theo Luật 91/2025: người học tải toàn bộ dữ liệu của mình (mọi bảng, kể cả bài làm, nhật ký xAPI, tài khoản LTI, thư đã gửi); yêu cầu xóa được quản trị ẩn danh hóa trên mọi bảng, thu hồi chứng chỉ và huy hiệu, giữ chứng từ kế toán.
- Nhật ký kiểm toán chỉ ghi thêm (trigger chặn sửa, xóa) cho đăng nhập, xác nhận tiền, hoàn tiền, đối soát, xuất bản khóa, dự án, đổi vai trò, xóa dữ liệu.
- Tài liệu API OpenAPI ở `/docs`.

## Cấu trúc

```
apps/api       NestJS 12 (ESM), Prisma 7, PostgreSQL, BullMQ
  src/modules/identity     đăng ký, đăng nhập, đăng nhập một lần (OIDC, WSO2), phiên, thiết bị, dữ liệu cá nhân
  src/modules/catalog      danh mục, tìm kiếm, soạn khóa học, phiên bản
  src/modules/enrollment   dịch vụ cấp quyền học
  src/modules/learning     trang học, tiến độ, video HLS, ghi chú, hỏi đáp, bài kiểm tra, chứng chỉ
  src/modules/media        tải video, chuyển mã HLS
  src/modules/commerce     đơn hàng, VNPay, chuyển khoản, VietQR, hoàn tiền, đối soát, hóa đơn
  src/modules/projects     dự án B2B, Excel, lời mời, mã kích hoạt, báo cáo
  src/modules/admin        tổng quan, người dùng, hỏi đáp, nhật ký, hộp thư mô phỏng
  src/modules/assessment   ngân hàng câu hỏi, QTI, Excel, chấm tay, sổ điểm, phúc khảo
  src/modules/packages     gói SCORM 1.2, 2004, cmi5: đọc gói, trang bọc API, lưu cmi
  src/modules/xapi         kho xAPI (LRS), cmi5, chuyển sang LRS ngoài
  src/modules/lti          LTI 1.3: OIDC, Deep Linking, AGS, NRPS
  src/modules/cartridge    xuất, nhập Common Cartridge
  src/modules/library      thư viện số DSpace: REST API, OAI-PMH
  src/modules/badges       huy hiệu Open Badges 3.0
  src/adapters/            thanh toán, email, kho file, hóa đơn điện tử, VietQR
  src/worker.ts            tiến trình nền: outbox, chuyển mã, chứng chỉ, hóa đơn, tiến độ, hết hạn, đối soát
  prisma/                  schema, migration, dữ liệu mẫu
  scripts/smoke.mjs        kiểm thử đầu-cuối 642 bước qua HTTP
  scripts/sso-smoke.mjs    kiểm thử đăng nhập một lần (OIDC) với IdP giả lập thay WSO2
apps/e2e       Playwright: kiểm thử giao diện trên trình duyệt thật (trang công khai, học viên, back-office, phân quyền, mua qua VNPay giả lập)
apps/web       Next.js 16: trang học viên (cổng 3000)
apps/admin     Next.js 16: back-office (cổng 3001)
packages/ui    giao diện dùng chung: màu, phông Be Vietnam Pro, nút, bảng, ảnh bìa khóa học
apps/api/samples          gói SCORM 1.2 và cmi5 mẫu để thử
deploy/nginx   cấu hình Nginx: trang học viên công khai, back-office chỉ mạng nội bộ, miền nội dung gói riêng
deploy/backup  sao lưu mã hóa ra ngoài máy và khôi phục thử hằng tuần (systemd timer)
deploy/monitoring  Prometheus, Alertmanager, Grafana: 17 cảnh báo, bảng LMS: vận hành
deploy/load    kịch bản thử tải k6
.github/workflows/ci.yml  CI: kiểm thử đơn vị và đầu-cuối trên PostgreSQL 17 và 18, dựng và chạy thử bốn image
Dockerfile     bốn image Node 24 có healthcheck: api, worker, web, admin
```

## Chạy trên máy

Cần Node 24, pnpm 10, ffmpeg (chuyển mã video), phông DejaVu (chứng chỉ PDF), PostgreSQL 16 trở lên (CI chạy 17 và 18) và Valkey hoặc Redis.

```bash
docker compose up -d postgres valkey     # hoặc dùng PostgreSQL/Valkey có sẵn
cp apps/api/.env.example apps/api/.env   # sửa DATABASE_URL nếu cần
pnpm install
pnpm --filter @lms/api exec prisma generate
pnpm --filter @lms/api exec prisma migrate deploy
pnpm db:seed                             # dữ liệu mẫu, mật khẩu chung Demo@1234
pnpm build

# bốn tiến trình
pnpm --filter @lms/api start:prod        # API, cổng 4000
pnpm --filter @lms/api start:worker      # worker
DEMO_MODE=on pnpm --filter @lms/web start     # trang học viên, cổng 3000
DEMO_MODE=on pnpm --filter @lms/admin start   # back-office, cổng 3001

pnpm test                                # kiểm thử đơn vị: VNPay, chấm điểm, VietQR
pnpm smoke                               # kiểm thử đầu-cuối (cần API và worker, chạy trên dữ liệu mẫu vừa nạp)
# Kiểm thử đầu-cuối cần thêm trong .env của API và worker: các biến BANK_* như .env.example,
# XAPI_FORWARD_ENDPOINT=http://127.0.0.1:4950/xapi/ XAPI_FORWARD_KEY=k XAPI_FORWARD_SECRET=s XAPI_FORWARD_MS=3000,
# LTI_GRADE_SYNC_MS=3000, LTI_ALLOW_INSECURE=on (nền tảng LTI và LRS giả lập chạy ở 127.0.0.1) và JOB_ATTEMPTS=2
# (để thử hàng chờ lỗi nhanh), LIBRARY_DSPACE_URL=http://127.0.0.1:4970/server (thư viện DSpace giả lập).
# Máy chạy kiểm thử cần lệnh psql.

pnpm e2e                                 # kiểm thử giao diện bằng Playwright (cần cả bốn tiến trình và dữ liệu mẫu vừa nạp)
# Nạp lại dữ liệu mẫu thì xóa thư mục storage/ trước: khóa giải mã video chỉ nằm trong cơ sở dữ liệu.
```

Chạy đủ bộ bằng Docker (có Nginx phía trước): xem hướng dẫn ở đầu `docker-compose.yml`. Mỗi lần đẩy lên `main` hoặc `develop` và mỗi pull request, GitHub Actions chạy lại toàn bộ kiểm thử và dựng bốn image (tab **Actions** của repo).

API có `GET /health` (còn sống), `GET /health/ready` (cơ sở dữ liệu, Valkey, kho file, worker) và `GET /metrics` (Prometheus); ba đường này chỉ mở trong mạng nội bộ.

Mở http://localhost:3000 (học viên) và http://localhost:3001 (back-office). Tài khoản mẫu, mật khẩu `Demo@1234` (trang đăng nhập chỉ hiện nút đăng nhập nhanh khi `DEMO_MODE=on`):

| Vai trò | Email | Vào đâu |
|---|---|---|
| Người học | hocvien@demo.vn | trang học viên |
| Quản trị | admin@demo.vn | back-office, toàn quyền |
| Kế toán | ketoan@demo.vn | back-office: đơn hàng, đối soát, hóa đơn |
| Giảng viên | giangvien@demo.vn | back-office: khóa học, video, hỏi đáp |
| Quản lý đơn vị ABC | quanly@abc.vn | back-office: dự án của ABC |

Mã kích hoạt thử: `ABCD-EFGH-JKLM-2028`, `ABCD-EFGH-JKLM-2029`. Mã giảm giá: `GIAM20`, `TANG100`. Lời mời thử: `/invite/demo-invite-token`.

## Chế độ demo và chạy thật

- `DEMO_MODE=on` bật cổng VNPay giả lập, nút đăng nhập tài khoản mẫu và dải "Bản demo" trên trang học viên. Mặc định tắt.
- Khi `NODE_ENV=production` (các image Docker), phải đặt `DEPLOY_ENV` là `demo`, `staging` hoặc `production`. API và worker dừng ngay lúc khởi động nếu thiếu `MEDIA_SIGNING_SECRET`, `MEDIA_MASTER_KEY`, `VNPAY_HASH_SECRET`, nếu khóa còn là giá trị mẫu, hoặc nếu cấu hình không khớp `DEPLOY_ENV`: chỉ `demo` được bật `DEMO_MODE` và cổng giả lập; `production` bắt buộc VNPay thật, email SMTP, hóa đơn không phải giả lập và xác thực hai lớp cho nhân viên. Tạo khóa bằng `openssl rand -hex 32`.
- Nginx ghi header `X-LMS-Edge` theo tên miền: API chỉ phục vụ API quản trị qua tên miền quản trị, nội dung gói SCORM và kho xAPI qua tên miền nội dung.
- Khi có người học thật: tắt `DEMO_MODE`, không nạp dữ liệu mẫu (`db:seed` tạo các tài khoản mật khẩu `Demo@1234`), đặt `WEB_ORIGIN` là địa chỉ https.
- `CONTENT_ORIGIN` là miền chạy nội dung gói SCORM, cmi5 và kho xAPI. Chạy thật phải là https và khác tên miền trang học, nếu không API dừng lúc khởi động, vì mã trong gói do bên ngoài soạn.
- `MEDIA_MASTER_KEY` mã hóa khóa giải mã của từng video trong cơ sở dữ liệu. Cần sao lưu khóa này ở nơi an toàn: mất khóa thì phải chuyển mã lại toàn bộ video.

## Những gì đang giả lập

- **VNPay**: mặc định `VNPAY_MODE=mock`, trang `/mock-vnpay` đóng vai cổng: nhận URL có chữ ký, gọi IPN về API bằng HTTP với tham số ký thật, rồi chuyển về Return URL. Đối soát dùng sổ giao dịch giả lập. Có mã TMN và Hash Secret sandbox thì đặt `VNPAY_MODE=sandbox` (đối soát gọi API querydr thật) cùng `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, và đăng ký IPN URL `https://<tên miền>/api/payments/vnpay/ipn` với VNPay.
- **Email**: `EMAIL_DRIVER=mailbox` ghi vào bảng `OutgoingEmail`, xem ở back-office mục Hộp thư mô phỏng. Đặt `smtp` cùng các biến `SMTP_*` để gửi thật.
- **Kho file**: chạy bằng pnpm thì lưu ở thư mục `storage/`. Docker compose dùng SeaweedFS (dịch vụ `seaweedfs`) làm kho mặc định khi chạy thật. Đặt `STORAGE_DRIVER=s3` cùng `S3_*` để dùng kho S3 khác (UniMinIO cho demo trên máy Dell, AWS S3). Hướng dẫn cài đặt, mục 5.
- **Hóa đơn điện tử**: nhà cung cấp mô phỏng sinh số hóa đơn và mã tra cứu. Khi có hợp đồng với VNPT Invoice, Viettel hoặc MISA thì viết thêm một adapter.
- **Tài khoản ngân hàng** trên mã VietQR là số mẫu. Webhook SePay đã thử theo định dạng SePay công bố, chưa thử với SePay thật.

Chưa làm, theo kế hoạch: Row Level Security của PostgreSQL (làm khi chốt tài khoản CSDL trên máy Dell), chọn nhà cung cấp CDN (mã đã hỗ trợ `MEDIA_CDN_BASE`), VPN, hoàn một phần tiền, ứng dụng di động (ngoài giai đoạn đầu). SCORM, cmi5, LTI, Common Cartridge, Open Badges đã làm nhưng mới thử với nền tảng giả lập, chưa thử với Moodle hay Canvas thật.
