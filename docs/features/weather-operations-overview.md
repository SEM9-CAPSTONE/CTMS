# Tổng quan nghiệp vụ thời tiết (CTMS)

> Tài liệu cho leader nắm toàn bộ phần thời tiết đang có trên `develop` (cập nhật 13/11/2026).
> Chi tiết quy tắc: [weather-trip-date-decision-policy.md](weather-trip-date-decision-policy.md). Chi tiết kỹ thuật: các spec `file/spec/ctms-15`, `ctms-19`, `ctms-20`, `ctms-27`, `ctms-99`.

## 1. Tóm tắt

| Phần | Làm gì | Ai dùng |
| --- | --- | --- |
| Tính rủi ro | Đổi dự báo giờ xấu nhất của ngày đi thành Xanh / Vàng / Đỏ theo bộ ngưỡng Admin cấu hình | Hệ thống |
| Dự báo khi xin duyệt | Host gửi Trip kèm dự báo ngày đi; Đỏ thì Host phải xác nhận đã biết rủi ro | Host, Admin duyệt Trip |
| Theo dõi sau khi mở bán | Cập nhật dự báo định kỳ, báo Host và Camper khi mức rủi ro đổi | Hệ thống, Host, Camper |
| Chặn đặt chỗ | Còn ≤ 3 ngày mà Đỏ thì không cho đặt mới | Camper |
| Quyết định gần giờ đi | Host chọn Giữ / Dời / Huỷ; Admin can thiệp nếu Host không trả lời | Host, Admin |
| Tự huỷ T-6h | Vẫn Đỏ và chưa ai quyết định ở T-6h thì hệ thống tự huỷ, hoàn 100% | Hệ thống |
| Phạt Host | Host không trả lời trước T-24h thì bị phạt, có quy trình xin miễn | Host, Admin |
| Dời lịch vì thời tiết | Camper chọn nhận ngày mới hoặc huỷ và được hoàn 100% | Camper |
| AI kiểm tra chéo | AI tự đánh giá cùng số liệu; khác với ngưỡng thì báo Admin xem lại ngưỡng | Admin |
| Đánh giá độ chính xác | So kết quả của bộ ngưỡng với bộ dữ liệu người chấm, có cổng Pass/Fail | Admin |

**Nguyên tắc chung:**
- Mức rủi ro **chính thức** luôn tính theo bộ ngưỡng. AI chỉ để tham khảo, không bao giờ quyết định phạt hay huỷ.
- Mọi quyết định đều được ghi lại: ai, lúc nào, dựa trên bản dự báo nào, lý do gì.
- Admin chỉ nhận thông báo khi **cần can thiệp**, không bị làm phiền mỗi lần dự báo thay đổi.

## 2. Mức rủi ro được tính thế nào

- Dữ liệu là **giờ xấu nhất** trong khoảng thời gian của Trip: lượng mưa (mm/h), gió (km/h), nhiệt độ (°C), tầm nhìn (m), có dông hay không.
- Mỗi tiêu chí đạt ngưỡng Vàng được 1 điểm, đạt ngưỡng Đỏ được 2 điểm. Điểm tổng = tổng (điểm × trọng số).
- Điểm tổng < 0,5 là **Xanh**, < 1,2 là **Vàng**, còn lại là **Đỏ** (hai mốc này Admin chỉnh được).

**Bộ ngưỡng mặc định:**

| Tiêu chí | Vàng | Đỏ | Trọng số |
| --- | --- | --- | --- |
| Mưa | ≥ 10 mm/h | ≥ 50 mm/h | 30% |
| Gió | ≥ 40 km/h | ≥ 70 km/h | 25% |
| Nhiệt độ | ≤ 5°C hoặc ≥ 38°C | < 0°C hoặc > 42°C | 15% |
| Tầm nhìn | ≤ 5 000 m | ≤ 1 000 m | 15% |
| Dông | có | có | 15% |

**Admin cấu hình ở:** Quản lý thời tiết → tab **Cấu hình ngưỡng**.
- Mỗi lần sửa tạo một **phiên bản mới**, có ghi người tạo. Phiên bản cũ vẫn giữ để đối chiếu.
- Có **giới hạn hợp lý** để tránh đặt ngưỡng vô lý: mưa Vàng 2–50, Đỏ 10–100 mm/h; gió Vàng 20–70, Đỏ 40–120 km/h; tầm nhìn Vàng 1 000–10 000, Đỏ 100–2 000 m; mỗi trọng số tối đa 0,6; dông phải tính ít nhất ở mức Vàng.

## 3. Vòng đời một Trip theo thời tiết

