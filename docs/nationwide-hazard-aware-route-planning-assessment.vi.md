# CTMS — Báo cáo nghiệp vụ và kỹ thuật: Tự động phát hiện sự cố, đánh giá và đề xuất tuyến trekking toàn quốc

**Phase 0 bổ sung | 17/12/2026 (ICT) | develop — 7b08b2d47ef5d6fc7344bbd29e7cbe8a427e983d**

## 1. Tóm tắt điều hành

**CONDITIONAL GO** cho pilot tích hợp nguồn chính thức/có quyền sử dụng, trích xuất từ tài liệu độc lập và hiển thị cảnh báo không cần tọa độ. **NO-GO** cho Gemini Google Search Grounding làm nguồn thu thập kho sự cố tự động, cho tuyên bố tuyến an toàn toàn quốc hay phát hành production. Chưa đạt gate Phase 1: quyền nguồn, kết nối provider, lưu trữ thực tế, thử trích xuất trực tiếp và xác minh geometry đường tránh còn thiếu.

Phát hiện quyết định: tuyến Bạch Mã có thể được tạo từ MapTiler nhưng CTMS không có công đoạn tìm sự cố trong tin tức; ngay cả cảnh báo đã lọt vào engine cũng có thể mất ở response và UI. Kiểm tra HTTP synthetic và UI tái hiện sự mất cảnh báo; không khẳng định DB thực tế không có bản ghi vì không kết nối được DB. Tìm kiếm web độc lập xác nhận thông tin về Km12 và các trường hợp ngoài Bạch Mã, trong đó Núi Chúa có cả thông báo đóng và mở lại ngày kế tiếp. Đây là bằng chứng nghiên cứu, không phải kết quả Gemini hay dữ liệu vận hành đã cấp quyền.

Không thay đổi code production, seed, dữ liệu DB, cấu hình, thông báo, quyền, tuyến đã lưu hay gói ngoại tuyến. Chỉ thêm probe và characterization tests; không push/merge/deploy.

## 2. Bối cảnh nghiệp vụ

Host cần nhập địa danh, xác nhận khi trùng tên, xem tuyến có hình học thật và biết tuyến nào có sự cố, vì sao, nguồn ở đâu; có thể chọn/chỉnh sửa rồi gửi duyệt. Không yêu cầu Host biết GPX, tọa độ, hoặc đi tìm tin. Admin duyệt tuyến như hiện tại, xử lý ngoại lệ, không làm người nhập liệu cho mọi bản tin. Phạm vi thiết kế toàn quốc nhưng coverage phụ thuộc từng nguồn và thời điểm, không phải cam kết phủ mọi cung đường.

## 3. Vấn đề nghiệp vụ hiện tại

MapTiler/OSM phản ánh mạng được lập bản đồ chứ không xác nhận đường còn nguyên, cầu còn sử dụng được, quyền đi bộ hoặc quyền tổ chức chuyến. Dự báo cấp xã khác với sự cố chính xác trên đoạn đường. Tin mất nền đường khác lệnh cấm; thông báo xe không qua không tự động đồng nghĩa người đi bộ bị cấm. Tin cũ chưa có tin khắc phục không đồng nghĩa sự cố đã hết. Dữ liệu không đủ thì cảnh báo/giữ trạng thái chưa xác minh thay vì hiện an toàn.

