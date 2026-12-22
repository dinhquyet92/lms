# Thử tải bằng k6

`k6-lms.js` giả lập ba nhóm người dùng cùng lúc:

| Nhóm | Làm gì | Ngưỡng đạt (phân vị 95) |
|---|---|---|
| `xem` | Khách mở danh mục, bộ lọc, trang một khóa học, nghỉ 2 đến 5 giây giữa các lần | dưới 300 ms |
| `hoc` | Học viên đăng nhập, mở **Khóa học của tôi**, mở bài video | dưới 500 ms |
| `nhip` | Học viên gửi nhịp tiến độ 15 giây một lần như trình phát thật | dưới 150 ms |

Thêm hai ngưỡng chung: dưới 1% yêu cầu lỗi và trên 99% bước kiểm tra đạt. Mã 429 (bị giới hạn tần suất) không tính là lỗi mà được đếm riêng ở `lms_bi_gioi_han_429`.

## Chạy

Chạy trên một máy khác máy chủ LMS, để k6 không tranh CPU với API. Không chạy vào hệ thống đang có người học thật trong giờ học.

```bash
docker run --rm -v $PWD/deploy/load:/s:ro \
  -e BASE_URL=https://hocvien.example.vn/api \
  -e ACCOUNTS='hv1@donvi.vn:MatKhau1,hv2@donvi.vn:MatKhau2' \
  -e VIEW_VUS=200 -e DURATION=5m \
  grafana/k6:1.1.0 run /s/k6-lms.js
```

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `BASE_URL` | `http://127.0.0.1:4000` | Địa chỉ API. Qua Nginx thì thêm `/api` |
| `ACCOUNTS` | `hocvien@demo.vn:Demo@1234` (dữ liệu mẫu) | Tài khoản học viên đã ghi danh ít nhất một khóa có bài video |
| `VIEW_VUS` | 50 | Số khách xem cùng lúc ở đỉnh |
| `LEARN_VUS` | 3 nhân số tài khoản | Số học viên cùng lúc. Một tài khoản chỉ giữ 3 phiên (`MAX_SESSIONS`) và 30 nhịp mỗi phút, nên muốn nhiều học viên thì tạo nhiều tài khoản thử |
| `DURATION` | 3m | Thời gian giữ ở đỉnh (thêm 30 giây tăng dần và 20 giây giảm) |

Chỉ dùng tài khoản thử, không dùng tài khoản người học thật: kịch bản ghi tiến độ xem video vào tài khoản.

## Đọc kết quả

Cuối lần chạy, k6 in từng ngưỡng với dấu ✓ hoặc ✗ và mã thoát khác 0 nếu có ngưỡng trượt. Xem cùng lúc bảng Grafana **LMS: vận hành** (mục `deploy/monitoring`): phân vị 95 theo route, bộ nhớ API, độ trễ vòng lặp sự kiện, CPU máy chủ cho biết chỗ nghẽn.

Giới hạn cần biết khi thử từ một máy:

- Khách chưa đăng nhập bị giới hạn 600 yêu cầu mỗi phút theo IP (`RATE_LIMIT_PER_MIN`). Mọi khách ảo của k6 chung một IP, nên `VIEW_VUS` trên khoảng 100 sẽ gặp 429. Trên máy thử, nâng `RATE_LIMIT_PER_MIN` (ví dụ 100000) cho lần thử rồi trả lại.
- Nginx giới hạn đăng nhập và đăng ký 20 lần mỗi phút theo IP: mỗi học viên ảo chỉ đăng nhập một lần nên không vướng, trừ khi `LEARN_VUS` rất lớn.

## Kết quả trên máy thử (22/12/2026)

API, worker, PostgreSQL 16, Valkey trên cùng một máy ảo, gọi thẳng cổng 4000, dữ liệu mẫu, 30 khách xem và 3 học viên trong 1 phút ở đỉnh: mọi ngưỡng đạt. Phân vị 95: xem 7 ms, học 32 ms, nhịp tiến độ 14 ms. Con số này chỉ cho biết kịch bản chạy đúng, chưa nói gì về máy thật: cần chạy lại trên máy Dell với dữ liệu và số người gần thực tế.
