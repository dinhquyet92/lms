# Hướng dẫn cài đặt LMS lên hạ tầng thật

Cập nhật 22/12/2026, theo mã ở nhánh `main`. Tài liệu này chỉ mô tả những gì mã hiện có hỗ trợ. Phần nào mã chưa có thì ghi rõ là chưa có.

> Lưu ý trước khi làm: bốn image Docker (`api`, `worker`, `web`, `admin`) được dựng và chạy thử trên Node 24 (22/12/2026), và CI trên GitHub Actions dựng lại chúng ở mỗi lần đẩy mã. Image `api` có ffmpeg chỉ dựng được ở nơi tải được gói Debian (CI có, máy thử của Claude không). Kho file SeaweedFS 4.59 (mặc định từ 22/12/2026) đã chạy thử với toàn bộ kiểm thử đầu-cuối, tải thẳng qua Nginx và sao lưu trên máy thử. Sao lưu, giám sát và cảnh báo mới chạy thử trên máy thử, chưa chạy trên máy Dell. Hãy dựng thử trên một máy thử trước khi dựng trên máy thật.

## 1. Thành phần

| Thành phần | Vai trò | Cổng nội bộ |
|---|---|---|
| `api` | NestJS, mọi nghiệp vụ, IPN VNPay, phát video HLS | 4000 |
| `worker` | Đẩy sự kiện, chuyển mã video (ffmpeg), cấp chứng chỉ PDF, xuất hóa đơn, gộp tiến độ xem, hết hạn đơn và dự án, đối soát VNPay hằng ngày | không mở cổng |
| `web` | Trang học viên (Next.js) | 3000 |
| `admin` | Back-office (Next.js) | 3001 |
| PostgreSQL 17 hoặc 18 (16 vẫn chạy) | Dữ liệu chính | 5432 |
| Valkey 8 hoặc Redis 7 | Hàng đợi BullMQ, nhịp tiến độ xem video | 6379 |
| `seaweedfs` | Kho file mặc định: video gốc, HLS đã mã hóa, gói SCORM, bài nộp, chứng chỉ PDF. Thay được bằng thư mục trên đĩa hoặc kho S3 khác (mục 5) | 8333 (trên máy chủ chỉ 127.0.0.1) |
| Nginx | HTTPS, hai tên miền, chặn back-office với Internet | 80, 443 |
| Prometheus, Alertmanager, Grafana (tùy chọn) | Số đo, cảnh báo, bảng theo dõi (mục 13a) | 9090, 9093, 3002 trên 127.0.0.1 |

Hai tên miền (đổi theo đơn vị của bạn):

- `hocvien.example.vn`: trang học viên, mở công khai.
- `quantri.example.vn`: back-office, chỉ mở trong mạng nội bộ hoặc VPN.

Trình duyệt chỉ nói chuyện với `web` và `admin`. Mọi yêu cầu `/api/*` được chuyển sang `api`, nên cookie phiên dùng chung một nguồn, không cần CORS.

## 2. Chuẩn bị máy chủ

Cách khuyên dùng: Docker Engine 24 trở lên và Docker Compose v2.

```bash
git clone https://github.com/dinhquyet92/lms.git /opt/lms
cd /opt/lms
cp apps/api/.env.example .env
```

Cấu hình tối thiểu cho một máy chạy cả bộ: 4 vCPU, 8 GB RAM. Chuyển mã video dùng nhiều CPU nhất, worker chạy mỗi lần một video. Kho file SeaweedFS ghi vào thư mục của Docker (volume `seaweeddata`), nên đặt thư mục Docker (`/var/lib/docker`) trên ổ đủ chứa video gốc và bản HLS.

Nếu không dùng Docker, máy cần: Node 24, pnpm 10, ffmpeg, phông DejaVu (`fonts-dejavu-core`). Cách chạy giống mục "Chạy trên máy" trong README, với `NODE_ENV=production` cho API và worker.

## 3. Điền file `.env`

File `.env` ở thư mục gốc được `docker-compose.yml` nạp cho `api`, `worker` và `migrate`. Mỗi khóa bí mật tạo bằng:

```bash
openssl rand -hex 32
```

### Bắt buộc khi chạy thật

| Biến | Giá trị |
|---|---|
| `DEPLOY_ENV` | `production` khi có người học và tiền thật; `staging` khi thử với VNPay sandbox; `demo` cho máy demo. API và worker không khởi động nếu thiếu, hoặc nếu cấu hình không khớp (bảng dưới) |
| `DEMO_MODE` | Để trống. `on` chỉ dùng khi `DEPLOY_ENV=demo`: bật cổng VNPay giả lập và nút đăng nhập tài khoản mẫu |
| `WEB_ORIGIN` | `https://hocvien.example.vn`. Dùng cho Return URL VNPay, liên kết trong email, mã QR chứng chỉ. Phải là `https://` |
| `DATABASE_URL` | `postgresql://lms:<mật khẩu>@<máy CSDL>:5432/lms` |
| `MEDIA_SIGNING_SECRET` | Chuỗi ngẫu nhiên, ít nhất 32 ký tự. Ký URL video |
| `MEDIA_MASTER_KEY` | Đúng 64 ký tự hex (32 byte). Mã hóa khóa giải mã của từng video |
| `VNPAY_MODE` | `sandbox` khi thử với VNPay, `production` khi bán thật |
| `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` | Do VNPay cấp |
| `ADMIN_URL` | `https://quantri.example.vn` (nút "Trang quản trị" trên trang học viên) |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Khóa của kho file SeaweedFS: `openssl rand -hex 12` và `openssl rand -hex 32` (mục 5). Dịch vụ `seaweedfs` dùng chung khóa này |
| `CONTENT_ORIGIN` | `https://noidung.example.vn`. Miền phục vụ gói SCORM, cmi5 và kho xAPI. Phải là `https://` và khác tên miền của `WEB_ORIGIN`, vì mã trong gói do bên ngoài soạn. Áp dụng cả với máy demo. Nên dùng một tên miền gốc khác hẳn (ví dụ `noidung-lms.vn`) để mã trong gói không đặt được cookie cho trang học |

Kiểm tra theo `DEPLOY_ENV` lúc khởi động:

| | `demo` | `staging` | `production` |
|---|---|---|---|
| `DEMO_MODE=on` | được | không | không |
| `VNPAY_MODE` | `mock`, `sandbox`, `production` | `sandbox`, `production` | chỉ `production`, `VNPAY_PAY_URL` và `VNPAY_API_URL` là địa chỉ https thật (không chứa "sandbox") |
| `INVOICE_PROVIDER=mock` | được | được | không; dùng nhà cung cấp thật, hoặc `none` để kế toán xuất hóa đơn ngoài hệ thống |
| `EMAIL_DRIVER` | tùy | tùy | chỉ `smtp` |
| `STAFF_MFA` | mặc định `optional` khi bật `DEMO_MODE`, ngược lại `required` | `required` | `required` (không nhận `optional`) |
| `TRANSFER_APPROVAL` | `two-person` (mặc định) hoặc `single` | như demo | chỉ `two-person`: một người ghi nhận tiền chuyển khoản, một người khác duyệt |

Khi `NODE_ENV=production` (mặc định trong image), API và worker dừng ngay lúc khởi động nếu: thiếu một khóa ở trên, khóa còn là giá trị mẫu hoặc quá ngắn, chưa đặt `VNPAY_MODE`, dùng `VNPAY_MODE=mock` mà không bật `DEMO_MODE`, `WEB_ORIGIN` không phải `https://`, `CONTENT_ORIGIN` không phải `https://` hay trùng tên miền với `WEB_ORIGIN`, hoặc kho S3 thiếu `S3_ACCESS_KEY`, `S3_SECRET_KEY`. Log ghi rõ khóa nào sai.

**Cất `MEDIA_MASTER_KEY` ở nơi an toàn, ngoài máy chủ.** Mất khóa này thì mọi video đã chuyển mã không phát được nữa, phải tải lên và chuyển mã lại. Khóa này cũng mã hóa khóa ký của hệ thống (dùng cho LTI và huy hiệu Open Badges); mất nó thì các nền tảng LTI và huy hiệu đã cấp không kiểm tra được chữ ký mới.

### Các biến khác

