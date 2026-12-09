# Sprint 5 – Tổng quan 4 chức năng backend (Huy)

> Tài liệu cho leader nắm nhanh: mỗi chức năng **để làm gì**, **chạy thế nào**, **kết quả ra sao** và **còn chờ quyết định gì**.
> Cả 4 chức năng đã merge vào `develop`. Đây là các story có actor là **System / Admin gọi API**, nên **không có màn hình**: dùng Swagger (`/api/docs`) với tài khoản Admin để thử.

| # | Jira | Chức năng | PR | Kiểu chạy |
|---|------|-----------|----|-----------|
| 1 | CTMS-401 · [CTMS-099-T01] | Kiểm chứng độ chính xác của **mức rủi ro thời tiết** | #874 | Admin bấm chạy |
| 2 | CTMS-403 · [CTMS-100-T01] | Đo **hiệu năng realtime** (SOS, thông báo, kết nối lại) | #875 | Admin bấm chạy |
| 3 | CTMS-433 · [CTMS-115-T01] | Tạo **sự kiện lệch tuyến** từ GPS đã lưu | #876 | Worker tự chạy 10 phút/lần + Admin chạy tay |
| 4 | CTMS-435 · [CTMS-116-T01] | Phát hiện **điểm nóng an toàn** (chỗ nhiều người lệch tuyến) | #877 | Worker tự chạy mỗi ngày + Admin chạy tay |

Hai chức năng đầu là **đánh giá chất lượng hệ thống** (trả lời câu hỏi "hệ thống đã đủ tốt để phát hành chưa?").
Hai chức năng sau là **một chuỗi phân tích an toàn**: GPS → sự kiện lệch tuyến (3) → điểm nóng (4) → Admin/Host xem xét (CTMS-117, task của bạn khác).

---

## 1. CTMS-401 – Kiểm chứng mức rủi ro thời tiết

### Để làm gì
Hệ thống tự chấm mức rủi ro thời tiết (Xanh / Vàng / Đỏ) cho Trip dựa trên ngưỡng mưa, gió, tầm nhìn. Câu hỏi là: **hệ thống chấm có giống người có chuyên môn chấm không?** Nếu chấm sai, nhất là **bỏ sót mức Đỏ**, thì Trip nguy hiểm vẫn được đi.

### Luồng
```
Bộ dữ liệu mẫu (60 tình huống thời tiết, mỗi tình huống có nhãn do người chấm: Xanh/Vàng/Đỏ)
        │
        ▼
Admin gọi POST /api/evaluations/weather-risk/run
        │  hệ thống chấm lại từng tình huống bằng đúng bộ ngưỡng đang dùng
        ▼
So sánh từng cặp "hệ thống chấm" ↔ "người chấm"
        │
        ▼
Báo cáo lưu vào DB: tỉ lệ khớp, tỉ lệ bỏ sót Đỏ, tỉ lệ báo Đỏ sai, chi tiết từng ca lệch
        │
        ▼
Kết luận: PASSED / FAILED / INVALID
```

### Tiêu chí đạt (theo BR-255 / BR-257)
| Chỉ số | Yêu cầu |
|---|---|
| Tỉ lệ khớp tổng | ≥ 90% |
| Bỏ sót Đỏ (người chấm Đỏ mà hệ thống không chấm Đỏ) | ≤ 5% |
| Báo Đỏ sai (hệ thống chấm Đỏ mà người chấm không phải Đỏ) | ≤ 10% |

- **INVALID** nghĩa là chưa đủ cơ sở để kết luận, ví dụ bộ dữ liệu chưa được duyệt nhãn.
- Bộ dữ liệu có 18 ca "sát ngưỡng" (giá trị nằm ngay mép ngưỡng) để thử đúng chỗ dễ sai nhất.