```
Host tạo Trip
  └─ Xin duyệt: kèm dự báo ngày đi (> 15 ngày: "chưa có dự báo")
       └─ Đỏ: Host phải tick xác nhận đã biết rủi ro mới gửi được
Admin duyệt Trip (thấy huy hiệu mức rủi ro và thẻ dự báo Host đã gửi)
  └─ Mở bán
       ├─ Hệ thống cập nhật dự báo: 1 lần/ngày, còn ≤ 3 ngày thì 6 giờ/lần
       ├─ Mức rủi ro đổi → báo Host và Camper đã đặt (không báo Admin)
       └─ Còn ≤ 3 ngày và Đỏ → chặn đặt chỗ mới
T-72h  Mở cửa sổ quyết định (Host và Admin được quyết định)
T-48h  Đỏ → nhắc Host quyết định
T-24h  Hạn chót của Host. Host chưa trả lời → báo Admin
T-12h  Vẫn chưa xử lý → báo Admin mức KHẨN
T-6h   Vẫn chưa xử lý → báo Admin mức KHẨN CẤP, và hệ thống TỰ HUỶ nếu vẫn Đỏ và chưa ai chốt
Khởi hành
```

**Host quyết định (bắt buộc ghi lý do):**

| Quyết định | Hệ quả |
| --- | --- |
| Huỷ vì thời tiết | Camper hoàn 100%, Host không bị phạt |
| Dời lịch | Camper chọn nhận ngày mới hoặc huỷ và hoàn 100% |
| Giữ | Bắt buộc ghi **phương án an toàn**; hệ thống báo Admin ngay để xem xét |

Quyết định sau T-24h vẫn được nhận nhưng bị ghi là **trễ hạn** (căn cứ để phạt).

## 4. Những gì báo về Admin

Tất cả nằm trong menu **Quản lý thời tiết**, có số đếm trên từng tab, kèm thông báo realtime ở chuông.

| Sự kiện | Khi nào | Mức | Admin thấy ở đâu | Admin làm gì |
| --- | --- | --- | --- | --- |
| Host chưa trả lời Trip Đỏ | T-24h | Bình thường | Tab **Cần xử lý** + chuông | Giữ / Dời / Huỷ / Tạm dừng, ghi lý do |
| Vẫn chưa xử lý | T-12h | Khẩn | Tab Cần xử lý + chuông | Như trên |
| Vẫn chưa xử lý | T-6h | Khẩn cấp | Tab Cần xử lý + chuông | Như trên; dòng này ghi rõ giờ hệ thống sẽ tự huỷ |
| Host chọn Giữ Trip Đỏ | Ngay khi Host chọn | Bình thường | Tab Cần xử lý + chuông | Xem lý do và phương án an toàn, giữ nguyên hoặc can thiệp |
| Hệ thống đã tự huỷ Trip | Lúc tự huỷ (T-6h) | Khẩn cấp | Chuông (Host cũng nhận) | Theo dõi hoàn tiền trong hàng đợi hoàn tiền |
| Host gửi yêu cầu miễn phạt | Khi Host gửi | Bình thường | Tab **Phạt Host** + chuông | Duyệt hoặc từ chối, có thời hạn 5 ngày làm việc |
| Ngưỡng và AI đánh giá khác nhau | Sau mỗi lượt AI kiểm tra | Tham khảo | Tab **Cần xem lại ngưỡng** | Xem lý do của AI, chỉnh ngưỡng nếu cần, bấm "Đã xem" |
| Trip xin duyệt có dự báo Đỏ | Khi Host gửi duyệt | Tham khảo | Màn hình **Duyệt trip** (huy hiệu, thẻ dự báo) | Cân nhắc khi duyệt |

**Admin không nhận** thông báo khi dự báo chỉ đổi số liệu, hoặc đổi mức rủi ro mà chưa tới mốc cần can thiệp. Những thay đổi đó chỉ báo cho Host và Camper.

### Admin can thiệp (tab Cần xử lý)

| Hành động | Ý nghĩa |
| --- | --- |
| Giữ | Trip vẫn đi; nếu đang tạm dừng thì mở lại |
| Dời lịch | Chọn ngày mới; Camper tự chọn nhận hoặc huỷ |
| Huỷ vì thời tiết | Huỷ Trip, tạo khoản hoàn 100% cho mọi booking đã thanh toán |
| Tạm dừng | Chặn đặt chỗ mới trong lúc chờ thêm thông tin; Host không quyết định thêm |
| Mở lại | Gỡ tạm dừng |

Sau khi Admin đã xử lý, Host không quyết định thêm cho lịch đó. Quyết định đầu tiên của Admin sau T-24h (khi Host chưa trả lời đúng hạn) sẽ **tạo khoản phạt Host**.