| Biến | Mặc định | Ghi chú |
|---|---|---|
| `REDIS_URL` | `redis://valkey:6379` trong compose | Valkey hoặc Redis |
| `TRUST_PROXY` | `loopback, uniquelocal` trong compose | Địa chỉ proxy được tin để đọc IP thật của khách |
| `RATE_LIMIT_PER_MIN` | 600 | Giới hạn chung mỗi phút: theo tài khoản khi đã đăng nhập, theo IP khi chưa. Bộ đếm nằm trong Valkey, dùng chung mọi tiến trình. Đoạn video có chữ ký không tính. Đăng nhập, đăng ký, nhập mã có giới hạn riêng chặt hơn |
| `LOGIN_FAILS_PER_ACCOUNT`, `LOGIN_FAILS_PER_IP` | 10, 100 | Đăng nhập sai bấy nhiêu lần trong 15 phút thì khóa đăng nhập 15 phút (theo email, kể cả email không có tài khoản; theo IP) |
| `MAX_SESSIONS` | 3 | Số thiết bị đăng nhập cùng lúc cho một tài khoản |
| `OPENAPI` | `on` | Đặt `off` để tắt trang tài liệu API `/docs`. `DEPLOY_ENV=production` không nhận `on` |
| `EMAIL_DRIVER` | `mailbox` | Đặt `smtp` và các biến `SMTP_*` để gửi email thật (mục 9) |
| `STORAGE_DRIVER` | `s3` trong compose, `local` khi chạy bằng pnpm | `s3`: kho chuẩn S3, mặc định SeaweedFS trong compose; `local`: thư mục `STORAGE_DIR` (mục 5) |
| `S3_ENDPOINT` | `http://seaweedfs:8333` trong compose | Địa chỉ kho S3 mà API, worker gọi. Đổi khi dùng kho khác; trống là AWS S3 |
| `BANK_NAME`, `BANK_BIN`, `BANK_ACCOUNT_NO`, `BANK_ACCOUNT_NAME` | Tài khoản mẫu | Tài khoản nhận chuyển khoản, in trên mã VietQR. `BANK_BIN` là mã BIN của ngân hàng theo NAPAS |
| `BANK_IS_SAMPLE` | `true` | Đặt `false` khi dùng tài khoản thật để ẩn dòng cảnh báo "tài khoản mẫu" |
| `BANK_WEBHOOK_KEY` | Trống | Khóa ngẫu nhiên từ 32 ký tự, đặt giống trong SePay để nhận báo có tiền về và tự ghi nhận đơn chuyển khoản (mục 10a). Trống thì tắt |
| `S3_PUBLIC_ENDPOINT` | Trống | Địa chỉ `https://` của kho mà trình duyệt đi tới được (tên miền kho, mục 5), khi `S3_ENDPOINT` là địa chỉ nội bộ |
| `MEDIA_DIRECT_UPLOAD` | bật khi trình duyệt đi tới được kho | Trống: tải video thẳng lên kho khi đã đặt `S3_PUBLIC_ENDPOINT` (hoặc `S3_ENDPOINT` là `https://`), còn không thì gửi qua API. `on` luôn bật, `off` luôn gửi qua API |
| `MEDIA_SEGMENTS`, `MEDIA_CDN_BASE` | Trống | Cách học viên tải đoạn video: qua API (mặc định), `signed` đọc thẳng từ kho S3 bằng URL có chữ ký, hoặc qua CDN khi đặt `MEDIA_CDN_BASE` (mục 5) |
| `MAX_VIDEO_HOURS` | 6 | Video dài hơn bị từ chối chuyển mã |
| `WEB_REVALIDATE_URL`, `REVALIDATE_SECRET` | `http://web:3000/revalidate` trong compose, trống | Trang khóa học và combo được dựng sẵn, tự làm mới sau 5 phút. Đặt `REVALIDATE_SECRET` (chuỗi ngẫu nhiên, dùng chung cho `api` và `web`) để trang đổi ngay khi sửa khóa học, combo |
| `INVOICE_PROVIDER` | `mock` | `mock` (giả lập, chỉ demo và staging) hoặc `none` (hệ thống không tự xuất hóa đơn; kế toán xuất ngoài). Mục 11 |
| `STAFF_MFA` | `required` khi chạy thật | Xác thực hai lớp cho nhân viên (mục 7a) |
| `TRANSFER_APPROVAL` | `two-person` | Xác nhận chuyển khoản: `two-person` cần người ghi nhận và người duyệt khác nhau; `single` chỉ để chạy thử |
| `INVOICE_VAT_RATE` | `KCT` | Thuế suất GTGT in trên hóa đơn: `KCT` (không chịu thuế), `0`, `5`, `8`, `10`. Kế toán quyết định theo loại dịch vụ. Giá bán là giá đã gồm thuế |
| `JOB_ATTEMPTS` | 8 | Số lần thử một việc nền (cấp quyền học, email, hóa đơn) trước khi chuyển vào hàng chờ lỗi |
| `TOTP_ISSUER` | `Học Viện LMS` | Tên hiện trong ứng dụng xác thực trên điện thoại |
| `INVOICE_ISSUE_AT` | `payment` | `payment`: xuất hóa đơn khi thanh toán; `completion`: khi học xong |
| `HEARTBEAT_FLUSH_MS` | 30000 | Chu kỳ ghi tiến độ xem video từ Valkey xuống PostgreSQL |
| `CERT_FONT`, `CERT_FONT_BOLD` | Trống | Đường dẫn phông TTF có tiếng Việt cho chứng chỉ; trống thì dùng DejaVu Sans |
| `XAPI_FORWARD_ENDPOINT`, `XAPI_FORWARD_KEY`, `XAPI_FORWARD_SECRET` | Trống | Worker chuyển nhật ký học tập sang một LRS bên ngoài (Learning Locker, Veracity, SCORM Cloud...) bằng Basic auth. Trống thì không chuyển |
| `XAPI_FORWARD_MS`, `LTI_GRADE_SYNC_MS` | 30000, 60000 | Chu kỳ chuyển nhật ký xAPI và gửi điểm về nền tảng LTI |
| `LIBRARY_DSPACE_URL`, `LIBRARY_UNILIB_URL`, `LIBRARY_WEBHOOK_SECRET`, `LIBRARY_MODE` và các biến `LIBRARY_*` | Trống | Nối thư viện số DSpace, UniLib (mục 11a). Trống thì tắt |

## 4. PostgreSQL

Có hai cách.

**Dùng PostgreSQL có sẵn (ví dụ VM PostgreSQL_18).** Tạo người dùng và cơ sở dữ liệu riêng:

```sql
CREATE ROLE lms LOGIN PASSWORD '<mật khẩu mạnh>';
CREATE DATABASE lms OWNER lms;
```

Migration đầu tiên chạy `CREATE EXTENSION unaccent` và `CREATE EXTENSION pg_trgm` (cho tìm kiếm tiếng Việt không dấu). Từ PostgreSQL 13, chủ cơ sở dữ liệu tự tạo được hai extension này. Nếu máy CSDL không cho, nhờ quản trị CSDL chạy hai lệnh đó trong cơ sở dữ liệu `lms` trước.

Đặt `DATABASE_URL` trong `.env` trỏ tới máy đó, và bỏ dịch vụ `postgres` trong `docker-compose.yml` (xóa khối `postgres:` và dòng `postgres: { condition: service_healthy }` ở `migrate`, `api`).

**Dùng PostgreSQL trong compose.** Giữ nguyên dịch vụ `postgres`, đổi `POSTGRES_PASSWORD` và mật khẩu trong `DATABASE_URL` cho khớp.

## 5. Kho file

Kho file mặc định là **SeaweedFS** (giấy phép Apache 2.0): dịch vụ `seaweedfs` trong `docker-compose.yml`, chạy trên cùng máy, dữ liệu ở volume `seaweeddata`. API và worker gọi kho ở `http://seaweedfs:8333` trong mạng Docker, kiểu đường dẫn (path-style, `http://kho/lms/<tệp>`). Bucket không mở công khai: mọi lần đọc, ghi đều cần khóa, trình duyệt chỉ dùng URL có chữ ký hạn ngắn do API cấp.

**Bước 1. Tạo khóa của kho.** Điền vào hai dòng có sẵn trong `.env`:

```bash
sed -i "s/^S3_ACCESS_KEY=.*/S3_ACCESS_KEY=$(openssl rand -hex 12)/" .env
sed -i "s/^S3_SECRET_KEY=.*/S3_SECRET_KEY=$(openssl rand -hex 32)/" .env
```

Dịch vụ `seaweedfs` dùng chung hai khóa này, không cần cấu hình riêng. Thiếu khóa hoặc khóa quá ngắn thì `seaweedfs` dừng ngay (xem `docker compose logs seaweedfs`), vì kho không có khóa thì ai cũng đọc, ghi được. Để trống `STORAGE_DRIVER` và `S3_ENDPOINT` trong `.env`: compose tự đặt `s3` và `http://seaweedfs:8333`. Cất hai khóa cùng chỗ với các khóa bí mật khác.

**Bước 2. Tạo bucket và CORS**, sau `docker compose build` (mục 6):

