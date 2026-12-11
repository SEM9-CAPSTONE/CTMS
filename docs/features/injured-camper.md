# T05 – Camper bị thương, không thể đi tiếp

## 1. Kết luận

- **Trước khi sửa:** Porter báo được sự cố chấn thương, nhưng sự cố không gắn với Camper nào. Không có cách ghi nhận Camper dừng hành trình, nên người bị thương vẫn bị tính là đang đi.
- **Sau khi sửa:** Porter dừng hành trình riêng người bị thương; đoàn vẫn đi tiếp. Chuyến **không kết thúc được khi còn người chờ cứu trợ**.

## 2. Kết quả khảo sát hệ thống cũ

| Nội dung | Hiện trạng | Vấn đề |
| --- | --- | --- |
| Luồng cứu trợ | Porter báo sự cố, Host phân công và xử lý | Không biết Camper nào bị thương, không ghi được đã bàn giao cho ai |
| Camper không đi tiếp | Có trạng thái “Rời đoàn” | Không chức năng nào chuyển sang trạng thái này |
| Checkpoint còn lại | Porter xác nhận cho mọi người đã điểm danh | Người bị thương bị ghi là đã đến nơi họ không đến |
| Kết thúc chuyến | Chỉ cần chuyến đang diễn ra | Kết thúc được khi người bị thương chưa được bàn giao |

## 3. Luồng xử lý mới

1. **Báo sự cố:** Porter báo chấn thương hoặc ốm và chọn Camper bị ảnh hưởng.
2. **Dừng hành trình:** Camper ở trạng thái “Đang chờ cứu trợ”. Host nhận thông báo. Camper vẫn thuộc chuyến nên GPS vẫn hoạt động.
3. **Checkpoint còn lại:** không áp dụng cho Camper này. Cảnh báo chậm hơn đoàn cũng dừng. Checkpoint đã qua trước đó được giữ nguyên.
4. **Bàn giao:** Porter ghi người tiếp nhận (Host, y tế, cứu hộ hoặc người nhà) và giờ bàn giao. Lúc này Camper chuyển sang “Rời đoàn”.
5. **Nếu Camper hồi phục:** Porter chọn cho đi tiếp, các checkpoint sau lại được ghi nhận. Sự cố tự chuyển sang “Đã giải quyết” và Host được báo để dừng cứu trợ. Sự cố Host đã đóng thì giữ nguyên.
6. **Sự cố tự đóng:** Porter bàn giao hoặc báo đã ổn thì sự cố thành “Đã giải quyết”, có ghi lịch sử. Host xử lý ở trang Cứu trợ khẩn cấp; tab Sự cố chuyến đi chỉ để xem lại.

### Điều kiện kết thúc chuyến (phối hợp T04)

| Tình trạng | Kết thúc được? |
| --- | --- |
| Còn người chờ cứu trợ | Không, kể cả khi Porter điểm danh là an toàn |
| Đã bàn giao | Được; không cần điểm danh lại người này |
| Sự cố khác chưa đóng | Được |
| SOS chưa đóng | Không (T04) |

## 4. Kết quả kiểm thử

Kiểm thử qua HTTP với PostgreSQL thật: `services/api/test/trips.injured-camper.integration-spec.ts`. Tất cả đều đạt.

| Tình huống | Kết quả |
| --- | --- |
| Báo sự cố có chọn Camper | Host thấy tên Camper |
| Sự cố không chọn Camper hoặc không phải chấn thương, ốm | Không cho dừng hành trình |
| Porter không được phân công, Host, Camper | Từ chối |
| Gửi trùng hoặc gửi đồng thời | Một bản ghi, Host nhận một thông báo |
| Đoàn đến checkpoint tiếp theo | Ghi nhận cho người còn lại, không ghi cho người bị thương |
| Checkpoint qua trước khi dừng, đồng bộ muộn | Vẫn ghi nhận |
| Bàn giao thiếu người tiếp nhận hoặc sai giờ | Từ chối |
| Bàn giao hai lần | Giữ thông tin lần đầu |
| Hồi phục và đi tiếp | Checkpoint lại được ghi nhận, sự cố thành “Đã giải quyết”, Host nhận thông báo |
| Kết thúc khi còn người chờ cứu trợ | Chặn |
| Kết thúc sau bàn giao | Cho phép, sự cố đã giải quyết, đơn đặt chỗ hoàn tất |
| Camper đã bàn giao đánh giá chuyến đi và Porter | Nhận sau khi chuyến kết thúc, tính vào uy tín Porter |
| Người rời đoàn không qua bàn giao gửi đánh giá | Từ chối |

## 5. Giao diện

| Nơi | Chức năng |
| --- | --- |
| Mobile Porter, thẻ “Tình trạng đoàn” | Báo bị thương hoặc ốm, chọn không thể đi tiếp, bàn giao, ghi nhận đi tiếp được |
| Mobile Porter, màn điểm danh | Cảnh báo và khóa nút kết thúc khi còn người chờ cứu trợ |
| Web Host, tab Điểm danh & Hoàn tất | Nhãn “Đang chờ cứu trợ” hoặc “Đã bàn giao”, người báo, người tiếp nhận; thông báo trong chuông |
| Web Host, trang Cứu trợ khẩn cấp | Báo cáo của Porter nằm chung bảng với SOS, có cột người gửi và người cần cứu. Chi tiết có mô tả, mức độ, vị trí Porter và nút xem bản đồ. Host tiếp nhận được nhưng không đóng được; báo cáo chỉ thành “Đã giải quyết” khi Porter bàn giao hoặc báo đã ổn. Trang Tổng quan cũng cảnh báo và đếm các báo cáo này |
| Web Host, chi tiết sự cố | Tên người bị ảnh hưởng |
| Web Porter, tab Tuyến đường | Không hiện người chờ cứu trợ khi xác nhận điểm kiểm soát |

Báo sự cố, dừng hành trình và bàn giao lưu được khi mất mạng, có mạng thì tự gửi theo thứ tự. “Đi tiếp được” cần có mạng. Báo cáo chờ lấy vị trí tối đa 10 giây; không lấy được thì vẫn gửi và ghi rõ không có GPS.

Đã chạy thử trên ứng dụng thật (API, web, bản web của app mobile): báo bị thương, bị chặn kết thúc, bàn giao, kết thúc chuyến; Camper đã bàn giao được hệ thống cho phép đánh giá chuyến đi và Porter.

Để trình diễn: chạy `pnpm --filter @ctms/api seed:porter-lifecycle`, đăng nhập `porter@ctms.local`, mở chuyến “Ngắm biển từ đỉnh Bàn Cờ” và báo bị thương cho một Camper. Seed không tạo sẵn người chờ cứu trợ vì sẽ khóa nút kết thúc của phần trình diễn T04.

## 6. Lưu ý

- Hệ thống không tự hoàn tiền. Camper dùng “Hoàn tiền sau chuyến đi”.
- Camper đã bàn giao **được đánh giá** chuyến đi, Host và Porter sau khi chuyến kết thúc. Nhờ đó nhóm thấy được Porter hỗ trợ, sơ cứu chuyên nghiệp thế nào. Điểm này tính vào uy tín. Người rời đoàn vì lý do khác vẫn không được đánh giá.
- Dừng hành trình và bàn giao chỉ nhận khi chuyến đang diễn ra.
