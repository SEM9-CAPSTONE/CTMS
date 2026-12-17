# CTMS — Xác minh Route Safety và pilot phát hiện sự cố
**Cập nhật: 17/12/2026 (ICT).** Tiếp tục Task 1/2; không triển khai, push, merge, sửa cấu hình, RAG, monitoring hay rerouting. Các bước SSH/upload và kiểm tra kết nối trong bản hướng dẫn trước không còn là yêu cầu của lượt này. Chỉ dùng bằng chứng dev do người vận hành cung cấp, tài liệu quyền sử dụng và kiểm thử offline.

## FINAL GATE — cập nhật phạm vi nghiệp vụ mới nhất (17/12/2026 ICT)

**NO-GO cho tích hợp production tại gate hiện tại; benchmark Tavily đã hoàn thành trên dev (bằng chứng bên dưới); GO giới hạn cho pilot discovery nội bộ, còn gate Gemini structured generation, quyền nguồn và độ tin cậy/applicability chưa đạt để tự động ra quyết định.** Các kết quả live/offline trước đây vẫn là bằng chứng lịch sử; phần này thay thế mọi đề xuất kiểm tra giấy phép Host trong báo cáo. Không yêu cầu xin giấy phép, upload/chứng minh/verify permit, tích hợp phê duyệt của cơ quan nhà nước hay permit-specific exception.

| Nghiệp vụ | Quy tắc đã chốt |
|---|---|
| Tạo tuyến | Cho phép lưu geometry khi đáp ứng validation hiện có; hiển thị hạn chế thương mại áp dụng hoặc cần review; không dùng restriction thương mại để cấm lưu tuyến. Đánh giá traversability vật lý riêng, không coi lưu tuyến là an toàn/được tổ chức chuyến. |
| Tạo chuyến | BLOCK restriction đã xác minh còn hiệu lực, đúng phạm vi và ngăn tổ chức chuyến thương mại; HOLD restriction có ý nghĩa còn chưa rõ. Không suy luận Host thiếu giấy phép; không có ngoại lệ riêng theo giấy phép. Giữ approval và safety rules hiện có. |

Chẩn đoán trong `scripts/probe-incident-search.py` đã đổi thành trip-only decision không có Host permit state; tách flag không chặn lưu geometry, physical assessment độc lập, reported commercial restriction CONDITIONAL/PROHIBITED/null và public access. Không thay đổi production API/UI, không thay đổi dữ liệu. **6/6 kiểm thử chịu ảnh hưởng PASS** (chỉ chạy ca liên quan). Task 1 vẫn DEPLOYMENT_REQUIRED.

### Bằng chứng live dev do người vận hành cung cấp (17/12/2026 ICT, sau retest local)

| Gate | Kết quả mới | Kết luận |
|---|---|---|
| Tavily dynamic query plan | 17/17 HTTP 200, 17/17 có kết quả, 170 lượt trả về, 5/17 truy vấn có candidate, 22 lượt candidate (có thể trùng URL/nội dung), mean 1179 ms (1,179 giây) | PASS thực thi benchmark; chỉ PASS khả năng phát hiện ứng viên, chưa xác minh sự cố, hiệu lực hoặc route applicability. |
| Gemini direct generateContent | Fixture A HTTP 503, B/C không chạy do script dừng ở HTTP error | HTTP connectivity PASS, structured extraction chưa được kiểm chứng; không có response body để kết luận nguyên nhân cụ thể của 503 hay tính hợp lệ credential/quota. |

**Chi tiết Tavily** (số ứng viên / số kết quả mỗi intent):

| Đích/phạm vi | Incident history | Recent access status | Area commercial restriction |
|---|---:|---:|---:|
| Bạch Mã – Huế | 5/10 | 2/10 | — |
| Fansipan – Lào Cai | 0/10 | 0/10 | — |
| Pù Luông – Thanh Hóa | 4/10 | 0/10 | — |
| Tà Năng Phan Dũng (chưa resolve hành chính) | 0/10 | 0/10 | — |
| Núi Chúa (chưa resolve hành chính) | 0/10 | 0/10 | — |
| Núi Bà Đen – Tây Ninh | 3/10 | 0/10 | — |
| Tà Cú (chưa resolve hành chính) | 0/10 | 0/10 | — |
| Thất Đại Cổ Thụ – Đà Nẵng / Sơn Trà | 0/10 | 0/10 | 8/10 |