## 5. Phạt Host và miễn phạt

- **Áp dụng khi:** tới T-24h Trip vẫn Đỏ, Host không quyết định đúng hạn, và Admin phải can thiệp (hoặc hệ thống tự huỷ).
- **Không áp dụng khi:** Host đã Huỷ / Dời / Giữ có lý do trước T-24h.
- Tính trên **tổng tiền booking đã thanh toán** của Trip, trừ vào doanh thu quyết toán; không đủ thì ghi công nợ.
- Đếm số lần vi phạm trong **90 ngày**:

| Lần | Mức phạt | Kèm theo |
| --- | --- | --- |
| 1 | 5%, tối đa 2 000 000đ | Cảnh cáo |
| 2 | 10%, tối đa 5 000 000đ | Khoá tạo Trip 14 ngày |
| 3+ | 15%, tối đa 10 000 000đ | Đình chỉ Host |

- **Miễn phạt:** Host gửi yêu cầu kèm bằng chứng (PDF, ảnh) trong **72 giờ** sau mốc T-24h. Admin xem xét trong **5 ngày làm việc**. Chấp nhận thì hoàn lại tiền phạt và không tính lần vi phạm; từ chối phải ghi lý do.
- Quyền lợi Camper **không phụ thuộc** việc Host có được miễn phạt hay không.

## 6. Phía Camper

- Thấy dự báo theo **đúng ngày đi** trên trang Trip (web và mobile).
- Nhận thông báo khi **mức rủi ro thay đổi** với Trip đã đặt.
- Còn ≤ 3 ngày mà Đỏ thì không đặt mới được. Còn xa hơn thì vẫn đặt được, có cảnh báo.
- Trip bị **dời vì thời tiết**: Camper chọn nhận ngày mới, hoặc từ chối và được **hoàn 100%**.
- Trip bị **huỷ vì thời tiết** (do Host, Admin hay hệ thống): hoàn 100%.
- Camper **không thấy** ý kiến AI. Ý kiến AI chỉ hiện cho Host và Admin.

## 7. AI kiểm tra chéo (hướng C, đã merge)

- Bộ ngưỡng vẫn quyết định mức chính thức. AI (Gemini hoặc OpenAI) đọc **cùng số liệu giờ xấu nhất**, không thấy ngưỡng và cũng không thấy kết quả của ngưỡng, rồi tự đánh giá Xanh / Vàng / Đỏ kèm lý do và độ chắc chắn.
- Ngưỡng và AI khác nhau → Trip hiện ở tab **Cần xem lại ngưỡng**, kèm gợi ý "ngưỡng có thể đang quá lỏng" hoặc "quá chặt".
- Mỗi bản dự báo chỉ được AI đánh giá một lần, thử lại tối đa 3 lần nếu lỗi. Không có key AI thì bước này tự bỏ qua, các phần khác vẫn chạy bình thường.
- Ví dụ đã chạy thật: một Trip có tầm nhìn chỉ 200 m nhưng ngưỡng chấm Xanh; AI chấm Vàng vì khó định hướng. Đây đúng là loại trường hợp cần Admin xem lại.

## 8. Tự huỷ ở T-6h (đã merge)

Trước đây chính sách là "hệ thống không bao giờ tự huỷ". Theo quyết định mới, các câu hỏi đặt ra lúc trước đã được chốt và làm như sau:

| Câu hỏi | Cách đã làm |
| --- | --- |
| Huỷ vào mốc nào? | **T-6h**: Trip đang mở bán, dự báo mới nhất **Đỏ theo ngưỡng** (AI không tính), và chưa ai chốt Giữ / Dời / Huỷ / Mở lại. Trip chỉ đang "Tạm dừng" vẫn bị huỷ. Camper hoàn 100%. |
| Host có bị phạt không? | **Có**, nếu Host không trả lời trước T-24h, theo đúng mức phạt ở mục 5. Nếu lịch đó đã bị phạt khi Admin tạm dừng thì không phạt thêm lần nữa. |
| Host đã chọn "Giữ" kèm phương án an toàn thì sao? | **Không tự huỷ.** Quyết định Giữ của Host (hoặc của Admin) được tôn trọng. |
| Dự báo có thể sai thì sao? | Đây là rủi ro có thật: Đỏ lúc T-6h nhưng thực tế có thể ổn. Cách giảm rủi ro: Host và Admin vẫn có từ T-72h tới T-6h để quyết định; Host và Admin thấy trước giờ tự huỷ trên màn hình; có thể **tắt** tự huỷ bằng biến môi trường `TRIP_WEATHER_AUTO_CANCEL_ENABLED=false` mà không cần sửa code. |

