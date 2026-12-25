# Kế hoạch hoàn thiện bản demo LMS

Cập nhật 19/12/2026. Đối chiếu bản demo đầu tiên (commit d980fa0) với tài liệu "Thiết kế kiến trúc nền tảng LMS bán khóa học". Mục tiêu đợt này: giao diện hiện đại theo cách các nền tảng học trực tuyến lớn đang làm (Coursera, Udemy, LinkedIn Learning), và làm nốt các phần nghiệp vụ còn thiếu để bản demo đi được trọn vòng: soạn khóa, bán, học, kiểm tra, cấp chứng chỉ, đối soát.

## 1. Rà soát: đã có và còn thiếu

| Phần | Theo thiết kế | Bản demo 1 | Đợt này |
|---|---|---|---|
| Giao diện | Trang công khai dựng sẵn ở máy chủ, back-office tách riêng | Giao diện tạm, chung một ứng dụng | Làm lại toàn bộ, tách back-office |
| Soạn khóa học | Giảng viên soạn chương, bài, tải video | Chỉ có dữ liệu mẫu | Trình soạn khóa học trong back-office |
| Phiên bản khóa học (vấn đề 1) | Bản nháp và phiên bản bất biến khi xuất bản | Chưa có | Làm |
| Video (vấn đề 4) | Tải lên nhiều phần, chuyển mã HLS nhiều chất lượng, hình mờ động | HLS mã hóa có sẵn từ dữ liệu mẫu | Tải lên, worker chuyển mã, hình mờ email |
| Tiến độ (vấn đề 2) | Nhịp tiến độ vào Valkey, ghi xuống PostgreSQL theo lô | Ghi thẳng PostgreSQL | Làm |
| Chống chia sẻ tài khoản (vấn đề 4) | Giới hạn số thiết bị | Chưa có | Giới hạn 3 phiên, quản lý thiết bị |
| Ghi chú, hỏi đáp trong bài | Module Learning | Chưa có | Làm |
| Bài kiểm tra (vấn đề 8) | Giờ tính ở máy chủ, tự lưu, nộp lũy đẳng, không lộ đáp án | Chưa có | Làm |
| Chứng chỉ (vấn đề 9) | PDF, mã QR, trang xác minh công khai | Chưa có | Làm |
| Đơn hàng (vấn đề 5) | Máy trạng thái có Hết hạn, Hoàn tiền | Chờ, Đã trả, Đã hủy | Thêm hết hạn đơn và hoàn tiền thu hồi quyền |
| Mã giảm giá (vấn đề 6) | Trừ lượt nguyên tử | Có, trừ lượt chưa có điều kiện | Trừ lượt có điều kiện |
| Chuyển khoản | Mã QR có sẵn số tiền, nội dung | Thông tin chữ | Mã VietQR sinh tại chỗ |
| Đối soát VNPay | Mỗi sáng đối chiếu ngày hôm trước | Chưa có | Việc định kỳ và trang đối soát |
| Hóa đơn điện tử (vấn đề 7) | Adapter, thời điểm phát hành là cấu hình | Ghi log | Adapter, nhà cung cấp mô phỏng, trang hóa đơn |
| Adapter bên ngoài | Thanh toán, email, kho file đứng sau giao diện chung | Viết thẳng | Tách adapter: email SMTP, kho file S3 (UniMinIO), thanh toán |
| Tìm kiếm tiếng Việt (vấn đề 13) | unaccent và trigram | Chưa có ô tìm | Làm |
| SEO (vấn đề 12) | Dựng ở máy chủ, dữ liệu cấu trúc Course, sitemap | Dựng ở trình duyệt | Làm |
| Dữ liệu cá nhân | Xuất và xóa theo Luật 91/2025 | Chưa có | Người học tải dữ liệu, gửi yêu cầu xóa |
| Tài liệu API | OpenAPI | Chưa có | Làm |
| Đóng gói | Docker image, Nginx | docker-compose chỉ có hạ tầng | Dockerfile cho API, worker, web, back-office; cấu hình Nginx |

Chưa làm trong đợt này, có lý do:
- Row Level Security của PostgreSQL: chưa bật, lý do và điều kiện bật xem mục 23.
- CDN, VPN cho back-office, giám sát Prometheus và Grafana, sao lưu: thuộc phần triển khai, bạn đã chốt chưa triển khai.
- VNPay sandbox thật: cần mã TMN và khóa bí mật do VNPay cấp cho bạn. Mã đã sẵn, chỉ đổi biến môi trường.
- Nhà cung cấp hóa đơn điện tử thật: cần hợp đồng và tài khoản với VNPT Invoice, Viettel hoặc MISA.
- SCORM, xAPI, LTI, livestream, ứng dụng di động: ngoài phạm vi giai đoạn đầu theo thiết kế.

## 2. Giao diện

Vấn đề của bản 1: dải màu tím xanh ở đầu trang, huy hiệu màu ở khắp nơi, thẻ bo tròn giống nhau, không ảnh, không tìm kiếm. Nhìn ra ngay là giao diện mẫu.

Cách làm lại, theo những gì Coursera, Udemy, LinkedIn Learning đang dùng:
- Nền trắng, chữ đậm rõ, một màu thương hiệu duy nhất dùng cho hành động chính. Không dải màu, không bóng đổ nặng.
- Phông Be Vietnam Pro (thiết kế cho tiếng Việt), thang chữ rõ ràng.
- Thanh trên cùng có ô tìm kiếm ở giữa, như Coursera và Udemy.
- Ảnh bìa khóa học dạng minh họa riêng cho từng khóa, không dùng khối màu trơn.
- Thẻ khóa học: ảnh, tên, giảng viên, số bài và thời lượng, trình độ, giá; huy hiệu chỉ dùng cho "Miễn phí".
- Trang khóa học: dải đầu nền tối với tên, mô tả, giảng viên; khung mua cố định bên phải; mục "Bạn sẽ học được"; nội dung khóa học dạng gập mở theo chương.
- Trang học kiểu Udemy: video lớn nền tối, mục lục bên phải có tiến độ từng chương, các thẻ Tổng quan, Ghi chú, Hỏi đáp dưới video.
- "Khóa của tôi" kiểu Coursera: tiếp tục bài đang học, phần trăm hoàn thành, chứng chỉ đã nhận.
- Back-office tách thành ứng dụng riêng (cổng 3001), thanh bên trái, bảng dữ liệu có lọc, giống trang quản trị của Coursera for Business hay Google Classroom.
- Biểu tượng nét mảnh (Lucide), trạng thái trống có hướng dẫn, phản hồi rõ khi bấm.

## 3. Thứ tự làm

1. Nền tảng giao diện: phông, màu, khoảng cách, thành phần dùng chung (nút, ô nhập, bảng, thẻ, hộp thoại, thông báo).
2. Trang người học: trang chủ, tìm kiếm, trang khóa học (dựng ở máy chủ, có dữ liệu cấu trúc), thanh toán, đơn hàng, khóa của tôi, trang học, kích hoạt, lời mời, đăng nhập.
3. Back-office riêng: tổng quan, khóa học và trình soạn, đơn hàng, đối soát, hóa đơn, dự án, người dùng, hộp thư, nhật ký.
4. Nghiệp vụ: phiên bản khóa học, tải và chuyển mã video, nhịp tiến độ, giới hạn thiết bị, ghi chú và hỏi đáp, bài kiểm tra, chứng chỉ, hết hạn đơn, hoàn tiền, mã giảm giá nguyên tử, VietQR, đối soát, hóa đơn, adapter, tìm kiếm, dữ liệu cá nhân, OpenAPI.
5. Đóng gói: Dockerfile, Nginx, docker-compose đủ các khối.
6. Kiểm thử: mở rộng kiểm thử đầu-cuối cho mọi luồng mới, kiểm thử đơn vị cho phần tính toán (chấm điểm, VietQR, đối soát).
7. Cập nhật trang demo riêng tư và README.

## 4. Tiêu chí xong

- Mọi luồng trong bảng trên chạy được với dữ liệu mẫu và có bước kiểm thử đầu-cuối.
- `pnpm build`, `pnpm test`, `pnpm smoke` đều qua.
- Không còn chữ "chưa có" trong README cho các phần nằm trong đợt này.

## 5. Kết quả (19/12/2026)

- Xong toàn bộ các hạng mục trong bảng ở mục 1, kể cả back-office riêng (`apps/admin`, 14 màn hình).
- Thêm một việc phát sinh khi làm đối soát: nút "Ghi nhận theo VNPay" cho giao dịch lệch. API tra lại cổng, chỉ ghi nhận khi cổng xác nhận đã trừ đúng số tiền.
- Kiểm thử: 118/118 bước đầu-cuối (`pnpm smoke`), 10/10 kiểm thử đơn vị (`pnpm test`), cả ba ứng dụng build được.
- Dockerfile, `docker-compose.yml` và cấu hình Nginx đã viết và kiểm tra cú pháp compose; chưa dựng image vì môi trường demo không có Docker daemon.
- Giao diện được xem lại bằng ảnh dựng từ HTML máy chủ trả về (không chạy JavaScript, phông thay thế), vì môi trường demo không tải được trình duyệt.

## 6. Sửa lỗi sau đánh giá mã (20/12/2026)