### Kết quả chạy thử
- Bộ dữ liệu v1 đang ở trạng thái **draft** (nhãn do mình soạn, chưa có người chuyên môn duyệt) nên báo cáo hiện ra **INVALID**. Đây là đúng thiết kế.
- Nếu bỏ qua trạng thái draft thì bộ ngưỡng hiện tại chỉ **khớp 38%** và **bỏ sót 90% ca Đỏ**.
  - Nguyên nhân: công thức cộng điểm có trọng số khiến khi **chỉ một yếu tố** ở mức Đỏ (ví dụ chỉ gió rất mạnh), tổng điểm vẫn chỉ ra **Vàng**.
  - Đây là phát hiện quan trọng: nên xem lại cách tính trước khi dựa vào mức Đỏ để tự huỷ Trip.

### API (Admin)
- `POST /api/evaluations/weather-risk/run` – chạy đánh giá
- `GET /api/evaluations/weather-risk/datasets` – xem bộ dữ liệu
- `GET /api/evaluations/weather-risk/latest` – báo cáo mới nhất
- `GET /api/evaluations/weather-risk/reports`, `.../reports/:id` – lịch sử báo cáo

---

## 2. CTMS-403 – Đo hiệu năng realtime

### Để làm gì
CTMS gửi SOS, cảnh báo, thông báo qua WebSocket. Cần chứng minh bằng số liệu: **SOS đến nơi có đủ nhanh không**, **thông báo thường có trễ không**, và **khi mất mạng rồi có lại, người dùng có nhận lại đủ tin bị lỡ không**.

### Luồng
```
Admin gọi POST /api/evaluations/realtime/run (có thể chỉnh số lượng sự kiện, số client)
        │
        ▼
Hệ thống tạo tạm vài tài khoản thử nghiệm (@evaluation.ctms.invalid)
và mở kết nối WebSocket thật tới chính server
        │
        ├─ Kịch bản 1: gửi lần lượt 100 SOS → đo thời gian từ lúc gửi tới lúc client nhận
        ├─ Kịch bản 2: gửi dồn 200 thông báo thường tới 10 client cùng lúc → đo độ trễ
        ├─ Kịch bản 3: ngắt kết nối client, gửi 20 sự kiện, kết nối lại → đếm số sự kiện lấy lại được
        └─ Kịch bản 4–5: kiểm tra vào lại đúng phòng sau khi kết nối lại, không nhận trùng tin
        │
        ▼
Tính P95/P99 (95%/99% sự kiện nhanh hơn mức này), lưu báo cáo và mẫu đo vào DB
        │
        ▼
Xoá các tài khoản thử nghiệm → kết luận PASSED / FAILED
```
- 5 sự kiện đầu chỉ để "làm nóng" kết nối, không tính vào kết quả.
- Sự kiện không đến trong 10 giây bị tính là **không giao được**.
- Tin thử nghiệm không lưu nội dung, không gửi push lên điện thoại thật.

### Tiêu chí đạt (theo BR-256)
| Chỉ số | Yêu cầu |
|---|---|
| SOS – P95 | < 5 giây |
| Thông báo thường – P95 | ≤ 2 giây |
| Thông báo thường – P99 | ≤ 5 giây |
| Lấy lại tin bị lỡ khi kết nối lại | 100% |

Kịch bản 4–5 chỉ ghi lại làm bằng chứng, không dùng để quyết định đạt/không đạt (spec không đặt ngưỡng cho 2 kịch bản này).

### Kết quả chạy thử (máy local) – **PASSED**
- SOS P95: **5 ms**
- Thông báo thường: P95 **253 ms**, P99 **260 ms**
- Lấy lại tin bị lỡ: **20/20**

> Lưu ý: đây là số đo trên máy local (client và server cùng máy). Khi chạy trên server deploy, độ trễ thực tế sẽ cao hơn do mạng.

### API (Admin)
- `POST /api/evaluations/realtime/run`
- `GET /api/evaluations/realtime/latest`
- `GET /api/evaluations/realtime/reports`, `.../reports/:id`

---

## 3. CTMS-433 – Tạo sự kiện lệch tuyến từ GPS lịch sử