Khoản hoàn tiền được tạo ở trạng thái chờ trong hàng đợi hoàn tiền của Admin; hệ thống không tự chuyển tiền. Nhật ký quyết định ghi người quyết định là **"Hệ thống"**.

## 9. Đánh giá độ chính xác của bộ ngưỡng (CTMS-401)

- Admin chạy so sánh kết quả của bộ ngưỡng với một **bộ dữ liệu do người chấm** (có version).
- Ba cổng phát hành: **độ khớp ≥ 90%**, **bỏ sót Đỏ ≤ 5%**, **báo Đỏ sai ≤ 10%**. Kết quả là PASSED / FAILED / INVALID.
- Bộ dữ liệu v1 (60 ca) đang ở trạng thái **nháp**: nhãn do team soạn và cần người dẫn đường hoặc leader duyệt, nên kết quả hiện ra INVALID.
- **Phát hiện quan trọng:** với bộ ngưỡng mặc định, bộ v1 chỉ khớp **38%** và **bỏ sót 18/20 ca Đỏ**. Nguyên nhân là cách cộng điểm có trọng số: một tiêu chí đơn lẻ dù ở mức Đỏ (ví dụ mưa 60 mm/h) chỉ ra Vàng, phải nhiều tiêu chí cùng xấu mới lên Đỏ.

## 10. Chạy trên website: những gì còn thiếu

Code đã đủ, nhưng để các phần chạy nền hoạt động trên website thì cần sửa cấu hình triển khai:

| Thiếu gì | Hệ quả nếu không sửa | Cách sửa |
| --- | --- | --- |
| `docker-compose.yml` không truyền `TRIP_WEATHER_MONITOR_WORKER_ENABLED` vào API | Không cập nhật dự báo định kỳ, không báo đổi mức rủi ro, AI không kiểm tra | Thêm biến vào khối `environment` của `api`, đặt `true` |
| `docker-compose.yml` không truyền `TRIP_WEATHER_DECISION_WORKER_ENABLED` | Không nhắc T-48h / T-24h / T-12h / T-6h, **không tự huỷ** | Như trên |
| `.env.production` trên VPS chưa có key AI | Tab "Cần xem lại ngưỡng" luôn trống | Thêm `AI_REVIEW_SERVICE_TOKEN`, `REVIEW_ANALYSIS_PROVIDER`, key Gemini hoặc OpenAI của team |

Trên máy local, cập nhật dự báo định kỳ và AI kiểm tra chéo đã chạy thật với Gemini. Nhắc mốc giờ và tự huỷ đã được kiểm tra bằng test tự động trên database thật.

## 11. Việc cần leader quyết

1. **Sửa cấu hình deploy ở mục 10** (bật 2 worker thời tiết và thêm key AI trên VPS).
2. **Bộ ngưỡng có bỏ sót Đỏ quá nhiều không** (mục 9): duyệt nhãn bộ dữ liệu v1, rồi quyết định chỉnh trọng số / mốc điểm hay chỉnh nhãn.
3. **Giữ tự huỷ T-6h** như hiện tại, hay tắt tạm cho tới khi bộ ngưỡng được hiệu chỉnh (mục 8 và 9 liên quan tới nhau: ngưỡng bỏ sót Đỏ thì tự huỷ cũng ít xảy ra; ngưỡng báo Đỏ sai thì có thể huỷ oan).
4. **Mức phạt và thời hạn** ở mục 5 vẫn là số đề xuất trong chính sách; cần leader xác nhận chính thức.

## Phụ lục: các task đã làm

| Phần | Jira / PR |
| --- | --- |
| Dự báo theo ngày đi của Trip | CTMS-93 |
| Dự báo kèm khi xin duyệt, Đỏ phải xác nhận | CTMS-100 |
| Thông báo khi dự báo đổi | CTMS-97 |
| Quyết định gần giờ đi, Admin can thiệp | CTMS-60, CTMS-98 (PR #843) |
| Phạt Host, miễn phạt | CTMS-94, CTMS-102 |
| Đánh dấu booking dời lịch vì thời tiết | CTMS-58 |
| Thời tiết trên mobile cho Camper | CTMS-62 |
| Menu Quản lý thời tiết | PR #868 |
| Dữ liệu demo thời tiết và phạt | PR #870 |
| AI kiểm tra chéo, gộp cấu hình ngưỡng vào menu | PR #871 |
| Tự huỷ T-6h | PR #872 |
| Giới hạn ngưỡng | PR #873 |
| Đánh giá độ chính xác bộ ngưỡng | CTMS-401 (PR #874) |
