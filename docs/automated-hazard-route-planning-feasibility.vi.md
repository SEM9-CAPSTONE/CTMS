# CTMS — Tự động tìm, tạo và kiểm tra tuyến trekking

[English version](automated-hazard-route-planning-feasibility.md)

Cập nhật 16/12/2026 · Tài liệu kỹ thuật và nghiệm thu thống nhất, thay thế các báo cáo riêng theo giai đoạn.

**Kết luận:** CONDITIONAL GO cho tiếp tục phát triển/thử nghiệm nội bộ. NO-GO cho phát hành như một hệ thống xác nhận tuyến an toàn hoặc đủ quyền tổ chức. Đã có lộ trình đi bộ từ nguồn ngoài CTMS tại Bạch Mã; chưa có bằng chứng kiểm tra đầy đủ khả năng đi qua, quyền tiếp cận, đường tránh trekking thực hoặc E2E trình duyệt hoàn chỉnh.

## 1. Phạm vi và kiến trúc hiện tại

Host nhập địa danh → chọn kết quả địa lý → hệ thống tìm lối vào, điểm đến và mạng đường → trả các lộ trình có căn cứ → xem trước trên bản đồ → chọn dùng, chỉnh sửa hoặc tự vẽ → tính địa hình/thời lượng và đánh giá an toàn → lưu nháp/gửi duyệt → Admin duyệt → quản lý chuyến và theo dõi thay đổi.

```mermaid
flowchart TD
 H[Host React] --> L[NestJS: phân giải địa danh]
 L --> C[Host xác nhận địa danh]
 C --> P[Phát hiện lộ trình]
 P --> M[MapTiler POI và pedestrian routing]
 P --> O[OSM / Overpass / nguồn khảo sát đủ quyền]
 P --> R[Tuyến cá nhân: tùy chọn]
 M --> S[PostGIS: hình học và hạn chế]
 O --> S
 R --> S
 S --> E[Route Eligibility / Terrain / Safety]
 E --> D[Trình vẽ một bản đồ]
 D --> V[Kiểm tra máy chủ và gửi duyệt]
 V --> A[Admin / Trip]
 N[NCHMF / VNDMS / thông báo chính thức] --> E
 Q[Redis / worker theo khu vực] --> E
 Q --> A
```

Không có microservice hoặc nhà cung cấp trả phí mới. Không bắt buộc GPX, không tự dùng tâm công viên làm đầu đường, không nối bằng đoạn thẳng qua địa hình không có căn cứ. Tuyến cá nhân chỉ là một nguồn tùy chọn; không phải điều kiện để tìm tuyến ngoài CTMS. Không coi bản đồ có đường là chứng nhận an toàn hoặc quyền kinh doanh.

### Thành phần và file

Đường dẫn dưới đây tính từ repository; API = `services/api/src/modules`, Web = `apps/web/src/features`.

| Trách nhiệm | File |
|---|---|
| Tìm địa điểm, token xác nhận, ứng viên | API `trekking-routes/route-planning.controller.ts`; Web `trekking-routes/components/RoutePlanner.tsx` |
| POI và lộ trình MapTiler | API `trekking-routes/maptiler-trails.ts`; Web `trekking-routes/services/route-directions.service.ts` |
| Mạng đường đi bộ, đường tránh, khảo sát | API `trekking-routes/{trail-network,itinerary-source,survey-catalog}.ts` |
| Trình vẽ và lưu | Web `trekking-routes/components/{CreateTrekkingRouteForm,RouteGeometryEditor,RouteGeometryPreview,RouteSafetyPreview}.tsx`, `hooks/{useRouteDrawing,useRouteMapSurface}.ts`, `utils/{hybrid-route,route-import}.ts` trong feature đó |
| Phân tích và bằng chứng | API `route-safety/{route-safety.controller,route-safety.service,route-safety.repository,eligibility,terrain.service,terrain-cache.service,route-duration.policy}.ts` |
| Nguồn nguy hiểm/nước | API `route-safety/{nchmf-safety.service,vndms-safety.service,nchmf-warning,vndms-event,osm-water.service,osm-water-query,safety-import.service}.ts` |
| Hạn chế chính thức | API `route-safety/official-access.ts`, `trekking-routes/route-access.filter.ts` |
| Vòng đời, thông báo và worker | API `trekking-routes/services/trekking-routes.service.ts`, `trekking-routes/route-monitor.ts`, `in-app-notifications/`, `trips/`, `offline-packages/` |
| Vùng nguy hiểm do người dùng báo | API `danger-zone-proposals/`, `safety-hotspots/hotspot-corrective-actions.service.ts`, `route-safety/verified-danger-zones.sql.ts` |
| AI | `services/ai/app/{survival_answers,gemini_quota}.py` là hạ tầng có sẵn; không dùng AI làm nguồn tọa độ, giấy phép hoặc quyết định hạn chế |