### Để làm gì
Trong lúc đi, app mobile tự cảnh báo khi người dùng đi lệch tuyến (task GPS của Sprint 4). Nhưng cảnh báo trên điện thoại có thể bị mất (máy tắt, chưa đồng bộ...). Chức năng này **chạy lại toàn bộ GPS đã lưu trên server sau khi Trip kết thúc** để tạo ra danh sách **sự kiện lệch tuyến đáng tin cậy**, làm dữ liệu đầu vào cho phân tích điểm nóng (mục 4).

### Luồng
```
Trip hoàn thành
        │
        ▼
Worker (10 phút/lần) hoặc Admin chạy tay: POST /api/admin/route-deviation-analysis/trips/:tripId/run
        │
        ▼
Lấy GPS của từng thành viên (Camper/Porter) – chỉ phần nằm trong thời gian thực sự tham gia Trip
        │  bỏ điểm GPS sai số > 20 m
        ▼
Chạy lại đúng thuật toán của app mobile:
   • cách tuyến > 50 m liên tiếp 3 điểm  → BẮT ĐẦU lệch tuyến
   • cách tuyến < 20 m liên tiếp 3 điểm  → KẾT THÚC (đã quay lại tuyến)
        │
        ▼
Lưu mỗi "đợt lệch tuyến": ai, lúc nào, ở đâu, xa nhất bao nhiêu mét, kéo dài bao lâu,
có khớp với cảnh báo app đã gửi lên không
        │
        ▼
Đánh dấu đợt đó có "đáng tin cậy" (authoritative) hay không
```
- Dùng lại **đúng các ngưỡng của app mobile**, không tạo ngưỡng mới, nên kết quả server và điện thoại nhất quán.
- Chạy lại nhiều lần không tạo trùng dữ liệu.

### API (Admin)
- `POST /api/admin/route-deviation-analysis/trips/:tripId/run` – phân tích lại 1 Trip
- `GET /api/admin/route-deviation-analysis/trips/:tripId` – kết quả phân tích của Trip
- `GET /api/admin/route-deviation-events` – danh sách sự kiện lệch tuyến

### ⚠️ Cần leader quyết
Spec yêu cầu mỗi sự kiện phải biết **phiên bản gói dữ liệu an toàn ngoại tuyến** (`packageVersion`, tức gói bản đồ/tuyến điện thoại đã tải về) lúc ghi GPS, để biết điện thoại đang so với đúng tuyến nào. API đã có sẵn trường này, nhưng **phần ghi GPS trên mobile chưa gửi lên** (tính năng check-in checkpoint thì đã gửi). Vì vậy mọi sự kiện đều bị đánh dấu **không đáng tin cậy** (`PACKAGE_VERSION_MISSING`), và mục 4 chưa tìm ra điểm nóng nào trên dữ liệu thật.
→ Cần quyết: (A) cho mobile gửi kèm phiên bản gói khi đồng bộ GPS – việc nhỏ, dùng lại cách check-in checkpoint đang làm (**đề xuất**); hoặc (B) tạm chấp nhận sự kiện không có phiên bản là đáng tin cậy (dễ hơn nhưng lệch spec, có thể so nhầm tuyến cũ).

---

## 4. CTMS-435 – Phát hiện điểm nóng an toàn

### Để làm gì
Nếu **nhiều người, ở nhiều chuyến khác nhau, cùng lệch tuyến tại một chỗ** thì chỗ đó có vấn đề: ngã rẽ dễ nhầm, đường sạt, biển chỉ dẫn mất... Hệ thống tự gom các chỗ như vậy thành **"điểm nóng tiềm năng"** để Admin/Host xem xét.

### Luồng
```
Sự kiện lệch tuyến đáng tin cậy (từ mục 3), trong 30 ngày gần nhất, cùng một phiên bản tuyến
        │
        ▼
Worker (mỗi ngày) hoặc Admin chạy tay: POST /api/admin/safety-hotspots/detect
        │
        ▼
Gom các điểm bắt đầu lệch tuyến nằm trong bán kính 50 m
        │
        ▼
Đủ cả 3 điều kiện?  ≥ 5 sự kiện  •  ≥ 3 Trip khác nhau  •  ≥ 3 người khác nhau
        │
        ├─ Có → tạo điểm nóng trạng thái DETECTED
        └─ Không → bỏ qua
        │
        ▼
Admin/Host xem xét (CTMS-117 – UI của bạn khác): UNDER_REVIEW → CONFIRMED hoặc DISMISSED
```
- Chỗ đã có điểm nóng đang mở hoặc đã xác nhận thì **không tạo trùng**.
- Chỗ đã bị bác bỏ (DISMISSED) chỉ được phát hiện lại khi có **sự kiện mới xảy ra sau lúc bác bỏ**, tránh làm phiền Admin bằng dữ liệu cũ.
- **Không lưu danh tính thành viên** trong điểm nóng, chỉ lưu số lượng.

