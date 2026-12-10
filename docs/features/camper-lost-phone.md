# T04 – Camper mất điện thoại

## 1. Kết luận

- **Trước khi sửa:** Porter kết thúc được chuyến khi Camper mất điện thoại, nhưng hệ thống không kiểm tra an toàn. Porter xác nhận checkpoint thay được trên web, nhưng không có lý do và dấu vết.
- **Sau khi sửa:** Porter xác nhận thay có lý do, có lưu vết. Muốn kết thúc chuyến, Porter phải điểm danh đủ đoàn và không còn SOS chưa đóng.
- **Không bắt buộc đủ checkpoint**, nên mất điện thoại không làm kẹt chuyến.

## 2. Kết quả khảo sát hệ thống cũ

| Nội dung | Hiện trạng | Vấn đề |
| --- | --- | --- |
| Camper xác nhận checkpoint | Tự động, cần 3 mẫu GPS hợp lệ từ máy Camper | Mất máy thì không ghi nhận được; không có cách xác nhận tay |
| Porter xác nhận thay | Nút “Xác nhận đến” trên web | Đánh dấu mọi người đã điểm danh, kể cả người vắng; không lưu lý do; gửi lại thì ghi đè giờ cũ |
| Porter kết thúc chuyến | Chỉ cần chuyến đang diễn ra | Kết thúc được khi còn người thất lạc hoặc SOS chưa đóng |

## 3. Luồng xử lý mới

1. Porter gặp trực tiếp Camper và báo sự cố điện thoại: mất, hỏng, hết pin hoặc không bắt được GPS. Host nhận thông báo.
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
| Điện thoại còn nhưng không bắt được GPS | Porter xác nhận thay được, không phải báo sai là hỏng |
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

## 5. Giao diện

| Nơi | Chức năng |
| --- | --- |
| Mobile Porter, tab Chuyến đi | Thẻ “Tình trạng đoàn”: báo sự cố điện thoại, xác nhận điểm kiểm tra thay, ghi nhận điện thoại dùng lại được |
| Mobile Porter, nút Kết thúc chuyến đi | Màn “Điểm danh trước khi kết thúc” |
| Web Porter, tab Tuyến đường | Chọn người có mặt tại điểm kiểm soát; bổ sung được người đến sau |
| Web Host, tab Điểm danh & Hoàn tất | Nhãn mất điện thoại, người báo, giờ báo; thông báo trong chuông |

Khi mất mạng, báo mất điện thoại và xác nhận thay được lưu trên máy Porter, có mạng thì tự gửi theo thứ tự. Kết thúc chuyến cần có mạng và phải gửi hết nội dung đã lưu.

Đã chạy thử trên ứng dụng thật (API, web, bản web của app mobile) với tài khoản `porter@ctms.local`, `host@ctms.local`: xác nhận thay khi có mạng, khi mất mạng rồi có lại, và kết thúc chuyến với một người rời đoàn sớm.

### Lỗi có sẵn phát hiện khi chạy thật

Bản build của API từ chối (lỗi 422) mọi lượt Porter xác nhận điểm kiểm soát, kể cả trên web, vì controller dùng `import type` cho DTO kiểm tra tham số. Đã sửa.

## 6. Lưu ý phát hành

- Dữ liệu trình diễn: `pnpm --filter @ctms/api seed:porter-lifecycle` tạo chuyến “Ngắm biển từ đỉnh Bàn Cờ” đang diễn ra với hai Camper, trong đó một người đã mất điện thoại.
- API và bản mobile mới phải phát hành cùng lúc: bản mobile cũ không gửi điểm danh nên sẽ không kết thúc được chuyến.
