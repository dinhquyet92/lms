# Giám sát và cảnh báo

Bốn dịch vụ chạy cạnh bộ LMS, chung mạng của `docker compose`:

| Dịch vụ | Việc | Cổng trên máy chủ |
|---|---|---|
| Prometheus | Mỗi 30 giây đọc số đo ở `api:4000/metrics` và ở node-exporter, giữ 30 ngày, tính các cảnh báo trong `alerts.yml` | `127.0.0.1:9090` |
| Alertmanager | Gửi cảnh báo qua email hoặc Telegram, gộp cảnh báo trùng | `127.0.0.1:9093` |
| Grafana | Bảng **LMS: vận hành** (thư mục LMS), tự nạp khi khởi động | `127.0.0.1:3002` |
| node-exporter | CPU, bộ nhớ, đĩa của máy chủ | không mở |

Các cổng chỉ mở trên `127.0.0.1`. Xem từ máy mình qua VPN, hoặc qua đường hầm SSH: `ssh -L 3002:127.0.0.1:3002 <máy chủ>` rồi mở `http://localhost:3002`.

## Cài

```bash
cd /opt/lms
cp deploy/monitoring/alertmanager.yml.example deploy/monitoring/alertmanager.yml
nano deploy/monitoring/alertmanager.yml      # máy chủ SMTP, người nhận; hoặc bỏ # ở khối Telegram
echo 'GRAFANA_ADMIN_PASSWORD=<mật khẩu mạnh>' >> .env
docker compose -f docker-compose.yml -f deploy/monitoring/compose.yml up -d
```

`alertmanager.yml` có mật khẩu SMTP hoặc token Telegram: không đưa lên git (đã có trong `.gitignore`).

Nếu đặt `METRICS_TOKEN` cho API thì `/metrics` đòi `Authorization: Bearer <token>`. Ghi token vào tệp `deploy/monitoring/metrics_token`, gắn tệp đó vào dịch vụ `prometheus` ở `/etc/prometheus/metrics_token`, và bỏ dấu `#` ở hai dòng `authorization` trong `prometheus.yml`. Khi API và Prometheus cùng mạng compose và Nginx đã chặn `/metrics` từ ngoài, không đặt token cũng được.

## Kiểm tra sau khi cài

1. `http://localhost:9090/targets`: ba đích `lms-api`, `node`, `prometheus` đều **UP**.
2. `http://localhost:9090/alerts`: 17 cảnh báo, đều **Inactive**. `LmsKhongCoSaoLuu` sẽ báo nếu chưa chạy sao lưu lần nào; chạy `deploy/backup/backup.sh` một lần là hết.
3. Grafana, thư mục **LMS**, bảng **LMS: vận hành**: bốn ô xanh **Chạy**.
4. Gửi thử một cảnh báo để chắc email hoặc Telegram tới nơi:

```bash
docker compose -f docker-compose.yml -f deploy/monitoring/compose.yml exec alertmanager \
  amtool alert add ThuCanhBao severity=warning --annotation=summary="Thử cảnh báo LMS" --alertmanager.url=http://localhost:9093
```

## Các cảnh báo

| Nhóm | Cảnh báo | Khi nào |
|---|---|---|
| Dịch vụ | `LmsApiKhongTraLoi` | Prometheus không đọc được số đo của API 2 phút |
| | `LmsCoSoDuLieuLoi`, `LmsValkeyLoi`, `LmsKhoFileLoi` | API không kết nối được PostgreSQL (1 phút), Valkey (2 phút), kho file (5 phút) |
| | `LmsWorkerKhongChay` | Worker không ghi nhịp 5 phút: video không chuyển mã, thư không gửi, đơn không hết hạn |
| Việc nền | `LmsViecNenLoi` | Có việc lỗi hết lượt thử: xem mục **Hàng đợi xử lý** trong trang quản trị |
| | `LmsViecNenKet` | Có việc chờ quá 10 phút, kéo dài 15 phút |
| Tiền | `LmsThuTrungChuaHoan` | Đơn thu trùng tiền chưa hoàn sau 1 giờ |
| | `LmsDoiSoatLech` | Lần đối soát VNPay gần nhất có giao dịch lệch |
| | `LmsHoaDonLoi` | Hóa đơn điện tử xuất lỗi |
| | `LmsChuyenKhoanChoDuyet` | Chuyển khoản đã ghi nhận nhưng chưa ai duyệt sau 24 giờ |
| Hiệu năng | `LmsNhieuLoi5xx` | Hơn 2% yêu cầu trả lỗi 5xx trong 10 phút |
| | `LmsTraLoiCham` | Phân vị 95 thời gian trả lời trên 1,5 giây trong 10 phút (không tính nhập, xuất, tải gói) |
| | `LmsVongLapSuKienTre` | Vòng lặp sự kiện của API trễ trên 0,5 giây |
| Sao lưu | `LmsKhongCoSaoLuu` | Quá 26 giờ không có bản sao lưu thành công |
| Máy chủ | `MayChuSapHetDia`, `MayChuThieuBoNho` | Ổ đĩa còn dưới 15%, bộ nhớ còn dưới 10%, kéo dài 15 phút |

Ngưỡng nằm trong `alerts.yml`. Sửa xong thì kiểm tra và nạp lại:

```bash
docker run --rm -v $PWD/deploy/monitoring:/m --entrypoint promtool prom/prometheus:v3.5.0 check rules /m/alerts.yml
docker run --rm -v $PWD/deploy/monitoring:/m -w /m --entrypoint promtool prom/prometheus:v3.5.0 test rules alerts.test.yml
curl -X POST http://127.0.0.1:9090/-/reload
```

## Số đo API trả ra

`GET /metrics` (định dạng Prometheus):

- `lms_http_requests_total{method,route,status}` và `lms_http_request_duration_seconds` (theo mẫu đường dẫn, ví dụ `/courses/:slug`, không theo từng địa chỉ).
- `lms_up{component}`: `database`, `valkey`, `storage`, `worker` (1 là chạy).
- `lms_worker_last_beat_age_seconds`, `lms_outbox_pending`, `lms_outbox_stuck`, `lms_outbox_dead`, `lms_media_processing`.
- `lms_transfers_awaiting_approval`, `lms_orders_duplicate_unrefunded`, `lms_invoices_failed`, `lms_reconciliation_mismatched`.
- `lms_backup_last_success_timestamp_seconds`: `backup.sh` ghi vào Valkey sau mỗi lần thành công.
- `process_resident_memory_bytes`, `nodejs_heap_used_bytes`, `nodejs_eventloop_lag_p99_seconds`, `process_uptime_seconds`.

`GET /health` (còn sống) và `GET /health/ready` (cơ sở dữ liệu, Valkey, kho file trả lời trong 3 giây; 503 nếu không) dùng cho healthcheck của Docker và bộ cân bằng tải. Ba đường này không đi qua Nginx ra ngoài.
