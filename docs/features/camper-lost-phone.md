# T04 – Camper mất điện thoại

## 1. Kết luận

- **Trước khi sửa:** Porter kết thúc được chuyến khi Camper mất điện thoại, nhưng hệ thống không kiểm tra an toàn. Porter xác nhận checkpoint thay được trên web, nhưng không có lý do và dấu vết.
- **Sau khi sửa (API):** Porter xác nhận thay có lý do, có lưu vết. Muốn kết thúc chuyến, Porter phải điểm danh đủ đoàn và không còn SOS chưa đóng.
- **Không bắt buộc đủ checkpoint**, nên mất điện thoại không làm kẹt chuyến.

## 2. Kết quả khảo sát hệ thống cũ

| Nội dung | Hiện trạng | Vấn đề |
| --- | --- | --- |
| Camper xác nhận checkpoint | Tự động, cần 3 mẫu GPS hợp lệ từ máy Camper | Mất máy thì không ghi nhận được; không có cách xác nhận tay |
| Porter xác nhận thay | Nút “Xác nhận đến” trên web | Đánh dấu mọi người đã điểm danh, kể cả người vắng; không lưu lý do; gửi lại thì ghi đè giờ cũ |
| Porter kết thúc chuyến | Chỉ cần chuyến đang diễn ra | Kết thúc được khi còn người thất lạc hoặc SOS chưa đóng |

## 3. Luồng xử lý mới

1. Porter gặp trực tiếp Camper và báo mất thiết bị: mất, hỏng hoặc hết pin. Host nhận thông báo.
2. Tại checkpoint, Porter xác nhận cho Camper. Hệ thống lưu là “xác nhận thay”: người xác nhận, lý do, giờ, có hay không có vị trí GPS.
3. Nếu tìm lại được máy, Porter đánh dấu đã có lại máy. Dữ liệu tự động trên máy vẫn đồng bộ và được ưu tiên hiển thị; bản ghi của Porter vẫn giữ.
4. Trước khi kết thúc, Porter chọn tình trạng từng người.

| Tình trạng | Điều kiện |
| --- | --- |
| Có mặt an toàn | Không cần lý do |
| Rời đoàn sớm | Bắt buộc có lý do |
| Không tham gia | Bắt buộc có lý do; chỉ dùng cho người chưa từng điểm danh có mặt |

Hệ thống **chặn kết thúc** khi còn người chưa rõ tình trạng hoặc SOS chưa đóng. Nếu có người thất lạc, Porter báo sự cố và chuyến vẫn ở trạng thái đang diễn ra.

## 4. Kết quả kiểm thử

Kiểm thử qua HTTP với PostgreSQL thật: `services/api/test/trips.lost-phone.integration-spec.ts`. Tất cả đều đạt.

| Tình huống | Kết quả |
| --- | --- |
| Báo mất thiết bị rồi xác nhận checkpoint | Lưu là xác nhận thay, có audit |
| Chưa báo mất thiết bị | Lưu là xác nhận thường, không tính xác nhận thay |
| Porter không được phân công, Host, hoặc chưa gặp trực tiếp Camper | Từ chối |
| Gửi trùng hoặc gửi đồng thời | Chỉ một bản ghi |
| Bổ sung người đến sau | Giờ đến của người trước giữ nguyên |
| Tìm lại máy, máy đồng bộ muộn | Không trùng, ưu tiên dữ liệu từ máy Camper |
| Báo cáo lưu khi mất mạng, gửi sau khi kết thúc chuyến | Nhận nếu ghi trước lúc kết thúc |
| Kết thúc khi chưa qua checkpoint nào, đã điểm danh đủ | Cho phép |
| Thiếu người trong danh sách điểm danh | Chặn, chuyến vẫn đang diễn ra |
| SOS chưa đóng | Chặn; Host đóng SOS xong thì kết thúc được |
| Hai yêu cầu kết thúc cùng lúc | Điểm danh chỉ ghi một lần |

## 5. Còn lại

- Giao diện Porter trên mobile, nhãn “Mất thiết bị” cho Host và dữ liệu seed nằm ở nhánh `chore/porter-lost-phone-ui`.
- API và bản mobile mới phải phát hành cùng lúc: bản mobile cũ không gửi điểm danh nên sẽ không kết thúc được chuyến.