Bạch Mã: [Thanh Niên, 07/12/2026](https://thanhnien.vn/duong-len-dinh-bach-ma-sat-lo-gay-doi-du-khach-di-loi-nao-185261207182133361.htm) và [Tiền Phong, cùng ngày](https://tienphong.vn/duong-len-dinh-bach-ma-bao-gio-het-dut-doan-post1900916.tpo) xác nhận đường chính bị gián đoạn ở Km12 sau mưa lũ cuối 2025, du khách đi vòng lối mòn khoảng 600 m. Chưa có tọa độ tuyến tránh, khảo sát liên tục, quyền đi bộ/kinh doanh, hoặc xác minh độc lập trạng thái hôm nay. Không gán tâm VQG làm Km12, không sinh tuyến vòng từ độ dài 600 m.

## 4. Kiến trúc hiện tại

```mermaid
flowchart LR
 H[Host một màn hình] --> G[Resolve location + token]
 G --> R[MapTiler / OSM / Survey / tuyến Host]
 R --> S[PostGIS access screening]
 S --> A[Route Safety + Terrain]
 P[NCHMF / VNDMS / OSM / dữ liệu nhập] --> A
 O[Official feed đã cấu hình] --> D[route_access_decisions]
 D --> S
 D --> A
 A --> Q[Suggestion: status và metrics]
 Q --> W[RoutePlanner]
 W --> E[Map editor và phân tích hình học]
 E --> B[Luồng duyệt / chuyến / offline]
 M[Route monitor] --> O
 M --> A
```

Không có cầu nối tìm kiếm thông tin web → sự cố có bằng chứng → định vị → ứng viên. AI đang ở service FastAPI, chủ yếu RAG, kiến thức, advisory; không thấy adapter Google Search cho route. Thư mục services/ingestion của đặc tả không còn tồn tại ở HEAD; đối tượng tương đương là services/ai/app/knowledge_ingestion.py, knowledge_api.py, knowledge_pdf_pipeline.py (ingestion tài liệu, không phải thu thập sự cố đường).

## 5. Kiến trúc kỳ vọng

```mermaid
flowchart TD
 H[Host xác nhận địa danh] --> R[Route Planning hiện có]
 R --> C[Ứng viên + hành lang]
 C --> D[Discovery on-demand]
 W[Route monitor theo ưu tiên] --> D
 D --> P[Nguồn có quyền: API feed / RSS / thông báo trực tiếp]
 P --> X[AI chỉ trích xuất tài liệu được phép]
 X --> V[Validation xác định, dedup, authority, mode, thời hạn]
 V --> I[Incident + evidence + spatial reference]
 I --> S[PostGIS + Route Safety hiện hữu]
 C --> S
 S --> A[Đường tránh nếu đủ nguồn hình học]
 A --> S
 S --> U[Cảnh báo, độ đầy đủ, nguồn, bản đồ chung]
 I --> M[Reassessment theo sự kiện]
 M --> B[Existing route/trip/notification]
```

Không tạo microservice/routing engine thứ hai. Gemini chỉ thực hiện extraction trên nội dung có quyền, không quyết định đóng đường. Google Search Grounding không nằm trên đường dữ liệu vận hành theo điều khoản hiện tại. Redis điều phối theo vùng/hành lang, không cache output bị cấm.

## 6. So sánh hiện tại và kỳ vọng

| Năng lực | Hiện trạng | Kỳ vọng |
|---|---|---|
| Địa danh | Resolve + xác nhận, provider | Giữ, bổ sung danh tính/hành lang |
| Discovery | Map/đường, forecast, sự kiện định sẵn | Khám phá thông báo sự cố từ nguồn được phép |
| Storage | Feature bắt buộc geometry, access decision có policy | Bằng chứng chưa có geometry và nhiều nguồn, lịch sử |
| Resolution | Giao hình học, area policy | UNRESOLVED, AREA, CORRIDOR, EXACT có provenance |
| Safety | Eligibility, access, terrain, hazard | Tách vật lý/pháp lý, completeness thực |
| Alternative | OSM graph cho một số đường bị khóa | Mọi ứng viên bị chặn được thử tránh có điều kiện |
| UI | Một map, chỉ hiển thị access khi không eligible | Cảnh báo ngay từng phương án, không marker giả |
| Monitoring | Worker theo tuyến, feed có cấu hình | Discovery/refresh, change event và reassessment |

## 7. Quy tắc nghiệp vụ và ánh xạ

ID BR-01–20 của đặc tả là tạm; không đổi số BR chính thức. Ánh xạ tham chiếu docs/business-rules/route-safety-v2.md (BR-397/399/401/403/405/407/408/409/410/411), CTMS-010/012/013/021 và rule access trong migration.

| BR đề xuất | Quy tắc | Tái sử dụng / khoảng trống |
|---|---|---|
| 01–02 | Xác nhận địa danh, không whitelist địa danh | Resolve/token; mở rộng discovery |
| 03–05 | Traceability, giữ tin thiếu tọa độ, không AI geometry | BR-401/403/408/409; incident text còn thiếu |
| 06–08 | Chặn phá hủy chính xác, mode/authority/time, tránh có mạng thật | BR-405, access guard, IMPASSABLE; mapping physical còn thiếu |
| 09–10 | Không có tin không phải an toàn, thể hiện thiếu nguồn | BR-405/410; response/UI còn thiếu |
| 11–12 | Stale khác resolved, reopen đúng restriction | BR-399, route_access_decisions supersedes; lifecycle vật lý còn thiếu |
| 13–14 | Refresh/reassess, không sửa tuyến/chuyến đang đi | CTMS-012/021, route-monitor; event-driven còn thiếu |
| 15–16 | Tuyến tự vẽ/tự động cùng validation, không bypass | BR-397/403/405/407/410, guard DB |
| 17–19 | AI không cấp quyền, vật lý khác pháp lý, precision riêng | BR-401/408, schema/authority hiện hữu; mới CORRIDOR |
| 20 | Bảo toàn duyệt, trip, package | BR-027/172/188, CTMS-013/021 |

## 8. Luồng nghiệp vụ đề xuất

1. Host chọn địa danh duy nhất; input vô nghĩa dừng, provider lỗi báo chưa thể kiểm tra.
2. Tìm endpoints và ứng viên bằng nguồn có hình học. Dùng tên, alias, địa giới, đường, thôn/xã dọc corridor để tạo truy vấn theo bộ loại sự cố, không theo danh sách địa danh.
3. Với vùng chưa có dữ liệu hoặc hết hạn, tìm nguồn trực tiếp được phép; thiếu coverage thì giữ bản nháp UNVERIFIED.
4. Trích xuất → đối chiếu nguồn, authority, timestamp, phạm vi, mode, đường/đoạn; lưu evidence chưa định vị được ở AREA/CORRIDOR/UNRESOLVED.
5. Đánh giá riêng từng geometry: exact cắt đoạn impassable → BLOCKED; chỉ có hành lang → yêu cầu xác minh; dự báo → cảnh báo; lệnh cấm phù hợp → guard.
6. Nếu có đường tránh thực: kiểm hai đầu, liên tục, quyền tiếp cận, toàn tuyến; nếu không, trả NO_VALID_ALTERNATIVE. Giữ nguyên đường ban đầu để xem lý do.
7. Host xem trên bản đồ chung; chỉnh sửa vẫn phân tích lại cùng engine, gửi duyệt theo luồng cũ.
8. Khi có tin mới, đối chiếu sự cố cũ, tạo revision và kiểm tuyến liên quan, thông báo; không đổi geometry published, ongoing hoặc ZIP khóa.

## 9. Kiểm kê implementation

Trạng thái dưới đây phân biệt code có thật với runtime (DB/live chưa truy cập được). Đường dẫn tương đối repository.

| Thành phần | Trạng thái | Bằng chứng |
|---|---|---|
| Resolve location/token và country filter | IMPLEMENTED | route-planning.controller.ts:130–256; HTTP synthetic, probe cũ |
| MapTiler POI, route pedestrian | IMPLEMENTED | trekking-routes/maptiler-trails.ts; unit, live cũ |
| OSM topology, survey/catalog | PARTIALLY_IMPLEMENTED | trail-network.ts, itinerary-source.ts, survey-catalog.ts; graph synthetic, local chưa cấu hình permission |
| NCHMF/WFS, VNDMS, OSM hazards/water | PARTIALLY_IMPLEMENTED | route-safety/{nchmf-safety,vndms-safety,osm-water}.service.ts; coverage prior partial |
| Nguồn official JSON/feed | PARTIALLY_IMPLEMENTED | official-access.ts:46–64, 69–149, 151–end; local 0 policy/0 feed |
| Automated web incident discovery | MISSING | orchestration không gọi discovery, không adapter AI/search; monitor chỉ collectNotices |
| Extraction structured incident | MISSING | services/ai/app/survival_answers.py, gemini_quota.py, knowledge_* có hạ tầng nhưng không incident contract |
| Lưu sự cố chưa geometry | MISSING | migration 1793270000000 geom NOT NULL; access.scope không null trừ REOPEN |
| Authority/mode/date/reopen | PARTIALLY_IMPLEMENTED | official-access.ts, 1800400000000-RouteAccess.ts; signed tests |
| Physical incident → block | BROKEN cho notice vật lý | official-access.ts:120–149 mọi INCIDENT là WARN_ONLY kể cả exact FOOT; eligibility hỗ trợ IMPASSABLE nếu có assertion |
| Spatial relevance | PARTIALLY_IMPLEMENTED | route-safety.repository.ts; PostGIS whole route, chưa corridor text |
| Safety findings | IMPLEMENTED | route-safety.service.ts:190–229; eligibility.ts:187–188, 272–345 |
| Propagation sang suggestion | BROKEN | route-planning.controller.ts:413–436 mất findings, access decisions, coverage; HTTP characterization |
| Render cảnh báo ứng viên eligible | BROKEN | RoutePlanner.tsx:24, 234–274; Vitest characterization |
| Alternative routing | PARTIALLY_IMPLEMENTED | controller:383–400, trail-network; restricted CTMS mới chạy nhánh đặc biệt, trước safety |
| Redis rate, cache, coalescing | PARTIALLY_IMPLEMENTED | controller:91–128, terrain-cache, sharedTrailNetwork; live cũ, local không xác minh mới |
| Worker / priority trips | PARTIALLY_IMPLEMENTED | route-monitor.ts: timer, SKIP LOCKED, route_feed_checks; local disabled |
| Guard duyệt/trip, offline | PARTIALLY_IMPLEMENTED | migration 1800400000000, 1800600000000; prior synthetic pass, live hiện NOT_VERIFIED |
| Operational DB contents | NOT_VERIFIED | local connection refused; không truy DB dev/prod |

## 10. Phân tích nguyên nhân gốc và trace Bạch Mã

| Điểm trace | Kết luận |
|---|---|
| External provider → discovery | CONFIRMED GAP: MapTiler/OSM không tìm bản tin; NCHMF/VNDMS structured không bảo đảm báo cáo mất nền đường. Thanh Niên xác minh độc lập nhưng chưa có adapter nguồn đã cấp quyền. |
| Discovery → storage | CONFIRMED local configuration: 0 official policy/feed; chưa có generalized incident evidence storage. Không chứng minh bản ghi Bạch Mã vắng mặt trong DB vì kết nối bị từ chối. |
| Storage → spatial | CONFIRMED schema: external feature yêu cầu geometry, access dùng boundary policy khi không exact. Chưa có CORRIDOR và chưa có định vị Km bằng linear reference. Tin chưa có tọa độ không thể xử lý như điểm chính xác. |
| Physical classification | CONFIRMED source code + signed synthetic: claim INCIDENT/REPAIR luôn WARN_ONLY; mode VEHICLE đúng là không áp cấm đi bộ; với exact FOOT impassable vẫn chỉ warning, thiếu phân loại vật lý riêng. |
| Screening | CONFIRMED: route-planning.controller.ts:278 và maptiler-trails.ts:260 dùng WHERE effect<>'WARN_ONLY'. Đây là chủ ý của hard gate và không nên biến warning thành block; cần đường dữ liệu riêng trả notice. |
| Safety | CONFIRMED: repository.access lấy cả WARN_ONLY; eligibility.ts:187–188 sinh NOTICE. Thiếu nguồn OSM/NCHMF/VNDMS ghi PARTIAL; service trả coverage PARTIAL. Không kết luận engine mặc định safe. |
| Suggestion API | CONFIRMED bằng HTTP synthetic: status WARNING, eligible true, response không có findings/accessDecisions/coverage. Khi service lỗi .catch → undefined và status UNVERIFIED nhưng item có thể chọn làm draft. |
| UI | CONFIRMED: chỉ hiển thị reason khi !eligible. Test mô phỏng status WARNING và reason vẫn không render reason, nút sử dụng còn. Chưa xác minh browser thật/ảnh của route chính xác. |

Do đó lỗi không được giải quyết chỉ bằng sửa màu marker hay loại WARN_ONLY. Cần discovery + evidence + spatial + safety + projection. Thiếu coverage route discovery không đồng nghĩa không hazard; các nguồn cũ LIVE/EMPTY không bao phủ tin đường thực. Bạch Mã gap cũng xuất hiện ở địa danh khác vì code không phân biệt Bạch Mã.

## 11. Đánh giá external providers

**LIVE hiện tại** = HTTP trực tiếp từ CTMS runner nếu thành công. **LIVE cũ** = bằng chứng ghi trong báo cáo 14–16/12, không lặp lại mọi probe. **WEB** = kiểm tra độc lập qua công cụ nghiên cứu, không phải provider CTMS.

| Provider | Kết quả | Quyết định |
|---|---|---|
| MapTiler geocoding | Cũ 17×200; mới Thất Đại Cổ Thụ ENOTFOUND 5 ms | Reuse, test lại địa danh mới khi mạng cho phép |
| MapTiler pedestrian routing | Cũ 200, route.legs geometry polyline6; avoidance đô thị | Reuse, không khẳng định bypass trekking |
| OSM map | Cũ 200, 1.372 elements; OSM không xác minh hiện trạng | Reuse trong phạm vi license/attribution; regional extract nếu được quyền |
| Overpass | Cũ 429, HTML, timeout/502 | Chặn suy diễn, backoff, không quét bulk |
| NCHMF | Cũ 7 cảnh báo forecast; WFS 4 vùng | Nguồn cảnh báo vùng, không thay km road |
| VNDMS | Cũ 642/645 năm 2026, 650/792 năm 2025 | PARTIAL, không tự coi thông tin lịch sử là closure |
| Official park/government | WEB có Núi Chúa đóng và mở lại, Cúc Phương, Sơn Trà | Ưu tiên feed/API hoặc adapter trang được cấp quyền; chưa có quyền thu thập |
| Báo chí | WEB có Bạch Mã, Pù Luông, Bidoup | Evidence physical độc lập; không tự tạo lệnh pháp lý |
| Gemini | Metadata cũ 200; mới ENOTFOUND 54 ms; không gọi paid grounding | NO-GO cho grounding như kho sự cố; extraction độc lập conditional |
| PostgreSQL/PostGIS | Cũ LIVE_VERIFIED; mới ECONNREFUSED 173 ms | DB inspection blocked |
| Redis | Cũ 60 ms, 1 winner và cache hit | Cấu hình hiện có; chưa lặp probe connectivity cũ |

## 12. Live grounded search và trích xuất

Model local .env gemini-3.5-flash-lite, key tồn tại (không in key). GET model hôm nay không phân giải được DNS. Không có response grounded, groundingMetadata, webSearchQueries, chunks, supports, citation, latency inference hay quota account thực. Không báo giả là PASS. **Không chạy POST generateContent** vì bảng giá model xác nhận Grounding không có ở free tier và điều khoản không cho use case thu thập tự động; không tạo chi phí mới. API thông thường không tự có Internet. Tài liệu [model](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite), [Google Search](https://ai.google.dev/gemini-api/docs/google-search), [structured outputs](https://ai.google.dev/gemini-api/docs/structured-output); tương thích kết hợp schema/tool cần kiểm live trong use case được phép, không suy từ model metadata.

Đối chứng WEB độc lập ở §13 tìm nguồn, không dùng Gemini và không tích hợp vào code vận hành. Trích xuất thủ công từ nguồn được mở: Bạch Mã = LANDSLIDE / ROAD_DESTROYED, roadRef=Km12+00, mode xe bị gián đoạn, foot bypass reported (geometry null), physical ACTIVE theo bài 7/12, legal closure unknown, CORRIDOR, exact null, lastChecked 17/12 (lần đọc tin, không phải khảo sát). Núi Chúa = temporary access suspension, area, notice 23/9 và reopening 24/9, nguồn ban quản lý; không mở theo suy đoán. Đây là feasibility schema bằng dữ liệu nghiên cứu, **không phải LLM extraction**; không tính precision của AI.

## 13. Kết quả đa địa danh

Ngày 17/12 tìm riêng theo tên + khu vực + loại sự cố, closure/repair/reopen khi có căn cứ. Tập kiểm tra mục đích, không chọn ngẫu nhiên; Bạch Mã, Fansipan, Tà Năng, Núi Chúa, Pù Luông, Bidoup, Thất Đại Cổ Thụ và 2 địa danh độc lập Cúc Phương/Bù Gia Mập (mới với bài test), cộng 2 đối chứng Tân Phú, abc. Không xác nhận các địa danh mới chưa từng có trong DB. Link dưới đây là tham chiếu nghiên cứu, không phải nguồn production được cho phép.

| Ngữ cảnh | Bằng chứng tìm được / thời điểm | Spatial / kết luận |
|---|---|---|
| Bạch Mã | 2 báo 7/12 (§3); cùng sự cố Km12 | CORRIDOR; hiển thị warning + cần xác minh tuyến liên quan, không exact |
| Fansipan | [Sun World 28/9](https://sunworld.vn/vi/fansipan/tin-tuc-sunworld/thong-bao-cap-treo-fansipan-chinh-thuc-hoat-dong-tro-lai-tu-ngay-28-9-30074) mở lại **cáp treo** | Negative mode control: không mở lại trail; prior OSM Trạm Tôn permit, thiếu đầu tuyến |
| Tà Năng–Phan Dũng | [Mô tả tuyến](https://govietnam.travel/destination/ta-nang-phan-dung-trekking-route/) | Không có incident đã xác minh trong lượt tìm; không đồng nghĩa an toàn, thiếu mạng/đầu tuyến |
| Núi Chúa–Phước Bình | [Thông báo tạm ngưng 23/9](https://vqgnuichua.vn/thong-bao-ve-viec-tam-ngung-hoat-dong-tham-quan-tai-cac-diem-tham-quan-du-lich-tren-lam-phan-vuon-quoc-gia-nui-chua-phuoc-binh-do-dieu-kien-thoi-tiet-khong-dam-bao-an-toan/), [thông báo mở lại 24/9](https://vqgnuichua.vn/thong-bao-ve-viec-mo-cua-tro-lai-cac-hoat-dong-tham-quan-du-lich-tren-lam-phan-vuon-quoc-gia-nui-chua-va-vuon-quoc-gia-phuoc-binh/) | AREA; reference pair có thật, phải đối chiếu phạm vi/lệnh rồi gỡ đúng restriction. Không coi tin 23/9 còn cấm hiện tại hoặc mở mọi cung. |
| Pù Luông | [Thanh Niên 12/9](https://thanhnien.vn/thanh-hoa-hang-da-250-trieu-nam-co-dau-hieu-sat-lo-185260912160038694.htm) Hang Dơi Kho Mường dừng tham quan; [Báo Thanh Hóa 17/9](https://baothanhhoa.vn/nhieu-tuyen-duong-tai-xa-pu-luong-sat-lo-302064.htm) 2 điểm trên tỉnh lộ 521C | AREA/CORRIDOR, hai sự cố khác nhau; chưa kiểm reopening, không cấm toàn Pù Luông |
| Bidoup–Núi Bà | [Dân trí 14/12](https://dantri.com.vn/du-lich/bac-tin-rao-ban-tour-tham-quan-cay-thong-co-don-o-da-lat-sau-lenh-cam-rung-20261214112915014.htm) hạn chế xâm nhập khu rừng quản lý liên quan địa điểm cây thông cô đơn | AREA, không suy ra cấm mọi Hòn Giao/Giang Ly; cần văn bản gốc và ranh giới |
| Thất Đại Cổ Thụ | [Báo Đà Nẵng](https://baodanang.vn/bang-qua-rung-gia-3327015.html) tên cung rừng Sơn Trà; [cổng Đà Nẵng](https://cttdt.danangportal.gov.vn/web/bau-cu-db-qh-khoa-xvi-va-db-hdnd-cac-cap-nhiem-ky-2026-2031/chitiet/-/asset_publisher/kpnf/content/khuyen-cao-khong-tham-gia-tour-trekking-du-lich-sinh-thai-trai-phep-vao-rung-dac-dung-son-tra/37638) khuyến cáo không tour trái phép | AREA; không phải 7 điểm cố định; không geometry hợp lệ; MapTiler lần này DNS fail |
| Cúc Phương | [Sở Du lịch Ninh Bình 23/8](https://sodulich.ninhbinh.gov.vn/vi/tin-tuc-su-kien/tinh-hinh-thoi-tiet-hoat-dong-du-lich-va-viec-tam-dung-han-che-mot-so-hoat-dong-tai-cac-khu-diem-du-lich-tren-dia-ban-tinh-ninh-binh-2837.html), [Bộ VHTTDL 16/9](https://chat.bvhttdl.gov.vn/ninh-binh-tam-dung-mot-so-hoat-dong-du-lich-do-mua-lu.htm) dừng ngủ đêm | AREA, hoạt động cụ thể, không tự cấm đi bộ ban ngày; chưa xác nhận hết hạn |
| Bù Gia Mập | [VQG hướng dẫn đi rừng](https://vuonquocgiabugiamap.vn/vi/news/Du-lich/Cong-tac-chuan-bi-cho-chuyen-di-rung-tham-quan-214/) | Thông tin nền, không phải incident hiện hành; chưa geocode được |
| Tân Phú | Prior live 5 kết quả | AMBIGUOUS, không search incident theo tên đơn |
| abc | Prior live 0 kết quả | UNRESOLVED; không tạo route hoặc search hazard cho địa danh giả |

9 địa danh nghiên cứu: 6 có evidence liên quan gián đoạn/hạn chế/khôi phục (Bạch Mã, Núi Chúa, Pù Luông, Bidoup, Sơn Trà, Cúc Phương), 1 negative control mode cáp treo, 2 chỉ thông tin nền. Không có mẫu exact verified geometry hoặc bypass thật. 2 đối chứng resolve sử dụng kết quả cũ vì provider mới bị DNS. Không đo recall từ tập được chọn sau tìm kiếm; cần bộ tham chiếu độc lập trước lượt hệ thống.

## 14. Đánh giá evidence validation

Đã có normalizeNotice kiểm origin HTTPS, chữ ký Ed25519 hoặc direct trusted feed, policy permission, scope, thời gian, mode, claim; recordNotice khóa advisory, dedup theo identity và đối chiếu scope/supersedes. Signed synthetic đã kiểm closure, permit, unresolved, forecast, vehicle, stale, reopen, chữ ký sai. Chưa đủ cho nhiều báo mô tả cùng sự cố, archive tin cũ, authority của phá hủy thực tế, conflict, entity linking, source usage.

Đề xuất extraction contract strict (null cho trường unknown): incidentType, physicalCondition, lifecycle, place/adminArea, roadRef, modes, activity, sourceUrl/authority, publication/effective/expiry, evidenceSpan, precision, geometryRef (không nhận raw AI geometry), alternativeReported, recoveryRef, lastChecked. Kiểm deterministically đối chiếu văn bản nguồn đã được phép; từ chối URL không nằm nguồn, ngày không khớp, claim không hỗ trợ, provenance không xác minh; không dựa AI confidence. Dedup theo road segment/area + loại + khoảng thời gian + identity nguồn, không gộp Km6/Km9/Km12; nhiều báo là evidence riêng.

## 15. Đánh giá định vị

UNRESOLVED giữ record, chỉ liên kết destination nếu đủ chứng cứ; AREA dùng địa giới/ranh giới có nguồn; CORRIDOR xác định đường/alias chứ không gán tọa độ; EXACT lấy hình học khảo sát/nguồn chính thức đã kiểm. Tất cả precision distinction cần persist; không giả geometry từ centroid, km marker nếu thiếu linear referencing, hay tọa độ do AI bịa.

PostGIS hiện có ST_Intersects, ST_DWithin geography, ST_DumpSegments và whole-route validation; external_safety_features chỉ dùng geometry có thật. Local SQL test chưa chạy vì ECONNREFUSED. Prior live PostGIS 3.4 và synthetic geometry pass. Bạch Mã CORRIDOR có thể hiện cảnh báo nếu ứng viên đi hành lang đường lên đỉnh, chưa thể khẳng định giao Km12 cụ thể. Area cảnh báo không áp block toàn tỉnh, trừ closure có thẩm quyền phủ toàn scope.

## 16. Đánh giá hazard-aware routing

Tái sử dụng benchmark lịch sử 14/12: MapTiler pedestrian baseline 795 ms/1.037,912 m; avoidLocations 750 ms/1.058,743 m (+2,01%), hai đầu giữ nguyên, polygon loại trừ synthetic không giao đường tránh; PostGIS 418/443 ms. Excluded-origin trả MT_PATH_NOT_FOUND (400). Chỉ chứng minh avoidance đô thị, không phải hazard trekking hoặc coverage OSM hoàn chỉnh. Node synthetic 17 test kiểm topology, sole-edge và alternative, shifted endpoints, provider errors; không chứng minh thực địa.

Nhánh detour hiện tại controller:383–400 chỉ chọn ứng viên CTMS access BLOCKED và cần OSM permission, chạy trước khi đánh giá safety đầy đủ. Không có generalized detour từ candidate MapTiler bị physical block sau assess. Mở rộng ở Phase 3: xác định exact blocked geometry, giữ endpoints, gọi avoidLocations nếu hỗ trợ và được quyền; hoặc graph path có chứng cứ; PostGIS kiểm giao, continuity, ordered network, mode/authority, full re-assessment. Nếu cả hai không có, NO_VALID_ALTERNATIVE. Không dựng geometry lối 600m ở Bạch Mã.

## 17. Đề xuất data model (không migration Phase 0)

| Existing storage | Đề xuất |
|---|---|
| external_safety_features, safety_import_rejections (1793270000000) | Tiếp tục geometry có nguồn, không nới NOT NULL để tránh phá consumer. |
| route_access_decisions (1800400000000) | Nguồn sự thật duy nhất cho access rules; append-only, scope, mode, reopen link. Projection từ validated evidence, không duplicate trạng thái pháp lý. |
| route_evidence_assertions (1800500000000) | Evidence route/hash/edge/authority; reuse IMPASSABLE, network, permit. Không dùng làm kho tin không có route. |
| route_monitor_state, route_feed_checks, route_eligibility_policy (1800600000000) | Reuse scheduling/revision; bổ sung scope/corridor work, event trigger idempotent. |
| route_danger_zones, trip_incidents, published verified zones | Giữ field reports và privacy; không biến thành news incident. |
| Logical incident/evidence/spatial/impact còn thiếu | Đề xuất mô hình quan hệ tối thiểu: incident (identity, kind, physical status, first/last check); evidence (source ID/url/permission, dates, supporting facts, hash, verification); spatial reference (nullable geometry, precision, provenance, canonical road/place); impact (routeId hoặc geometryHash, revision, affected edges, assessedAt). Lịch sử append-only. Có thể thêm cột/quan hệ phù hợp sau audit DB thật, không thêm bảng trùng nguồn sự thật. |

## 18. Đề xuất API và UI

Giữ POST /trekking-routes/locations/resolve, /suggestions, /route-safety/analyze, /route-safety/review/:routeId và /route-safety/official-notices. Bổ sung optional projection: assessmentStatus (enum hiện tại), assessmentCompleteness (nguồn/status/time/scope), warnings, safetyFindings, affectedSegments (khi exact), evidenceRefs (URL, title, authority, precision, published/checked), alternativeAvailability; không trả raw provider payload/UUID làm mã hiển thị. Tách selectable draft khỏi operational eligibility. CTMS suggestion không center hiện không chạy vòng per-item safety; thống nhất assessment mọi geometry.

RoutePlanner hiển thị status và lý do kể cả eligible; 1 cột dọc, 1 shared map, cảnh báo ngay cạnh card, chi tiết mở khi cần. Marker chỉ exact geometry; AREA hiển thị vùng có chú thích, corridor chỉ diễn giải khi chưa có geometry. Reuse EligibilityPanel/LiveSafetyStatus/SafetyDetailsModal và Toast hiện hữu, không tạo màn hình hazard riêng, không tiếng Anh lỗi hay UUID. Manual và automatic cùng hook/engine, Admin review saved line. Không cho cảnh báo biến thành tuyên bố an toàn.

## 19. Chiến lược monitoring

RouteMonitor hiện timer 60s, một route/tick, SKIP LOCKED, ưu tiên trong 7 ngày, 1h/12h, retry 15m, official feed mỗi giờ nếu intersect; local flag off. Đề xuất scope cache: structured 30–60m, access 6h, disruption 6–12h, unresolved 24h, upcoming risk-priority. On-demand chỉ khi confirmed destination/new corridor/stale; event-driven khi evidence revision thay đổi → lookup spatial + canonical corridor → re-assess draft/pending/published/upcoming. Reuse notification idempotent với event/ref revision; ongoing receive warning không reroute; ZIP khóa không đổi; không tự cancel trip. Nếu provider 429/503, retry-after, jitter, cap và status incomplete, không giải quyết sự cố theo TTL.

## 20. Chi phí, quota và quyền nguồn

Theo [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) tại mục Gemini 3.5 Flash-Lite: free tier token cơ bản free, Search Grounding không available; paid token input $0,30/1M, output $2,50/1M; paid grounding có allowance 5.000 requests/tháng shared Gemini 3+, sau đó $14/1.000 (daily cap 1.500). Cách tính search query có thể nhiều lần một prompt, không coi 1 prompt = 1 charge; [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) theo project, RPM/TPM/RPD, quota tài khoản chưa biết.

Ví dụ minh họa 100 corridor × 2 lần/ngày × 30 ngày × 3 tìm kiếm/lượt = 18.000 lượt tìm kiếm; nếu tất cả tính cùng đơn vị allowance và không usage khác, overage 13.000 × 14/1000 = $182/tháng chưa token, không phải báo giá tài khoản. 200 lượt extraction/ngày × 2k input + 500 output × 30 = 12M/3M tokens, nếu paid $3,60+$7,50=$11,10/tháng; free quota thực phải xác nhận riêng, không kích hoạt paid. Tối ưu source-driven batching, canonical scope/TTL/dedup, hạn mức chung với AI chat.

**Gate pháp lý thiết kế:** [Gemini Additional Terms](https://ai.google.dev/gemini-api/terms), hiệu lực 23/03/2026, mục Grounding with Google Search giới hạn hiển thị kết quả và search suggestions cho người yêu cầu; cấm tự động thu thập links, phân tích/lưu kết quả thành database, có ngoại lệ hẹp cho hiển thị/chat history/tuân luật; Google giữ prompt/context/output 30 ngày. Không dùng tool đó để xây incident DB, giám sát nền, tự động quyết định route. Kể cả paid quota không giải quyết quyền. Phương án cho phép: feed chính thức/licensed API, RSS/website sau khi xác minh terms, robots và permission; Gemini thường extraction từ nội dung độc lập đã được cấp quyền. Chưa xác minh nhà cung cấp search miễn phí phù hợp lưu/khai thác; không dùng scraping Google hay browser research làm adapter vận hành. MapTiler [request accounting](https://docs.maptiler.com/guides/account/sessions-vs-requests/), [OSM copyright](https://www.openstreetmap.org/copyright), attribution và gói thực cần rà soát; VNDMS/NCHMF terms/retention còn mở. Không thêm paid service.

## 21. Bảo mật và reliability

Allowlist source origin, HTTPS, redirects kiểm lại, chống SSRF/private IP/DNS rebinding, giới hạn size/time/MIME, parse an toàn; nội dung web coi là data không phải instruction, không cho gọi công cụ/SQL/thay policy; extraction output JSON strict, kiểm field evidence, provenance, unknown; không mua quyền/đăng nhập tự động. Dùng secrets từ env, không log body, key, URL query chứa key, không lưu raw Grounding. Local probe read-only và dừng khi provider lỗi. Quota/backoff, request coalescing, tránh làm chậm render: nếu quá budget trả incomplete rõ ràng và cập nhật async; freshness timestamp riêng. Test prompt injection, poisoned geometry, duplicate/reopening/conflict ở Phase 2–5.

## 22. Lộ trình triển khai (để duyệt, chưa bắt đầu)

| Phase | Deliverable / gate |
|---|---|
| 0 (hiện tại) | Audit, bằng chứng, blocker và quyết định. Trước approval cần nguồn có quyền, DB local chạy, direct provider/extraction thử thành công; không vượt conditional GO. |
| 1 | Incident discovery trên nguồn độc lập authorized, dynamic search/context, evidence draft, schema, dedup/cache, fail explicit; demo Bạch Mã + 2 địa danh độc lập không hard-code. |
| 2 | Deterministic validation, precision, lifecycle, mode, conflict/reopen. Bộ reference đóng/mở thật và không geometry. |
| 3 | Safety integration và candidate-specific assessments; exact real/synthetic block/nonintersection; detour preserve endpoints và network rights. |
| 4 | Worker + event, read model warnings, one-map UI, upcoming trip notifications; E2E browser, locked package hash. |
| 5 | Acceptance matrix, load/quota/security, independent dataset, regression. Không tự rollout. |

## 23. Acceptance criteria / chỉ số

Phase 0 không phải acceptance đầy đủ. Ký hiệu S = synthetic hoặc code audit, P = prior live/đối chứng, B = blocked hoặc chưa implement. Các pass characterization chỉ bằng chứng lỗi hiện tại, không phải pass yêu cầu mới.

| AT | Hiện trạng |
|---|---|
| 01 previously unseen | S/P route discovery; incident B |
| 02 invalid | P abc=0; S invalid input |
| 03 ambiguous | P nhiều kết quả; S xác nhận token |
| 04 no coords warning | B gap; signed notice area S, response/UI mất warning |
| 05 exact impassable | S IMPASSABLE; generalized operational B |
| 06 nonintersection | P/S spatial; exact real incident B |
| 07 revalidated alternative | S/P graph & đô thị; thực trekking B |
| 08 no valid alternative | S graph; mọi candidate B |
| 09 vehicle only | S WARN_ONLY |
| 10 pedestrian closure | S signed BLOCKED và prior guard |
| 11 reopening | S signed/revision prior; official pair WEB, operational B |
| 12 duplicate | S official identity; multi-source B |
| 13 provider failure | S UNVERIFIED, UI incomplete gap B |
| 14 change reassess published | S worker code; new discovery event B |
| 15 manual edit revalidation | S web analysis hook tests, full flow B |
| 16 ongoing warnings no reroute | P prior integration preserved; event B |
| 17 stale unresolved | S stale HOLD; incident lifecycle B |
| 18 conflict | B |
| 19 injection | B (không chạy web extraction) |
| 20 fabricated geometry | S validation rejects shape, AI provenance B |
| 21 disconnected geometry | S OSM ordered network tests |
| 22 wrong same-name | S/P country and relevance; incident linking B |
| 23 separate candidates | S UI no merge; independent incident assessment B |
| 24 expired forecast | S policy; live regression B |
| 25 stale refresh | S policy; new source cache B |

Reference dataset phải khóa trước lượt chạy: ít nhất positive/negative, nhiều vùng, mode, lifecycle, exact/corridor, conflict, unknown, reopening, duplicate; reviewer độc lập ghi expected evidence/mode/precision + geometry provenance. Detection recall TP/(TP+FN) >=90%, extraction field precision >=95%, traceability 100%, critical blockage 100%, fabricated geometry 0, sai địa danh 0, unsupported reopen 0, critical regression 0. **Thực tế hôm nay** 9 địa danh WEB + 2 đối chứng prior, 1 pair lifecycle real và 0 verified exact; không có lần chạy extraction/discovery CTMS thành công nên recall/precision/critical enforcement nationwide = NOT_MEASURED (không chấm 0% hay 100%). Các test synthetic chỉ đánh giá code hiện tại.

## 24. Blockers và phụ lục bằng chứng đã khử bí mật

| Blocker | Điều kiện gỡ |
|---|---|
| Docker API permission denied, PG ECONNREFUSED | Bật DB local và cấp quyền chạy test, không chuyển sang prod; đọc inventory/count, test spatial read-only; integration DB test riêng |
| Gemini/MapTiler ENOTFOUND trong executor | Môi trường mạng được phép; không đổi DNS/firewall hoặc key; rerun probe. Không lặp mọi probe trước đây |
| Search Grounding quyền + paid service | Không sử dụng cho ingestion/monitoring. Nếu muốn đánh giá feature hiển thị độc lập, cần authorization quota và quyền thích hợp; không phải giải pháp incident DB |
| Không có source policy/feed local | Xác minh license và authority, lấy nguồn chính thức/feed thực, kiểm completeness |
| Không có exact Km12 hay bypass verified | Tài liệu/km GIS hoặc khảo sát chính thức được phép; trước đó corridor warning |
| Dataset ground truth + browser/worker/trip/package E2E | Chuẩn bị independent sample và integration; chưa bật monitor/gate production |

### Probe thực tế 13:31 ICT (17/12)

```jsonl
{"id":"configuration","geminiKeyPresent":true,"model":"gemini-3.5-flash-lite","maptilerKeyPresent":true,"redisConfigured":true,"policyCount":0,"feedCount":0,"monitorEnabled":false,"osmPermissionConfigured":false,"surveyConfigured":false}
{"id":"storage","result":"BLOCKED","reason":"ECONNREFUSED","ms":173}
{"id":"geminiMetadata","status":null,"ms":54,"result":"BLOCKED","reason":"ENOTFOUND"}
{"id":"groundedGenerateContent","result":"NOT_RUN","reason":"PAID_SERVICE_QUOTA_AND_USE_RIGHTS_UNCONFIRMED"}
{"id":"newLocation","params":"Thất Đại Cổ Thụ","status":null,"ms":5,"result":"BLOCKED","reason":"ENOTFOUND"}
```

`docker compose ps`: permission denied kết nối dockerDesktopLinuxEngine. `pnpm -v` corepack cần tải npm registry, ENOTFOUND; đã dùng binary Node local. Probe scripts/phase0-nationwide-incidents.cjs tái sử dụng request/select từ phase01-providers.cjs; read-only local database, không gọi generateContent. Hủy chuỗi geocode khi lượt đầu lỗi, không báo các input sau đã chạy. Timestamp/latency là lỗi transport chứ không suy ra provider outage toàn hệ thống.

### Kiểm thử và tái hiện

- Baseline API 8 suite 78/78; kết quả cuối **8 suite, 81/81 pass (9,114 s)**, thêm characterization HTTP và 2 signed incident case. Lượt trung gian 77 passed/2 failed do mock analyze trả undefined thay Promise, đã sửa mock; không phải lỗi runtime production.
- Web 3 files 13/13 pass (baseline 12), gồm assertion hiện tại không render warning khi eligible, và manual geometry/revalidation tests.
- Node phase01 providers + trek 17/17 synthetic pass. Không dùng fixture như live.

```powershell
# root
node --env-file=.env scripts/phase0-nationwide-incidents.cjs
node --test scripts/phase01-providers.test.cjs scripts/phase01-trek.test.cjs
# services/api
node node_modules/jest/bin/jest.js --runInBand --testPathPattern='route-planning|maptiler-trails|eligibility|route-safety.service|trail-network|survey-catalog|itinerary-source'
# apps/web
node node_modules/vitest/vitest.mjs run src/features/trekking-routes/components/RoutePlanner.test.tsx src/features/trekking-routes/components/CreateTrekkingRouteForm.test.tsx src/features/trekking-routes/components/RoutedGeometryAnalysis.test.tsx
```

### Nguồn bằng chứng lịch sử

[Báo cáo feasibility 16/12](automated-hazard-route-planning-feasibility.vi.md), scripts/phase01-providers.cjs và scripts/phase01-trek.cjs. Số liệu lấy từ tài liệu trước, không tự nhận chạy lại. Không thay thế evidence hôm nay. Không có credential hoặc raw payload trong báo cáo.

## 25. Quyết định cuối

**CONDITIONAL GO** cho kiến trúc tái sử dụng CTMS, nguồn incident được quyền, alerts không geometry, mapping evidence/route. **NO-GO** cho đưa Gemini Search Grounding vào operational pipeline theo điều khoản hiện tại; NO-GO cho safe/authorized nationwide, automatic detour thực địa hoặc production. Chưa đủ điều kiện bắt đầu Phase 1 nếu chưa được duyệt và gỡ các blocker nguồn/DB/network. Dừng tại Phase 0, không deploy.
