#!/usr/bin/env bash
# Khôi phục thử một bản sao lưu vào cơ sở dữ liệu tạm và thư mục tạm, kiểm tra rồi xóa đi. Không đụng dữ liệu đang chạy.
# Nên chạy mỗi tuần (lms-restore-test.timer): bản sao lưu chưa từng khôi phục thử thì chưa chắc dùng được.
#   deploy/backup/restore-test.sh /var/backups/lms/20261222T020000Z
# Kiểm tra: tổng kiểm SHA256, giải mã được, pg_restore vào CSDL tạm thành công, có bảng và dữ liệu,
# mọi video đã sẵn sàng có tệp master.m3u8 trong bản kho file.
set -euo pipefail
CONF=${BACKUP_CONF:-/etc/lms-backup.env}
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"
cd "${LMS_DIR:-$(dirname "$0")/../..}"
: "${BACKUP_PASSPHRASE:?Cần BACKUP_PASSPHRASE}"
SRC=${1:-$(ls -d "${BACKUP_DIR:-/var/backups/lms}"/20*Z 2>/dev/null | sort | tail -1)}
[ -d "$SRC" ] || { echo "Không thấy thư mục bản sao lưu: $SRC"; exit 1; }
TMP=$(mktemp -d)
TESTDB="lms_restore_test_$(date +%s)"
log() { echo "$(date -u +%FT%TZ) $*"; }

# Hai cách nói chuyện với PostgreSQL: qua BACKUP_ADMIN_URL (máy Dell, VM riêng) hoặc qua dịch vụ postgres của docker compose
psql_admin() { if [ -n "${BACKUP_ADMIN_URL:-}" ]; then psql "$BACKUP_ADMIN_URL" -v ON_ERROR_STOP=1 -qAt "$@"; else docker compose exec -T postgres psql -U "${PGUSER:-lms}" -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; fi; }
psql_test() { if [ -n "${BACKUP_ADMIN_URL:-}" ]; then psql "${BACKUP_ADMIN_URL%/*}/$TESTDB" -v ON_ERROR_STOP=1 -qAt "$@"; else docker compose exec -T postgres psql -U "${PGUSER:-lms}" -d "$TESTDB" -v ON_ERROR_STOP=1 -qAt "$@"; fi; }
restore_test() { if [ -n "${BACKUP_ADMIN_URL:-}" ]; then pg_restore --no-owner --no-acl -d "${BACKUP_ADMIN_URL%/*}/$TESTDB" "$1"; else docker compose exec -T postgres pg_restore -U "${PGUSER:-lms}" --no-owner --no-acl -d "$TESTDB" < "$1"; fi; }
cleanup() { psql_admin -c "DROP DATABASE IF EXISTS \"$TESTDB\"" > /dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

log "Bản sao lưu: $SRC"
(cd "$SRC" && sha256sum --quiet -c SHA256SUMS) || { log "✗ Tổng kiểm SHA256 không khớp: tệp bị hỏng hoặc bị sửa"; exit 1; }
log "✓ Tổng kiểm SHA256 khớp"
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$1" -out "$2"; }
dec "$SRC/db.dump.enc" "$TMP/db.dump" || { log "✗ Không giải mã được: sai BACKUP_PASSPHRASE hoặc tệp hỏng"; exit 1; }
log "✓ Giải mã cơ sở dữ liệu"
psql_admin -c "CREATE DATABASE \"$TESTDB\"" > /dev/null
restore_test "$TMP/db.dump" || { log "✗ pg_restore lỗi"; exit 1; }
log "✓ pg_restore vào CSDL tạm $TESTDB"

q() { psql_test -c "$1"; }
MIG=$(q 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL')
USERS=$(q 'SELECT count(*) FROM "User"'); COURSES=$(q 'SELECT count(*) FROM "Course"'); ORDERS=$(q 'SELECT count(*) FROM "Order"')
log "✓ $MIG migration, $USERS người dùng, $COURSES khóa học, $ORDERS đơn hàng"
[ "$MIG" -gt 0 ] && [ "$USERS" -gt 0 ] || { log "✗ Cơ sở dữ liệu khôi phục được nhưng trống"; exit 1; }

if [ -f "$SRC/storage.tar.enc" ] || [ -f "$SRC/storage-index.txt.enc" ]; then
  if [ -f "$SRC/storage.tar.enc" ]; then
    dec "$SRC/storage.tar.enc" "$TMP/storage.tar" || { log "✗ Không giải mã được kho file"; exit 1; }
    log "✓ Giải mã kho file"
    tar -tf "$TMP/storage.tar" | sed 's#^\./##' > "$TMP/files.txt"
  else
    # Kho S3 (SeaweedFS): danh sách tệp của bản chép ngoài máy, ghi lúc sao lưu
    dec "$SRC/storage-index.txt.enc" "$TMP/files.txt" || { log "✗ Không giải mã được danh sách kho file"; exit 1; }
    log "✓ Đọc danh sách tệp của bản kho file ngoài máy"
  fi
  log "✓ Kho file có $(grep -cv '/$' "$TMP/files.txt") tệp"
  MISSING=0
  while read -r k; do
    [ -z "$k" ] && continue
    grep -qx "$k/master.m3u8" "$TMP/files.txt" || { log "✗ Thiếu video $k/master.m3u8"; MISSING=$((MISSING + 1)); }
  done < <(q 'SELECT "hlsKey" FROM "MediaAsset" WHERE status = '"'"'READY'"'"' AND "hlsKey" IS NOT NULL')
  [ "$MISSING" -eq 0 ] || { log "✗ $MISSING video có trong CSDL nhưng thiếu tệp"; exit 1; }
  log "✓ Mọi video sẵn sàng đều có tệp trong bản kho file"
  NOKEY=$(q 'SELECT count(*) FROM "MediaAsset" WHERE status = '"'"'READY'"'"' AND "encKey" IS NULL')
  [ "$NOKEY" -eq 0 ] || { log "✗ $NOKEY video thiếu khóa giải mã"; exit 1; }
  log "✓ Mọi video có khóa giải mã"
else
  log "  Bản này không có kho file (BACKUP_STORAGE=none)"
fi
log "Khôi phục thử thành công"