| Lỗi | Cách sửa |
|---|---|
| Video dài hơn 10 phút dừng giữa chừng vì chữ ký URL hết hạn | API cấp lại chữ ký (`GET /learn/:slug/lessons/:id/media-token`); trình phát xin chữ ký mới mỗi 8 phút và khi gặp lỗi 403, Safari nạp lại nguồn và xem tiếp từ chỗ cũ |
| Người lạ đăng ký bằng email nhân viên nhập từ Excel để chiếm tài khoản và suất học | Đăng ký với email đã có tài khoản tạo sẵn bị từ chối; hệ thống gửi lại liên kết đặt mật khẩu vào email đó (tối đa mỗi 10 phút). Liên kết hết hạn sau 7 ngày |
| Xóa bài trong bản nháp làm mất tiến độ người đang học | Chương và bài xóa mềm (`deletedAt`); phiên bản đang bán và tiến độ giữ nguyên |
| Giảng viên nào cũng sửa được khóa của người khác | Khóa có người phụ trách (`Course.ownerId`); giảng viên chỉ thấy và sửa khóa, hỏi đáp, video của mình; quản trị giao khóa trong mục Thông tin và giá |
| Khóa giải mã video nằm cạnh file video trong kho file | Khóa mã hóa bằng khóa chủ `MEDIA_MASTER_KEY` (AES-256-GCM) và lưu trong cơ sở dữ liệu; worker tự chuyển khóa cũ khi khởi động |
| Hình mờ email mất khi xem toàn màn hình | Toàn màn hình áp cho cả khung (video và hình mờ); iPhone dùng chế độ phủ kín cửa sổ |
| Nút đăng nhập tài khoản mẫu và cổng VNPay giả lập bật sẵn | Chỉ bật khi `DEMO_MODE=on`; khi `NODE_ENV=production`, API và worker không khởi động nếu thiếu khóa bí mật, khóa còn là giá trị mẫu, hoặc dùng cổng giả lập mà không bật `DEMO_MODE` |

Kiểm thử: 144/144 bước đầu-cuối (thêm 26 bước cho các lỗi trên), 10/10 kiểm thử đơn vị. Bộ kiểm thử đầu-cuối không còn ghi cứng ngày đối soát.

Nâng cấp cơ sở dữ liệu đang chạy: `prisma migrate deploy`. Sau đó quản trị cần giao người phụ trách cho các khóa cũ, vì khóa chưa có người phụ trách chỉ quản trị sửa được.

## 7. Học thử bài miễn phí (20/12/2026)

Trước đây ô "Cho học thử miễn phí" chỉ gắn nhãn "Học thử" trên trang bán; người chưa mua vẫn không mở được bài.

- Ai được học thử: người đã đăng nhập nhưng chưa có quyền học, với khóa miễn phí hoặc trả phí. Khách chưa đăng nhập bấm "Học thử" được đưa tới trang đăng nhập (hoặc tạo tài khoản miễn phí) rồi quay lại đúng bài. Lý do: hình mờ email trên video và chữ ký URL video gắn với từng người, nên vẫn giữ được chống phát tán. Khóa riêng của đơn vị (PRIVATE) không có học thử.
- Bài nào mở: bài được đánh dấu học thử trong phiên bản đang xuất bản. Đánh dấu hay bỏ đánh dấu chỉ có hiệu lực sau khi xuất bản lại.
- Học thử chỉ để xem: không ghi tiến độ, không làm bài kiểm tra, không ghi chú, không hỏi đáp, không chứng chỉ, không tạo ghi danh. Bài không học thử vẫn bị chặn (kể cả xin chữ ký video và khóa giải mã).
- API: `GET /learn/:slug` trả mục lục chế độ học thử (`preview: true`, bài khác `locked: true`) khi khóa có bài học thử; `GET /learn/:slug/lessons/:id`, `GET .../media-token` và khóa giải mã video mở cho bài học thử.
- Giao diện: trang bán có nút "Học thử miễn phí" và nhãn "Học thử" bấm được; trang học hiện "Đang học thử", bài khác có ổ khóa, khung mời mua, trình phát không gửi tiến độ.

Kiểm thử: 164/164 bước đầu-cuối (mục 18 mới, 19 bước; sửa 3 bước cũ vì người chưa ghi danh giờ vào được chế độ học thử), 10/10 kiểm thử đơn vị.

## 8. Học liệu theo chuẩn, giai đoạn 1 (21/12/2026)

Theo đánh giá "Đánh giá học liệu LMS theo chuẩn LMS và MOOC": chức năng soạn học liệu chưa đạt chuẩn liên thông nào, và người học tự bấm hoàn thành bài video nên lấy được chứng chỉ mà không xem. Giai đoạn 1 sửa phần ghi nhận học tập và học liệu cơ bản.

| Bước | Đã làm |
|---|---|
| 1. Hoàn thành bài do máy chủ quyết định | Mỗi nhịp tiến độ (15 giây, và khi bắt đầu phát, tạm dừng, tua) được so với nhịp trước: đoạn video chỉ được tính là đã xem khi vị trí tiến lên không nhanh hơn 2 lần thời gian thực (cộng 3 giây sai số). Tua tới, gửi nhịp dồn dập, xem lại một đoạn đều không được tính thêm. Các giây đã xem lưu dạng bitmap (mỗi bit một giây) ở Valkey, worker hợp xuống `LessonProgress.watchedMap`. Bài video mặc định phải xem 90% (giảng viên đổi được, 0 là không yêu cầu); bài đọc có thể đặt thời gian đọc tối thiểu tính từ lần đầu mở. Phiên bản xuất bản trước đây không có quy tắc: video tính 90%, bài đọc 0 giây. |
| 2. Nhật ký học tập dạng xAPI | Bảng `LearningEvent` ghi cùng giao dịch với tiến độ: mở bài (launched, gộp trong 5 phút), hoàn thành bài và khóa (completed, kèm phần trăm đã xem), bắt đầu làm (attempted), đạt và chưa đạt (passed, failed, kèm điểm, thời gian làm). Xuất ra statement xAPI 1.0.3, người học định danh bằng mã tài khoản (không kèm email). API: `GET /me/learning-records`, `GET /admin/courses/:id/learning-records` (người phụ trách và quản trị). Có trong tệp xuất dữ liệu cá nhân; bị xóa khi xóa tài khoản theo yêu cầu. Chưa có endpoint LRS và cmi5 (giai đoạn 3). |
| 3. Phụ đề và bản chép lời | Mỗi video có phụ đề theo ngôn ngữ (bảng `Caption`), nhận WebVTT hoặc SRT, tự đổi sang WebVTT, kiểm tra mốc thời gian không dài hơn video, bỏ thẻ lạ. Có hiệu lực ngay cho mọi bài gắn video, không cần xuất bản lại. Trình phát gắn thẻ track; tab "Bản chép lời" bấm từng câu để tua. Xuất bản trả về nhắc nhở cho video chưa có phụ đề; trình soạn cũng nhắc. |
| 4. Bài đọc Markdown | Bài đọc và mô tả video soạn bằng Markdown (GFM: tiêu đề, danh sách, bảng, khối mã, trích dẫn, liên kết). Máy chủ chuyển sang HTML bằng `marked` rồi lọc bằng `sanitize-html` theo danh sách thẻ cho phép; liên kết mở tab mới với `rel="noopener noreferrer nofollow"`; ảnh chỉ nhận từ kho ảnh của hệ thống (kiểm tra mấy byte đầu, tối đa 5 MB). Trình soạn có thanh công cụ, chèn ảnh, xem trước bằng đúng bộ lọc. Bài cũ (`bodyFormat = PLAIN`) vẫn hiển thị như trước cho đến khi giảng viên lưu lại. Người học nhận `bodyHtml`, không nhận mã Markdown gốc. Công thức toán xem mục 21. |
| 5. Tài liệu đính kèm | Bảng `LessonResource`: PDF, Word, Excel, PowerPoint, OpenDocument, TXT, CSV, ZIP, PNG, JPG, tối đa 100 MB, giữ tên file tiếng Việt. Chụp vào phiên bản khi xuất bản; luôn trả về dạng tải xuống (`application/octet-stream`, `nosniff`). Người học thử chỉ thấy số tài liệu, không tải được. Gỡ khỏi bản nháp là xóa mềm, phiên bản đang học vẫn tải được. |
| 6. Sắp xếp nội dung | Đưa chương lên, xuống; chuyển bài sang chương khác của cùng khóa (mã bài giữ nguyên nên tiến độ không đổi). Dùng nút và ô chọn thay cho kéo thả, để thao tác được bằng bàn phím. |

Kiểm thử: 210/210 bước đầu-cuối (mục 3 thêm 6 bước về điều kiện xem video; mục 19 mới 38 bước), 18/18 kiểm thử đơn vị (thêm thời gian xem, Markdown, phụ đề). Đã chạy thử trên trình duyệt Chromium thật 26 thao tác: soạn Markdown, chèn ảnh, xem trước, đính kèm, thêm phụ đề, xem video đến hết (bài tự hoàn thành), bản chép lời.

Nâng cấp cơ sở dữ liệu đang chạy: `prisma migrate deploy` (migration `20261221005327_phase1_learning_records`). Thư viện mới ở API: `marked`, `sanitize-html`. Kho file có thêm các thư mục `resources/`, `captions/`, `content-images/`. Sau khi nâng cấp, người học phải xem đủ 90% video mới hoàn thành bài; báo trước cho học viên đang học.

## 9. Học liệu theo chuẩn, giai đoạn 2: kiểm tra, đánh giá (21/12/2026)