Xem [quy tắc Route Safety](business-rules/route-safety-v2.md), [vận hành nguồn](features/route-safety-operation.vi.md) và [địa hình/thời lượng](route-terrain-analysis.md) cho các quy tắc chuyên biệt. Spec nghiệp vụ: [CTMS-010](../file/spec/ctms-10-create-trekking-route-on-map.md), [CTMS-012](../file/spec/ctms-12-close-or-reopen-route-based-on-conditions.md), [CTMS-013](../file/spec/ctms-13-approve-trekking-route.md), [CTMS-021](../file/spec/ctms-21-create-trip.md).

## 2. Hợp đồng và quy tắc phát hiện tuyến

| API (tiền tố /api) | Vai trò |
|---|---|
| POST /trekking-routes/locations/resolve | query tối đa 120 ký tự, trả state, provider, items gồm label, source, token. Không chạy phân tích nguy hiểm khi chưa chọn. |
| POST /trekking-routes/suggestions | token của Host, trả state, discovery, sources, context địa lý và items có geometry, source, metrics, access, eligible; eligible ở đây là khả năng chọn để làm nháp, không phải chứng nhận nghiệp vụ. |
| POST /trekking-routes | Tạo DRAFT theo hợp đồng hiện có, sourceRouteId tùy chọn; sao chép chỉ từ ACTIVE của cùng Host và tạo bản ghi độc lập. |
| POST /route-safety/analyze; GET /route-safety/review/:routeId | Đánh giá hình học đúng phiên bản, nguồn và eligibility trên máy chủ. Admin dùng hình học lưu. |
| POST /route-safety/official-notices | Tiếp nhận thông báo theo chính sách nguồn; kiểm chữ ký khi được hỗ trợ, quyền, phạm vi và hiệu lực. |

- Chuẩn hóa dấu để so tên nhưng giữ tiếng Việt gốc; tìm trong Việt Nam và yêu cầu xác nhận ứng viên. Hạn chế quốc gia + kiểm tra khung tọa độ hiện chỉ là bộ lọc sơ bộ, chưa xác nhận độc lập biên giới bằng đa giác. Tách cụm hành lang khi có căn cứ, không tự chia tên vườn quốc gia thành hai đầu. Không dựa riêng vào điểm relevance.
- Web debounce 350 ms và hủy phản hồi cũ. Token gắn Host, hạn 5 phút; giới hạn 40 lần/phút/Host. Redis hỗ trợ dùng chung, dự phòng trong tiến trình không đảm bảo toàn cụm.
- MapTiler: tìm landmark/visitor center/entrance và điểm đến phù hợp trong phạm vi ứng viên, kiểm loại, tên, phạm vi địa lý; gửi tọa độ có nguồn đến pedestrian routing. Đọc route.legs[].geometry (polyline6 hoặc mảng điểm); kiểm PostGIS và đánh giá mỗi ứng viên. Điểm POI không tự xác nhận lối vào thực tế, access hay thương mại.
- OSM: kiểm route hiking/foot hoặc chuỗi network, node identity, thứ tự, tầng, barrier, access/conditional; không nối giả. Đường qua khu vực cần phép hoặc cầu/hầm chưa đủ căn cứ không tự công nhận traversable. Dùng đồ thị giới hạn kích thước/biến thể và kiểm hình học bằng PostGIS; không phụ thuộc bản ghi tuyến đã có. Hỗ trợ cấu hình regional extract, không bắt buộc tải dữ liệu toàn quốc hay GPX.
- Survey catalog: GeoJSON server kiểm soát, hash SHA-256, review, permission, distribution PUBLIC_TREKKING, validUntil và tham chiếu hai đầu, khảo sát, nguồn. Hash xác nhận đúng tệp, không chứng minh thực địa. Chưa có tệp ngoài được duyệt thật.
- Phân biệt LOCATION_NOT_FOUND/địa danh mơ hồ, NO_START, NO_END, INSUFFICIENT_ROUTE_DATA, PROVIDER_UNAVAILABLE, lỗi riêng nguồn và CANDIDATES. Nếu không có lộ trình vẫn giữ địa danh đã chọn, hiển thị các điểm có căn cứ; không biến lỗi nguồn thành kết luận không có đường.

