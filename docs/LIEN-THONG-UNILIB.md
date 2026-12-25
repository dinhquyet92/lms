# Liên thông với UniLib và hệ thống khác: việc phía LMS

Bản đối ứng của [UniLib docs/10](https://github.com/dinhquyet92/UniLib/blob/claude/project-thread-hwsfid/docs/10-lien-thong-he-sinh-thai.md). Đọc từ tài liệu và mã hiện có, chưa chạy thử đầu-cuối với UniLib thật.

## Đã có

SSO OIDC với WSO2 (PKCE, back-channel logout, TOTP), tìm và gắn tài liệu UniLib qua REST kiểu DSpace, thu thập OAI-PMH có lưu `resumptionToken`, LTI 1.3 làm công cụ, SCORM 1.2/2004, cmi5, Common Cartridge 1.3, LRS xAPI.

## Việc đề xuất cho LMS

| # | Việc | Lý do | Ưu tiên |
|---|---|---|---|
| 1 | **Đã làm.** Tuỳ chọn gắn tài khoản SSO theo claim mã sinh viên (ví dụ `OIDC_LINK_CLAIM=student_code`), không chỉ theo email đã xác minh | UniLib nối theo mã sinh viên; hai bên cùng một cách định danh, tránh lệch khi email đổi | Cao |
| 2 | **Đã làm.** Ánh xạ nhóm WSO2 (`groups`) sang vai trò LMS | Hiện vai trò cấp tay (mục "Chưa làm" của kế hoạch 18) | Trung bình |
| 3 | **Đã làm** (mục 11b hướng dẫn cài đặt). Điểm OAI-PMH chỉ cho **khoá công khai** (`oai_dc`, set theo lĩnh vực), tận dụng dữ liệu JSON-LD `Course` sẵn có | UniLib thu thập để tìm chéo khoá học | Trung bình |
| 4 | **Đã làm** (KE-HOACH mục 24). Nhận webhook `readinglist.updated` từ UniLib (ký HMAC, không dùng OAuth), hiện gợi ý cho giảng viên duyệt, không tự gắn | Danh mục bài đọc đồng bộ với lớp học phần | Thấp |
| 5 | **Đã làm.** Nút "Nhập gói từ thư viện": tải `.zip` từ bitstream UniLib rồi dùng đường nhập SCORM/CC sẵn có | UniLib chỉ lưu gói, LMS chạy | Thấp |
| 6 | **Đã làm** (KE-HOACH mục 22). Common Cartridge: xuất tài liệu thư viện thành liên kết web, không chép tệp | Trước đây CC bỏ mất tài liệu thư viện | Thấp |
| 7 | **Đã làm** (`LIBRARY_UNILIB_URL`). Đọc `GET /.well-known/unilib` để tự điền cấu hình thư viện | Tránh lỗi thiếu `/server` | Thấp |
| 8 | **Đã làm một phần:** `unilib.contract.spec.ts` chạy trên ví dụ trong tài liệu hợp đồng, chưa chạy với UniLib `staging`. Chạy bộ ví dụ hợp đồng của UniLib trong CI | Bắt lệch sớm | Trung bình |

## Không làm (cố ý)

- Không làm nền tảng LTI: LMS không nhúng công cụ ngoài; UniLib nối bằng đường DSpace.
- Không đẩy lịch sử học từng người sang UniLib; xAPI chỉ ghi "đã mở" ở LMS.
- Không đồng bộ danh sách lớp từ LMS sang UniLib; nguồn chuẩn là Quản lý đào tạo.

## Đã làm (23/12/2026)

- `OIDC_CODE_CLAIM`: cột `User.studentCode` (duy nhất), nối tài khoản SSO theo mã trước khi xét email; mã khác nhau giữa tài khoản và IdP thì từ chối (`conflict`).
- `OIDC_GROUP_ROLES`: nhóm WSO2 nâng học viên thành giảng viên, kế toán hoặc quản lý đơn vị; không cấp ADMIN, không hạ vai trò. Có kiểm thử đơn vị; chưa thử với WSO2 thật.
- Điểm OAI-PMH `GET /oai` cho khóa công khai (`OAI_PUBLISH=on`), `oai_dc`, set theo lĩnh vực, phân trang bằng `resumptionToken`. Kiểm thử đơn vị với Prisma giả (12 bước); chưa thử với PostgreSQL thật hay bộ thu thập thật của UniLib.