| Bước | Đã làm |
|---|---|
| 7. Loại câu hỏi | Thêm 5 loại: đúng sai, điền khuyết (nhiều đáp án chấp nhận, không phân biệt hoa thường, tùy chọn chấp nhận gõ không dấu), ghép đôi, sắp xếp thứ tự, tự luận ngắn (chấm tay, có bài mẫu). Mỗi câu có điểm riêng. Tùy chọn của đề: xáo thứ tự câu, xáo lựa chọn, cho điểm từng phần (nhiều đáp án, ghép đôi). Câu sắp xếp luôn xáo, cột phải câu ghép đôi luôn xáo. Đề của mỗi lượt được chụp lại nên tải lại trang vẫn giữ nguyên. |
| 8. Ngân hàng câu hỏi | Câu hỏi thuộc khóa (không gắn bài), có nhãn và độ khó (dễ, vừa, khó). Bài kiểm tra có quy tắc rút đề: theo nhãn, độ khó, số câu; mỗi học viên nhận đề khác nhau. Xuất bản báo lỗi khi ngân hàng không đủ câu. Bỏ câu khỏi ngân hàng là xóa mềm. Thống kê từng câu qua các lượt đã chấm: số lượt gặp, tỉ lệ làm đúng, điểm trung bình. |
| 9. Nhập, xuất QTI và Excel | Xuất ngân hàng thành gói QTI 3.0 (.zip có imsmanifest.xml), nhập gói QTI 3.0 hoặc QTI 2.1 (.zip hoặc .xml, như xuất từ Moodle, Canvas). Excel có tệp mẫu kèm trang hướng dẫn; dòng lỗi bị bỏ qua và báo lại lý do. |
| 10. Chấm tay, sổ điểm, phúc khảo | Lượt làm có câu tự luận chờ giảng viên chấm (chưa tính hoàn thành, chưa mở lượt mới). Trang "Chấm bài" gom lượt làm cần chấm, bài tập đã nộp, yêu cầu phúc khảo của các khóa mình phụ trách; số việc chờ hiện ở menu. Điểm nhập ngoài khoảng 0 đến điểm tối đa của câu bị từ chối. Sổ điểm của khóa: điểm cao nhất từng bài, điểm tổng theo trọng số từng bài, số bài xong, chứng chỉ; tải Excel. Khóa có thể đặt điểm tổng tối thiểu để nhận chứng chỉ. Học viên xin phúc khảo mỗi bài một lần; giảng viên chấp nhận (chấm lại) hoặc từ chối, điểm cũ và mới lưu lại. Học viên xem "Điểm của tôi". |
| 11. Điều kiện mở bài, bài tập | Học tuần tự (xong bài trước mới mở bài sau), bài tiên quyết, chương mở theo ngày cố định hoặc số ngày sau khi đăng ký. Bài chưa mở vẫn hiện trong mục lục kèm lý do, máy chủ chặn mọi thao tác trên bài đó; bài học thử luôn mở. Loại bài mới "Bài tập": đề bài Markdown, nộp tệp (định dạng an toàn do giảng viên chọn, giới hạn số tệp và dung lượng) hoặc viết trực tiếp, số lần nộp; chấm theo tiêu chí (rubric) kèm nhận xét. Kết quả chấm tay, bài tập, phúc khảo đều ghi vào nhật ký xAPI (passed, failed). |

Kiểm thử: 262/262 bước đầu-cuối (mục 20 mới 52 bước), 27/27 kiểm thử đơn vị (thêm chấm từng loại câu, điểm từng phần, rút đề, QTI 3.0 khứ hồi 7 loại câu, nhập QTI 2.1, Excel). Trên Chromium thật 22 thao tác: đặt điều kiện chứng chỉ, thêm câu vào ngân hàng và nhập Excel, soạn đề 5 loại câu và quy tắc rút đề, bài tập có tiêu chí và bài tiên quyết, hẹn mở chương, học viên gặp bài chưa mở, làm đủ loại câu, nộp bài tập, giảng viên chấm tự luận và bài tập, học viên xin phúc khảo, giảng viên chấp nhận, sổ điểm, điểm của học viên. Giai đoạn 1 chạy lại vẫn đạt 26/26.

Nâng cấp cơ sở dữ liệu đang chạy: `prisma migrate deploy` (migration `20261221013809_phase2_assessment`). Thư viện mới ở API: `jszip`, `fast-xml-parser`. Kho file có thêm thư mục `submissions/`. Câu hỏi cũ giữ nguyên, mặc định 1 điểm.

## 10. Học liệu theo chuẩn, giai đoạn 3: liên thông (21/12/2026)

| Bước | Đã làm |
|---|---|
| 12. SCORM 1.2 và 2004 | Loại bài mới "Gói SCORM, cmi5". Giảng viên tải gói .zip; hệ thống đọc `imsmanifest.xml`, nhận ra SCORM 1.2, SCORM 2004 (bản 2 đến 4) hoặc cmi5 (`cmi5.xml`), chặn đường dẫn thoát thư mục (zip-slip), giới hạn 5000 tệp, 500 MB, tỉ lệ nén 200. Gói chạy trên miền nội dung riêng (`CONTENT_ORIGIN`) qua vé ký trong đường dẫn, không dùng cookie. Trang bọc cung cấp `window.API` (1.2) hoặc `API_1484_11` (2004), lưu dữ liệu `cmi` lên máy chủ khi gói gọi Commit hoặc Finish, báo trang học qua postMessage. CSP có nonce, chỉ trang học được nhúng. Hoàn thành theo trạng thái gói (completed, passed); bài có thể tính điểm với ngưỡng đạt riêng, điểm vào sổ điểm. Học lại giữ `suspend_data` và vị trí. |
| 13. LTI 1.3 Advantage (vai trò công cụ) | Moodle, Canvas, Blackboard nhúng khóa của LMS này. Đăng nhập OIDC (state, nonce lưu Redis), kiểm tra id_token theo JWKS của nền tảng. Deep Linking để giáo viên chọn khóa ngay trong nền tảng. Người học LTI được tạo tài khoản riêng theo (nền tảng, sub), không ghép theo email, và được cấp quyền học nguồn LTI. Gửi điểm về sổ điểm nền tảng (AGS) và lấy danh sách lớp (NRPS) do worker chạy, có ghi lỗi từng người. Back-office mục "Kết nối LTI": thông tin công cụ để khai ở nền tảng, thêm nền tảng, xem liên kết, đồng bộ ngay. |
| 14. Kho xAPI (LRS) và cmi5 | Kho xAPI 1.0.3 ngay trong LMS: Statement API (lưu, truy vấn, voided, trùng id có so sánh nội dung), State API, Agent Profile API, About. Khóa truy cập (key, secret) cho hệ thống bên ngoài tạo ở mục "Kho xAPI". cmi5: LMS.LaunchData, statement launched, mã lấy token dùng một lần, quy tắc moveOn, statement satisfied. Worker chuyển nhật ký học tập sang LRS bên ngoài nếu đặt `XAPI_FORWARD_*`. |
| 15. Common Cartridge 1.3 | Xuất khóa thành tệp .imscc (bài đọc thành trang HTML, tài liệu, liên kết, thảo luận, bài kiểm tra theo hồ sơ QTI 1.2 của CC); trước khi xuất báo những gì không mang theo được (video, gói SCORM, câu loại không có trong CC). Nhập .imscc 1.0 đến 1.3 thành khóa nháp mới. |
| 16. Open Badges 3.0 | Mỗi chứng chỉ có huy hiệu số OpenBadgeCredential, ký VC-JWT RS256 bằng khóa của hệ thống (lưu mã hóa bằng `MEDIA_MASTER_KEY`). Có hồ sơ đơn vị cấp, JWKS, Achievement và ảnh SVG cho từng khóa, trang kiểm tra chữ ký. Người nhận ghi bằng tên và email đã băm có salt. Trang xác minh chứng chỉ có nút tải huy hiệu đã ký và xem dữ liệu. |

Kiểm thử: 379/379 bước đầu-cuối (mục 21 đến 25 mới). Trên Chromium thật: SCORM 1.2 và 2004 (12 thao tác), cmi5 và kho xAPI, LTI với một nền tảng giả lập (8 thao tác: khai nền tảng, đăng nhập OIDC, Deep Linking, học, điểm về sổ điểm nền tảng, đồng bộ lớp), xuất rồi nhập Common Cartridge (4), huy hiệu trên trang chứng chỉ (3). Gói mẫu ở `apps/api/samples/`.

Chạy thật cần thêm: `CONTENT_ORIGIN` là một tên miền https khác trang học (API từ chối khởi động nếu sai), khối Nginx cho tên miền đó (`deploy/nginx/lms.conf`). Nâng cấp cơ sở dữ liệu: `prisma migrate deploy` (migration `20261221021839_phase3_packages`, `20261221023211_phase3_xapi_lrs`, `20261221053738_phase3_lti`). Thư viện mới ở API: `jose`. Kho file có thêm thư mục `packages/`.

Chưa thử với Moodle, Canvas hay một LRS thương mại thật; mới thử với nền tảng và LRS giả lập viết theo đặc tả.

## 11. Học liệu theo chuẩn, giai đoạn 4: tiếp cận WCAG 2.2 AA (21/12/2026)

Bước 17. Quét bằng axe-core (bộ luật WCAG 2.0, 2.1, 2.2 mức A và AA) trên Chromium thật ở 40 trang (trang học viên, trang học từng loại bài, đang làm bài kiểm tra, điểm của tôi, chứng chỉ, mọi trang back-office và các thẻ của trình soạn khóa). Lần đầu 19 trong 40 lần quét có lỗi, thuộc 5 loại luật của axe; kiểm tra tay bằng bàn phím và màn hình hẹp thấy thêm 3 vấn đề. Đã sửa hết:

| Lỗi | Tiêu chí | Đã sửa |
|---|---|---|
| Liên kết giữa câu chữ chỉ khác màu | 1.4.1 | Gạch chân liên kết trong đoạn văn, chú thích, bảng |
| Ảnh bìa khóa học có vai trò ảnh nhưng tên rỗng | 1.1.1 | Ảnh trang trí ẩn khỏi trình đọc màn hình, ảnh có nghĩa giữ tên |
| Chữ phụ trong mục lục bài đang học tương phản 4,16:1 | 1.4.3 | Đổi màu đậm hơn, đạt trên 4,5:1 |
| Ô chọn vai trò, ô ngày đối soát không có nhãn | 1.3.1, 4.1.2 | Thêm nhãn theo tên người, theo việc |
| Không có cách bỏ qua phần đầu trang | 2.4.1 | Liên kết "Bỏ qua tới nội dung chính" hiện khi bấm Tab, ở trang học viên, trang học, back-office |
| Ô tìm kiếm đầu trang tắt viền tiêu điểm | 2.4.7 | Viền tiêu điểm 2px; viền ô nhập đậm hơn |
| Ở màn hình 320px (tương đương phóng to 400%) trang cuộn ngang và mất ô tìm kiếm | 1.4.10 | Đầu trang xuống hàng, ô tìm kiếm luôn còn; nút trên thanh trang học thu thành biểu tượng có tên |
| Bài kiểm tra tính giờ không cách nào kéo dài | 2.2.1 | Quản trị cộng thêm 25%, 50%, gấp đôi, gấp ba thời gian cho từng người học (mục Người dùng, cột "Thêm giờ thi"); học viên thấy thời gian đã cộng; trình đọc màn hình báo khi còn 5 phút và 1 phút |

Kết quả sau khi sửa: 40/40 trang không còn lỗi axe; 58/58 thao tác kiểm tra tay bằng trình duyệt (Tab đầu tiên tới liên kết bỏ qua, Enter vào nội dung chính, mọi phần tử nhận tiêu điểm có viền, tiêu điểm không bị thanh dính đầu trang che, dàn lại ở 320px, tiêu đề trang riêng, khai báo tiếng Việt, cộng giờ thi); 386/386 bước đầu-cuối (mục 26 mới); kiểm tra giao diện giai đoạn 1, 2, SCORM chạy lại vẫn đạt.

Ngoài phần mã, giảng viên cần tự lo khi soạn: phụ đề cho mọi video (1.2.2, hệ thống đã nhắc video chưa có phụ đề), mô tả ảnh trong bài đọc (1.1.1), mô tả âm thanh cho video chỉ có hình (1.2.5), nội dung gói SCORM do bên ngoài soạn. Axe chỉ bắt được một phần lỗi; nên có người dùng trình đọc màn hình (NVDA, VoiceOver) thử trước khi mở cho người học thật.

Nâng cấp cơ sở dữ liệu: `prisma migrate deploy` (migration `20261221060649_phase4_accessibility`).

## 12. Rà soát an ninh, đợt 1 (21/12/2026)

Sửa 11 mục của đợt 1 trong bản rà soát kiến trúc và tính năng:

| Mục | Đã sửa |
|---|---|
| N1. API quản trị gọi được từ tên miền học viên, nhân viên không có xác thực hai lớp | Nginx gắn `X-LMS-Edge` (public, backoffice, content) cho từng tên miền và chặn đường `/api/admin`, `/api/pkg`, `/api/xapi`, `/api/docs` ở tên miền học viên; API tự lọc theo đầu này, đầu giả mạo không qua được. Nhân viên (quản trị, giảng viên, kế toán, quản lý đơn vị) dùng mã 6 số TOTP theo RFC 6238 (`STAFF_MFA`, mặc định bắt buộc khi chạy thật), phiên nhân viên 12 giờ, quản trị khác đặt lại được khi mất điện thoại. |
| N2. Gói SCORM và kho xAPI chạy chung tên miền với trang học | `/pkg` và `/xapi` chỉ phục vụ trên tên miền nội dung; `CONTENT_ORIGIN` phải là tên miền https khác trang học ở mọi chế độ. |
| N3. Hoàn tiền rồi worker vẫn mở lại quyền học | Worker khóa dòng đơn hàng và chỉ mở quyền khi đơn còn PAID; mở quyền theo đơn mua không gỡ trạng thái đã thu hồi; không xuất hóa đơn cho đơn không còn PAID. |
| N4. Zip độc (zip bomb) | Đếm số byte giải nén thật (không tin kích thước khai trong tệp) cho gói SCORM, cmi5, Common Cartridge, QTI, tệp Excel; giới hạn số tệp, tổng dung lượng, từng tệp, tỉ lệ nén; mỗi lúc chỉ xử lý một tệp nhập lớn. |
| N5. Cấu hình chạy thật vẫn bật thanh toán, hóa đơn, hộp thư giả | Thêm `DEPLOY_ENV` (demo, staging, production), bắt buộc. Production từ chối khởi động nếu VNPay mock hoặc sandbox, hóa đơn mock, thư không gửi qua SMTP, hoặc tắt 2FA nhân viên. |
| C1. Không xác minh email, ai cũng đăng ký trước được email nhân viên | Gửi thư xác minh khi đăng ký (gửi lại được); nhập danh sách Excel gặp tài khoản tự đăng ký chưa xác minh thì thu hồi tài khoản đó, xóa phiên, gửi thư đặt mật khẩu cho chủ thật. |
| C2. Không có quên mật khẩu, đổi mật khẩu | Trang Quên mật khẩu (liên kết 1 giờ, thông báo chung không lộ email có tồn tại), đổi mật khẩu ở trang Tài khoản; đặt hoặc đổi mật khẩu xóa các phiên khác. |
| C7, T1. LTI mở mọi khóa, gọi được địa chỉ nội bộ | Mỗi nền tảng có danh sách khóa được mở (mục Kết nối LTI, nút "Chọn khóa"); mọi lời gọi ra ngoài chỉ https, đúng tên máy của nền tảng, chặn địa chỉ nội bộ, không theo chuyển hướng; gửi điểm lỗi thì thử lại giãn dần, tối đa 10 lần. |
| T6. Chuyển hướng ra trang ngoài sau đăng nhập | Tham số `next` chỉ nhận đường trong trang. |
| T13. Cookie phiên | Chạy thật dùng `__Host-lms_sid`. |

Kiểm thử: 430/430 bước đầu-cuối (mục 27 mới và phần chọn khóa ở mục 23), 47/47 kiểm thử đơn vị (TOTP theo bộ mẫu RFC 6238, zip độc khai sai kích thước, chặn địa chỉ nội bộ, kiểm tra cấu hình). Trên Chromium thật 12/12 thao tác: quên mật khẩu, đổi mật khẩu, chặn `next` ra ngoài, bật 2FA bằng mã QR, đăng nhập hai bước, nút đặt lại 2FA, chọn khóa cho nền tảng LTI. Lần thử này bắt được một lỗi đã sửa: trang web và trang quản trị luôn chạy chế độ production nên tìm cookie `__Host-lms_sid` trong khi API chạy thử đặt `lms_sid`; nay hai trang nhận cả hai tên. Thử Nginx thật: tên miền học viên trả 404 cho `/api/admin` kể cả khi gửi đầu `X-LMS-Edge: backoffice` giả.

Nâng cấp: `prisma migrate deploy` (migration `20261221092000_security_batch1`; tài khoản đã có mật khẩu được coi là đã xác minh). Đặt `DEPLOY_ENV`, cập nhật khối Nginx theo `deploy/nginx/lms.conf`. Đổi tên cookie làm mọi người phải đăng nhập lại một lần. Nhân viên phải bật 2FA ở lần vào trang quản trị đầu tiên. Nền tảng LTI đã khai phải chọn khóa được mở, nếu không học viên vào qua LTI sẽ bị chặn. Chưa thử với Moodle thật.

## 13. Rà soát, đợt 2: luồng tiền và dữ liệu cá nhân (22/12/2026)