### Giao diện và thời lượng

Trang tạo tuyến một cột: tìm kiếm → danh sách phương án → một bản đồ dùng chung để xem trước/vẽ → thông tin tuyến (tên, độ khó, thời lượng, mô tả) → Lưu nháp/Gửi duyệt. Không có map xem trước thứ hai, không có wizard hay link “Tự thiết kế tuyến”. Chọn phương án và chọn sử dụng là hai thao tác; sau khi sử dụng có thể sửa hình học độc lập. Tuyến đề xuất/vẽ hiển thị nét liền vàng cam; nước và vùng/điểm nguy hiểm có lớp riêng. Bỏ bảng kiểm tra dài trên form Host và diễn giải công thức thời lượng; không bỏ logic server, lỗi thời lượng hoặc cảnh báo bắt buộc. Admin vẫn có thông tin kiểm tra trong luồng duyệt.

Thời lượng tự điền từ kết quả ước tính và cập nhật khi hình học ổn định, trừ khi Host nhập thủ công hoặc đang sửa tuyến đã lưu. Không sử dụng thời gian MapTiler làm bằng chứng duy nhất. Mô hình CTMS tính thời gian ngang từ khoảng cách từng loại địa hình và thời gian lên/xuống; kết hợp max + 0,5 × min, làm tròn lên. Mức sàn: kết quả đầy đủ dùng chung estimate; nếu thiếu phủ đường nhưng mẫu cao độ đủ dùng max(ngang, dọc); nếu thiếu cao độ dùng 4 km/h tạm thời. Chưa tính nghỉ hoặc lượt về. Ví dụ 13,98 km, lên 1.292 m, xuống 210 m, bề mặt chưa rõ: 535 phút ước tính, 430 phút mức sàn khi cao độ đủ; không đánh đồng mức sàn với thời gian chắc chắn đi được. Xem tài liệu terrain.

Theo yêu cầu giao diện local ngày 16/12, logo và dòng attribution đã bị bỏ khỏi RouteGeometryEditor. **Cần khôi phục ghi nguồn phù hợp giấy phép (và logo nếu gói yêu cầu) trước khi phát hành**. Không coi cấu hình local hiện tại đã đủ quyền sử dụng dữ liệu.

## 3. An toàn, bằng chứng và quyền tiếp cận

