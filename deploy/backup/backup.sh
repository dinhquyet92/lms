#!/usr/bin/env bash
# Sao lưu LMS: cơ sở dữ liệu (pg_dump) và kho file (video HLS, gói SCORM, bài nộp, chứng chỉ), mã hóa,
# chép ra ngoài máy chủ, xóa bản cũ trên máy, ghi thời điểm thành công vào Valkey để giám sát báo khi sao lưu bị lỡ.
#
# Hai phần phải đi cùng nhau: khóa giải mã video nằm trong cơ sở dữ liệu, tệp video nằm trong kho file.
# Cơ sở dữ liệu được sao trước, kho file sau: tệp chỉ thêm, không sửa, nên bản kho file luôn đủ cho bản CSDL.
#
# Cấu hình: biến môi trường hoặc tệp /etc/lms-backup.env (đổi bằng BACKUP_CONF). Xem deploy/backup/README.md.
set -euo pipefail

CONF=${BACKUP_CONF:-/etc/lms-backup.env}
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"
cd "${LMS_DIR:-$(dirname "$0")/../..}"   # thư mục có docker-compose.yml

: "${BACKUP_PASSPHRASE:?Cần BACKUP_PASSPHRASE: mật khẩu mã hóa bản sao lưu, cất ở nơi khác ngoài máy chủ}"
BACKUP_DIR=${BACKUP_DIR:-/var/backups/lms}
RETENTION_DAYS=${RETENTION_DAYS:-14}
# Đọc một biến trong .env của LMS (không chạy cả tệp)
envv() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n1 | sed 's/^"\(.*\)"$/\1/'; }
# s3 (SeaweedFS, mặc định của docker compose) | volume (kho thư mục, STORAGE_DRIVER=local) | dir | none
if [ -z "${BACKUP_STORAGE:-}" ]; then
  if [ "$(envv STORAGE_DRIVER)" = local ]; then BACKUP_STORAGE=volume; else BACKUP_STORAGE=s3; fi
fi
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT="$BACKUP_DIR/$STAMP"

log() { echo "$(date -u +%FT%TZ) $*"; }
fail() { log "LỖI: $*"; exit 1; }
trap 'log "LỖI ở dòng $LINENO, bản sao lưu $STAMP không hoàn tất"; rm -rf "$OUT"' ERR

mkdir -p "$OUT"
chmod 700 "$BACKUP_DIR" "$OUT"
umask 077

log "1/5 Cơ sở dữ liệu"
if [ -n "${BACKUP_DATABASE_URL:-}" ]; then
  pg_dump "$BACKUP_DATABASE_URL" --format=custom --compress=6 --no-owner --file="$OUT/db.dump"
else
  docker compose exec -T postgres pg_dump -U "${PGUSER:-lms}" --format=custom --compress=6 --no-owner "${PGDATABASE:-lms}" > "$OUT/db.dump"
fi
pg_restore --list "$OUT/db.dump" > /dev/null 2>&1 || docker compose exec -T postgres pg_restore --list < "$OUT/db.dump" > /dev/null \
  || fail "tệp db.dump không đọc được"