| Mục | Đã sửa |
|---|---|
| C3. Một người nhiều đơn chờ cùng một khóa, trả được cả hai | Mỗi người chỉ một đơn chờ cho một khóa (khóa theo người và khóa học trong giao dịch). Bấm mua chuyển khoản lần hai dùng lại đơn cũ; đổi cách trả thì đơn cũ bị hủy. Tiền vẫn về cho đơn cũ (VNPay hay chuyển khoản) thì vẫn ghi nhận và đánh dấu **Thu trùng, cần hoàn**, kèm mã đơn gốc. |
| C4. Xác nhận chuyển khoản không kiểm soát | Bắt nhập số tiền ngân hàng báo (phải đúng số tiền đơn) và mã giao dịch trên sao kê; một mã giao dịch chỉ dùng cho một đơn. Không tự xác nhận đơn của chính mình. Hai bước: kế toán ghi nhận, một kế toán khác hoặc quản trị duyệt (`TRANSFER_APPROVAL`, production không nhận `single`). Có nút bỏ ghi nhận khi nhập nhầm. |
| C5. Hóa đơn | Dòng hàng theo giá niêm yết cộng dòng chiết khấu thương mại; thuế suất `INVOICE_VAT_RATE` (KCT, 0, 5, 8, 10) và tiền thuế tách từ giá đã gồm thuế; hoàn tiền thì gửi yêu cầu hủy tới nhà cung cấp và ghi **Đã hủy** (hoàn trong lúc đang xuất cũng hủy); số hóa đơn duy nhất (dãy số trong PostgreSQL). Chưa nối nhà cung cấp thật: cần hợp đồng và tài liệu API. |
| C6. Xóa dữ liệu cá nhân chưa hết | Một chỗ duy nhất (`privacy.ts`) biết mọi bảng có dữ liệu của một người. Xóa: phiên, ghi chú, tiến độ, bài kiểm tra, bài nộp và tệp, phúc khảo, dữ liệu gói SCORM, cmi5, statement và tài liệu xAPI, chứng chỉ và PDF (huy hiệu theo đó mất), liên kết LTI, thư đã gửi; quyền học kết thúc; email trong yêu cầu dữ liệu và nhật ký kiểm toán được thay. Giữ đơn hàng, hóa đơn (chứng từ kế toán) và nội dung bài thảo luận (tên tác giả đổi thành "Người dùng đã xóa"). Tệp tải xuống có đủ các bảng trên. |
| C9. Giới hạn 600 yêu cầu mỗi phút mỗi IP | Đếm theo tài khoản khi đã đăng nhập, theo IP khi chưa; bộ đếm trong Valkey dùng chung mọi tiến trình. Danh sách phát và đoạn video có chữ ký không tính. Cả lớp chung một IP công ty không chặn lẫn nhau. |
| T2. Mã giảm giá vượt lượt | Mỗi người dùng một mã tối đa `maxPerUser` đơn (mặc định 1); đơn hết hạn hay bị hủy mà tiền vẫn về thì lấy lại lượt đã trả. |
| T3. IPN thành công sau khi đơn bị hủy bị bỏ qua | Ghi nhận như đơn hết hạn khi số tiền khớp. IPN cho đơn không phải VNPay hay sai mã website bị từ chối. |
| T4. Tra cứu VNPay (querydr) | Lưu `vnp_CreateDate` lúc tạo URL thanh toán và dùng khi tra cứu; kiểm chữ ký phản hồi; hẹn giờ 15 giây; báo rõ từng mã lỗi; đối soát ghi lỗi tra cứu thành dòng lệch thay vì dừng; ngày đối soát bị lỡ (7 ngày gần nhất) được chạy bù. |
| T5. Việc nền lỗi 8 lần là mất | Sự kiện chỉ coi là xong khi bộ xử lý chạy xong; lỗi hết số lần thử thì vào hàng chờ lỗi kèm lỗi gần nhất; quản trị xem và bấm **Chạy lại** ở mục **Hàng đợi xử lý**; việc kẹt quá 20 phút tự phát lại; worker ghi nhịp vào Valkey, trang tổng quan báo khi worker không chạy. |
| T7. Liên kết đặt mật khẩu, lời mời xem được trong hộp thư | Khi gửi thư thật qua SMTP, bản sao lưu trong hộp thư che mã trong liên kết. |
| T8. Dò mật khẩu, lộ email đã đăng ký | Đếm lần sai trong Valkey theo email (10 lần trong 15 phút, kể cả email không có tài khoản) và theo IP (100 lần); chặn mật khẩu phổ biến, mật khẩu chứa email hay họ tên. Đăng ký luôn trả lời giống nhau, không đăng nhập ngay: người đăng ký mở liên kết xác minh trong email, mở là đăng nhập luôn; email đã có tài khoản thì chủ hộp thư nhận thư báo. Tài khoản chưa xác minh đăng nhập nhận đúng câu trả lời như sai mật khẩu và được gửi lại thư xác minh. |
| T9. Giảng viên xem doanh thu công ty | Trang tổng quan của giảng viên chỉ có số liệu các khóa mình phụ trách, không có doanh thu, đơn hàng, đối soát. |

Thêm: đơn 0 đồng (mã 100%) không bấm hoàn tiền được; hộp thoại trong bảng quản trị không còn bị cắt chữ.

Kiểm thử: 474/474 bước đầu-cuối (mục 28 mới, các bước đăng ký và chuyển khoản cũ sửa theo luồng mới), 57/57 kiểm thử đơn vị (chữ ký querydr, tách thuế, dòng chiết khấu, kiểm tra mật khẩu, che mã trong thư). Trên Chromium thật 14/14 thao tác: đăng ký bị chặn mật khẩu phổ biến, trang kiểm tra hộp thư, xác minh email rồi vào học, kế toán ghi nhận sai số tiền bị báo, ghi nhận đúng thì chờ duyệt, quản trị duyệt, trang hàng đợi, trang hóa đơn có thuế suất, tổng quan giảng viên không có doanh thu.

Nâng cấp: `prisma migrate deploy` (migration `20261222060000_money_privacy_batch2`). Người đăng ký mới phải xác minh email mới đăng nhập được, nên email phải gửi được trước khi mở đăng ký. Chuyển khoản cần hai người. Chưa thử với VNPay sandbox thật (chưa có mã TMN) và chưa có nhà cung cấp hóa đơn thật.

## 14. Rà soát, đợt 3: vận hành (22/12/2026)

| Mục | Đã làm |
|---|---|
| CI | `.github/workflows/ci.yml`: mỗi lần đẩy mã hay mở PR, chạy dựng, kiểm thử đơn vị, migration, dữ liệu mẫu, API và worker thật, kiểm thử đầu-cuối trên PostgreSQL 17 và 18; dựng bốn image, chạy thử web và admin đến khi healthy, kiểm tra image api có ffmpeg và phông DejaVu. `pnpm audit` báo nhưng chưa chặn. |
| Kiểm tra sức khỏe | API: `/health`, `/health/ready` (cơ sở dữ liệu, Valkey, kho file trả lời trong 3 giây, tuổi nhịp worker; 503 nếu lỗi). Worker chạm tệp nhịp. Web và admin: `/healthz`. Mỗi image có `HEALTHCHECK`; compose chờ phụ thuộc healthy mới chạy. Các đường này trả 404 khi đi qua Nginx. |
| Ảnh gọn | Node 24. Web và admin dùng bản standalone của Next.js: 2,17 GB xuống 413 MB. API: `pnpm deploy --prod`, bỏ mã nguồn, Prisma CLI, TypeScript, bộ dịch truy vấn của CSDL khác: thư mục phụ thuộc 521 MB xuống 285 MB, ảnh 694 MB chưa kể ffmpeg. Chạy bằng người dùng `node`, không phải root. |
| PostgreSQL | Compose dùng `postgres:17`; CI thử 17 và 18 (máy Dell dùng 18). Hướng dẫn chuyển volume 16 lên 17 ở mục 12 tài liệu cài đặt. |
| Sao lưu | `deploy/backup`: `pg_dump` và kho file, mã hóa AES-256, SHA256, chép ra ngoài máy bằng rclone hoặc rsync (không có nơi lưu ngoài máy thì báo lỗi), giữ 14 ngày, systemd timer 2 giờ 15 mỗi đêm. Khôi phục thử mỗi Chủ nhật vào cơ sở dữ liệu tạm: đếm bảng, kiểm tra mỗi video sẵn sàng có tệp và khóa. |
| Giám sát | API trả `/metrics`: số yêu cầu và thời gian trả lời theo route, trạng thái từng thành phần, việc nền chờ, kẹt, lỗi, tiền chờ xử lý (chuyển khoản chờ duyệt, thu trùng, hóa đơn lỗi, đối soát lệch), thời điểm sao lưu gần nhất, bộ nhớ và vòng lặp sự kiện. `deploy/monitoring`: Prometheus, Alertmanager (email hoặc Telegram), Grafana có bảng **LMS: vận hành**, node-exporter; 17 cảnh báo có kiểm thử `promtool`. |
| Thử tải | `deploy/load/k6-lms.js`: khách xem danh mục và trang khóa học, học viên mở bài và gửi nhịp tiến độ; ngưỡng phân vị 95: xem dưới 300 ms, học dưới 500 ms, nhịp dưới 150 ms, lỗi dưới 1%. |

Kiểm thử: 474/474 bước đầu-cuối, 57/57 kiểm thử đơn vị (thêm: `/metrics`, `/health` không mở qua Nginx). Bốn image dựng và chạy healthy trên Docker; ứng dụng API sau khi cắt phụ thuộc trả đủ trang và số đo. Sao lưu rồi khôi phục thử: 11 migration, 55 người dùng, 17 khóa, 32 đơn, 58 tệp, mọi video có tệp và khóa; sửa một byte thì báo sai tổng kiểm, sai mật khẩu thì báo không giải mã được. Prometheus đọc được số đo của API, Grafana nạp bảng và mọi ô có dữ liệu, `promtool` kiểm thử cảnh báo đạt, `amtool` nhận cấu hình mẫu. k6 với 30 khách xem và 3 học viên: mọi ngưỡng đạt.

Chưa thử: CI chạy trên GitHub lần đầu (xem tab Actions), image api có ffmpeg (máy thử không tải được gói Debian, CI dựng được), chép ra ngoài máy bằng rclone hay rsync thật, cảnh báo tới email hay Telegram thật, thử tải trên máy Dell. Các việc còn lại của đợt 3 cần làm trên máy thật: cài timer sao lưu, chọn nơi lưu ngoài máy (UniMinIO ở máy khác, S3 hay Google Drive), điền người nhận cảnh báo.

## 15. Rà soát, đợt 4: tính năng bán hàng và việc còn lại (22/12/2026)