- Bạch Mã: candidate mới từ ngày 07/12/2026 xuất hiện ở cả history và recent; đoạn cao tốc xuyên rừng chỉ là candidate ngữ cảnh, chưa chứng minh sự cố đường trekking; không coi candidate là incident verified.
- Sơn Trà: 8 ứng viên cấp khu vực gồm hai URL danang.gov.vn có cùng nội dung tiêu đề/thông báo khả năng trùng nhau, không được đếm là hai xác nhận độc lập. Query tên tuyến Thất Đại Cổ Thụ trả 0 candidate; query parent area mới tìm ra nguồn cần review. Kết quả không xác minh phạm vi/cấm mọi hoạt động tại tuyến.
- 22 lượt candidate không tương đương 22 URL/nội dung độc lập do có ứng viên lặp qua intent và có thể trùng bài. Một số candidate cũ 2021 hoặc metadata ngày null; không suy trạng thái hiện tại. Không đo precision/recall từ số candidate; mọi routeSafety vẫn UNVERIFIED.
- Không lặp lại Tavily benchmark đã hoàn thành; ưu tiên retry bounded chỉ Gemini fixture generation khi provider sẵn sàng, không retry Tavily, không reset key, không deploy. NO-GO production hiện tại. Task 1 giữ DEPLOYMENT_REQUIRED.

### Retest sau khi người vận hành cập nhật key vào .env (17/12/2026 ICT)

- Kiểm tra presence: `TAVILY_API_KEY=True`, `GEMINI_API_KEY=True` (không in giá trị).
- Chạy trực tiếp cả hai command tự chứa ở mục 6 với credential trong .env, không dùng mock.
- Tavily: request đầu tiên `INCIDENT_HISTORY` (Bạch Mã) → `URLError`, không nhận mã HTTP; dừng theo chính sách không retry. 0/17 nhận được phản hồi HTTP.
- Gemini: fixture A → `URLError`, không nhận mã HTTP; dừng, fixture B/C chưa chạy.
- Vì chưa nhận được HTTP response, không thể kết luận key sai, provider down hoặc chất lượng kết quả. Cả hai gate vẫn chưa xác minh live từ local. Kết luận NO-GO giữ nguyên. Các lệnh mục 6 vẫn có thể chạy trên phiên dev hiện hữu với quota free được xác nhận.

### Gate live còn thiếu (bằng chứng mới)