- Đánh giá ELIGIBLE, WARNING, UNVERIFIED, BLOCKED độc lập với lifecycle DRAFT/PENDING_APPROVAL/ACTIVE/CLOSED. Phân tích thiếu dữ liệu không chứng minh an toàn; UNKNOWN không phải được phép.
- Bằng chứng FIELD/SURVEY/NETWORK/CROSSING/PERMIT phải có nguồn, quyền tái sử dụng, phạm vi, độ mới, hiệu lực và liên kết đúng Host/đoạn/hình học (SHA-256 danh sách tọa độ có thứ tự). Đổi hình học phải đánh giá lại. Mạng được lập từ bản đồ không tự xác minh điều kiện hiện thời; lịch sử đi qua không xác minh an toàn hoặc thương mại.
- Nước là mạng riêng. PostGIS phát hiện đoạn giao nước; cầu/ford và điều kiện hiện tại cần căn cứ độc lập. Không tự kết luận nước uống được hay đường chắn. Proximity mặc định 300 m là phạm vi thu thập, không phải vùng cấm chung.
- Dự báo và sự kiện lịch sử chỉ làm cảnh báo/bối cảnh. VNDMS tọa độ đại diện và NCHMF cấp xã không định vị chính xác đường bị cấm. Tin báo xe cơ giới bị gián đoạn không mặc định cấm đi bộ.
- Thông báo chính thức có thể được áp dụng tự động khi đúng nguồn, thẩm quyền, địa giới, hoạt động, thời gian và quyền sử dụng; không buộc Admin duyệt lại từng tin hoặc tạo nhiệm vụ chỉ vì thiếu tọa độ. Cố gắng định vị bằng nguồn được phép. Giữ cảnh báo văn bản và HOLD phạm vi có căn cứ khi chưa định vị được lệnh cấm. Không tự sinh tọa độ/đường tránh. Chỉ mở lại hạn chế tương ứng khi có thông báo thay thế đủ căn cứ. Admin vẫn duyệt tuyến và báo cáo/vùng nguy hiểm của người dùng.
- Quyền đi bộ khác quyền tổ chức trekking/kinh doanh. Giấy phép đúng Host, hình học, hoạt động và lịch chuyến; không mặc định yêu cầu cho mọi tuyến hoặc khẳng định miễn phép khi nguồn không rõ. Chưa tích hợp hệ thống cấp phép thật.
- Đường tránh: chỉ tìm trên network đủ căn cứ khi bị chặn; không ép đi vòng dự báo diện rộng. Kiểm hai đầu, liên tục, hình học không giao vùng hạn chế, đánh giá cùng quy tắc với tuyến gốc. Hiện chỉ có đối chứng đô thị và kiểm thử đồ thị tổng hợp; chưa xác minh đường tránh trekking thật.
- Gửi duyệt, duyệt, mở lại và các thao tác chuyến liên quan phải tuân guard server/database; không tin giá trị eligibility từ frontend. Giữ phép lưu nháp; không sửa tuyến/chuyến đang đi hoặc gói offline đã khóa. Không tự chuyển trạng thái ACTIVE/CLOSED hoặc hủy chuyến do nhận cảnh báo.

### Lưu trữ và vận hành

| Migration | Vai trò |
|---|---|
| 1800400000000-RouteAccess.ts | route_access_decisions; GiST; ctms_route_access và trigger trekking_routes/trips. Khóa SHARE, PT401 được ánh xạ HTTP 409. Quyết định có hiệu lực không được Admin override. |
| 1800500000000-RouteEvidence.ts | route_evidence_assertions theo tuyến/hash, phạm vi, loại bằng chứng và quyền; không tự tạo dữ liệu giả. |
| 1800600000000-RouteMonitoring.ts | route_monitor_state, route_feed_checks, route_eligibility_policy, sự kiện trekking_route.access_changed và trigger lập lịch/bằng chứng. Chính sách mới mặc định chưa kích hoạt. |

Worker `route-monitor.ts` chỉ chạy khi ROUTE_MONITOR_ENABLED=true ngoài test, nhận công việc theo tuyến đến hạn, ưu tiên chuyến sắp đi (7 ngày), tái đánh giá 1/12 giờ, retry dự kiến 15 phút và kiểm nguồn chính thức theo vùng mỗi giờ. Không quét toàn quốc, không ghi hình học chuyến/gói đã khóa. Chưa có kiểm thử tải, đồng thời nhiều worker và giao thông báo thực tế. Revision mới và quy tắc permit cần kiểm chứng thêm trước khi bật hard gate; guard hạn chế hiện hành không được tắt.