| Mục | Đã làm |
|---|---|
| Giá và đơn nhiều khóa | Một đơn có nhiều khóa. Mỗi dòng đơn lưu giá niêm yết, phần giảm và tiền thực thu; giá combo chia về từng khóa theo giá niêm yết, mã giảm chia theo tỉ lệ; tổng các dòng luôn bằng tiền đơn (kiểm thử đơn vị `pricing.spec.ts`). Đơn cũ được điền lại khi chạy migration. |
| Giỏ hàng | Học viên thêm, bỏ khóa, thanh toán cả giỏ một lần. Giỏ tự bỏ khóa đã có quyền học hay ngừng bán; gợi ý combo khi giỏ có khóa thuộc combo. Biểu tượng giỏ có số lượng ở đầu trang. |
| Combo | Quản trị tạo combo (tên, mô tả, giá, các khóa, bật bán). Trang combo dựng sẵn, trang khóa học và trang chủ gợi ý combo. Đã có một khóa trong combo thì không mua được combo đó (báo khóa nào để mua lẻ phần còn lại). |
| Mã giảm giá | Kế toán tạo, sửa, tắt mã trên trang quản trị: phần trăm hoặc số tiền, đơn tối thiểu, giới hạn khóa, ngày bắt đầu, ngày hết hạn, số lượt; xem số lượt đã dùng và tiền đã giảm. Mỗi thay đổi ghi nhật ký. |
| Thanh toán lại | Đơn hết hạn hay hủy có nút **Thanh toán lại**: tạo đơn mới cùng khóa, chọn lại cách trả; mã giảm không còn dùng được thì bỏ và báo. |
| Chuyển khoản tự động | Webhook SePay (khóa API, so sánh thời gian hằng): khớp mã đơn và đúng số tiền thì ghi nhận ngay; sai thì vào **Giao dịch ngân hàng** ở trạng thái Chưa khớp để kế toán gắn tay, người thứ hai duyệt. Gửi lại không ghi hai lần; tiền ra, tài khoản khác bị bỏ qua. Đối soát hằng ngày nêu khoản chưa khớp. |
| Báo cáo doanh thu | Theo ngày hoặc tháng và theo khóa (lượt bán, tiền vào, hoàn, thực thu, học viên, tỉ lệ hoàn thành), tính theo dòng tiền: hoàn tiền trừ vào ngày hoàn. Tải Excel ba trang; mỗi lần tải ghi nhật ký. |
| Phân trang | Đơn hàng, hóa đơn, nhật ký, giao dịch ngân hàng: trang 50 dòng, lọc theo trạng thái, cách trả, mã đơn hay email, khoảng ngày. |
| Thu hồi chứng chỉ | Hoàn tiền thì chứng chỉ và huy hiệu của khóa đó bị thu hồi (trừ khi còn quyền học từ nguồn khác); trang xác minh báo đã thu hồi, tải PDF trả 410. Thêm kiểm tra huy hiệu đã ký kèm trạng thái thu hồi. |
| Tải video thẳng lên kho, CDN | Kho S3: trình duyệt PUT thẳng lên kho bằng URL có chữ ký (tới 5 GB), API kiểm tra cỡ rồi giao worker chuyển mã; lượt bỏ dở tự dọn sau 24 giờ. Đoạn video có thể đọc thẳng từ kho bằng URL có chữ ký (`MEDIA_SEGMENTS=signed`) hoặc qua CDN (`MEDIA_CDN_BASE`); khóa giải mã vẫn chỉ qua API. |
| Trang dựng sẵn (ISR) | Trang khóa học, combo dựng sẵn, làm mới sau 5 phút hoặc ngay khi sửa (API gọi `/revalidate` của web có khóa). Phần riêng từng người (đã mua chưa, giỏ, tài khoản) tải sau ở trình duyệt. |
| Mục mức thấp | Nhật ký chỉ ghi thêm (trigger chặn sửa, xóa, truncate); ghi nhật ký đăng nhập, đăng nhập sai, đăng xuất, tải báo cáo và bảng điểm. Khóa ký tách riêng cho LTI và huy hiệu, đổi được từ trang Hệ thống. Suất dự án tính cả người đã gỡ; chọn tổ chức có sẵn khi tạo dự án, chặn tên trùng; nhập Excel không nhận tài khoản nhân viên hay của tổ chức khác. Bảng điểm đánh dấu điểm gói SCORM tự báo. LRS chỉ cho hủy câu lệnh của chính mình. ffmpeg chỉ đọc tệp video, giới hạn độ dài và thời gian, lỗi không lộ đường dẫn. `OPENAPI=on` bị chặn khi chạy thật. Nâng thư viện giải nén của Excel (hết lỗ hổng mức cao ở phần chạy). |

Kiểm thử: 551/551 bước đầu-cuối với kho trên đĩa và 551/551 với kho S3 (SeaweedFS), 66/66 kiểm thử đơn vị, 14/14 kiểm thử tải thẳng lên kho (`scripts/s3-direct-upload.mjs`) và 8/8 kiểm thử đoạn video qua kho và CDN (`scripts/s3-segments.mjs`). Xem trên trình duyệt: giỏ hàng, combo, thanh toán, mã giảm giá, báo cáo, giao dịch ngân hàng.

Chưa thử: webhook từ SePay thật (đã thử theo định dạng SePay công bố), MinIO và CDN thật, làm mới trang dựng sẵn khi web chạy nhiều bản. Chưa làm: hoàn một phần tiền, gọi API hoàn tiền của VNPay. `pnpm audit` còn báo lỗ hổng trong Prisma CLI (chỉ dùng lúc dựng và chạy migration, không có trong image chạy).

## 16. Liên thông thư viện số DSpace (22/12/2026)

| Mục | Đã làm |
|---|---|
| Cách nối | `LIBRARY_MODE=rest` (mặc định): REST API của DSpace 7, 8, 9, tìm qua Discovery, đọc Dublin Core, hỏi quyền tải từng tệp của người chưa đăng nhập (tính năng `canDownload`), nên tệp hạn chế và embargo theo đúng quyền thư viện. `LIBRARY_MODE=oai`: DSpace 5, 6 hoặc thư viện chỉ mở OAI-PMH; worker thu thập `oai_dc` (có resumptionToken, lấy phần mới theo mốc thời gian, bản ghi đã xóa) vào bảng `LibraryRecord`, tìm không dấu bằng chỉ mục trigram. LMS không cần tài khoản DSpace. |
| Giảng viên | Trong trang soạn bài, thẻ **Tài liệu thư viện số**: tìm (gõ không dấu được, lọc tài liệu có tệp), xem tệp và quyền tải, gắn vào bài kèm ghi chú và **Bắt buộc đọc**, sắp xếp, gỡ, **Cập nhật từ thư viện**. Máy chủ đọc lại thông tin từ thư viện lúc gắn, không nhận thông tin trình duyệt gửi. Trang **Thư viện số** của back-office: trạng thái kết nối, tra cứu thử, nút thu thập OAI-PMH cho quản trị. |
| Học viên | Trong bài: nhan đề, tác giả, năm, loại, tóm tắt, ghi chú của giảng viên, trạng thái (đọc được ngay, cần đăng nhập thư viện, chỉ có bản in, không còn trên thư viện); nút **Mở tài liệu** và **Xem trên thư viện** mở trang thư viện trong thẻ mới. Nút **Tài liệu thư viện** ở đầu trang học mở danh mục tài liệu cả khóa theo chương và bài. Người học thử chỉ thấy số tài liệu. |
| Phiên bản, cập nhật | Phiên bản xuất bản chụp danh sách tài liệu, ghi chú, bắt buộc đọc; thông tin mô tả và quyền tải đọc bản mới nhất, nên thư viện đổi quyền hay gỡ tài liệu thì học viên thấy ngay. Worker đọc lại sau `LIBRARY_REFRESH_HOURS` giờ. |
| An toàn | Liên kết mở đi qua LMS: kiểm tra quyền học bài, ghi nhật ký xAPI `experienced` (loại hoạt động document), rồi chuyển hướng tới địa chỉ dựng từ địa chỉ thư viện đã cấu hình và UUID/handle đã kiểm tra (không mở được địa chỉ tùy ý). Từ khóa được thoát ký tự Solr. Địa chỉ thư viện do quản trị máy chủ đặt nên được gọi http và mạng nội bộ; không đi theo chuyển hướng, có thời hạn chờ. |

Kiểm thử: mục 30 của bộ đầu-cuối (37 bước, DSpace giả lập ở cổng 4970, CI đặt `LIBRARY_DSPACE_URL`), 10 kiểm thử đơn vị (`dspace.spec.ts`, `library.service.spec.ts`).

Sửa sau góp ý của UniLib (22/12/2026): thu thập OAI-PMH trước đây không lưu `resumptionToken` giữa các lần chạy, nên kho thêm hơn 50 trang bản ghi trong một ngày thì lần nào cũng đọc lại 50 trang đầu. Nay LMS lưu token và mốc của lượt dở (bảng `LibrarySync`), lần sau đọc tiếp; token hết hạn (`badResumptionToken`) thì đọc lại lượt đó từ mốc của nó; lỗi giữa chừng giữ trang đã đọc. Đã thử với DSpace 8 thật đặt 1 bản ghi mỗi trang và `LIBRARY_OAI_MAX_PAGES=2`. Đã chạy với DSpace 8.7 thật (Docker) trên máy thử: tìm không dấu, tệp mở và tệp chỉ quản trị đọc được nhận đúng quyền, mở PDF qua LMS tải được, OAI-PMH thu đủ 4 bản ghi và tìm được. Chưa thử: DSpace 6 thật (chỉ thử OAI-PMH của DSpace 8), giao diện Angular của DSpace (trang đăng nhập thư viện khi mở tệp hạn chế), Common Cartridge chưa xuất tài liệu thư viện.

