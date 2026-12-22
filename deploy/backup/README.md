# Sao lưu và khôi phục

Một bản sao lưu gồm cơ sở dữ liệu và kho file, phải đi cùng nhau: khóa giải mã video nằm trong cơ sở dữ liệu, tệp video nằm trong kho file. Khôi phục cơ sở dữ liệu cũ với kho file mới thì được, ngược lại thì video mới không phát được.

| Tệp | Việc |
|---|---|
| `backup.sh` | Sao lưu: `pg_dump`, chép bucket SeaweedFS ra ngoài máy (hoặc đóng gói kho thư mục), mã hóa AES-256, tổng kiểm SHA256, chép ra ngoài máy (rclone hoặc rsync), xóa bản trên máy cũ hơn `RETENTION_DAYS` ngày, ghi thời điểm thành công vào Valkey |
| `restore-test.sh` | Khôi phục thử bản mới nhất (hoặc bản chỉ định) vào cơ sở dữ liệu tạm và thư mục tạm, kiểm tra rồi xóa. Không đụng dữ liệu đang chạy |
| `lms-backup.service`, `.timer` | Chạy sao lưu lúc 2 giờ 15 mỗi đêm |
| `lms-restore-test.service`, `.timer` | Khôi phục thử mỗi Chủ nhật lúc 4 giờ |
| `lms-backup.env.example` | Mẫu cấu hình, chép thành `/etc/lms-backup.env` |

## Cài trên máy chủ

```bash
sudo cp deploy/backup/lms-backup.env.example /etc/lms-backup.env && sudo chmod 600 /etc/lms-backup.env
sudo nano /etc/lms-backup.env            # BACKUP_PASSPHRASE và nơi lưu ngoài máy
sudo apt install rclone                  # nếu dùng rclone; rồi: rclone config
sudo cp deploy/backup/lms-*.service deploy/backup/lms-*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lms-backup.timer lms-restore-test.timer
sudo systemctl start lms-backup.service  # chạy thử ngay một lần
journalctl -u lms-backup.service         # xem kết quả
```

Giám sát (thư mục `deploy/monitoring`) cảnh báo khi quá 26 giờ không có bản sao lưu thành công.

## Kho file SeaweedFS

Kho file mặc định là SeaweedFS (dịch vụ `seaweedfs`). Khi `.env` của LMS không đặt `STORAGE_DRIVER=local`, `backup.sh` tự chọn `BACKUP_STORAGE=s3`: chép bucket ra ngoài máy bằng rclone, đọc khóa và tên bucket từ `.env`, gọi kho ở `127.0.0.1:8333`.

- `BACKUP_S3_TARGET` là nơi chép, bắt buộc. Nên là một remote `crypt` của rclone đặt trên nơi lưu ngoài máy, để video gốc, bài nộp, chứng chỉ được mã hóa khi nằm ngoài máy chủ: `rclone config`, tạo remote nơi lưu (ví dụ `ngoai`), rồi remote `crypt` tên `lmsmahoa` trỏ tới `ngoai:lms-kho`, đặt `BACKUP_S3_TARGET=lmsmahoa:`. Cất mật khẩu của remote `crypt` như `BACKUP_PASSPHRASE`.
- Trong đó, `hien-tai/` giống bucket lúc sao lưu. Tệp bị xóa hay bị ghi đè được chuyển vào `da-doi/<giờ sao lưu>/`, giữ `BACKUP_S3_KEEP_DAYS` ngày (mặc định 30), nên tệp xóa nhầm vẫn lấy lại được.
- Bản sao lưu mỗi đêm có thêm `storage-index.txt.enc`: danh sách tệp của `hien-tai/` ngay sau khi chép. `restore-test.sh` dùng nó để kiểm tra mọi video sẵn sàng trong CSDL đều có tệp ở bản ngoài máy.
- Kho S3 khác: UniMinIO đặt `BACKUP_S3_PROVIDER=Minio`, `BACKUP_S3_ENDPOINT=http://<máy UniMinIO>:9000`, và khóa nếu khác `.env`. Kho đã có cách sao lưu riêng (nhân bản bucket) thì đặt `BACKUP_STORAGE=none`.

Lấy lại tệp: chép ngược từ `hien-tai/` (hoặc một thư mục trong `da-doi/`) vào bucket, cùng cách đặt biến `RCLONE_CONFIG_LMSKHO_*` như mục 12 của hướng dẫn cài đặt:

```bash
rclone copy lmsmahoa:hien-tai lmskho:lms
```

## Khôi phục thật

Khôi phục ghi đè dữ liệu đang chạy. Làm theo thứ tự, sau khi đã chạy `restore-test.sh` với chính bản định dùng:

```bash
docker compose stop api worker web admin
B=/var/backups/lms/20261222T021500Z      # bản muốn khôi phục
export BACKUP_PASSPHRASE='...'
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in $B/db.dump.enc -out /tmp/db.dump
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in $B/storage.tar.enc -out /tmp/storage.tar
docker compose exec -T postgres pg_restore -U lms -d lms --clean --if-exists --no-owner < /tmp/db.dump
docker compose run --rm -v /tmp/storage.tar:/tmp/storage.tar --entrypoint sh api -c 'tar -C /data/storage -xf /tmp/storage.tar'
docker compose up -d
shred -u /tmp/db.dump /tmp/storage.tar
```

Bản dùng kho SeaweedFS không có `storage.tar.enc`: bỏ hai dòng `storage.tar` ở trên. Bucket còn nguyên thì không cần làm gì thêm, vì tệp chỉ được thêm vào, nên bucket hiện tại đủ cho cơ sở dữ liệu cũ hơn. Mất cả máy hoặc mất volume `seaweeddata` thì dựng lại `seaweedfs`, chạy `s3-init.mjs` (hướng dẫn cài đặt mục 5) rồi chép ngược bản ngoài máy trước `docker compose up -d`: `rclone copy lmsmahoa:hien-tai lmskho:lms` (mục Kho file SeaweedFS ở trên).

Sau khi khôi phục: phiên đăng nhập sau thời điểm sao lưu mất (người dùng đăng nhập lại); đơn thanh toán sau thời điểm đó cần đối soát lại với VNPay ở mục **Đối soát VNPay**.