```bash
docker compose run --rm migrate node scripts/s3-init.mjs https://quantri.example.vn
```

Kịch bản tạo bucket `lms` (đổi bằng `S3_BUCKET`) nếu chưa có, rồi đặt CORS: tên miền quản trị được `PUT` (giảng viên tải video thẳng lên kho), tên miền học viên (`WEB_ORIGIN`, hoặc đối số thứ hai) được `GET` (đoạn video có chữ ký). Kết quả in từng quy tắc đã lưu. Chạy lại khi đổi tên miền.

**Bước 3 (tùy chọn). Tên miền kho.** Mặc định trình duyệt không đi tới được kho: video gốc gửi qua API (tới 4 GB qua back-office) và đoạn video đọc qua API, mọi thứ khác chạy như nhau. Khi muốn giảng viên tải video thẳng lên kho (tới 5 GB một tệp, API không phải chứa tệp tạm), hoặc học viên đọc đoạn video thẳng từ kho:

1. Trỏ tên miền `kho.example.vn` về máy chủ, đặt chứng chỉ `deploy/tls/kho.crt`, `deploy/tls/kho.key`.
2. Đổi `kho.example.vn` trong `deploy/nginx/kho.conf`, bỏ dấu `#` ở dòng `kho.conf` của dịch vụ `nginx` trong `docker-compose.yml`. Thêm `kho.example.vn` vào khối `listen 80` của `lms.conf` nếu dùng Let's Encrypt.
3. Đặt `S3_PUBLIC_ENDPOINT=https://kho.example.vn` trong `.env`, rồi `docker compose up -d`.

Từ đó trang Thư viện video tự tải thẳng lên kho (đặt `MEDIA_DIRECT_UPLOAD=off` nếu muốn quay về gửi qua API). Nginx chỉ cho đọc (`GET`, `HEAD`) từ ngoài, chỉ cho tải lên (`PUT`) từ mạng nội bộ và VPN như back-office, và giữ nguyên tên miền để chữ ký S3 khớp; sửa dải IP trong `kho.conf` cho khớp mạng của bạn. Lượt tải bỏ dở quá 24 giờ được worker tự dọn.

**Cổng.** Chỉ cổng S3 (8333) của SeaweedFS mở ra mạng Docker; trên máy chủ nó chỉ nghe `127.0.0.1:8333`, dành cho kịch bản sao lưu. Các cổng quản trị của SeaweedFS chỉ nghe bên trong container. Đừng mở cổng 8333 ra Internet; trình duyệt đi qua Nginx (bước 3). `docker compose ps` phải thấy `seaweedfs` ở trạng thái `(healthy)`.

**Dùng kho khác.** Vẫn chạy được, không phải sửa mã:

- Thư mục trên đĩa: đặt `STORAGE_DRIVER=local` trong `.env`. Compose gắn volume `storage` vào `/data/storage` cho `api`, `worker`, `migrate`. API và worker phải dùng chung một thư mục, nên nếu chạy trên nhiều máy thì dùng S3.
- Kho S3 khác: UniMinIO cho bản demo trên máy Dell, hoặc AWS S3. Đặt `S3_ENDPOINT` (ví dụ `http://<máy UniMinIO>:9000`; trống là AWS S3), `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`; bỏ khối `seaweedfs:` và các mục `seaweedfs: { condition: service_healthy }` ở `migrate`, `api` trong `docker-compose.yml`; chạy kịch bản ở bước 2 (hoặc tạo bucket, CORS bằng công cụ của kho đó). Sao lưu: mục 13.

**Phát video.** Đoạn video đã mã hóa AES-128; khóa giải mã luôn đi qua API, có kiểm tra phiên và quyền học. Vì vậy đoạn video có thể đi đường khác API để đỡ tải:

| Cách | Cấu hình | Khi nào dùng |
|---|---|---|
| Qua API (mặc định) | không đặt gì | Ít học viên, một máy chủ |
| Thẳng từ kho | `MEDIA_SEGMENTS=signed`, cần tên miền kho (bước 3) | Đỡ tải cho API; URL có chữ ký hạn 6 giờ. CORS `GET` cho tên miền học viên đã đặt ở bước 2 |
| Qua CDN | `MEDIA_CDN_BASE=https://cdn.example.vn` | Nhiều học viên. CDN lấy từ kho (thư mục `hls/`), cho phép nguồn `https://hocvien.example.vn` (CORS) |

## 6. Dựng và chạy

```bash
cd /opt/lms
docker compose build
docker compose run --rm migrate          # tạo bảng (khởi động luôn postgres, seaweedfs)
docker compose run --rm migrate node scripts/s3-init.mjs https://quantri.example.vn   # bucket, CORS (mục 5)
docker compose up -d
docker compose logs -f api worker        # xem log khởi động
docker compose ps                        # cột STATUS: bốn dịch vụ LMS và seaweedfs phải là (healthy)
```

Mỗi image có healthcheck: `api` gọi `/health`, `worker` kiểm tra tệp nhịp (`WORKER_ALIVE_FILE`) được ghi trong 2 phút gần nhất, `web` và `admin` gọi `/healthz`. Compose chỉ chạy `worker`, `web`, `admin` khi `api` đã healthy, và Nginx khi cả ba đã healthy. Để kiểm tra kỹ hơn: `docker compose exec api node -e "fetch('http://127.0.0.1:4000/health/ready').then(r=>r.text()).then(console.log)"` trả trạng thái cơ sở dữ liệu, Valkey, kho file và worker.

Ảnh `web` và `admin` khoảng 410 MB, `api` và `worker` khoảng 700 MB chưa kể ffmpeg (trước đây hơn 2 GB mỗi ảnh).

Log worker có dòng `Worker đã chạy: relay outbox, chuyển mã video, việc định kỳ` là ổn.

**Không chạy lệnh nạp dữ liệu mẫu** (`prisma db seed`) trên máy thật: nó xóa dữ liệu và tạo các tài khoản mẫu dùng chung mật khẩu `Demo@1234`.

## 7. Tạo quản trị đầu tiên

Cơ sở dữ liệu mới chưa có quản trị nào, và chưa có bản ghi đơn vị chủ nền tảng. Thiếu bản ghi này thì tạo khóa học sẽ lỗi.

1. Mở `https://hocvien.example.vn/register`, tạo tài khoản cho người quản trị, mở liên kết xác minh trong email (cần cấu hình email ở mục 9 trước).
2. Chạy trong cơ sở dữ liệu `lms` (đổi email cho đúng):

```sql
INSERT INTO "Organization" (id, name, "isPlatform")
VALUES (gen_random_uuid(), 'Học Viện LMS', true);

UPDATE "User" SET role = 'ADMIN' WHERE email = 'quantri@donvi.vn';
```

3. Đăng nhập ở `https://quantri.example.vn`. Lần đầu, trang quản trị chuyển sang trang **Xác thực hai lớp**: quét mã QR bằng ứng dụng xác thực trên điện thoại (Google Authenticator, Microsoft Authenticator, 1Password...) và nhập mã 6 số. Từ đây quản trị đổi vai trò cho người khác ở mục **Người dùng**: người đó tự đăng ký ở trang học viên, rồi quản trị đổi sang Giảng viên, Kế toán hoặc Quản lý đơn vị.

### 7a. Xác thực hai lớp cho nhân viên

- Khi chạy thật (`STAFF_MFA=required`), mọi tài khoản không phải học viên phải bật mã TOTP trước khi dùng API quản trị. Chưa bật thì back-office tự chuyển sang trang bật mã.
- Đã bật thì mỗi lần đăng nhập phải nhập thêm mã 6 số. Phiên của nhân viên hết hạn sau 12 giờ (học viên 14 ngày).
- Mất hoặc đổi điện thoại: một quản trị khác vào **Người dùng**, cột **Xác thực hai lớp**, bấm **Đặt lại**. Người đó bị đăng xuất mọi thiết bị và bật lại mã khi đăng nhập.
- Nên có ít nhất hai quản trị. Nếu quản trị duy nhất mất điện thoại, chạy trong cơ sở dữ liệu (đổi email):

```sql
UPDATE "User" SET "totpSecret" = NULL, "totpEnabledAt" = NULL, "totpLastStep" = NULL WHERE email = 'quantri@donvi.vn';
DELETE FROM "Session" WHERE "userId" = (SELECT id FROM "User" WHERE email = 'quantri@donvi.vn');
```

Các bước này đã chạy thử trên cơ sở dữ liệu trống ngày 20/12/2026: đăng ký, nâng quyền, đăng nhập và tạo khóa học đều được.

## 8. Nginx và HTTPS