## 17. Kho file mặc định: SeaweedFS (22/12/2026)

Anh Quyết chốt SeaweedFS làm kho file khi chạy thật (giấy phép Apache 2.0, ít ràng buộc khi bán rộng), bỏ Garage.

| Việc | Đã làm |
|---|---|
| Compose | Dịch vụ `seaweedfs` (SeaweedFS 4.59, một máy, volume `seaweeddata`), dùng chung `S3_ACCESS_KEY`, `S3_SECRET_KEY` với API; thiếu khóa thì không chạy. API, worker mặc định `STORAGE_DRIVER=s3`, `S3_ENDPOINT=http://seaweedfs:8333`. Cổng quản trị của SeaweedFS chỉ nghe trong container, cổng S3 chỉ 127.0.0.1 trên máy chủ |
| Bucket, CORS | `scripts/s3-init.mjs`: tạo bucket, đặt CORS (quản trị được PUT, học viên được GET) |
| Tên miền kho | `deploy/nginx/kho.conf` (tùy chọn): đọc từ ngoài, tải lên chỉ từ mạng nội bộ, giữ Host cho chữ ký S3. Chưa có tên miền kho thì video gửi qua API (`MEDIA_DIRECT_UPLOAD` tự tắt khi trình duyệt không tới được kho) |
| Kiểm tra cấu hình | Chạy thật mà kho S3 thiếu khóa, `S3_PUBLIC_ENDPOINT` không phải https, hoặc `MEDIA_SEGMENTS=signed` khi kho chỉ ở mạng nội bộ: API không khởi động |
| Sao lưu | `backup.sh` tự chọn chép bucket bằng rclone ra `BACKUP_S3_TARGET` (`hien-tai/`, tệp xóa hay ghi đè giữ ở `da-doi/` 30 ngày); `restore-test.sh` kiểm tra video trong CSDL có tệp ở bản ngoài máy |
| CI | Thêm lượt PostgreSQL 17 + SeaweedFS: kiểm thử đầu-cuối và tải thẳng lên kho |

Kiểm thử trên máy thử: 589/589 bước đầu-cuối với SeaweedFS trên bản đã gộp SSO và DSpace (tệp nằm trong bucket, không ghi ra đĩa), 14/14 tải thẳng lên kho, 6/6 đoạn video có chữ ký, 80/80 kiểm thử đơn vị; tải 30 MB qua Nginx với chữ ký theo tên miền kho; sao lưu, xóa một tệp, sao lưu lại (tệp vào `da-doi/`), khôi phục thử đạt.

Chưa thử: SeaweedFS trên máy Dell thật, dung lượng lớn (hàng trăm GB), nâng phiên bản SeaweedFS.

## 18. Đăng nhập một lần qua WSO2 (22/12/2026)

| Mục | Đã làm |
|---|---|
| Giao thức | OpenID Connect, luồng Authorization Code có PKCE S256, client bí mật (`client_secret_basic`). Kiểm tra id_token: chữ ký theo JWKS (đọc lại JWKS một lần khi IdP đổi khóa cùng `kid`), `iss`, `aud`, hạn, `nonce`, `azp`. Đọc thêm userinfo khi id_token thiếu email hay họ tên. State một lần dùng trong Valkey, gắn với trình duyệt bằng cookie (chống ép đăng nhập) |
| Tài khoản | Bảng `ExternalIdentity` (issuer + sub). Lần đầu gắn theo email IdP đã xác minh, chưa có thì tự tạo học viên (`OIDC_JIT`). Tài khoản tự đăng ký chưa xác minh bị lấy lại cho chủ thật (bỏ mật khẩu, đăng xuất mọi nơi). Email đã gắn sub khác thì từ chối, quản trị gỡ ở mục **Người dùng**. Họ tên ghép kiểu Việt (họ trước) |
| Hai trang | Nút SSO ở trang đăng nhập học viên và quản trị. SSO quản trị chỉ qua tên miền quản trị, học viên bị chặn, không tạo phiên |
| Xác thực hai lớp | Đã bật TOTP trên LMS thì vẫn nhập mã sau SSO (vé bước 2 sau dấu `#`); `OIDC_MFA_AMR` liệt kê cách xác thực bên IdP được tính là hai lớp |
| Đăng xuất | RP-Initiated Logout (`id_token_hint`, quay về đúng trang học viên hay quản trị); Back-Channel Logout: kiểm chữ ký, sự kiện, không có nonce, chống dùng lại `jti`, xóa phiên theo `sid` hoặc mọi phiên SSO theo `sub`, phiên mật khẩu giữ nguyên |
| Dữ liệu cá nhân | Dữ liệu xuất có tài khoản SSO đã gắn; xóa tài khoản thì xóa liên kết |

Kiểm thử: `scripts/sso-smoke.mjs` 56 bước với IdP giả lập (CI), 6 kiểm thử đơn vị (`oidc.spec.ts`), bộ đầu-cuối cũ 552/552 khi bật SSO. Đã chạy với WSO2 Identity Server 7.1.0 thật (Docker) qua Chromium: 21/21 bước (tự tạo tài khoản, gắn tài khoản có sẵn, một lần đăng nhập vào cả hai trang, chặn học viên ở trang quản trị, đăng xuất chung hai chiều, nhập mã TOTP sau SSO). Ghi nhận khi thử: WSO2 chỉ gửi `email_verified` và họ tên khi bỏ hỏi đồng ý (Skip login consent) hoặc người dùng đã đồng ý các thuộc tính đó; chứng chỉ mặc định của WSO2 7.1.0 hết hạn 08/01/2026.

Chưa làm: SAML (WSO2 có OIDC nên không cần), đồng bộ vai trò nhân viên từ nhóm WSO2 (vai trò vẫn cấp trong LMS), đăng xuất qua kênh trước (front-channel). Chưa thử: WSO2 sau proxy của đơn vị, nhiều tổ chức (tenant) WSO2, WSO2 bản 5.x, 6.x.

## 20. Kiểm thử giao diện bằng Playwright (24/12/2026)

Trước đây không có kiểm thử giao diện trong repo; các lần chạy Chromium ở các mục trên là làm tay. Thêm `apps/e2e` (`pnpm e2e`, 14 bài):

| Nhóm | Kiểm tra |
|---|---|
| Trang công khai | Trang chủ, tìm không dấu, trang khóa, sitemap, robots, chứng chỉ sai mã, chưa đăng nhập bị chuyển về trang đăng nhập, sai mật khẩu |
| Học viên | Khóa đã mua, trang học có mục lục, khóa chưa mua không lộ bài, trang tài khoản, học viên không vào được back-office |
| Back-office | Quản trị mở 21 trang không lỗi JavaScript và không hiện `undefined`, `NaN`; trình soạn khóa; kế toán và quản lý đơn vị chỉ thấy phần của mình |
| Mua hàng | Mua khóa qua cổng VNPay giả lập, đơn thành công, khóa vào Học của tôi, kế toán thấy đơn |

Cách chạy: nạp dữ liệu mẫu mới, bật API, worker, web, admin, rồi `CHROMIUM_PATH=<đường dẫn Chromium> pnpm e2e` (không đặt thì Playwright dùng trình duyệt của nó, cần `playwright install chromium`). Bài mua hàng ghi dữ liệu nên chạy lại phải nạp lại dữ liệu mẫu. Phiên đăng nhập được lưu một lần ở `global-setup.ts` vì API chặn đăng nhập dồn dập (429).

Kiểm thử: 14/14 trên PostgreSQL 16, đồng thời 97 kiểm thử đơn vị, bộ đầu-cuối 589 bước và SSO 64 bước đạt trước đó. Chưa thêm vào `ci.yml`: bộ đầu-cuối cũ cũng ghi dữ liệu mẫu nên cần chốt thứ tự chạy hoặc dùng CSDL riêng, và chưa chạy thử được vì GitHub Actions đang ngưng.

Phát hiện khi viết: sau khi đơn chuyển PAID, quyền học được cấp bởi worker chậm vài trăm mili giây, nên mở Học của tôi ngay lúc đó có thể chưa thấy khóa vừa mua.

## 21. Công thức toán trong bài đọc (24/12/2026)