log "2/5 Kho file ($BACKUP_STORAGE)"
case "$BACKUP_STORAGE" in
  volume) docker compose exec -T api tar -C /data/storage -cf - . > "$OUT/storage.tar" ;;
  dir) tar -C "${BACKUP_STORAGE_DIR:?Cần BACKUP_STORAGE_DIR}" -cf "$OUT/storage.tar" . ;;
  s3)
    # Chép bucket ra ngoài máy bằng rclone: hien-tai/ giống bucket, tệp bị xóa hay ghi đè chuyển vào da-doi/<giờ>/
    T=${BACKUP_S3_TARGET:?Cần BACKUP_S3_TARGET: nơi rclone chép bucket kho file ra ngoài máy, xem README}
    export RCLONE_CONFIG_LMSKHO_TYPE=s3 RCLONE_CONFIG_LMSKHO_PROVIDER=${BACKUP_S3_PROVIDER:-SeaweedFS}
    export RCLONE_CONFIG_LMSKHO_ENDPOINT=${BACKUP_S3_ENDPOINT:-http://127.0.0.1:8333}
    RCLONE_CONFIG_LMSKHO_ACCESS_KEY_ID=${BACKUP_S3_ACCESS_KEY:-$(envv S3_ACCESS_KEY)}
    RCLONE_CONFIG_LMSKHO_SECRET_ACCESS_KEY=${BACKUP_S3_SECRET_KEY:-$(envv S3_SECRET_KEY)}
    export RCLONE_CONFIG_LMSKHO_ACCESS_KEY_ID RCLONE_CONFIG_LMSKHO_SECRET_ACCESS_KEY
    [ -n "$RCLONE_CONFIG_LMSKHO_ACCESS_KEY_ID" ] || fail "không đọc được S3_ACCESS_KEY trong .env (đặt BACKUP_S3_ACCESS_KEY)"
    BUCKET=${BACKUP_S3_BUCKET:-$(envv S3_BUCKET)}; BUCKET=${BUCKET:-lms}
    rclone sync "lmskho:$BUCKET" "$T/hien-tai" --backup-dir "$T/da-doi/$STAMP" --fast-list
    # Danh sách tệp đọc từ bản ngoài máy: restore-test.sh đối chiếu với video trong CSDL
    rclone lsf -R --files-only "$T/hien-tai" > "$OUT/storage-index.txt"
    log "   Bản ngoài máy có $(wc -l < "$OUT/storage-index.txt") tệp"
    CUTOFF=$(date -u -d "-${BACKUP_S3_KEEP_DAYS:-30} days" +%Y%m%dT%H%M%SZ)
    { rclone lsf --dirs-only "$T/da-doi" 2>/dev/null || true; } | while read -r d; do
      d=${d%/}
      case "$d" in 20*Z) if [[ "$d" < "$CUTOFF" ]]; then rclone purge "$T/da-doi/$d"; fi ;; esac
    done
    ;;
  none) log "   Bỏ qua: kho file sao lưu bằng cách khác (nhân bản bucket), xem README" ;;
  *) fail "BACKUP_STORAGE phải là s3, volume, dir hoặc none" ;;
esac

log "3/5 Mã hóa (AES-256, khóa dẫn từ BACKUP_PASSPHRASE)"
for f in "$OUT"/db.dump "$OUT"/storage.tar "$OUT"/storage-index.txt; do
  [ -f "$f" ] || continue
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -in "$f" -out "$f.enc"
  rm -f "$f"
done
{
  echo "{\"stamp\":\"$STAMP\",\"commit\":\"$(git rev-parse --short HEAD 2>/dev/null || echo khong-ro)\",\"host\":\"$(hostname)\","
  echo " \"files\":{$(cd "$OUT" && for f in *.enc; do printf '"%s":%s,' "$f" "$(stat -c %s "$f")"; done | sed 's/,$//')}}"
} > "$OUT/manifest.json"
(cd "$OUT" && sha256sum ./*.enc manifest.json > SHA256SUMS)

log "4/5 Chép ra ngoài máy"
if [ -n "${BACKUP_RCLONE_TARGET:-}" ]; then
  rclone copy "$OUT" "$BACKUP_RCLONE_TARGET/$STAMP" --checksum
  rclone check "$OUT" "$BACKUP_RCLONE_TARGET/$STAMP" --one-way > /dev/null || fail "bản chép ra ngoài không khớp"
elif [ -n "${BACKUP_RSYNC_TARGET:-}" ]; then
  rsync -a --checksum "$OUT/" "$BACKUP_RSYNC_TARGET/$STAMP/"
elif [ "${BACKUP_ALLOW_LOCAL_ONLY:-}" = 1 ]; then
  log "   BACKUP_ALLOW_LOCAL_ONLY=1: chỉ giữ trên máy này (chỉ dùng khi chạy thử)"
else
  fail "chưa đặt BACKUP_RCLONE_TARGET hay BACKUP_RSYNC_TARGET: bản sao lưu chỉ nằm trên máy chủ thì hỏng máy là mất cả hai"
fi

log "5/5 Xóa bản trên máy cũ hơn $RETENTION_DAYS ngày, ghi thời điểm thành công"
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime +"$RETENTION_DAYS" -exec rm -rf {} +
if [ -n "${BACKUP_REDIS_URL:-}" ]; then
  redis-cli -u "$BACKUP_REDIS_URL" SET lms:backup:last "$(date +%s)" > /dev/null
else
  docker compose exec -T valkey valkey-cli SET lms:backup:last "$(date +%s)" > /dev/null
fi
trap - ERR
log "Xong: $OUT ($(du -sh "$OUT" | cut -f1))"