Cấu hình mẫu ở `deploy/nginx/lms.conf`, đã gắn vào dịch vụ `nginx` trong compose. Tên miền kho (tùy chọn) ở `deploy/nginx/kho.conf`, gắn thêm theo mục 5, bước 3.

1. Đổi `hocvien.example.vn`, `quantri.example.vn` và `noidung.example.vn` thành tên miền thật ở cả bốn khối `server`. Tên miền nội dung phải trùng `CONTENT_ORIGIN`.
2. Đặt chứng chỉ vào `deploy/tls/`: `hocvien.crt`, `hocvien.key`, `quantri.crt`, `quantri.key`, `noidung.crt`, `noidung.key`. Dùng chứng chỉ của đơn vị, hoặc Let's Encrypt: khối cổng 80 đã có sẵn đường dẫn `/.well-known/acme-challenge/` trỏ tới `/var/www/acme` (cần gắn thêm thư mục đó vào container nginx nếu dùng cách này).
3. Back-office chỉ cho phép dải `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`. Sửa các dòng `allow` cho khớp mạng nội bộ và dải VPN của bạn.
4. Khi đã có dải IP do VNPay công bố, bỏ dấu `#` ở dòng `allow ... deny all;` trong khối `location = /api/payments/vnpay/ipn` và điền đúng các IP đó.
5. Giữ nguyên các dòng `proxy_set_header X-LMS-Edge ...` ở mỗi khối `server`. API dựa vào header này để chỉ phục vụ API quản trị (`/admin`) qua tên miền quản trị và nội dung gói, kho xAPI (`/pkg`, `/xapi`) qua tên miền nội dung; Nginx ghi đè giá trị khách gửi lên. Nếu thêm `proxy_set_header` trong một `location`, chép lại cả dòng `X-LMS-Edge` vào đó, vì Nginx không kế thừa các dòng này. Không mở cổng 4000 của API ra ngoài; mọi truy cập phải đi qua Nginx.

Cấu hình có sẵn: chuyển hướng HTTP sang HTTPS, HSTS, giới hạn 20 lần đăng nhập hoặc đăng ký mỗi phút mỗi IP, tải video gốc tới 4 GB qua back-office, không đệm đoạn video HLS.

## 9. Email

```env
EMAIL_DRIVER=smtp
SMTP_HOST=smtp.donvi.vn
SMTP_PORT=587
SMTP_SECURE=false        # true khi dùng cổng 465
SMTP_USER=...
SMTP_PASS=...
SMTP_FROM="Học Viện LMS <no-reply@donvi.vn>"
```

Hệ thống gửi: xác minh email khi đăng ký, liên kết đặt lại mật khẩu (quên mật khẩu), liên kết đặt mật khẩu cho tài khoản nhập từ Excel, lời mời dự án, biên nhận thanh toán, chứng chỉ. `DEPLOY_ENV=production` bắt buộc `EMAIL_DRIVER=smtp`. Với `EMAIL_DRIVER=mailbox`, email chỉ nằm trong mục Hộp thư mô phỏng của back-office.

## 9a. Đăng nhập một lần qua WSO2 Identity Server

LMS đăng nhập bằng tài khoản WSO2 qua OpenID Connect (luồng Authorization Code có PKCE). Trang đăng nhập học viên và trang đăng nhập quản trị có thêm nút **Đăng nhập bằng tài khoản WSO2**; đăng nhập email và mật khẩu vẫn dùng được. Đã thử với WSO2 Identity Server 7.1.0 ngày 22/12/2026 (đăng nhập, tự tạo tài khoản, gắn tài khoản có sẵn, đăng xuất chung hai chiều, nhập mã TOTP sau SSO).

Cách LMS xử lý tài khoản:

- **Lần đầu đăng nhập**: nếu email WSO2 trùng một tài khoản LMS thì gắn vào tài khoản đó (giữ nguyên vai trò, khóa học, đơn hàng). Chưa có thì tự tạo tài khoản **học viên** (tắt bằng `OIDC_JIT=off`). Vai trò nhân viên vẫn do quản trị LMS cấp ở mục **Người dùng**.
- **Các lần sau**: nhận ra theo mã người dùng WSO2 (claim `sub`), không theo email, nên đổi email bên WSO2 không mất tài khoản.
- LMS chỉ gắn theo email khi WSO2 xác nhận email (`email_verified`). Tài khoản tự đăng ký trên LMS mà chưa xác minh email sẽ được trả cho chủ thật của email: mật khẩu cũ bị xóa, mọi thiết bị bị đăng xuất.
- **Xác thực hai lớp**: nhân viên đã bật mã TOTP trên LMS vẫn phải nhập mã sau khi đăng nhập WSO2. Nếu WSO2 đã bắt nhập mã hai lớp (TOTP, Email OTP...), đặt `OIDC_MFA_AMR` bằng tên cách xác thực đó (giá trị trong claim `amr`) để LMS không hỏi lại.
- **Đăng xuất chung**: đăng xuất LMS thì phiên WSO2 cũng kết thúc. Khi phiên WSO2 kết thúc ở nơi khác (ứng dụng khác dùng chung WSO2, quản trị WSO2 thu hồi phiên), WSO2 báo cho LMS qua kênh sau và LMS đăng xuất phiên tương ứng.

### Tạo ứng dụng trong WSO2 Console

Đăng nhập WSO2 Console (`https://<máy WSO2>/console`) bằng tài khoản quản trị WSO2.

1. Vào **Applications**, bấm **New Application**.

   ![Bước 1: Applications, New Application](anh-wso2/w01-ung-dung.png)

2. Chọn **Traditional Web Application**.

   ![Bước 2: chọn Traditional Web Application](anh-wso2/w02-chon-loai.png)

3. Điền **Name** (chỉ chữ không dấu, số, dấu cách, `-`, `_`, `.`; ví dụ `Hoc Vien LMS`), giữ **OpenID Connect**, nhập địa chỉ quay về của trang học viên `https://hocvien.example.vn/api/auth/sso/callback` rồi bấm dấu **+**, bấm **Create**.

   ![Bước 3: tên, giao thức, địa chỉ quay về, Create](anh-wso2/w03-tao-ung-dung.png)

4. Sang thẻ **Protocol**. Chép **Client ID** (1) và **Client secret** (2) để điền vào `.env` ở bước 8. Giữ ô **Code** (3) được chọn.

   ![Bước 4: Client ID, Client secret, Code](anh-wso2/w04-client-id.png)

5. Trong **Authorized redirect URLs** (1), thêm đủ bốn địa chỉ, mỗi địa chỉ bấm **+** một lần (WSO2 tự gộp thành một biểu thức `regexp=(...)`):
   - `https://hocvien.example.vn/api/auth/sso/callback`: quay về trang học viên sau khi đăng nhập
   - `https://hocvien.example.vn/`: quay về trang học viên sau khi đăng xuất
   - `https://quantri.example.vn/api/auth/sso/callback`: quay về trang quản trị sau khi đăng nhập
   - `https://quantri.example.vn/login`: quay về trang quản trị sau khi đăng xuất

   Ở mục **PKCE**, tích **Mandatory** (2).

   ![Bước 5: bốn địa chỉ quay về, PKCE bắt buộc](anh-wso2/w05-dia-chi-quay-ve.png)

6. Kéo xuống **Logout URLs**, điền **Back channel logout URL** (1) là `https://hocvien.example.vn/api/auth/sso/backchannel-logout`, bấm **Update** (2). Máy WSO2 phải gọi được địa chỉ này (nếu WSO2 nằm trong mạng nội bộ và không ra được Internet, có thể dùng địa chỉ nội bộ tới Nginx hoặc API, ví dụ `http://<máy LMS>:4000/auth/sso/backchannel-logout` khi cổng 4000 chỉ mở cho máy WSO2).

   ![Bước 6: Back channel logout URL, Update](anh-wso2/w06-dang-xuat-kenh-sau.png)

7. Thẻ **User Attributes**: tích **Email** (1) và **Profile** (2), kiểm tra ô phạm vi hiện `openid email profile` (3), bấm **Update** ở cuối trang. LMS cần email, trạng thái xác minh email, họ và tên.

   ![Bước 7: thuộc tính Email, Profile](anh-wso2/w07-thuoc-tinh.png)

8. Thẻ **Advanced**: tích **Skip login consent** (1) và **Skip logout consent** (2), bấm **Update** (3). LMS là ứng dụng của chính đơn vị nên không cần hỏi người dùng đồng ý chia sẻ thông tin. Nếu để hỏi, WSO2 chỉ gửi những thuộc tính người dùng đã đồng ý ở lần đầu: khi thử, thiếu bước này thì WSO2 không gửi `email_verified` và họ tên.

   ![Bước 8: bỏ hỏi đồng ý khi đăng nhập, đăng xuất](anh-wso2/w08-nang-cao.png)

