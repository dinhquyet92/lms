# Quy tắc làm việc với repo LMS

## Quy trình nhánh

```
nhánh việc → develop → kiểm tra → main
```

- `main`: bản để triển khai, là nhánh mặc định. Không đẩy thẳng, không merge thẳng nhánh việc vào `main`.
- `develop`: nơi hợp nhất và kiểm tra trước khi vào `main`.
- Nhánh việc: tách từ `develop` mới nhất, merge xong thì xoá.

### Các bước

1. Tách nhánh việc từ `develop` mới nhất:
   ```bash
   git fetch origin
   git switch -c <tên-nhánh-việc> origin/develop
   ```
2. Mở pull request vào `develop`. GitHub chọn sẵn nhánh mặc định (`main`) làm đích, nên phải tự đổi đích sang `develop` (với `gh`: `--base develop`).
3. Gộp vào `develop` xong thì chạy lại mọi kiểm tra trên `develop` (CI tự chạy khi đẩy lên `develop`, xem tab **Actions**). Đạt hết mới mở pull request từ `develop` vào `main`.
4. Xoá nhánh việc đã gộp, cả trên GitHub lẫn trên máy. Không xoá `develop` và `main`.
5. Hỏi anh Quyết trước khi mở hay merge pull request. Merge bằng **Create a merge commit** (không dùng Squash hay Rebase).

### Kiểm tra

CI (`.github/workflows/ci.yml`) chạy khi đẩy lên `main` hoặc `develop` và khi mở pull request. CI chỉ kiểm thử và dựng thử image, không triển khai.

Trên máy: xem mục **Chạy trên máy** trong `README.md`.
