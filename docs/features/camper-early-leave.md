# Camper xin rời đoàn sớm

## 1. Kết luận

- **Trước khi sửa:** Camper không có cách báo rời đoàn. Porter chỉ ghi “Rời đoàn sớm” lúc kết thúc chuyến, không có bằng chứng Camper tự quyết định.
- **Sau khi sửa:** Camper tự gửi yêu cầu kèm cam kết. Porter gặp trực tiếp và xác nhận thì Camper mới rời đoàn. Đoàn vẫn đi tiếp và kết thúc chuyến bình thường.

**Giá trị của cam kết:** cam kết là bằng chứng Camper tự nguyện và đã được cảnh báo, giúp làm rõ trách nhiệm. Nó không chắc miễn hết trách nhiệm pháp lý cho chủ chuyến, nên hệ thống vẫn yêu cầu Porter xác nhận.

## 2. Luồng xử lý

1. Khi chuyến đang diễn ra, Camper bấm **Xin rời đoàn sớm**, nhập lý do và số điện thoại người thân.
2. Camper đọc và tích đủ bốn cam kết, rồi xác nhận lần cuối:
   - Tôi tự nguyện rời đoàn, không do chủ chuyến hay Porter yêu cầu.
   - Tôi đủ sức khỏe và đã biết đường về.
   - Tôi tự chịu trách nhiệm về quyết định và an toàn của mình sau khi rời đoàn.
   - Tôi hiểu việc rời đoàn không tự động được hoàn tiền.
3. Porter xem yêu cầu trong “Tình trạng đoàn”, gặp trực tiếp Camper rồi xác nhận, hoặc chưa đồng ý và ghi lý do. Trước lúc đó Camper vẫn thuộc đoàn và rút lại được.
4. Khi Porter xác nhận, Camper chuyển sang “Rời đoàn”. Chủ chuyến nhận thông báo và xem được lý do, cam kết, giờ rời, người xác nhận.

## 3. Quy tắc

| Tình trạng | Xử lý |
| --- | --- |
| Camper có SOS chưa đóng hoặc đang chờ cứu trợ | Không dùng được luồng này, phải xử lý cứu trợ trước |
| Người đi cùng trong đơn | Mỗi người tự cam kết, không làm thay |
| Nội dung cam kết và quyết định đã lưu | Không sửa được, kể cả trong cơ sở dữ liệu |
| Điểm kiểm tra đã qua | Giữ nguyên |
| Còn yêu cầu chưa xử lý | Chưa kết thúc được chuyến |
| Hoàn tiền, đánh giá chuyến đi | Không tự hoàn tiền; người rời sớm không được đánh giá |
| Điện thoại Camper mất hoặc không có mạng | Porter ghi “Rời đoàn sớm” khi kết thúc chuyến như trước; không có cam kết |

## 4. Kết quả kiểm thử

Kiểm thử qua HTTP với PostgreSQL thật: `services/api/test/trips.early-leave.integration-spec.ts`. Tất cả đều đạt.

| Tình huống | Kết quả |
| --- | --- |
| Gửi yêu cầu, Porter xác nhận, đoàn đi tiếp và kết thúc | Camper rời đoàn, không bị ghi ở điểm kiểm tra sau, đơn hoàn tất |
| Thiếu cam kết, nội dung cam kết đã đổi, sai số điện thoại | Từ chối, không lưu |
| Gửi trùng, xác nhận đồng thời | Một yêu cầu, chủ chuyến nhận một thông báo |
| Porter chưa đồng ý hoặc Camper rút lại | Camper ở lại đoàn, gửi lại được |
| Porter không được phân công, chủ chuyến, Camper khác | Từ chối |
| Bị thương sau khi đã gửi yêu cầu | Không cho rời theo luồng này; bàn giao cứu trợ như bình thường |
| Sửa cam kết hoặc quyết định đã lưu | Cơ sở dữ liệu từ chối |

## 5. Giao diện

| Nơi | Chức năng |
| --- | --- |
| Mobile Camper, chuyến đang diễn ra, tab Tổng quan | Thẻ “Rời đoàn sớm”: gửi yêu cầu, xem kết quả, rút lại |
| Mobile Porter, thẻ “Tình trạng đoàn” | Xem lý do và số người thân; xác nhận cho rời đoàn hoặc chưa đồng ý |
| Mobile Porter, màn điểm danh | Chưa kết thúc được khi còn yêu cầu chưa xử lý |
| Web Host, tab Điểm danh & Hoàn tất | Thẻ “Thành viên rời đoàn sớm” có nguyên văn cam kết, xem được cả sau khi chuyến kết thúc; thông báo trong chuông |

Gửi yêu cầu và xác nhận đều cần có mạng.

Đã chạy thử trên ứng dụng thật (API, web, bản web của app mobile): Camper cam kết và gửi, Porter bị chặn kết thúc chuyến, Porter xác nhận, chủ chuyến xem cam kết và nhận thông báo, chuyến kết thúc với người còn lại.

## 6. Lưu ý phát hành

API phải phát hành trước hoặc cùng lúc với app và web: bản app mới cần API mới để hiện thẻ “Rời đoàn sớm”.