9. Thẻ **Info**: chép **Issuer** (1), dạng `https://<máy WSO2>/oauth2/token`. **Discovery** (2) là địa chỉ LMS đọc cấu hình, bằng Issuer thêm `/.well-known/openid-configuration`.

   ![Bước 9: Issuer, Discovery](anh-wso2/w09-thong-tin.png)

Người dùng trong WSO2 cần có email; tài khoản quản trị WSO2 tạo nên đánh dấu email đã xác minh (SCIM: `urn:scim:wso2:schema` → `emailVerified: true`), hoặc đặt `OIDC_TRUST_EMAIL=on` ở dưới.

### Cấu hình LMS

Thêm vào `.env`:

```env
OIDC_ISSUER=https://sso.donvi.vn/oauth2/token     # Issuer ở bước 9
OIDC_CLIENT_ID=...                                # bước 4
OIDC_CLIENT_SECRET=...                            # bước 4
OIDC_LABEL=Đăng nhập bằng tài khoản WSO2          # chữ trên nút
ADMIN_ORIGIN=https://quantri.example.vn           # địa chỉ trang quản trị, khớp địa chỉ ở bước 5
# Tùy chọn:
# OIDC_JIT=off               chỉ cho tài khoản đã có trên LMS đăng nhập SSO, không tự tạo
# OIDC_TRUST_EMAIL=on        tin email WSO2 gửi dù không có email_verified (người dùng do quản trị WSO2 tạo)
# OIDC_MFA_AMR=TOTP,EmailOTP coi các cách đăng nhập này bên WSO2 là đã qua xác thực hai lớp
# OIDC_SINGLE_LOGOUT=off     đăng xuất LMS không đăng xuất WSO2
# OIDC_DEBUG=on              ghi tên các claim WSO2 gửi vào log API (không ghi giá trị), để dò cấu hình
# OIDC_CODE_CLAIM=student_code nối tài khoản theo mã sinh viên/cán bộ (claim bên WSO2, người dùng không được tự sửa); mã gắn vào tài khoản, ưu tiên hơn email. Phải thêm claim vào scope và cấu hình ứng dụng WSO2
# OIDC_GROUPS_CLAIM=groups    tên claim chứa nhóm của người dùng (mặc định groups)
# OIDC_GROUP_ROLES="INSTRUCTOR=gv;ACCOUNTANT=ketoan"  nhóm WSO2 -> vai trò LMS. Chỉ nâng học viên lên, không hạ ai, không bao giờ cấp ADMIN
```

Rồi `docker compose up -d api` (API đọc cấu hình lúc khởi động). Khi `NODE_ENV=production`, API dừng lúc khởi động nếu `OIDC_ISSUER` không phải https, thiếu Client ID, Client secret quá ngắn hoặc `ADMIN_ORIGIN` không phải https.

WSO2 dùng chứng chỉ tự ký hoặc CA nội bộ: chép chứng chỉ CA vào máy LMS (ví dụ `deploy/tls/ca-noi-bo.pem`), gắn vào container `api` và đặt `NODE_EXTRA_CA_CERTS=/certs/ca-noi-bo.pem`. Không tắt kiểm tra chứng chỉ. Chứng chỉ mặc định đi kèm WSO2 7.1.0 đã hết hạn từ 08/01/2026, cần thay bằng chứng chỉ của đơn vị trước khi dùng.

### Kiểm tra

1. Trang `https://hocvien.example.vn/login` có nút **Đăng nhập bằng tài khoản WSO2**. Bấm, đăng nhập WSO2, quay về **Học của tôi**.
2. Trang **Tài khoản và bảo mật** có ô **Đăng nhập một lần**.
3. Bấm **Đăng xuất**: trình duyệt sang WSO2 rồi về trang chủ; bấm lại nút SSO thì WSO2 hỏi mật khẩu.
4. Trang quản trị: nhân viên đã có vai trò bấm nút SSO và vào được; tài khoản học viên bị báo không vào được trang quản trị.
5. Đăng nhập LMS bằng SSO, rồi kết thúc phiên WSO2 của người đó ở nơi khác: đăng xuất ở một ứng dụng khác dùng chung WSO2, hoặc quản trị WSO2 thu hồi phiên (API `DELETE https://<máy WSO2>/api/users/v1/<mã người dùng>/sessions`, cách đã dùng khi thử). Tải lại trang LMS thì đã bị đăng xuất.

Lỗi thường gặp (trang đăng nhập hiện câu báo, log API ghi lý do):

- *Máy chủ đăng nhập một lần đang không trả lời đúng*: sai `OIDC_ISSUER`, Client secret, địa chỉ quay về chưa khai ở bước 5, hoặc API không tin chứng chỉ của WSO2.
- *Tài khoản đăng nhập một lần chưa có email đã xác minh*: WSO2 không gửi email hoặc `email_verified`. Kiểm tra bước 7, 8, hoặc đặt `OIDC_TRUST_EMAIL=on`.
- *Email này đã gắn với một tài khoản đăng nhập một lần khác*: email bên WSO2 đã chuyển cho người khác. Quản trị LMS vào **Người dùng**, bấm **Gỡ** cạnh chữ **đăng nhập SSO** của tài khoản đó.

Thử tự động: `apps/api/scripts/sso-smoke.mjs` chạy cả luồng với một máy đăng nhập giả lập (chạy trong CI, 56 bước).

## 10. VNPay thật

1. Ký hợp đồng với VNPay để nhận mã TMN (`vnp_TmnCode`) và khóa bí mật (`vnp_HashSecret`) cho môi trường sandbox, rồi cho môi trường thật.
2. Đăng ký với VNPay IPN URL: `https://hocvien.example.vn/api/payments/vnpay/ipn`. Return URL do hệ thống tự gửi theo từng đơn (`<WEB_ORIGIN>/orders/<mã đơn>`), không cần đăng ký riêng.
3. Chạy thử sandbox:

```env
VNPAY_MODE=sandbox
VNPAY_TMN_CODE=<mã TMN sandbox>
VNPAY_HASH_SECRET=<khóa sandbox>
VNPAY_PAY_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_API_URL=https://sandbox.vnpayment.vn/merchant_webapi/api/transaction
```

4. Khi bán thật: `VNPAY_MODE=production`, mã TMN và khóa thật, và đổi `VNPAY_PAY_URL`, `VNPAY_API_URL` sang địa chỉ VNPay cấp.
5. Khởi động lại `api` và `worker` sau mỗi lần đổi `.env`: `docker compose up -d api worker`.

Đơn VNPay giữ 15 phút, đơn chuyển khoản giữ 3 ngày. Mỗi lần worker chạy sau 6 giờ sáng (giờ Việt Nam), nó đối soát mọi đơn VNPay của ngày hôm trước bằng API querydr của VNPay, nếu ngày đó chưa đối soát. Kết quả xem ở mục Đối soát VNPay.

## 10a. Chuyển khoản tự động (SePay)

Không bật thì kế toán ghi nhận tay từng khoản chuyển khoản và người thứ hai duyệt, như mục 14 bước 7. Bật SePay thì tiền về tài khoản là đơn tự ghi nhận, khóa học mở ngay.

1. Đăng ký SePay, liên kết tài khoản nhận tiền (đúng `BANK_ACCOUNT_NO`).
2. Tạo khóa ngẫu nhiên: `openssl rand -hex 24`. Ghi vào `.env` là `BANK_WEBHOOK_KEY=<khóa>`, khởi động lại `api`.
3. Trong SePay, tạo webhook: URL `https://hocvien.example.vn/api/payments/bank/sepay`, kiểu xác thực **API Key**, khóa ở bước 2, chỉ gửi tiền vào.
4. Nếu SePay công bố dải IP gửi webhook, bỏ dấu `#` ở dòng `allow` trong khối `location = /api/payments/bank/sepay` của `deploy/nginx/lms.conf` và điền IP.
5. Chuyển thử một đơn nhỏ đúng nội dung `LMS...` hiện trên mã VietQR. Trang quản trị, mục **Giao dịch ngân hàng** hiện dòng **Đã khớp**, đơn sang Đã thanh toán.

Cách hệ thống xử lý: nội dung có mã đơn và số tiền đúng bằng tiền đơn thì ghi nhận ngay (nhật ký ghi `order.transfer_auto`). Sai số tiền, thiếu mã đơn, đơn đã hủy thì dòng ở trạng thái **Chưa khớp**, trang tổng quan báo; kế toán bấm **Gắn vào đơn**, người thứ hai duyệt như chuyển khoản tay. Tiền ra và tiền vào tài khoản khác bị bỏ qua. SePay gửi lại cùng giao dịch thì không ghi hai lần. Đối soát hằng ngày nêu thêm những khoản chưa khớp trong ngày.