| Mục | Cách làm |
|---|---|
| Soạn | LaTeX trong Markdown: `$...$` (trong dòng), `$$...$$` (khối). Trình soạn có nút Σ và xem trước bằng đúng bộ dựng của máy chủ |
| Lưu | Giữ nguyên LaTeX trong bài, không lưu HTML đã dựng, nên phiên bản bất biến và xuất dữ liệu không đổi |
| Dựng | Máy chủ tách công thức ra trước `marked` (marked sẽ phá `_`, `\`, `*`), lọc HTML như cũ, rồi thay bằng KaTeX (`trust: false` nên chặn `\href`, `\url`, `\includegraphics`; giới hạn `maxSize`, `maxExpand`; tối đa 200 công thức mỗi bài, mỗi công thức 2000 ký tự). Kết quả có cả HTML và MathML nên trình đọc màn hình đọc được |
| Kiểm thử | Test đơn vị (XSS, giới hạn, giá tiền, mã giữ chỗ), mục 32 của smoke, và `apps/e2e/tests/math.spec.ts` (Chromium thật: công thức hiện, phông KaTeX nạp xong, không lỗi JavaScript) |
| Hiển thị | Trình duyệt chỉ cần CSS và phông KaTeX (`katex/dist/katex.min.css` trong web và admin), không chạy JS dựng công thức |
| Không nhầm | Giá tiền "$5 và $10", khối mã và mã trong dòng không bị coi là công thức; bài văn bản thuần (PLAIN) không dựng |

Công thức trong câu hỏi trắc nghiệm: xem mục 24.

## 22. Common Cartridge: tài liệu thư viện số và công thức (24/12/2026)

Trước đây tài liệu thư viện gắn vào bài **bị bỏ mất lặng lẽ** khi xuất `.imscc`, kể cả khỏi danh sách "không mang theo được". Nay:

| Mục | Cách làm |
|---|---|
| Tài liệu thư viện | Xuất thành **liên kết web** (`imswl`) tới trang tài liệu, mỗi bài một thư mục "Tài liệu thư viện số: tên bài"; nhãn có nhan đề, tác giả, năm, ghi chú giảng viên và "[Bắt buộc]". **Không bao giờ chép tệp vào gói**: chép là đưa bản sao ra ngoài quyền của thư viện (hạn chế, embargo, bản quyền) và người nhận giữ mãi. Mở liên kết thì thư viện tự quyết quyền theo người mở |
| Điều kiện | Cần `LIBRARY_DSPACE_UI_URL` (hoặc DSpace tự báo) là địa chỉ **công khai**. Địa chỉ nội bộ (localhost, 10.x, 172.16 đến 31, 192.168.x, tên không có dấu chấm, `.local`) không đưa vào gói gửi ra ngoài; danh sách cảnh báo nói rõ lý do |
| Cảnh báo | Danh sách "không mang theo được" nêu số tài liệu xuất thành liên kết (tệp không đi theo, người nhận cần quyền thư viện), tài liệu đã mất khỏi thư viện (bỏ), và số tài liệu không xuất được |
| Công thức | Xuất MathML (không kèm HTML KaTeX vì gói không mang CSS). Khi nhập, MathML có chú thích LaTeX (KaTeX, MathJax) đổi lại thành `$...$`; MathML khác mất thẻ, chỉ còn chữ |

Chưa làm: xuất liên kết LTI cho tài liệu (cần UniLib có điểm LTI launch và thử với Moodle thật), nhập liên kết web trùng địa chỉ thư viện thành tài liệu thư viện. Nhập MathML không có chú thích LaTeX: mục 24.

## 23. Row Level Security: quyết định và lưới an toàn (24/12/2026)

Mô tả cũ ("cột tổ chức đã có ở mọi bảng") không đúng: `orgId` chỉ có ở 6 bảng (Course, MediaAsset, Bundle, Order, Project, Enrollment). Bảng của người học (Attempt, Submission, Note, Certificate, LearningEvent...) chỉ có `userId`.

**Hiện trạng:** cách ly nằm hoàn toàn ở tầng ứng dụng (`userId` của phiên, `Course.ownerId`, `Enrollment`, `AccessMode.PRIVATE`, `ORG_MANAGER` so `orgId` với dự án). Tài khoản `lms` là chủ cơ sở dữ liệu nên RLS không áp cho nó nếu không `FORCE`. Đã rà các truy vấn thô: `reports.service.ts` chỉ chạy cho kế toán và tổng hợp toàn nền tảng; `library.service.ts` dùng tham số hóa, số trang ép nguyên và chặn ở 99; phần còn lại là khóa dòng (`FOR UPDATE`) theo mã đã kiểm tra quyền.

**Quyết định:** chưa bật RLS. Với Prisma, RLS đúng nghĩa phải bọc mọi truy vấn vào giao dịch có `set_config('app.user_id', ...)` và tách tài khoản API, worker, migrate; công lớn mà LMS chỉ có đơn vị khách hàng mua suất học, không phải nhiều trường dùng chung cơ sở dữ liệu như UniLib.

| Bước | Việc | Khi nào |
|---|---|---|
| A (đã làm) | Mục 31 của `smoke.mjs`: thử trực tiếp từng đường đọc, sửa, xóa dữ liệu của người khác (lượt làm bài, ghi chú, đơn hàng, nhật ký học tập, dự án của đơn vị khác, quản lý chưa gắn đơn vị, khóa của giảng viên khác). Thêm đường mới có dữ liệu riêng thì thêm một dòng ở đây | Xong |
| B | Tách tài khoản cơ sở dữ liệu: `lms_app` (không phải chủ, không BYPASSRLS), `lms_worker`, `lms_migrate`; thu hẹp quyền (API không cần DELETE hay TRUNCATE nhật ký) | Khi triển khai máy Dell |
| C | Bật RLS cho nhóm bảng theo đơn vị (Project, Enrollment, Order, Course PRIVATE) theo `app.org_id`, qua Prisma extension | Khi có nhiều đơn vị thật dùng chung và hợp đồng đòi cách ly ở tầng cơ sở dữ liệu, hoặc khi dùng chung cơ sở dữ liệu với hệ thống khác |
| D | RLS theo `userId` cho mọi bảng người học | Không làm: công rất lớn, lợi ích thấp so với B và C |

## 24. Công thức trong bài kiểm tra và các điểm liên thông với UniLib (25/12/2026)

**Công thức trong câu hỏi.** Nội dung câu, đáp án, vế ghép và giải thích gõ LaTeX giữa hai dấu `$` như ở bài đọc. Lưu nguyên chữ gốc (ngân hàng câu hỏi, Excel, bản chụp của lượt làm bài không đổi). Máy chủ thêm `textHtml`, `html` (đáp án, vế ghép), `explanationHtml` chỉ khi chữ có công thức, trình duyệt dựng bằng `dangerouslySetInnerHTML` phần đó. Chữ thường được thoát ký tự, không có Markdown hay HTML của người soạn, nên không có bộ lọc riêng; phần HTML duy nhất do KaTeX dựng với `trust: false`. Đề chưa nộp vẫn không có đáp án đúng và giải thích. Ô chọn vế ghép (`<select>`) chỉ hiện chữ gốc vì thẻ `<option>` không chứa HTML. Back-office có nút xem trước công thức của câu hỏi và giải thích (`/admin/markdown/preview-inline`). QTI và Excel mang công thức dạng chữ `$...$` nên khứ hồi trong LMS không mất; nền tảng khác đọc gói QTI sẽ thấy chữ `$...$`, chưa xuất MathML trong QTI.

| Việc liên thông | Cách làm | Thử bằng |
|---|---|---|
| Tự điền cấu hình | `LIBRARY_UNILIB_URL` rồi đọc `/.well-known/unilib` (mục 11a hướng dẫn cài đặt) | Test đơn vị với đúng thân UniLib trả |
| Webhook `readinglist.updated` | `POST /api/library/webhook/unilib`, kiểm chữ ký `X-UniLib-Signature` (HMAC-SHA256 trên `t.thân`, lệch quá 5 phút bị từ chối, hai khóa lúc xoay), khử trùng theo `id`, bỏ sự kiện cũ hơn, chỉ ghi gợi ý theo mã học phần. Khóa có cột `libraryCourseCode`; giảng viên thấy tài liệu mới chưa gắn của khóa và chọn bài để gắn, hoặc bỏ qua. Cùng danh mục thì không mở lại gợi ý đã bỏ qua | Test đơn vị, smoke phần thư viện số (webhook ký thật, cloudevents+json) |
| Nhập gói từ thư viện | `POST /admin/lessons/:id/package-from-library`: máy chủ tự chọn tệp `.zip` mở công khai (đúng một tệp), tải từ máy chủ thư viện đã cấu hình, không theo chuyển hướng, chặn quá 500 MB, rồi đi đúng đường nhập như tải lên | Test đơn vị với bản giả của DSpace; chưa thử với UniLib thật |
| MathML không chú thích | Đổi phân số, mũ, chỉ số, căn, tổng, ngoặc, bảng, chữ Hy Lạp sang LaTeX khi nhập Common Cartridge; công thức quá lớn hoặc không hiểu thì giữ nguyên | Test đơn vị |
| Hợp đồng UniLib | `unilib.contract.spec.ts` chạy bộ đọc của LMS trên đúng ví dụ trong tài liệu hợp đồng DSpace của UniLib | Chạy cùng test đơn vị trong CI |

Thay đổi cơ sở dữ liệu: cột `Course.libraryCourseCode`, bảng `LibraryWebhookEvent`, `ReadingListSuggestion` (migration `20261225100000_library_reading_suggestions`). API khởi động với `rawBody` để đọc nguyên văn thân webhook.

Kiểm thử: 125 test đơn vị, smoke 642 bước (thêm mục 33 công thức trong bài kiểm tra và các bước webhook), sso-smoke 64, e2e Playwright 17 (thêm `quiz-math.spec.ts` và `library-suggest.spec.ts`: bấm hết luồng gợi ý tài liệu và nhập gói, cần API có `LIBRARY_DSPACE_URL=http://127.0.0.1:4970/server` và `LIBRARY_WEBHOOK_SECRET` như ci.yml).

Chưa làm: chạy bộ đọc của LMS với UniLib bản `staging` thật (bài hợp đồng mới dùng ví dụ trong tài liệu), xuất MathML trong QTI, gợi ý theo nhiều mã học phần cho một khóa, kiểm thử webhook với UniLib thật qua HTTPS.