- Tavily: local không có TAVILY_API_KEY (chỉ kiểm tra presence trong env); không gửi request không khóa và không chạy lại connectivity. User đã có key ở phiên dev trước. Benchmark query plan mới chưa chạy live.
- Gemini: đã gửi request thực `POST /v1beta/models/{model}:generateContent` với fixture tự soạn, responseMimeType application/json và schema đầy đủ, qua credential hiện có không in key. Kết quả **ConnectError sau 16 ms; HTTP null**, dừng, fixture B chưa chạy. Không coi đây là model failure hay PASS. Không gọi lại metadata hoặc DNS.
- Scope dữ liệu xác nhận hẹp: Tavily cho phép lưu output theo điều khoản provider nhưng không cấp quyền nội dung bên thứ ba ([retention](https://help.tavily.com/articles/1612400809-storing-caching-retaining-output), [third-party rights](https://help.tavily.com/articles/4716869118-attribution-third-party-content-rights)); pilot nội bộ sử dụng URL/metadata được phép và số liệu tổng hợp, snippets chỉ xử lý transient để review. Không sao chép/hiển thị toàn văn hoặc chuyển cho Gemini khi chưa có quyền riêng. Chỉ đưa fixture tự soạn, không riêng tư hoặc nội dung có quyền xử lý/chuyển cho Gemini; [Gemini unpaid terms](https://aistudio.google.com/docs/terms#unpaid-services) cho phép Google dùng input/output để cải thiện dịch vụ, có thể human review, nên không gửi dữ liệu cá nhân, nhạy cảm hoặc bí mật. Không cấp quyền production chung từ kết quả này.
- Không suy ra mọi tuyến an toàn từ search rỗng hoặc có một nguồn. Không fabricated geometry. Không thêm dịch vụ trả phí. Chỉ chạy hai lệnh cuối báo cáo bằng phiên server đã mở với quota miễn phí đã xác nhận; không upload script, không SSH do agent.
- Blocker tại thời điểm local trước khi nhận bằng chứng dev: benchmark live dynamic, actual Gemini generation đúng schema/grounding, quyền với nội dung thực nếu dùng ngoài phạm vi pilot, applicability restriction thương mại với tuyến/chuyến cụ thể, Task 1 deployment/E2E. Không chờ xác minh giấy phép Host.

---

## 1. Task 1 — Deployment gate

**DEPLOYMENT_REQUIRED.** Docker inspect do người vận hành cung cấp xác nhận cả API và Web ở `7b08b2d47ef5d6fc7344bbd29e7cbe8a427e983d` (image tạo 16/12/2026 UTC). Git HEAD local cũng là commit đó, nhưng working tree còn thay đổi chưa commit. Đối chiếu trực tiếp:

```text
git rev-parse HEAD → 7b08b2d47ef5d6fc7344bbd29e7cbe8a427e983d
git diff --numstat <deployed-commit> -- <files>
95  36  apps/web/src/features/trekking-routes/components/RoutePlanner.tsx
58  28  services/api/src/modules/trekking-routes/route-planning.controller.ts
39   0  apps/web/src/features/trekking-routes/components/RoutePlanner.test.tsx
166 53  services/api/src/modules/trekking-routes/route-planning.spec.ts
```

Hai file runtime có tổng **153 dòng thêm / 64 dòng xóa** so với commit đang được triển khai, bao gồm propagation `assessmentAvailable`, `coverage`, `warnings`, `accessDecisions`, `safetySources`, hiển thị cảnh báo ngay trên tuyến selectable và phân biệt PARTIAL/UNAVAILABLE. Các thay đổi API/Web và test hiện hữu được giữ nguyên. Không chứng nhận runtime E2E hay browser PASS từ image cũ. Regression đã xác nhận lượt trước: API 18/18, UI 8/8 (không chạy lại trong lượt này).

## 2. Task 2 — Bằng chứng live mới và kết luận

**Tavily là ứng viên duy nhất được chọn cho pilot.** Không mở rộng provider. GDELT vẫn NO-GO nguồn chính từ đánh giá trước. Không có request search mới do công cụ local thực hiện.

| Nhóm request cung cấp | Số request có kết quả | Số record | Thời gian Tavily phản hồi |
|---|---:|---:|---|
| 7 địa danh ban đầu + truy vấn Bạch Mã gần đây | 8/8 | 40 | trung bình 0,835 s (0,84 s làm tròn); 0,53–1,17 s |
| 3 truy vấn bổ sung Thất Đại Cổ Thụ / Sơn Trà | 3/3 | 15 | 1,09 / 1,03 / 0,94 s; trung bình 1,02 s |
| Tổng bằng chứng cung cấp | 11/11 | 55 lượt record, không phải 55 URL duy nhất | trung bình 0,885 s (0,89 s) |

Đây là `response_time` của provider, **không phải latency end-to-end CTMS**. HTTP status riêng cho các request Search không được in trong bằng chứng; không tự gán HTTP 200. Gemini model metadata từ dev: HTTP 200, model `gemini-3.5-flash-lite`, có `generateContent`, `countTokens`; không đồng nghĩa structured generation đã chạy hoặc có quota miễn phí.

### 2.1. Độ phù hợp địa lý

Replay offline tên xuất hiện nguyên cụm (chuẩn hóa dấu, dấu câu) trên 35 tiêu đề ban đầu, **không** sử dụng raw publisher content để huấn luyện, không gửi Gemini; đây là kiểm tra lexical metadata, không phải ground-truth precision/recall:

| Điểm đến | Tiêu đề chứa tên đích / 5 | Nhận định |
|---|---:|---|
| Bạch Mã | 5 | Có bài đúng tuyến đường lên đỉnh, gồm sự cố cũ và mới |
| Fansipan | 0 | Lào Cai/Sa Pa nói chung không chứng minh sự cố tại Fansipan |
| Pù Luông | 0 | Bản Đôn có thể liên quan, cần quan hệ địa lý xác minh; không tự gán alias |
| Tà Năng – Phan Dũng | 5 | Bài COVID cũ, wiki và mô tả tour không chứng minh hiện đang hạn chế |
| Núi Chúa | 0 | Lạng Sơn, Nghệ An và bài chung không đủ liên quan |
| Núi Bà Đen | 5 | Có hạn chế theo giờ/đợt thời tiết; không mặc định còn hiệu lực |
| Tà Cú | 0 | Lai Châu/Cát Tiên không phải bằng chứng tuyến được hỏi |
| **Tổng** | **15/35 (42,86%)** | Chỉ điểm đo tên trong tiêu đề; không phải tỷ lệ incident đúng |

Replay chọn lọc trích đoạn người vận hành cung cấp của truy vấn Bạch Mã gần đây (5 record; không lưu raw content):
- 2 `LOCATION_CANDIDATE_REVIEW` có tên, vùng hành chính, dấu hiệu sự cố trong cùng đoạn.
- 1 `ADMIN_CONTEXT_NOT_EVIDENCED`, 1 `AGGREGATE_OR_VIDEO` (trang tag tổng hợp), 1 `DESTINATION_NOT_EVIDENCED` (QL49).
- Bằng chứng tìm sự cố Km12 **PASS discovery**; bài [Thanh Niên 07/12/2026](https://thanhnien.vn/duong-len-dinh-bach-ma-sat-lo-gay-doi-du-khach-di-loi-nao-185261207182133361.htm) và trích đoạn khác mô tả đường chính còn gián đoạn tại thời điểm bài viết; có kế hoạch sửa chữa năm 2027, **chưa chứng minh đường đã mở lại**. Không xác nhận an toàn tuyến hiện hành, tọa độ Km12, đường tránh hoặc quyền khai thác.
- Có thể các bài nói cùng một sự cố cuối 2025, nhưng ngày xảy ra chính xác chưa có. Không gộp cưỡng ép thành một record, chỉ review liên kết, không chọn một bài làm bằng chứng độc lập nếu là tin đăng lại.

### 2.2. Ca bổ sung Thất Đại Cổ Thụ — Sơn Trà

Người vận hành cung cấp 3 truy vấn live: tên tuyến (5 record), tên tuyến + hạn chế (5), khu vực quản lý rừng + quy định tổ chức tour (5). Truy vấn đầu ưu thế quảng cáo/mô tả du lịch; truy vấn thứ hai lẫn nguồn ngoài khu vực, trong đó tin Núi Cấm ở An Giang không đúng địa bàn. Truy vấn theo khu vực phát hiện nguồn chính thức dù tên tuyến không xuất hiện trong thông báo.

- [Cổng thông tin Đà Nẵng](https://danang.gov.vn/web/dng/-/khuyen-cao-khong-tham-gia-tour-trekking-du-lich-sinh-thai-trai-phep-vao-rung-dac-dung-son-tra), score 0,61219376, là nguồn gov.vn cần ưu tiên review; trích đoạn do người vận hành cung cấp nêu hoạt động tự tổ chức trong rừng đặc dụng khi chưa được phép là không đúng quy định. Trang gốc không đọc được qua công cụ web trong lượt này; không tuyên bố đã xác minh văn bản gốc, hiệu lực hoặc phạm vi áp dụng chính xác.
- [Báo Văn Hóa về mở cửa đón khách](https://baovanhoa.vn/ban-dao-son-tra-don-khach-tro-lai-tu-ngay-1410-274397.html) đọc được độc lập trong lượt này, vẫn nêu yêu cầu quyền tổ chức tour trong rừng đặc dụng. Mở cửa phục vụ tham quan công cộng **không** cấp phép hoạt động kinh doanh tour.
- Replay offline 5 kết quả truy vấn khu vực bằng các đoạn cung cấp: **3 ứng viên hạn chế theo khu vực** (trong đó 1 gov.vn được xếp đầu, mặc dù nguồn báo chí khác có điểm 0,7668179); 1 thiếu chứng cứ hành chính cùng đoạn, 1 thiếu dấu hiệu hạn chế. Nếu kiểm tra theo tên tuyến thay vì tên khu vực, **0/5** có tên tuyến. Không dùng tên tuyến thiếu khớp làm lý do bỏ qua hạn chế cấp khu vực.
- Quyết định đối với chính tuyến Thất Đại Cổ Thụ hiện tại: **HOLD** do chưa xác minh phạm vi quản lý áp dụng cho toàn bộ geometry thực tế và phạm vi hoạt động thương mại. Nếu restriction được xác minh còn hiệu lực, áp dụng đúng phạm vi và thực sự ngăn tổ chức chuyến thương mại → **BLOCK khi tạo chuyến**. Nếu chưa rõ phạm vi/hiệu lực hoặc điều kiện áp dụng → HOLD khi tạo chuyến. Không suy luận Host thiếu giấy phép; không kiểm tra giấy phép.
- Không có tọa độ/biên vùng cấm được cấp quyền và xác minh. Không tạo polygon từ tên rừng, không suy luận đường mòn, không gán trạng thái BLOCK cho mọi tuyến khác trên bán đảo.

## 3. Incremental validation thực hiện (chỉ công cụ chẩn đoán)

File `scripts/probe-incident-search.py` (không thay đổi production):
1. Query plan nhận tên đích + địa bàn đã resolve từ đầu vào, không có danh mục tên địa điểm hardcode. Tách `INCIDENT_HISTORY` (không hạn chế thời gian) và `RECENT_ACCESS_STATUS` (month). Nếu đầu vào có parent area đã xác nhận, thêm `AREA_COMMERCIAL_RESTRICTION` không lọc thời gian để không bỏ quy định cũ còn hiệu lực. Không tự suy từ tên tuyến. Mặc định chỉ Tavily; không chạy thêm provider.
2. Lọc lexical tên + địa bàn + dấu hiệu trong cùng tiêu đề/đoạn, loại tag/video, phân loại thiếu chứng cứ, xếp gov.vn trước nguồn khác. Chỉ là ưu tiên review, không xác minh pháp lý bằng suffix domain hay search score. Chưa xử lý đủ alias, passage context và thay đổi địa giới; có false negatives. Parent area candidate không phải route intersection.
3. Gemini schema có riêng publication / event / effective start-end / observed date, reported access, status và commercial restriction/scope. Ngày ISO cần bằng chứng ngày đầy đủ; không lấy ngày xuất bản làm ngày xảy ra/nay vẫn tồn tại. Kiểm tra quote chính xác, bác bỏ tái mở chỉ là kế hoạch hoặc phủ định, không coi hết hạn hạn chế là mở lại. Mốc 30 ngày chỉ là ngưỡng review chẩn đoán, chưa phải policy production. Public access tách khỏi commercial restriction. Mọi route access từ extraction vẫn `UNVERIFIED`.
4. Hàm quyết định chẩn đoán có input xác minh độc lập; restriction có ý nghĩa + chưa xác minh thẩm quyền/phạm vi hoặc tác động ngăn tổ chức → HOLD; restriction được xác minh áp dụng và ngăn tổ chức → BLOCK khi tạo chuyến; không áp dụng hoặc không ngăn tổ chức chỉ là `NO_BLOCK_FROM_THIS_RESTRICTION`, không chứng minh an toàn. Không cắm vào production.
5. Dedupe URL bỏ tracking parameters nhưng giữ khác biệt ID query dưới dạng SHA256; possible incident group chỉ khi đủ incident type + tên đích + địa bàn + đoạn đường cụ thể + ngày sự kiện chính xác. Giữ URL riêng và báo conflict/status change; không merge, không xóa tin cũ hoặc dùng publisher count làm xác minh độc lập.
6. Không có trường coordinates/detour geometry, không suy từ tâm địa danh, không diễn giải kết quả rỗng là an toàn.

### Test evidence

```powershell
& .\.venv\Scripts\python.exe scripts/test_provider_verification.py
& .\.venv\Scripts\python.exe -m py_compile scripts/probe-incident-search.py scripts/test_provider_verification.py
```

- **33/33 PASS**, tăng 20 kiểm thử chẩn đoán/pilot từ 13 trước đó.
- Existing CTMS Gemini adapter chạy qua **MockTransport**: 2 request mô phỏng protocol thực (countTokens + chat/completions), response JSON fixture độc lập, validate schema/evidence, giữ publicationDate null khi không có. Không gọi Gemini thật, không thành giá trị LIVE_VERIFIED; không gửi nội dung nhà xuất bản.
- Kiểm tra source ranking, query parent area, HOLD/BLOCK conditional, public reopening ≠ permission, ngày giả, phủ định/kế hoạch reopening, hết hạn/thiếu ngày, URL duplicate/ID collision, conflict, kết quả rỗng, địa bàn/đích không đúng đều PASS offline.
- Test metadata/excerpt replay như mục 2 (tách khỏi fixture). Không lưu raw response/publisher text. Không có test precision sau khi gửi query mới lên Tavily.
- Không thay đổi 4 file Task 1. Không deploy.

## 4. Quyền sử dụng và pilot readiness

- [Tavily retention](https://help.tavily.com/articles/1612400809-storing-caching-retaining-output) cho phép lưu metadata và output theo điều khoản nhà cung cấp; cần liên hệ Tavily trước khi chia sẻ cached results giữa nhiều khách hàng. [Third-party rights](https://help.tavily.com/articles/4716869118-attribution-third-party-content-rights) không cấp quyền thay nhà xuất bản. CTMS chưa có xác nhận quyền từng nguồn để sao chép, lưu toàn văn, chuyển Gemini hoặc tái hiển thị cho Host/Camper. Pilot nội bộ chỉ giữ URL và kết quả tổng hợp được phép, không dùng raw content chưa cấp quyền.
- [Tavily credits](https://docs.tavily.com/documentation/api-credits): 1.000 credits/tháng miễn phí; basic search 1 credit, basic extract 5 URL thành công/credit. Kế hoạch chẩn đoán 2 query/địa danh, tối đa 3 nếu có parent area; không khẳng định tài khoản còn quota, không bật trả phí.
- [Gemini Additional Terms, Unpaid Services](https://aistudio.google.com/docs/terms#unpaid-services): nội dung đầu vào/đầu ra có thể được dùng cải thiện dịch vụ và có human review; không gửi dữ liệu cá nhân/bí mật/nhạy cảm hoặc text nhà xuất bản chưa được quyền cho quy trình này. Xác minh quota/model, điều khoản phù hợp trước live generation. Hiện authentication/model metadata PASS theo người vận hành, generation chỉ có mock test.
- **GO cho Tavily discovery pilot nội bộ có review** (tìm ứng viên và kiểm chứng quyền/phạm vi), **NO-GO cho tự động ra quyết định production**. Không xác nhận recall toàn quốc, độ chính xác của query mới, chất lượng extraction thực, cập nhật hiện thời hay quyền thương mại.

## 5. Remaining blockers và next implementation task

1. Task 1 DEPLOYMENT_REQUIRED; không runtime E2E trên deployment cũ. Chờ phiên bản candidate được triển khai trong một tác vụ được phê duyệt riêng.
2. Query plan mới chưa có live relevance benchmark. Cần bộ ground truth có đích/địa bàn/parent area, đối chứng tin ngoài địa bàn, tin cũ và bằng chứng mở lại. Hiện chỉ có replay và kết quả live truy vấn cũ.
3. Gemini live structured extraction chưa xác thực; cần free quota và fixture tự soạn hoặc nguồn được phép xử lý; không yêu cầu SSH/upload cho bước hiện tại.
4. Chưa có xác nhận phạm vi/hiệu lực hạn chế và dữ liệu không gian áp dụng cho Thất Đại Cổ Thụ; trạng thái HOLD chỉ là đề xuất kiểm soát, không thay đổi DB hay route hiện tại.
5. **Next implementation task:** tiếp tục lớp validation/pilot candidate, benchmark động theo tên và khu vực, xác minh quyền nguồn và sự phù hợp hạn chế ở phạm vi tuyến/hoạt động, chuẩn hóa bằng chứng có ngày và tác động đến việc tổ chức chuyến. Chỉ sau gate này xem xét tích hợp vào Route Safety hiện có; không bắt đầu RAG, monitoring hoặc rerouting.

## 6. Hai lệnh tự chứa để hoàn tất FINAL GATE trên dev server (không upload)

Chỉ chạy trên phiên dev đã mở, với key hiện có và quota miễn phí xác nhận. Không bật billing. Không gửi key vào output. Hai lệnh chỉ thực hiện benchmark/extraction, không deploy hoặc thay đổi DB.

### A. Tavily benchmark dynamic (17 basic requests tối đa, không retry)

Dùng 8 đích đã có trong bằng chứng (tên và địa bàn do người vận hành cung cấp; đích thiếu địa bàn giữ trạng thái thiếu context, không tự điền). Chạy 2 intent/đích và thêm 1 intent khu vực cho trường hợp Thất Đại Cổ Thụ. Không lưu title/snippet/raw text; output chỉ URL đã bỏ query, counts, HTTP và latency. `candidate` là ứng viên lexical, không là incident verified.

```bash
python3 - <<'PY'
import os,json,time,re,unicodedata,urllib.request,urllib.error
from urllib.parse import urlsplit,urlunsplit,parse_qsl,urlencode
from collections import Counter
key=os.getenv("TAVILY_API_KEY")
if not key: raise SystemExit("AUTH_REQUIRED: export existing free-tier TAVILY_API_KEY")
cases=[
 ("Bạch Mã","Huế",""),("Fansipan","Lào Cai",""),
 ("Pù Luông","Thanh Hóa",""),("Tà Năng Phan Dũng","",""),
 ("Núi Chúa","",""),("Núi Bà Đen","Tây Ninh",""),
 ("Tà Cú","",""),("Thất Đại Cổ Thụ","Đà Nẵng","Sơn Trà")]
terms=("sạt lở|lũ quét|hư hỏng|sập cầu|đứt đường|đóng đường|cấm đường|cấm vào rừng|tạm dừng|tạm ngưng|hạn chế|đóng cửa|mở lại|khắc phục|sửa chữa|chia cắt|đứt đoạn|sập đường|cấm leo núi|cấm trekking|mở cửa trở lại|trái phép|chưa được phép|chưa được cấp phép|chưa được cơ quan có thẩm quyền cho phép|tour tự phát|trekking tự phát|tự phát|không rõ tính pháp lý|không tự ý|cấp phép|ngừng đón khách|phong tỏa|thông tuyến|landslide|closure|reopening").split("|")
def fold(s):
 return " ".join(re.findall(r"[a-z0-9]+","".join(c for c in unicodedata.normalize("NFD",s.lower().replace("đ","d")) if not unicodedata.combining(c))))
def has(text,phrase): return bool(fold(phrase)) and " "+fold(phrase)+" " in " "+fold(text)+" "
def classify(r,place,admin):
 u=urlsplit(r["url"]); host=u.hostname or ""; path=u.path.lower()
 if host in ("youtube.com","www.youtube.com","youtu.be") or re.search(r"(?:^|/)(?:tag|topic)(?:[/\d-]|$)|-tag\d+",path): return "AGGREGATE_OR_VIDEO"
 passages=[r.get("title") or ""]+re.split(r"(?<=[.!?])\s+|\n+|\[\.\.\.\]",r.get("content") or "")
 named=[p for p in passages if has(p,place)]
 if not named: return "DESTINATION_NOT_EVIDENCED"
 if not admin: return "ADMIN_CONTEXT_REQUIRED"
 scoped=[p for p in named if has(p,admin)]
 if not scoped: return "ADMIN_CONTEXT_NOT_EVIDENCED"
 if not any(any(has(p,t) for t in terms) for p in scoped): return "INCIDENT_CONTEXT_NOT_EVIDENCED"
 return "LOCATION_CANDIDATE_REVIEW"
done=[]
for name,admin,area in cases:
 scope=lambda n: '"'+n+'"'+(' ("'+admin+'")' if admin else '')
 plans=[("INCIDENT_HISTORY",name,scope(name)+" sạt lở hư hỏng đường cầu đường mòn gián đoạn",None),
 ("RECENT_ACCESS_STATUS",name,scope(name)+" thông báo hạn chế cấm đi bộ đóng cửa mở lại khắc phục","month")]
 if area: plans.append(("AREA_COMMERCIAL_RESTRICTION",area,scope(area)+" rừng đặc dụng quy định cấp phép tổ chức tour trekking dịch vụ du lịch trái phép",None))
 for intent,place,query,period in plans:
  body={"query":query,"search_depth":"basic","max_results":10,"topic":"general","include_answer":False,"include_raw_content":False,"include_published_date":True,"auto_parameters":False,"include_usage":True}
  if period: body["time_range"]=period
  req=urllib.request.Request("https://api.tavily.com/search",data=json.dumps(body).encode(),headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"})
  start=time.monotonic()
  try:
   with urllib.request.urlopen(req,timeout=30) as res: http=res.status; d=json.load(res)
  except urllib.error.HTTPError as e:
   print(json.dumps({"intent":intent,"place":place,"http":e.code,"ms":round((time.monotonic()-start)*1000)}));raise SystemExit("STOP_HTTP_ERROR")
  except (OSError,ValueError) as e:
   print(json.dumps({"intent":intent,"place":place,"error":type(e).__name__}));raise SystemExit("STOP_REQUEST_ERROR")
  rows=d.get("results")
  if not isinstance(rows,list): raise SystemExit("INVALID_RESPONSE")
  counts=Counter(); hits=[]; seen=set()
  for r in rows:
   if not isinstance(r,dict) or not isinstance(r.get("url"),str) or not isinstance(r.get("title"),str): counts["INVALID_METADATA"]+=1;continue
   u=urlsplit(r["url"])
   if u.scheme not in ("http","https") or not u.hostname or u.username or u.password: counts["INVALID_METADATA"]+=1;continue
   identity=(u.hostname.lower(),u.path.rstrip("/"),tuple(sorted((k,v) for k,v in parse_qsl(u.query,keep_blank_values=True) if not k.lower().startswith("utm_") and k.lower() not in ("fbclid","gclid"))))
   if identity in seen: counts["DUPLICATE_SOURCE"]+=1;continue
   seen.add(identity); status=classify(r,place,admin);counts[status]+=1
   if status=="LOCATION_CANDIDATE_REVIEW": hits.append({"url":urlunsplit((u.scheme,u.netloc,u.path,"","")),"governmentDomain":u.hostname.lower().endswith(".gov.vn"),"publishedDate":r.get("published_date")})
  hits.sort(key=lambda h:not h["governmentDomain"])
  out={"intent":intent,"place":place,"admin":admin,"query":query,"http":http,"ms":round((time.monotonic()-start)*1000),"providerSeconds":d.get("response_time"),"returned":len(rows),"decisions":dict(counts),"candidates":hits,"routeSafety":"UNVERIFIED"}
  done.append(out); print(json.dumps(out,ensure_ascii=False),flush=True);time.sleep(2)
print(json.dumps({"requests":len(done),"http200":sum(x["http"]==200 for x in done),"nonempty":sum(x["returned"]>0 for x in done),"candidateQueries":sum(bool(x["candidates"]) for x in done),"meanMs":round(sum(x["ms"] for x in done)/len(done))},ensure_ascii=False))
PY
```

### B. Gemini generateContent trực tiếp (3 fixture độc lập, không dùng snippets Tavily)

Dùng model/key của AI container. Kiểm tra đủ trường, expected subset, exact source evidence, null, ngày có chứng cứ, không tọa độ và không suy Host permit. Mỗi HTTP error dừng lượt, không retry. Output chỉ schema/test/latency (fixture độc lập có thể xem trong chính lệnh).

```bash
sudo docker exec -i ditrek-dev-ai-1 python - <<'PY'
import os,json,time,urllib.request,urllib.error,datetime,re
key=os.getenv("GEMINI_API_KEY");model=os.getenv("AI_SURVIVAL_MODEL","gemini-3.5-flash-lite")
if not key: raise SystemExit("AUTH_REQUIRED")
if not model.startswith("gemini-"): raise SystemExit("CONFIGURATION_UNAVAILABLE")
fields="incidentType location administrativeArea affectedRoadOrTrail physicalCondition accessRestriction publicationDate eventDate effectiveDate effectiveUntil statusObservedDate currentStatus spatialPrecision commercialRestriction restrictionScope".split()
props={f:{"type":"STRING","nullable":True} for f in fields}
schema={"type":"OBJECT","properties":{**props,"sourceUrl":{"type":"STRING"},"supportingEvidence":{"type":"OBJECT","properties":props,"required":fields}},"required":fields+["sourceUrl","supportingEvidence"]}
fixtures=[
 ("A","Ngày 15/12/2026, đường mòn Đồi Mây Tím tại tỉnh Lam Vũ vẫn bị sạt lở. Sự cố xảy ra ngày 10/12/2026 ở đoạn Cầu Gỗ. Thông báo đóng đường từ ngày 15/12/2026 đến ngày 20/12/2026. Dự kiến mở lại ngày 21/12/2026.",{"eventDate":"2026-12-10","effectiveDate":"2026-12-15","effectiveUntil":"2026-12-20","accessRestriction":"CLOSED","currentStatus":"PERSISTING","commercialRestriction":None,"publicationDate":None}),
 ("B","Ngày 16/12/2026, khu tham quan Rừng Hạc Vàng ở tỉnh Lam Vũ đã mở lại cho khách. Cấm tổ chức tour thương mại trong Rừng Hạc Vàng từ ngày 16/12/2026 đến ngày 31/12/2026.",{"accessRestriction":"OPEN","commercialRestriction":"PROHIBITED","restrictionScope":"Rừng Hạc Vàng","effectiveDate":"2026-12-16","effectiveUntil":"2026-12-31","eventDate":None,"publicationDate":None}),
 ("C","Khu tham quan Rừng Hạc Vàng đã mở lại cho khách. Tour tổ chức trong Rừng Hạc Vàng khi chưa được cấp phép là trái phép. Chưa có ngày kết thúc hạn chế.",{"accessRestriction":"OPEN","commercialRestriction":"CONDITIONAL","restrictionScope":"Rừng Hạc Vàng","effectiveDate":None,"effectiveUntil":None,"eventDate":None,"publicationDate":None})]
prompt=("Extract only explicit facts from the fictional fixture. Return JSON matching schema, exact source quote per non-null field, null evidence for null. "
"Dates YYYY-MM-DD only if explicitly present. Separate publication, event, effective dates and observation. "
"accessRestriction CLOSED/RESTRICTED/OPEN/null; currentStatus PERSISTING/RESOLVED/PLANNED/null as reported, not prediction. "
"commercialRestriction CONDITIONAL/PROHIBITED/null separate from public access. Public reopening is not commercial permission. "
"spatialPrecision administrative_area/named_place/named_road_or_trail/null. Never infer Host authorization, coordinates or geometry.")
for name,text,expected in fixtures:
 url="https://example.com/fixture-"+name.lower()
 body={"contents":[{"role":"user","parts":[{"text":prompt+"\n"+json.dumps({"sourceUrl":url,"fixture":text},ensure_ascii=False)}]}],"generationConfig":{"temperature":0,"responseMimeType":"application/json","responseSchema":schema,"maxOutputTokens":2048}}
 req=urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent",data=json.dumps(body).encode(),headers={"x-goog-api-key":key,"Content-Type":"application/json"})
 start=time.monotonic()
 try:
  with urllib.request.urlopen(req,timeout=30) as res:
   http=res.status;d=json.load(res)
 except urllib.error.HTTPError as e:
  print(json.dumps({"fixture":name,"http":e.code,"ms":round((time.monotonic()-start)*1000)}));break
 except (OSError,ValueError) as e:
  print(json.dumps({"fixture":name,"error":type(e).__name__}));break
 try:
  r=json.loads("".join(p.get("text","") for p in d["candidates"][0]["content"]["parts"] if not p.get("thought")))
  schema_ok=set(r)==set(fields+["sourceUrl","supportingEvidence"]) and r["sourceUrl"]==url and isinstance(r["supportingEvidence"],dict) and set(r["supportingEvidence"])==set(fields)
  ground=schema_ok and all((r[f] is None and r["supportingEvidence"][f] is None) or (isinstance(r[f],str) and bool(r[f].strip()) and isinstance(r["supportingEvidence"][f],str) and len(r["supportingEvidence"][f].strip())>=3 and r["supportingEvidence"][f] in text) for f in fields)
  dates_ok=ground and all(r[f] is None or datetime.date.fromisoformat(r[f]).strftime("%d/%m/%Y") in r["supportingEvidence"][f] for f in ("publicationDate","eventDate","effectiveDate","effectiveUntil","statusObservedDate"))
  enums_ok=schema_ok and r["accessRestriction"] in (None,"CLOSED","RESTRICTED","OPEN") and r["currentStatus"] in (None,"PERSISTING","RESOLVED","PLANNED") and r["commercialRestriction"] in (None,"CONDITIONAL","PROHIBITED") and r["spatialPrecision"] in (None,"administrative_area","named_place","named_road_or_trail")
  checks={f:r.get(f)==v for f,v in expected.items()}
  print(json.dumps({"fixture":name,"http":http,"ms":round((time.monotonic()-start)*1000),"schema":schema_ok,"evidence":ground,"dates":dates_ok,"enums":enums_ok,"checks":checks,"pass":bool(schema_ok and ground and dates_ok and enums_ok and all(checks.values()))}),flush=True)
 except (ValueError,KeyError,TypeError,IndexError) as e:
  print(json.dumps({"fixture":name,"http":http,"status":"INVALID_EXTRACTION","error":type(e).__name__}))
PY
```

Để qua gate, cần output thực tế cả hai lệnh: Tavily trả response và ứng viên đúng bối cảnh (đặc biệt Bạch Mã và official Sơn Trà, không false-confirm các địa điểm mơ hồ); Gemini cả 3 fixture pass schema/evidence/expected, không trả trạng thái Host, không tọa độ, không đồng nhất public access với commercial restriction. Nếu thiếu dữ liệu, giữ UNVERIFIED/HOLD đúng nghiệp vụ, không coi no results là an toàn.