## 11. Hóa đơn điện tử

Hóa đơn ghi giá niêm yết của từng khóa, một dòng chiết khấu thương mại khi khách dùng mã giảm giá, thuế suất theo `INVOICE_VAT_RATE` và tiền thuế tách từ giá đã gồm thuế. Hoàn tiền thì hệ thống gửi yêu cầu hủy hóa đơn tới nhà cung cấp và ghi trạng thái **Đã hủy**; hủy hay lập hóa đơn điều chỉnh theo Nghị định 70/2025 do adapter của nhà cung cấp thật quyết định, kế toán cần thống nhất cách làm trước khi bán thật.

Hiện chỉ có nhà cung cấp giả lập (`INVOICE_PROVIDER=mock`): sinh số hóa đơn và mã tra cứu, không gửi tới cơ quan thuế, nên `DEPLOY_ENV=production` không nhận giá trị này. Khi chưa có hợp đồng, đặt `INVOICE_PROVIDER=none`: hệ thống không tạo hóa đơn, kế toán xuất hóa đơn ở phần mềm đang dùng. Kết nối VNPT Invoice, Viettel hoặc MISA cần viết thêm một adapter trong `apps/api/src/adapters/` khi có hợp đồng và tài liệu API của nhà cung cấp.

## 11a. Thư viện số (DSpace)

LMS nối với thư viện số DSpace của trường: giảng viên tìm tài liệu trên thư viện ngay trong trang soạn bài và gắn vào bài (kèm ghi chú, đánh dấu bắt buộc đọc); học viên thấy nhan đề, tác giả, năm, tóm tắt (Dublin Core) và mở tài liệu trên thư viện. Tệp không chép sang LMS: thư viện vẫn là nơi giữ tệp và quyết định ai được đọc. Không đặt các biến dưới đây thì phần thư viện số ẩn đi.

**DSpace 7, 8, 9 (khuyên dùng, cách nối REST API):**

```ini
LIBRARY_DSPACE_URL=https://thuvien.truong.edu.vn/server   # địa chỉ REST (phần trước /api); máy chủ LMS phải gọi tới được
# Không bắt buộc:
LIBRARY_DSPACE_PUBLIC_URL=                 # địa chỉ REST trình duyệt học viên mở được, khi khác địa chỉ trên (ví dụ LMS gọi http://dspace:8080/server trong mạng nội bộ)
LIBRARY_DSPACE_UI_URL=                     # giao diện thư viện; để trống thì dùng địa chỉ DSpace tự báo (dspace.ui.url)
LIBRARY_DSPACE_SCOPE=                      # UUID một đơn vị hoặc bộ sưu tập để chỉ tìm trong đó
LIBRARY_NAME=                              # tên hiện cho học viên; để trống thì dùng tên DSpace tự báo
LIBRARY_REFRESH_HOURS=24                   # worker đọc lại thông tin và quyền tải của tài liệu đã gắn sau bấy nhiêu giờ
```

Đặt cho cả `api` và `worker`, rồi `docker compose up -d api worker`. Không cần tài khoản DSpace: LMS chỉ đọc, như người chưa đăng nhập. Vì vậy LMS chỉ thấy tài liệu thư viện cho công khai thông tin; với từng tệp, LMS hỏi DSpace người chưa đăng nhập có tải được không (tính năng `canDownload`), nên tệp hạn chế, tệp nhúng thời hạn (embargo) đều theo đúng quyền đặt ở thư viện:

- **Mở công khai**: học viên bấm **Mở tài liệu** là đọc ngay (địa chỉ `.../server/api/core/bitstreams/<mã>/content`).
- **Cần đăng nhập thư viện**: nút mở dẫn tới trang đăng nhập của thư viện. Học viên cần tài khoản thư viện; nếu DSpace và LMS cùng dùng một hệ thống đăng nhập (ví dụ WSO2), học viên không phải đăng nhập lại.
- **Chỉ có thông tin**: tài liệu không có tệp số hóa (bản in), học viên xem trang tài liệu để biết chỗ mượn.

Trình duyệt học viên phải mở được địa chỉ giao diện và địa chỉ REST công khai của thư viện. Thư viện chỉ mở trong mạng trường thì học viên ở ngoài không mở được tệp; khi đó mở thư viện ra ngoài qua proxy hoặc dùng VPN.

**DSpace 5, 6 (cách nối OAI-PMH):** REST API cũ của DSpace 6 khác hẳn bản 7, nên LMS thu thập bản ghi Dublin Core qua OAI-PMH về máy mình rồi giảng viên tìm trên bản sao đó (gõ không dấu cũng tìm được).

```ini
LIBRARY_MODE=oai
LIBRARY_OAI_URL=https://dlib.truong.edu.vn/oai/request
LIBRARY_DSPACE_UI_URL=https://dlib.truong.edu.vn/jspui       # hoặc .../xmlui; dùng để dựng liên kết .../handle/<handle>
LIBRARY_OAI_SET=                                             # không bắt buộc, ví dụ col_123456789_2 để chỉ lấy một bộ sưu tập
```

Worker thu thập lần đầu ngay khi chạy, sau đó mỗi `LIBRARY_REFRESH_HOURS` giờ lấy phần mới từ mốc lần trước. Mỗi lần chạy đọc tối đa `LIBRARY_OAI_MAX_PAGES` trang (mặc định 50); kho lớn chưa đọc hết thì LMS lưu `resumptionToken` và đọc tiếp đúng chỗ dở ở lần chạy sau (worker chạy lại sau 30 phút), mốc thời gian chỉ tiến lên khi đọc hết. Quản trị bấm **Thu thập ngay** ở mục **Thư viện số** của trang quản trị để lấy ngay. OAI-PMH không cho biết quyền tải từng tệp, nên học viên mở trang tài liệu trên thư viện rồi tải ở đó. Thư viện DSpace 7 trở lên cũng có OAI-PMH, nhưng nên dùng REST API để có quyền tải từng tệp.

Kiểm tra: trang quản trị, mục **Thư viện số** báo **Đang hoạt động** kèm phiên bản DSpace; gõ một từ khóa ở ô **Tra cứu thư viện** thấy tài liệu. Lỗi thường gặp: `LIBRARY_DSPACE_URL` thiếu phần `/server` (báo "không phải máy chủ REST"), tường lửa chặn máy LMS gọi sang thư viện (báo "Không kết nối được thư viện số").

### Nối UniLib: tự điền địa chỉ, nhận webhook, nhập gói

- **Tự điền địa chỉ.** Đặt `LIBRARY_UNILIB_URL=https://thuvien.truong.edu.vn` (cổng thư viện, không có `/server`). API và worker đọc `GET /.well-known/unilib` lúc khởi động và làm mới mỗi 10 phút, lấy địa chỉ REST và OAI-PMH của kho. `LIBRARY_DSPACE_URL`, `LIBRARY_OAI_URL` đặt tay thì thắng. UniLib chỉ báo giao diện DSpace khi trường đã mở kho; chưa mở thì LMS báo chưa kết nối.
- **Gợi ý tài liệu khi danh mục học liệu đổi (webhook `readinglist.updated`).** Bên UniLib, quản trị trường tạo nơi nhận (`POST /v1/webhooks`) với địa chỉ `https://<tên miền LMS>/api/library/webhook/unilib`, đăng ký loại sự kiện `vn.edu.unilib.readinglist.updated.v1`, lưu khóa `whsec_...` hiện một lần. Bên LMS đặt `LIBRARY_WEBHOOK_SECRET` bằng khóa đó (hai khóa ngăn bằng dấu phẩy khi đang xoay khóa) rồi khởi động lại API. Không đặt thì đường này trả 404. Máy LMS trong mạng nội bộ của trường thì người vận hành UniLib phải khai tên máy ở `webhook_hosts`. Giảng viên khai **Mã học phần ở thư viện** trong tab **Thông tin và giá** của khóa; tài liệu mới hiện ở đó để chọn bài gắn vào. LMS không tự gắn.
- **Nhập gói từ thư viện.** Ở bài loại gói SCORM, cmi5, bấm **Nhập gói từ thư viện số**, tìm tài liệu. Chỉ nhận tài liệu có đúng một tệp `.zip` mở công khai (nối bằng REST), tối đa 500 MB; LMS tải về và kiểm tra như gói tải lên. Tệp hạn chế thì tải gói lên tay.

## 11b. Danh mục khóa học cho thư viện số (OAI-PMH)

LMS có thể mở danh mục khóa học công khai theo OAI-PMH 2.0 (`oai_dc`) để UniLib hay hệ thống khác thu thập, cho tìm chung sách và khóa học. Mặc định tắt.