### API (Admin)
- `POST /api/admin/safety-hotspots/detect` – chạy phát hiện
- `GET /api/admin/safety-hotspots` – danh sách điểm nóng
- `GET /api/admin/safety-hotspots/:id` – chi tiết

---

## Bật chạy trên website deploy

Các worker mặc định **tắt**. Trên server deploy cần thêm vào env của service `api` (đã nhắn Hà):

```
ROUTE_DEVIATION_ANALYSIS_WORKER_ENABLED=true   # mục 3
SAFETY_HOTSPOT_DETECTION_WORKER_ENABLED=true   # mục 4
```
Mục 1 và 2 không cần env, Admin gọi API là chạy.

## Những gì chưa đo / chưa kết luận được

| # | Chức năng | Chưa đo / chưa kết luận được | Vì sao | Cách gỡ |
|---|-----------|------------------------------|--------|---------|
| 1 | CTMS-401 thời tiết | Chưa có kết luận chính thức PASSED/FAILED (báo cáo luôn INVALID) | Nhãn của 60 tình huống do dev soạn, chưa có người chuyên môn (hướng dẫn viên/leader) duyệt | Leader hoặc người có chuyên môn duyệt nhãn → đổi bộ dữ liệu sang `approved` → chạy lại |
| 2 | CTMS-403 realtime | Chưa đo trên **server deploy**, mới đo trên máy local | Trên local client và server cùng máy nên độ trễ gần như bằng 0, chưa phản ánh mạng thật | Admin gọi `POST /api/evaluations/realtime/run` trên website deploy, lấy số liệu đó làm kết quả chính thức |
| 3 | CTMS-433 lệch tuyến | Có tạo sự kiện nhưng **chưa có sự kiện "đáng tin cậy"** nào | Mobile chưa gửi phiên bản gói dữ liệu ngoại tuyến khi đồng bộ GPS | Quyết định ở mục 3 bên dưới |
| 4 | CTMS-435 điểm nóng | **Chưa tìm ra điểm nóng nào trên dữ liệu thật** (thuật toán đã kiểm bằng test) | Phụ thuộc #3; thêm nữa cần đủ dữ liệu thật: ≥ 5 sự kiện, ≥ 3 Trip, ≥ 3 người trong 30 ngày tại cùng một chỗ | Gỡ #3, rồi chờ có dữ liệu chuyến đi thật (hoặc seed dữ liệu demo nếu cần trình bày) |
| 5 | Worker (mục 3, 4) | Chưa tự chạy trên website | Thiếu biến môi trường trên deploy | Hà đang bổ sung |

## Tóm tắt việc chờ leader

| # | Việc | Ảnh hưởng |
|---|------|-----------|
| 1 | Nhờ người có chuyên môn duyệt nhãn bộ dữ liệu thời tiết v1 (CTMS-401) | Chưa duyệt thì báo cáo luôn INVALID |
| 2 | Xem lại cách tính mức rủi ro (đang bỏ sót 90% ca Đỏ) | Ảnh hưởng tự huỷ Trip mức Đỏ ở T-6h |
| 3 | Quyết việc mobile gửi `packageVersion` (phiên bản gói dữ liệu ngoại tuyến) khi đồng bộ GPS (CTMS-433) | Chưa có thì chưa tìm ra điểm nóng trên dữ liệu thật |
| 4 | Thêm env worker trên deploy (Hà) | Chưa có thì mục 3, 4 không tự chạy trên website |