| Cấu hình server | Chức năng |
|---|---|
| MAPTILER_API_KEY, REDIS_URL | Nguồn bản đồ và cache/điều phối. Không ghi key vào log. |
| ROUTE_SAFETY_* | NCHMF, WFS, VNDMS, OSM; timeout, vùng lân cận, tuổi dữ liệu; gồm OVERPASS_URL, OVERPASS_FALLBACK_URL, OSM_MAP_URL. |
| ROUTE_OSM_REUSE_POLICY, ROUTE_OSM_EXTRACTS | Căn cứ quyền tái sử dụng và regional extract được quản trị. Endpoint công cộng có giới hạn, không mặc định có quyền lưu/phân phối. |
| ROUTE_SURVEY_CATALOG | Danh mục khảo sát được cấp quyền, không lấy đường bí mật của Host khác. |
| ROUTE_ACCESS_POLICIES | Authority, origin HTTPS, key Ed25519 khi dùng, scopeName/boundary, permission, freshnessHours, allowedClaims, feedUrl cố định khi có. Không nhận payload không ký từ browser. |
| ROUTE_MONITOR_ENABLED | Giám sát định kỳ, không tự bật trong production. |

Giữ trạng thái nguồn rõ ràng (LIVE/EMPTY/PARTIAL/UNAVAILABLE/DISABLED, lỗi schema, HTML, 429, timeout, stale). Không làm mới thời gian quan sát theo thời gian tải. Không dùng cache quá hạn để mở đường. Gemini Google Search Grounding không được dùng làm kho hazard, nguồn giám sát unattended hoặc đầu vào định tuyến theo điều khoản đã đối chiếu; chỉ trích xuất nội dung từ nguồn độc lập được cấp quyền. Chưa thử Gemini extraction thực; không kích hoạt chi phí mới. Tham khảo [Google terms](https://ai.google.dev/gemini-api/terms), [pricing](https://ai.google.dev/gemini-api/docs/pricing), [MapTiler request accounting](https://docs.maptiler.com/guides/account/sessions-vs-requests/), [OSM copyright](https://www.openstreetmap.org/copyright). Giá thực tế, quota tài khoản và quyền nguồn chưa được xác nhận.

## 4. Bằng chứng live đã ghi nhận

Các số liệu ngày 14 và 16/12/2026 ICT từ log do lập trình viên cung cấp, không phải lượt chạy lại trong môi trường tài liệu này. Không lặp lại probe thành công. Ban đầu executor gặp ENOTFOUND và ETIMEDOUT; DNS trên Windows và gọi HTTPS local sau đó thành công. Không thay DNS hoặc cấu hình production. Độ phủ hạn chế, không suy rộng toàn quốc.

| Nguồn / request không chứa bí mật | Kết quả live / độ chính xác |
|---|---|
| PostgreSQL/PostGIS 3.4 | LIVE_VERIFIED 64–163 ms ở các probe; dùng hình học geography, giao cắt và đo khoảng cách. |
| Redis | LIVE_VERIFIED 60 ms, 1 winner và cache hit trong probe; không chứng minh toàn cụm production. |
| GET MapTiler /geocoding/{query}.json?country=vn&language=vi | HTTP 200 schema features; các lượt 65–618 ms. Có/không dấu trả tương đương trong mẫu; abc, xqzvjkzz và tọa độ ngoài VN không có ứng viên. Tân Phú, Bạch Mã, Fansipan, Núi Chúa, Pù Luông mơ hồ. Tà Năng–Phan Dũng relevance thấp, tìm riêng vẫn không đủ. Bidoup tên ghép không nên coi là hành lang. |
| POST https://api.maptiler.com/routing/v1/directions | HTTP 200 JSON singular route/summary/legs/geometry string/steps, polyline6. Lỗi INVALID_RESPONSE ban đầu do parser chờ envelope khác. Baseline 105 đỉnh, endpoint snapped; avoidance xem bên dưới. |
| POST https://luquetsatlo.nchmf.gov.vn/LayerMapBox/getDSCanhbaoSLLQ | HTTP 200, 351 ms, date=2026-12-14 12:00:00, sogiodubao=6; 7 bản ghi dự báo, không phải closure. |
| GET https://geosllq.vndss.com/geoserversllq/ows | WFS GetFeature cwrs_sllq:bgmap_commune, bbox 107.83,16.18,107.86,16.21 CRS:84; 200, 112 ms, 4 vùng. Không phải hình học điểm sạt lở. |
| GET https://vndms.gov.vn/EventDisaster/Searching | year=2026/2025, keyword rỗng, HTTP 200 JSON array; 288/246 ms. 642/645 và 650/792 dòng hợp lệ; 3/139 tọa độ lỗi, 140 tên lỗi năm 2025; latest 2026-12-13T14:37Z / 2025-12-31T00:23Z. PARTIAL, không diễn giải 0 active là không nguy hiểm. |
| GET https://api.openstreetmap.org/api/0.6/map.json | 200, 411 ms, 1.372 elements cửa sổ mẫu; đô thị 40.022 elements. Dữ liệu có mặt không chứng nhận mạng đầy đủ, không phải API khai thác bulk. |
| GET https://overpass.private.coffee/api/interpreter | 429 Retry-After 60 giây ngày 14/12; ngày 16/12 primary HTML dù 200, fallback timeout/502. Probe maps.vk.com gateway. BLOCKED cho mạng phục vụ case Bạch Mã tại thời điểm thử. Không retry vô hạn. |
| Gemini GET model gemini-3.5-flash-lite | HTTP 200, 412 ms, supportedGenerationMethods gồm generateContent và countTokens. Chỉ xác minh metadata, không chứng minh grounding hoặc extraction. |

### Đối chứng tránh vùng cấm

14/12 12:39 ICT: dùng hai đầu đã snap (105.851488,21.027923) và (105.854805,21.03094), profile pedestrian. Synthetic exclusion MultiPolygon tại cạnh bên trong tạo từ baseline; không phải hazard có thật.

| Kiểm tra | Baseline | Alternative |
|---|---:|---:|
| HTTP / latency | 200 / 795 ms | 200 / 750 ms |
| Đỉnh | 105 | 99 |
| Chiều dài PostGIS | 1037,912 m | 1058,743 m |
| Giao vùng cấm | Có | Không |
| Hai đầu đúng và đường liên tục | Có | Có |
| Edge-buffer uncovered | 60,072 m | 0,039181 m |
| PostGIS latency | 418 ms | 443 ms |

MapTiler avoidLocations có hiệu lực ở mẫu đô thị, tăng khoảng 2%; tuy nhiên phủ mạng chưa hoàn toàn và graph reachability/buffer không chứng minh ordered traversal. Không nới điều kiện để lấy PASS. Đặt vùng loại trừ chứa đầu tuyến trả 400 MT_PATH_NOT_FOUND (296 ms), EXPECTED_NO_PATH; chưa chứng minh case sole-connection với cả hai đầu ngoài vùng. Không dùng đối chứng này làm bằng chứng trekking detour.

### Địa điểm đại diện

| Địa điểm | Bằng chứng ngày 14–16/12 | Kết luận |
|---|---|---|
| Bạch Mã | MapTiler xác định VQG; probe 16/12 1.715 ms phát hiện Trung Tâm Dự Khách Vísitor Center (poi.49754769), Thác Đỗ Quyên (poi.3109578), Thác Nhị Hồ (poi.2925369), trả hai hình học 513/174 đỉnh. Giao diện user cho thấy ~13,98 km/535 phút và ~4,39 km/79 phút. | PARTIALLY_VERIFIED: phát sinh lộ trình từ nguồn ngoài và hiển thị; đánh giá độc lập network, pháp lý, an toàn và E2E chưa PASS. Không dùng centroid. |
| Fansipan | OSM peak 13282179820, ways 192215815 và 1418993028 nối ~8.210 m đường Trạm Tôn, access=permit, foot=yes; không có đầu đường xác nhận. | INSUFFICIENT_ROUTE_DATA trong probe, không có route đủ quyền. |
| Tà Năng – Phan Dũng | Truy vấn ghép và riêng nhiễu; chưa xác định được lối vào/ra hoặc toàn mạng liên tục. | PARTIALLY_VERIFIED. |
| Núi Chúa | 1 tuyến ACTIVE thuộc Host; cần phân biệt VQG và Núi Chúa Bà Nà. | Sao chép độc lập PASS ở integration, danh tính địa lý chưa xác minh. |
| Pù Luông | Xã và khu bảo tồn khác nhau; chưa tìm đủ hình học. | PARTIALLY_VERIFIED. |
| Bidoup – Núi Bà | VQG và Hon Giao Biodiversity Trail; chưa chứng minh hành trình hoàn chỉnh. | PARTIALLY_VERIFIED. |
| Thất Đại Cổ Thụ | Không có kết quả xác minh địa danh/mạng. | NOT_TESTED. |

Bạch Mã Km12: [VnExpress](https://vnexpress.net/duong-len-dinh-nui-bach-ma-bi-chia-cat-4960233.html), [Báo Xây dựng 18/11/2026](https://baoxaydung.vn/cho-von-sua-chua-tuyen-duong-doc-dao-len-dinh-bach-ma-o-hue-van-te-liet-192261118063312729.htm), [Tiền Phong 07/12/2026](https://tienphong.vn/duong-len-dinh-bach-ma-bao-gio-het-dut-doan-post1900916.tpo) mô tả đường bị chia cắt, gián đoạn xe và lối đi bộ khoảng 600 m. Không có tọa độ chính xác, hình học lối tránh, quyền đi bộ hiện tại hay thông báo mở lại đủ căn cứ. WARN_ONLY, giữ riêng Km6/Km9+500/Km12; không dựng đường vòng bằng suy đoán. Các bài báo là tham chiếu nghiên cứu, không có quyền vận hành thu thập tự động được xác nhận.

## 5. Nghiệm thu và giới hạn

Kết quả lịch sử không thay thế kiểm thử trên mã mới. PASS synthetic chỉ chứng minh đối chứng, không phải điều kiện thực địa.

| Nhóm kiểm tra | Kết quả / bằng chứng |
|---|---|
| Hồi quy 14/12 | PASS 740: API Jest 428, web Vitest 294, Node 17, PostGIS 1 (335 ms); cả hai TypeScript qua. Không cộng lượt chồng lặp. |
| Schema/guard + MapTiler qua HTTP + sao chép tuyến độc lập + đua ghi | PASS 4/4, 13,309 s tại ctms_p11_1797239546567_test. 6 yêu cầu chờ khóa rồi trả 409, bốn biểu diễn route, duyệt và trip. Chuyến ongoing và metadata gói giữ nguyên. |
| Evidence/đoạn nước | PASS synthetic PostGIS 1/1, 83 ms (toàn lượt 10,859 s); đúng Host/hash và đoạn nước thứ hai; không xác nhận cầu hiện hành. |
| Đồ thị, survey, eligibility, giao diện giả lập | PASS các lượt mục tiêu trước đó: API 184/184, sau đó 41/41; web 49/49 lượt liên quan; không cộng dồn. Đồ thị đứt, thiếu đầu, đường tắt, khóa access, nguồn thiếu, form và permission scope có kiểm thử. |
| Rerun closure 16/12 | PASS 1/1, 1.657 ms (toàn lượt 12,539 s). Synthetic, không ghi chuyến thật. |
| Host mới tạo route từ nguồn ngoài | PARTIALLY_VERIFIED: probe và ảnh local Bạch Mã, chưa hoàn thành E2E tự động. Hai lựa chọn khác nhau có geometry; chưa xác nhận route hợp lệ pháp lý. |
| Browser real NestJS/PostGIS | FAIL các lượt 16/12: timeout PATCH, modal chặn click, assertion undefined, sau đó NO_EXTERNAL_CANDIDATE (MapTiler NO_START, Overpass HTML/502/timeout). Probe mới nhất có 2 ứng viên chưa có log E2E PASS. |
| Tệp ZIP khóa | BLOCKED NO_LOCKED_PACKAGES ở local. Khác với kiểm tra metadata synthetic đã PASS. |
| Unmapped trail, bridge, permit, reopening thật | BLOCKED nguồn khảo sát/quyền/giấy phép và hiện trạng chưa được xác nhận. Đối chứng reopening chỉ bỏ quyết định tương ứng đã PASS. |
| Worker thực, revisions gate mới, trip-date permit, rehash ZIP và tải lại sau lưu qua toàn luồng | NOT_TESTED trọn vẹn. Không bật chính sách mới trước kiểm chứng. |
| UI hiện tại, Admin sidebar, DNS và Jest handles | Mã đã đổi bố cục một map, xử lý NaN, cảnh báo nguồn; cần regression mới và E2E. Lượt 4/4 cũ có open-handle warning; không forceExit. Chưa khẳng định đã xử lý mọi tài nguyên. |

**Quyết định theo capability:** GO cho phân giải và đề xuất bản nháp MapTiler có căn cứ/hiển thị điều chưa xác minh, cùng guard hạn chế đã kiểm chứng; CONDITIONAL GO cho tự động mạng đường, terrain, nước, evidence, monitor và đối chứng avoidance; NO-GO cho khẳng định an toàn, đủ giấy phép, hazard-aware trekking detour thực tế, phủ toàn quốc và production. Cần xác minh provider policy/attribution, bản đồ chính xác, hoàn thành browser real và test chính sách trước phát hành. Không yêu cầu thêm một giai đoạn triển khai chỉ để đóng tài liệu.

## 6. Lệnh kiểm tra (PowerShell, từ thư mục gốc)

Dùng môi trường local và dữ liệu thử nghiệm, không trỏ DB production. Các lệnh sau là lệnh tái hiện, không phải kết quả chạy mới. Không sửa seed để làm đẹp kết quả.

```powershell
# Node diagnostics
node --test scripts/phase01-providers.test.cjs scripts/phase01-trek.test.cjs

# API: route, safety, trip, package và notification regression
pnpm --filter @ctms/api exec jest --runInBand --detectOpenHandles route-safety/ trekking-routes/ trips.service.spec offline-packages.worker.spec in-app-notifications/
pnpm --filter @ctms/api exec tsc --noEmit --incremental false -p tsconfig.json

# Web: planner, editor, safety và Admin
pnpm --filter @ctms/web exec vitest run trekking-routes route-safety admin-layout in-app-notifications
pnpm --filter @ctms/web exec tsc -b

# Live provider probe (không làm mới toàn quốc)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
node --env-file=.env scripts/check-trails.cjs "Vườn quốc gia Bạch Mã"
node --env-file=.env scripts/check-water.cjs

# Full schema/API integration, runner tạo DB riêng *_test
node --env-file=.env scripts/phase11-acceptance.cjs

# Browser thật: Chromium được cài trước, API/PostGIS cô lập, nguồn MapTiler thật
$env:CTMS_EXTERNAL_DESTINATION="Vườn quốc gia Bạch Mã"
node --env-file=.env scripts/phase11-acceptance.cjs --browser-only
Remove-Item Env:CTMS_EXTERNAL_DESTINATION

# Kiểm thử riêng khi cần (không cần lặp lại nếu đã chạy full integration)
node --env-file=.env scripts/phase11-acceptance.cjs --eligibility-only
node --env-file=.env scripts/phase11-acceptance.cjs --closure-only
node --env-file=.env scripts/verify-locked-zips.cjs
```

Probe gốc khi cần điều tra lại provider: `node --env-file=.env scripts/phase01-providers.cjs $out` với `$out` là file JSONL ở TEMP. Không chạy lại chỉ vì gộp tài liệu. Tên script/test lịch sử giữ nguyên để không làm hỏng lệnh cũ; tài liệu không chia theo phase.