```ini
OAI_PUBLISH=on                          # bật; điểm vào: GET /oai?verb=Identify
OAI_BASE_URL=https://lms.truong.vn/api/oai   # địa chỉ bên thu thập gọi (khi sau proxy)
OAI_NAME=Khóa học Trường ...            # tên hiển thị
OAI_ADMIN_EMAIL=lms@truong.vn
# OAI_INCLUDE_PAID=on                   # cả khóa trả phí; mặc định chỉ khóa miễn phí đã xuất bản
```

Khóa riêng tư và bản nháp không bao giờ có trong danh mục. Khóa bị gỡ không để lại bản ghi xóa (`deletedRecord=no`), nên bên thu thập cần thu lại toàn bộ định kỳ. Mỗi trang 100 bản ghi, `resumptionToken` không lưu trạng thái.

## 12. Nâng cấp phiên bản

```bash
cd /opt/lms
git pull
docker compose build
docker compose run --rm migrate
docker compose up -d
```

Khi nâng cấp cơ sở dữ liệu tạo từ bản trước ngày 20/12/2026 (trước commit c302e94):

- Các khóa học cũ chưa có giảng viên phụ trách, nên chỉ quản trị sửa được. Quản trị vào từng khóa, thẻ **Thông tin và giá**, khung **Giảng viên phụ trách**, chọn người và bấm **Lưu**.
- Worker tự chuyển khóa giải mã video cũ vào cơ sở dữ liệu (mã hóa bằng `MEDIA_MASTER_KEY`) khi khởi động. Phải đặt `MEDIA_MASTER_KEY` trước lần khởi động đó.

Khi nâng cấp từ bản trước ngày 21/12/2026 (trước commit b1f66b4): `docker compose run --rm migrate` chạy thêm các migration học liệu theo chuẩn (giai đoạn 1 đến 4). Cần thêm `CONTENT_ORIGIN`, một tên miền nội dung trên Nginx và chứng chỉ của nó (mục 3 và mục 8) trước khi khởi động lại.

Khi nâng cấp từ bản trước commit đợt sửa bảo mật 1 (21/12/2026):

- `docker compose run --rm migrate` thêm cột xác minh email, xác thực hai lớp, danh sách khóa cho nền tảng LTI. Tài khoản đã có mật khẩu được coi là đã xác minh email.
- Thêm `DEPLOY_ENV` vào `.env` (mục 3) trước khi khởi động lại; thiếu thì API và worker không chạy.
- Chép lại `deploy/nginx/lms.conf` mới (có header `X-LMS-Edge`), nếu không API quản trị vẫn mở ra tên miền học viên.
- Cookie phiên đổi tên thành `__Host-lms_sid`: mọi người bị đăng xuất một lần.
- Nhân viên phải bật xác thực hai lớp ở lần đăng nhập tiếp theo (mục 7a).
- Nền tảng LTI đã đăng ký chưa có khóa nào được mở: quản trị vào **Kết nối LTI**, bấm **Chọn khóa** ở từng nền tảng. Địa chỉ đăng nhập, token, JWKS của nền tảng phải là `https://` và trỏ tới địa chỉ công cộng.

Khi nâng cấp từ bản trước commit đợt sửa 2 (22/12/2026):

- `docker compose run --rm migrate` thêm cột cho xác nhận chuyển khoản hai bước, thuế suất và dòng hàng của hóa đơn, hàng chờ lỗi của worker, dãy số hóa đơn mô phỏng.
- Người đăng ký mới phải mở liên kết xác minh trong email mới đăng nhập được. Kiểm tra email (mục 9) chạy được trước khi mở đăng ký.
- Kế toán xác nhận chuyển khoản phải nhập số tiền và mã giao dịch trên sao kê; một kế toán khác hoặc quản trị bấm **Duyệt** thì khóa học mới mở. Đơn vị chỉ có một kế toán thì quản trị là người duyệt.
- Đặt `INVOICE_VAT_RATE` theo ý kiến kế toán (mặc định không chịu thuế).
- Quản trị xem việc nền lỗi ở mục **Hàng đợi xử lý**; trang tổng quan báo khi worker không chạy.

Khi nâng cấp từ bản trước commit đợt 3 (22/12/2026):

- Image chuyển sang Node 24 và nhỏ lại; web và admin chạy `node server.js` (bản standalone của Next.js). Không có migration mới.
- `docker-compose.yml` dùng `postgres:17` thay `postgres:16`. Volume dữ liệu của PostgreSQL 16 **không mở được** bằng PostgreSQL 17. Nếu đang dùng dịch vụ `postgres` trong compose, chọn một trong hai:
  - Giữ PostgreSQL 16: sửa lại `image: postgres:16` trong `docker-compose.yml` trước khi `up`.
  - Chuyển lên 17: trước khi `git pull`, chạy `deploy/backup/backup.sh` (hoặc `docker compose exec postgres pg_dump -U lms -Fc lms > lms.dump`), dừng bộ, xóa volume `postgres` (`docker volume rm <thư-mục>_pgdata`), `git pull`, `docker compose up -d postgres`, rồi `docker compose exec -T postgres pg_restore -U lms -d lms --no-owner < lms.dump`.
  - Dùng PostgreSQL có sẵn trên máy Dell (VM PostgreSQL_18) thì không ảnh hưởng.
- Nginx không cần đổi: `/metrics` và `/health` không mở ra ngoài (API trả 404 cho mọi yêu cầu đi qua Nginx).
- Cài sao lưu tự động (mục 13) và giám sát (mục 13a).

Khi nâng cấp từ bản trước ngày đặt SeaweedFS làm kho mặc định (22/12/2026): compose giờ dùng kho S3 SeaweedFS thay cho thư mục trên đĩa.

- Điền `S3_ACCESS_KEY`, `S3_SECRET_KEY` (mục 5, bước 1), rồi chạy kịch bản ở bước 2.
- Máy đã có tệp trong volume `storage`: muốn giữ như cũ thì đặt `STORAGE_DRIVER=local` trong `.env`. Muốn chuyển sang SeaweedFS thì chép tệp sang kho trước khi khởi động lại `api`, `worker` (tên volume theo thư mục cài, ở đây `lms_storage`):

```bash
docker compose up -d seaweedfs
export RCLONE_CONFIG_LMSKHO_TYPE=s3 RCLONE_CONFIG_LMSKHO_PROVIDER=SeaweedFS RCLONE_CONFIG_LMSKHO_ENDPOINT=http://127.0.0.1:8333
export RCLONE_CONFIG_LMSKHO_ACCESS_KEY_ID=$(sed -n 's/^S3_ACCESS_KEY=//p' .env) RCLONE_CONFIG_LMSKHO_SECRET_ACCESS_KEY=$(sed -n 's/^S3_SECRET_KEY=//p' .env)
sudo -E rclone copy "$(docker volume inspect -f '{{.Mountpoint}}' lms_storage)" lmskho:lms
docker compose up -d
```

- Sao lưu tự chuyển sang chép bucket (mục 13): đặt `BACKUP_S3_TARGET` trong `/etc/lms-backup.env`, nếu không kịch bản sao lưu báo lỗi.

Khi nâng cấp từ bản trước commit đợt 4 (22/12/2026):

- `docker compose run --rm migrate` thêm combo, giỏ hàng, giao dịch ngân hàng, chi tiết giá từng dòng đơn (điền lại cho đơn cũ), thu hồi chứng chỉ, khóa ký theo mục đích. Migration cũng khóa bảng nhật ký: từ nay không sửa, không xóa được dòng nhật ký bằng SQL (trừ bước ẩn danh hóa khi xóa dữ liệu cá nhân).
- Khóa ký cũ dùng chung cho LTI và huy hiệu ngừng dùng để ký; hệ thống tự tạo khóa riêng cho từng việc và vẫn công bố khóa cũ để kiểm tra huy hiệu đã cấp. Nền tảng LTI đọc JWKS nên không cần làm gì. Quản trị đổi khóa ở **Hệ thống**, bảng **Khóa ký**.
- Dự án đào tạo: suất đã dùng tính cả người đã gỡ khỏi dự án (gỡ người không trả lại suất). Thêm lại người đã gỡ thì không tốn suất mới. Kiểm tra lại số suất của các dự án đang chạy.
- Tạo dự án chọn tổ chức có sẵn hoặc gõ tên tổ chức mới; tên trùng (không phân biệt hoa thường) bị từ chối.
- Thêm `REVALIDATE_SECRET` vào `.env` (chuỗi ngẫu nhiên) và chép lại `deploy/nginx/lms.conf` (khối `/revalidate`, khối webhook SePay, khối nộp bài lớn).
- Bật chuyển khoản tự động nếu muốn (mục 10a). Kho S3: cấu hình tải thẳng (mục 5).

## 13. Sao lưu

Thư mục `deploy/backup` có kịch bản sao lưu và khôi phục thử, chạy bằng systemd timer. Cách cài, cấu hình nơi lưu ngoài máy và cách khôi phục thật: `deploy/backup/README.md`.

| Phần | Cách làm |
|---|---|
| PostgreSQL | `backup.sh` mỗi đêm lúc 2 giờ 15: `pg_dump`, mã hóa AES-256 bằng `BACKUP_PASSPHRASE`, tổng kiểm SHA256, chép ra ngoài máy Dell bằng rclone (S3, UniMinIO, Google Drive...) hoặc rsync. Không có nơi lưu ngoài máy thì kịch bản báo lỗi. Giữ bản trên máy `RETENTION_DAYS` ngày (mặc định 14) |
| Kho file SeaweedFS | Cùng lần chạy, `backup.sh` chép bucket ra ngoài máy bằng rclone tới `BACKUP_S3_TARGET`: `hien-tai/` giống bucket; tệp bị xóa hay ghi đè chuyển vào `da-doi/<giờ>/`, giữ `BACKUP_S3_KEEP_DAYS` ngày (mặc định 30). Nên dùng remote `crypt` của rclone để bản ngoài máy được mã hóa. Danh sách tệp của bản ngoài máy đi kèm bản sao lưu cho bước khôi phục thử. Kho khác: UniMinIO đặt `BACKUP_S3_PROVIDER=Minio` và `BACKUP_S3_ENDPOINT`; kho thư mục (`STORAGE_DRIVER=local`) thì đóng gói thư mục vào bản sao lưu như trước |
| Khôi phục thử | `restore-test.sh` mỗi Chủ nhật lúc 4 giờ: giải mã bản mới nhất vào cơ sở dữ liệu tạm, đếm bảng chính, kiểm tra mỗi video sẵn sàng có tệp (trong bản kho file ngoài máy) và có khóa, rồi xóa bản tạm. Không đụng dữ liệu đang chạy |
| `.env`, `MEDIA_MASTER_KEY`, `BACKUP_PASSPHRASE` | Lưu trong kho bí mật của đơn vị, ngoài máy chủ. Mất `BACKUP_PASSPHRASE` là mất mọi bản sao lưu; mất `MEDIA_MASTER_KEY` là mất mọi video |
| Valkey | Không bắt buộc. Mất Valkey chỉ mất tối đa vài chục giây tiến độ xem video chưa ghi xuống CSDL và các việc đang xếp hàng |

Sau mỗi lần thành công, `backup.sh` ghi thời điểm vào Valkey; Prometheus báo `LmsKhongCoSaoLuu` nếu quá 26 giờ không có bản mới.

## 13a. Giám sát và cảnh báo

```bash
cp deploy/monitoring/alertmanager.yml.example deploy/monitoring/alertmanager.yml   # điền email hoặc Telegram nhận cảnh báo
echo 'GRAFANA_ADMIN_PASSWORD=<mật khẩu mạnh>' >> .env
docker compose -f docker-compose.yml -f deploy/monitoring/compose.yml up -d
```

Prometheus đọc số đo của API mỗi 30 giây, Grafana có sẵn bảng **LMS: vận hành** (dịch vụ, thời gian trả lời theo route, việc nền, tiền chờ xử lý, sao lưu, CPU, bộ nhớ, đĩa), Alertmanager gửi 17 cảnh báo. Các cổng chỉ mở trên `127.0.0.1` của máy chủ; xem qua VPN hoặc `ssh -L 3002:127.0.0.1:3002 <máy chủ>`. Danh sách cảnh báo, cách gửi thử và cách chỉnh ngưỡng: `deploy/monitoring/README.md`.

Trước khi mở bán, thử tải bằng k6 trên máy Dell với số người gần thực tế: `deploy/load/README.md`.

## 14. Kiểm tra sau khi cài

1. `https://hocvien.example.vn` mở được, không còn dải "Bản demo" ở đầu trang, và trang thanh toán, trang nhập mã kích hoạt không còn gợi ý mã thử.
2. Từ ngoài mạng nội bộ, `https://quantri.example.vn` bị chặn (403). `https://hocvien.example.vn/api/admin/users` và `https://hocvien.example.vn/api/docs` trả 404.
3. Quản trị đăng nhập được, tạo một khóa học thử.
4. Giảng viên tải một video ngắn lên Thư viện video; trạng thái chuyển sang **Sẵn sàng** sau vài phút.
5. Gắn video vào bài, xuất bản, mở bằng tài khoản học viên: video phát được, có hình mờ email.
6. Mua thử một khóa qua VNPay sandbox: đơn chuyển sang Đã thanh toán và khóa học mở ngay.
7. Tạo đơn chuyển khoản: mã VietQR hiện đúng tài khoản thật; kế toán bấm **Ghi nhận tiền về**, nhập số tiền và mã giao dịch trên sao kê; một người khác bấm **Duyệt** thì khóa mở.
8. Học xong một khóa ngắn: chứng chỉ PDF được cấp và gửi email. Trang xác minh chứng chỉ có huy hiệu, bấm **Tải huy hiệu đã ký** tải được tệp.
9. Tải gói mẫu `apps/api/samples/mat-khau-scorm12.zip` vào một bài loại **Gói SCORM, cmi5**, xuất bản, mở bằng tài khoản học viên: nội dung hiện trong khung, học xong thì bài được đánh dấu hoàn thành.
10. `https://noidung.example.vn/` trả 404, còn `https://noidung.example.vn/xapi/about` trả phiên bản xAPI. `https://hocvien.example.vn/api/xapi/about` trả 404.
11. Đăng ký một tài khoản học viên mới: có email xác minh, mở liên kết thì vào học được. Bấm **Quên mật khẩu** ở trang đăng nhập: có email đặt lại, đặt xong thì đăng nhập bằng mật khẩu mới được.
12. Trang quản trị, mục **Hàng đợi xử lý**: worker **Đang chạy**, không có việc lỗi.
13. `docker compose ps`: `api`, `worker`, `web`, `admin`, `seaweedfs` đều `(healthy)`. `https://hocvien.example.vn/api/metrics` và `https://hocvien.example.vn/api/health` trả 404.
14. Chạy `sudo systemctl start lms-backup.service` rồi `lms-restore-test.service`: `journalctl -u lms-restore-test` kết thúc bằng dòng **Khôi phục thử thành công**, nơi lưu ngoài máy có thư mục bản sao lưu mới, và `BACKUP_S3_TARGET` có thư mục `hien-tai/` với các tệp của kho.
15. Grafana, bảng **LMS: vận hành**: bốn ô **Chạy** xanh, ô **Sao lưu gần nhất** báo vài phút. Gửi thử một cảnh báo (`deploy/monitoring/README.md`) và thấy nó tới email hoặc Telegram.
16. Tạo một mã giảm giá và một combo ở trang quản trị; trang khóa học hiện gợi ý combo; thêm hai khóa vào giỏ, thanh toán cả giỏ với mã giảm. **Báo cáo doanh thu** hiện đơn đó, tổng theo khóa bằng tổng theo ngày.
17. Từ một máy ngoài mạng nội bộ, `https://kho.example.vn/lms/` không có chữ ký trả 403 (nếu đã bật tên miền kho). Trong mạng nội bộ, tải một video từ Thư viện video: nút báo phần trăm tải lên, trạng thái sang **Sẵn sàng**.
18. Nếu nối thư viện số: mục **Thư viện số** báo **Đang hoạt động**; giảng viên gắn một tài liệu vào bài, xuất bản; học viên bấm **Mở tài liệu** thì tài liệu mở trên thư viện (mục 11a).
19. Nếu bật đăng nhập một lần: làm các bước Kiểm tra ở mục 9a.

## 15. Chưa có trong mã

Những phần sau thuộc thiết kế nhưng mã chưa làm, cần chuẩn bị riêng khi triển khai:

- Row Level Security của PostgreSQL.
- Nhà cung cấp CDN cụ thể (mã đã hỗ trợ `MEDIA_CDN_BASE`, mục 5).
- Cấu hình VPN cho back-office (Nginx chỉ lọc theo dải IP).
- Nhà cung cấp hóa đơn điện tử thật (mục 11).
- Hoàn một phần tiền đơn, và gọi API hoàn tiền của VNPay (kế toán hoàn ở cổng VNPay rồi bấm **Hoàn tiền** trong hệ thống).
- Ngân hàng khác SePay (Casso, API ngân hàng trực tiếp) cho chuyển khoản tự động: viết thêm một bộ đọc webhook tương tự.
