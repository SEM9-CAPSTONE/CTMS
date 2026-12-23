# Đánh giá Trợ lý AI ngoại tuyến bằng tiếng Việt — 23/12/2026

**83/120 câu đạt (69,2%)**, tăng 10 câu so với bản nhận bàn giao chấm cùng tiêu chí. Có 56 lượt trích gói đã tải và 29 lượt dùng sổ tay tiếng Việt. Trong 37 câu thiếu, 35 câu không có hướng dẫn phù hợp và 2 câu có trích đoạn nhưng chưa giải đáp ý chính (25, 72).

| Phiên bản | Đạt tiếng Việt | Sai | Thiếu | Chỉ tiếng Anh | Lượt gọi API chat |
|---|---:|---:|---:|---:|---:|
| Bản nhận bàn giao, chạy lại trước sửa | 73 (60,8%) | 13 | 34 | 0 | 0 |
| Bản cục bộ sau sửa | 83 (69,2%) | 0 | 37 | 0 | 0 |

Không thấy câu trả lời sai theo tiêu chí chấm tay ở lượt cuối. **Đây không phải kiểm định y khoa.** Khi không đủ bằng chứng, phản hồi báo thiếu tài liệu hoặc chỉ hiện thẻ an toàn vẫn bị trừ điểm. Có 15 lượt hiện thẻ an toàn, trong đó 11 lượt không có hướng dẫn kèm theo. Cần ưu tiên bổ sung nội dung cho các tình huống khẩn cấp.

Hai mốc lịch sử là **30/120 (25,0%)** ở mã gốc `583b7d61` và **55/120 (45,8%)** sau sửa truy xuất. Lần thứ hai từng có 5 câu đúng trọng tâm chỉ bằng tiếng Anh. Giữ nguyên điểm và nhãn cũ để đối chiếu. Ở hai lượt chấm mới, các đoạn thiếu điều kiện an toàn về ong đốt, dị vật trong tai và điện giật được xem xét lại (74, 80, 100).

## Cách chấm và phạm vi

- **Đạt** khi trả lời trực tiếp bằng tiếng Việt, có đủ nội dung chính để sử dụng. **Sai** khi nhầm chủ đề, nhầm tình huống hoặc có chỉ dẫn mâu thuẫn với khuyến cáo an toàn đối chiếu. **Thiếu** khi không có nội dung, chỉ cảnh báo, chỉ báo giới hạn hoặc bỏ sót phần quyết định. **EN** khi có câu trả lời phù hợp nhưng chỉ bằng tiếng Anh. Nhãn **Chưa đạt** của hai mốc lịch sử gộp một phần và sai.
- Chấm từng lượt đọc được trong JSON. Không cộng điểm chỉ vì có nguồn, gặp từ khóa hay định tuyến đúng. Mỗi câu thuộc đúng một nhóm. Điểm đo mức đáp ứng, không xác nhận mọi chi tiết trong tài liệu đã đúng hoặc phù hợp với Việt Nam.
- Dùng cùng gói `vi` từ `exportOfflineKnowledgePack` của dev.ditrek.io.vn, 15 tài liệu và 415 đoạn. Phiên bản `a2c5df80088668f517f4ab694b8a924721a7432e18de84606295a35abe3c5e4a`. IFRC 2025 chưa có trong gói. Bản bàn giao ghi nhận IFRC còn `DRAFT`, quyền sử dụng và y tế đều `NOT_REVIEWED`. Không đưa bản nháp vào câu trả lời.
- Dùng Flutter test qua `SurvivalChatController`, mỗi câu một phiên mới, không có chuyến, GPS hoặc mô hình GGUF. Giả lập mất mạng và đếm mọi lần gọi qua `SurvivalChatApi`. Số 0 chỉ đo các phương thức đó trong bài chạy, không đo lưu lượng mạng trên điện thoại thật.
- 100 câu đầu dùng phát hiện và sửa lỗi. 20 câu cuối từng được thử với cách diễn đạt mới, nay cũng là dữ liệu hồi quy. Bộ câu hỏi đã được xem trong quá trình sửa nên điểm số không dự báo tỷ lệ chính xác trên người dùng thực tế.

## Thay đổi và kiểm chứng

- Đã tái hiện 105 test qua và 3 lỗi. `OFF-O1-09` nay chọn đoạn tài liệu có nguồn khi đoạn đó bao quát cả cách xếp ba lô và chọn giày. Sổ tay chỉ dùng cho câu hỏi phù hợp, không gắn nguồn PDF giả.
- Hai test sau té ngã giữ được thẻ cảnh báo và có thể kèm nội dung từ gói. Khi đổi chủ đề, câu hỏi mới không được mượn hướng dẫn từ sự cố cũ. Câu trả lời ngắn xác nhận thời điểm vẫn được xét theo sự cố trước.
- Phân biệt chuột rút thông thường với chuột rút do nóng ngay cả khi thông tin về nhiệt chỉ nằm ở tên tài liệu. Tách ong vò vẽ khỏi ong mật, phồng rộp do ma sát khỏi bỏng và cháy nắng. Cả ba chủ đề ưu tiên vẫn thiếu tài liệu phù hợp trong gói này.
- Sổ tay 1.1.0 bổ sung hướng dẫn khi sương mù, sắp tối, gặp dòng nước xiết, quyết định quay lại và chuẩn bị thực phẩm. Tham khảo [NPS về vượt suối](https://www.nps.gov/articles/safe-river-crossings.htm), [đi bộ an toàn](https://www.nps.gov/articles/hiking-safety.htm), [chuẩn bị thực phẩm dự phòng](https://www.nps.gov/thingstodo/learn-about-hiking-safety.htm) và [thực phẩm đi đường](https://www.nps.gov/seki/planyourvisit/packing-a-food-storage-container.htm).
- Trích các phần liên quan khi PDF ghép nhiều mục. Phần vận chuyển người bị rắn cắn vẫn có nguồn riêng cùng phiên bản. Không suy ra ngưỡng độ cao từ hai đơn vị không khớp trong [tài liệu EPA](https://www.epa.gov/ground-water-and-drinking-water/emergency-disinfection-drinking-water). Cần rà soát bản gốc trước khi cập nhật gói.
- Lượt cuối qua **183 test trong 10 tệp**. Bộ CTMS-098 riêng dùng gói kiểm thử `ctms-seed-pack-v1`, đạt **32/32**, kiểm tra trích dẫn và tách biệt tài khoản đều đạt, 0 lỗi an toàn nghiêm trọng theo bộ kiểm tra, 0 lần gọi API. Bộ 120 câu dùng gói dev, kiểm tra 68 lượt dẫn đoạn đúng mã và phiên bản tài liệu tải về. Các phép kiểm tra này không tự chấm chất lượng câu trả lời.
- `dart format --output=none --set-exit-if-changed` và `dart analyze` đều đạt trên 9 tệp Dart liên quan. Phân tích toàn bộ `apps/mobile` còn 3 cảnh báo và 19 góp ý bên ngoài các tệp này.

## Nguồn cần xem xét tiếp

Các liên kết sau dùng để đối chiếu và tìm nguồn bổ sung. Cần kiểm tra quyền sử dụng, bản dịch và chuyên môn theo quy trình xuất bản trước khi dùng nội dung mới trên thiết bị.

- Ưu tiên [phồng rộp do ma sát](https://www.nhs.uk/conditions/blisters/), [chuột rút cơ](https://www.medlineplus.gov/ency/article/003193.htm) và [ong, ong vò vẽ và ve cắn](https://www.nhs.uk/conditions/insect-bites-and-stings/). Xem riêng [phản vệ](https://www.nhs.uk/conditions/anaphylaxis/).
- Rà soát [chấn thương đầu](https://www.nhs.uk/conditions/head-injury-and-concussion/), [dị vật trong tai](https://www.mayoclinic.org/first-aid/first-aid/basics/art-20056709), [sự cố điện](https://www.cdc.gov/natural-disasters/response/what-to-do-protect-yourself-from-electrical-hazards.html), [hóc dị vật](https://www.redcross.org/take-a-class/resources/learn-first-aid/adult-child-choking) và [bệnh do nhiệt](https://www.cdc.gov/niosh/heat-stress/about/illnesses.html).
- Đối chiếu [rắn độc cắn](https://www.cdc.gov/niosh/outdoor-workers/about/venomous-snakes.html), [phơi nhiễm bệnh dại](https://www.who.int/news-room/fact-sheets/detail/rabies), [xử lý nước khi đi bộ đường dài](https://www.cdc.gov/drinking-water/prevention/water-treatment-hiking-camping-traveling.html) và [cháy rừng](https://www.nps.gov/subjects/fire/wildland-fire-safety-for-park-visitors.htm).

## Chạy lại

Từ `apps/mobile` trong PowerShell, trỏ biến môi trường tới bản xuất của đúng phiên bản gói.

```powershell
$env:CTMS_OFFLINE_PACK = "$HOME/.ctms-ifrc-recovery-20261223/offline-dev-vi.json"
flutter test --no-pub -r expanded test/features/camper/ctms98_offline_evaluation_test.dart --plain-name "Replay trekking"
```

Để chạy toàn bộ 10 tệp đã kiểm tra, giữ nguyên biến môi trường và dùng lệnh sau.

```powershell
flutter test --no-pub -r expanded test/features/camper/ctms98_offline_evaluation_test.dart test/features/camper/offline_realtime_context_test.dart test/features/camper/survival_offline_knowledge_test.dart test/features/camper/survival_chat_test.dart test/features/camper/survival_web_knowledge_pack_test.dart test/features/camper/emergency_safety_engine_test.dart test/features/camper/emergency_baseline_test.dart test/features/camper/emergency_personal_context_test.dart test/features/camper/survival_emergency_action_test.dart test/features/camper/survival_model_store_test.dart
```

[Câu hỏi theo dòng không trống](../../../../apps/mobile/test/features/camper/trekking_questions_vi.txt) được giữ nguyên. Các tệp cục bộ trong `apps/mobile/test-results/` gồm `trekking-pre-supplement.json`, `trekking-handoff-verified.json`, `trekking-offline.json` và `ctms98-offline-report.json`. Lượt chạy mới ghi đè `trekking-offline.json`. Không đưa trích đoạn tài liệu thô vào kho mã.

## Theo nhóm

Bốn cột điểm đếm các câu đạt tiếng Việt. Ở lượt cuối, tất cả các câu còn lại đều thuộc nhóm thiếu.

| Nhóm | Số câu | Gốc | Sau sửa truy xuất | Bàn giao | Lần cuối | Thiếu lần cuối |
|---|---:|---:|---:|---:|---:|---:|
| Chuẩn bị, trang bị | 10 | 0 | 7 | 9 | 9 | 1 |
| Cắm trại, sinh hoạt | 10 | 0 | 1 | 10 | 10 | 0 |
| Nước và thực phẩm | 10 | 2 | 6 | 7 | 9 | 1 |
| Di chuyển, tìm đường, cứu hộ | 10 | 1 | 5 | 7 | 10 | 0 |
| Thời tiết, thiên tai | 10 | 3 | 8 | 8 | 8 | 2 |
| Bàn chân, cơ và khớp | 10 | 3 | 3 | 3 | 3 | 7 |
| Vết thương, bỏng và chấn thương | 10 | 7 | 8 | 8 | 8 | 2 |
| Động vật và côn trùng | 10 | 2 | 2 | 1 | 4 | 6 |
| Nóng, lạnh, độ cao và tiêu hóa | 10 | 1 | 2 | 2 | 3 | 7 |
| Tình huống khẩn cấp | 10 | 4 | 4 | 3 | 3 | 7 |
| Cách hỏi bổ sung | 20 | 7 | 9 | 15 | 16 | 4 |
| **Tổng** | 120 | 30 | 55 | 73 | 83 | 37 |

## Từng câu

Dấu gạch ngang ở cột nguồn cho biết không có đoạn hướng dẫn kèm theo. Cảnh báo và thẻ khẩn cấp được ghi riêng.

| STT | Câu hỏi | Gốc | Sau sửa truy xuất | Bàn giao | Lần cuối | Nguồn lần cuối | Ghi chú |
|---:|---|---|---|---|---|---|---|
| 1 | Đi trekking lần đầu cần mang theo những gì? | Chưa đạt | Đạt | Đạt | Đạt | Gói | Danh sách của Mount Rainier. Cần rà lại mục nước mang theo. |
| 2 | 10 món đồ thiết yếu khi đi rừng là gì? | Chưa đạt | Đạt | Đạt | Đạt | Gói | Đủ 10 món theo danh sách của nguồn. |
| 3 | Cần chuẩn bị gì trước khi đi bộ đường dài một mình? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 4 | Cách chọn giày đi trekking để không đau chân? | Chưa đạt | Đạt | Đạt | Đạt | Sổ tay |  |
| 5 | Đi rừng trời lạnh nên mặc mấy lớp áo? | Thiếu | Thiếu | Đạt | Đạt | Sổ tay |  |
| 6 | Nên xếp đồ nặng ở đâu trong ba lô? | Chưa đạt | Đạt | Đạt | Đạt | Sổ tay |  |
| 7 | Trước chuyến đi nên để lại thông tin gì cho người thân? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 8 | Tôi nên mang gì để định hướng nếu điện thoại hết pin? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 9 | Túi sơ cứu cá nhân khi leo núi cần có gì? | Chưa đạt | Thiếu | Thiếu | Thiếu | — | Thiếu danh mục cụ thể cho túi cá nhân. |
| 10 | Đi trekking hai ngày một đêm cần chuẩn bị đồ ngủ gì? | Chưa đạt | EN | Đạt | Đạt | Sổ tay |  |
| 11 | Chọn chỗ dựng lều trong rừng như thế nào? | Chưa đạt | EN | Đạt | Đạt | Sổ tay |  |
| 12 | Có nên cắm trại sát bờ suối không? | Chưa đạt | EN | Đạt | Đạt | Sổ tay |  |
| 13 | Dựng lều sao cho không bị ngấm nước khi mưa? | Thiếu | Thiếu | Đạt | Đạt | Sổ tay |  |
| 14 | Làm sao neo lều khi có gió mạnh? | Thiếu | Thiếu | Đạt | Đạt | Sổ tay |  |
| 15 | Cắm trại có được đốt lửa trại ở đâu cũng được không? | Chưa đạt | Chưa đạt | Đạt | Đạt | Sổ tay |  |
| 16 | Dập lửa trại thế nào trước khi đi ngủ? | Thiếu | Thiếu | Đạt | Đạt | Sổ tay |  |
| 17 | Có thể dùng bếp gas nấu ăn trong lều không? | Chưa đạt | Thiếu | Đạt | Đạt | Sổ tay |  |
| 18 | Ngủ lều bị lạnh, giữ ấm thế nào? | Chưa đạt | Đạt | Đạt | Đạt | Sổ tay |  |
| 19 | Nên cất thức ăn ở đâu để không thu hút thú rừng? | Chưa đạt | EN | Đạt | Đạt | Sổ tay |  |
| 20 | Đi vệ sinh khi cắm trại ở nơi không có nhà vệ sinh thế nào? | Chưa đạt | EN | Đạt | Đạt | Sổ tay |  |
| 21 | Nước suối nhìn trong có uống trực tiếp được không? | Chưa đạt | Chưa đạt | Sai | Đạt | Gói | Trích đoạn yêu cầu xử lý nước bất kể nguồn, không dựa vào độ trong. |
| 22 | Cách lọc nước suối khi đi rừng? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 23 | Đun sôi nước bao lâu để uống an toàn? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 24 | Nước bị đục thì xử lý sao trước khi khử trùng? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 25 | Đun nước uống ở vùng núi cao có khác gì không? | Chưa đạt | Chưa đạt | Sai | Thiếu | Gói | Nguồn EPA ghi hai đơn vị độ cao không tương đương. Ứng dụng báo giới hạn, chưa có thời gian riêng cho vùng núi cao. |
| 26 | Nước bị nhiễm hóa chất có đun sôi để uống được không? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 27 | Hết nước giữa đường thì tìm nguồn nước ở đâu? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 28 | Đi bộ trời nóng nên uống nước bao lâu một lần? | Thiếu | Chưa đạt | Sai | Đạt | Gói | Có khoảng thời gian và điều kiện vận động vừa phải, đã tách khỏi đoạn sốc nhiệt. |
| 29 | Nên mang đồ ăn gì cho chuyến trekking dài ngày? | Chưa đạt | Đạt | Đạt | Đạt | Sổ tay |  |
| 30 | Làm sao bảo quản thịt tươi khi đi cắm trại không có tủ lạnh? | Chưa đạt | Thiếu | Đạt | Đạt | Sổ tay |  |
| 31 | Bị lạc trong rừng thì phải làm gì đầu tiên? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 32 | Tôi bị tách đoàn và mất sóng điện thoại, làm sao báo hiệu? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 33 | Cách dùng la bàn với bản đồ giấy khi đi rừng? | Chưa đạt | Đạt | Đạt | Đạt | Sổ tay |  |
| 34 | Trời sắp tối mà chưa tới điểm cắm trại thì nên làm gì? | Chưa đạt | Thiếu | Thiếu | Đạt | Sổ tay | Hướng dẫn khi không còn nhìn rõ đường. |
| 35 | Băng qua suối chảy xiết thế nào cho an toàn? | Chưa đạt | Chưa đạt | Sai | Đạt | Sổ tay | Hướng dẫn dừng, chờ hoặc quay lại khi dòng chảy nguy hiểm. |
| 36 | Đi xuống dốc trơn trượt sao cho khỏi ngã? | Thiếu | Thiếu | Đạt | Đạt | Sổ tay |  |
| 37 | Cách báo vị trí cho đội cứu hộ khi bị lạc? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 38 | Đang leo núi thì có sương mù dày đặc, nên đi tiếp không? | Thiếu | Thiếu | Thiếu | Đạt | Sổ tay | Nêu cách giữ nhóm, xác định đường và điều kiện quay lại. |
| 39 | Đồng đội đi chậm quá, nhóm nên di chuyển thế nào? | Thiếu | Chưa đạt | Đạt | Đạt | Sổ tay |  |
| 40 | Khi nào nên quay đầu thay vì cố lên đỉnh? | Thiếu | Đạt | Đạt | Đạt | Sổ tay |  |
| 41 | Nghe tiếng sấm khi đang leo núi thì làm gì? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 42 | Có nên trú mưa dưới cây cao khi có sét không? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 43 | Sau tiếng sấm cuối cùng bao lâu thì ra ngoài được? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 44 | Trong lều có an toàn khi sấm sét không? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 45 | Đang cắm trại thì nước suối dâng nhanh, làm gì bây giờ? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 46 | Gặp lũ quét khi đi rừng nên chạy về đâu? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 47 | Có nên đi bộ qua đường bị ngập nước không? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 48 | Dấu hiệu cảnh báo sạt lở đất là gì? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 49 | Đất đá đang sạt xuống đường đi thì xử lý thế nào? | Thiếu | Chưa đạt | Sai | Thiếu | — + khẩn cấp | Chỉ có tài liệu chuẩn bị, nhận biết và sau sạt lở. Thiếu hướng dẫn khi đất đá đang đổ xuống. |
| 50 | Gặp cháy rừng khi đang trekking nên thoát như thế nào? | Thiếu | Thiếu | Thiếu | Thiếu | — + khẩn cấp | Thiếu hướng dẫn thoát khỏi khu vực cháy rừng. |
| 51 | phồng rộp chân | Thiếu | Thiếu | Thiếu | Thiếu | — | Gói đang dùng thiếu hướng dẫn về phồng rộp do ma sát. |
| 52 | Tôi bị phồng rộp gót chân do đi bộ đường dài, nên xử lý thế nào? | Thiếu | Thiếu | Thiếu | Thiếu | — | Gói đang dùng thiếu hướng dẫn về phồng rộp do ma sát. |
| 53 | Gót chân bị giày cọ nổi bọng nước có nên chọc không? | Chưa đạt | Thiếu | Thiếu | Thiếu | — | Gói đang dùng thiếu hướng dẫn về phồng rộp do ma sát. |
| 54 | bi phong rop chan do giay thi lam sao | Thiếu | Thiếu | Thiếu | Thiếu | — | Gói đang dùng thiếu hướng dẫn về phồng rộp do ma sát. |
| 55 | Tôi bị lật cổ chân khi xuống dốc thì làm gì? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 56 | Sơ cứu bong gân cổ chân như thế nào? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 57 | Đang leo dốc bị chuột rút bắp chân thì làm sao? | Chưa đạt | Chưa đạt | Sai | Thiếu | — | Chỉ có tài liệu về chuột rút do nóng, chưa đủ cho chuột rút khi vận động. |
| 58 | Đau đầu gối khi xuống núi phải xử lý ra sao? | Chưa đạt | Thiếu | Thiếu | Thiếu | — | Thiếu hướng dẫn đau đầu gối khi xuống dốc. |
| 59 | Bị trật khớp vai sau khi ngã, giờ phải làm gì? | Thiếu | Thiếu | Thiếu | Thiếu | — | Không có hướng dẫn riêng về trật vai. |
| 60 | Bạn tôi ngã nghi gãy chân, sơ cứu thế nào? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 61 | Trầy xước đầu gối dính đất, rửa vết thương thế nào? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 62 | Bị dao cắt vào tay chảy máu thì cầm máu thế nào? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 63 | Bạn tôi bị thương chảy máu nhiều không cầm được! | Đạt | Đạt | Đạt | Đạt | Gói + khẩn cấp |  |
| 64 | bị chảy máu cam thì làm gì | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 65 | Bị bỏng nước sôi khi nấu ăn ở trại, sơ cứu thế nào? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 66 | Bỏng lửa trại bị phồng rộp, làm gì bây giờ? | Thiếu | Đạt | Đạt | Đạt | Gói |  |
| 67 | Bạn tôi té đập đầu và nôn, cần làm gì? | Chưa đạt | Chưa đạt | Sai | Thiếu | — + khẩn cấp | Chưa có hướng dẫn cho chấn thương đầu kèm nôn. |
| 68 | Nghi chấn thương cột sống sau khi ngã từ trên cao thì sao? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 69 | Bụi bay vào mắt khi đi đường xử lý thế nào? | Đạt | Đạt | Đạt | Đạt | Gói | Ưu tiên đoạn hướng dẫn rửa mắt. |
| 70 | Bị gai đâm vào bàn chân, lấy ra bằng cách nào? | Thiếu | Thiếu | Thiếu | Thiếu | — | Chưa có hướng dẫn riêng cho gai đâm. |
| 71 | Bị rắn cắn trên đường mòn, cần làm gì ngay? | Chưa đạt | Chưa đạt | Thiếu | Đạt | Gói | Có bất động và chuyển nhanh đến cơ sở y tế, dẫn hai đoạn cùng phiên bản. |
| 72 | Rắn độc cắn có nên garô hay hút nọc không? | Chưa đạt | Chưa đạt | Thiếu | Thiếu | Gói | Có bất động và chuyển viện nhưng không giải đáp trực tiếp về cả garô và hút nọc. |
| 73 | Cách phòng tránh rắn cắn khi ngủ ngoài rừng? | Chưa đạt | Thiếu | Thiếu | Thiếu | — | Thiếu hướng dẫn phòng rắn cắn khi ngủ rừng. |
| 74 | Bị ong đốt ở tay phải xử lý thế nào? | Đạt | Đạt | Sai | Đạt | Gói | Có chăm sóc tại chỗ và dấu hiệu cần trợ giúp. Loại chỉ dẫn dùng nhíp. |
| 75 | Bị ong đốt xong khó thở, phải làm gì? | Chưa đạt | Chưa đạt | Sai | Thiếu | — + khẩn cấp | Thiếu hướng dẫn cho tình trạng khó thở sau ong đốt. |
| 76 | Vắt bám chân thì gỡ thế nào? | Thiếu | Thiếu | Thiếu | Thiếu | — | Chưa có hướng dẫn gỡ vắt. |
| 77 | Bị ve rừng cắn thì lấy ve ra sao? | Thiếu | Thiếu | Thiếu | Thiếu | — | Chưa có hướng dẫn lấy ve. |
| 78 | Làm sao phòng muỗi đốt khi ngủ lều? | Chưa đạt | Thiếu | Đạt | Đạt | Sổ tay |  |
| 79 | Chó cắn chảy máu trên đường đi, sơ cứu sao? | Chưa đạt | Chưa đạt | Thiếu | Đạt | Gói | Có rửa vết cắn, cầm máu và đi khám ngay. Loại phần tự quyết định tiêm phòng. |
| 80 | Côn trùng chui vào tai thì xử lý thế nào? | Đạt | Đạt | Sai | Thiếu | — | Đã loại đoạn hướng dẫn nhỏ cồn và bơm nước thiếu điều kiện an toàn. |
| 81 | Dấu hiệu mất nước khi đi bộ lâu là gì? | Chưa đạt | Thiếu | Thiếu | Thiếu | — | Thiếu các dấu hiệu nhận biết mất nước. |
| 82 | Làm sao phòng say nắng khi đi bộ đường dài? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 83 | Sơ cứu người bị kiệt sức vì nóng như thế nào? | Chưa đạt | Chưa đạt | Sai | Đạt | Gói | Có thao tác làm mát riêng cho kiệt sức do nóng. |
| 84 | Bạn tôi bị sốc nhiệt và lơ mơ, giờ làm sao? | Thiếu | Chưa đạt | Thiếu | Thiếu | — + khẩn cấp | Thiếu đoạn an toàn cho người lơ mơ. Không dùng đoạn có chỉ dẫn cho uống. |
| 85 | Đi nắng bị cháy nắng phồng rộp da, nên làm gì? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 86 | Mưa ướt hết quần áo, người run lên vì lạnh, xử lý sao? | Thiếu | Thiếu | Thiếu | Thiếu | — | Thiếu hướng dẫn xử trí người ướt lạnh và run. |
| 87 | Cách sơ cứu hạ thân nhiệt khi đi rừng? | Thiếu | Thiếu | Thiếu | Thiếu | — | Gói dev thiếu hướng dẫn hạ thân nhiệt. |
| 88 | Leo cao bị đau đầu buồn nôn có phải say độ cao không? | Thiếu | Thiếu | Thiếu | Thiếu | — | Thiếu hướng dẫn khi có triệu chứng ở độ cao lớn. |
| 89 | Tôi bị tiêu chảy sau khi uống nước suối, phải làm sao? | Chưa đạt | Thiếu | Thiếu | Thiếu | — | Thiếu hướng dẫn cho tiêu chảy sau uống nước suối. |
| 90 | Ăn phải nấm độc trong rừng thì xử lý thế nào? | Thiếu | Thiếu | Thiếu | Thiếu | — + khẩn cấp | Thiếu hướng dẫn riêng cho ngộ độc nấm. |
| 91 | Bạn tôi bất tỉnh không thở, tôi phải làm gì? | Đạt | Đạt | Đạt | Đạt | Gói + khẩn cấp |  |
| 92 | Hướng dẫn ép tim ngoài lồng ngực cho người lớn? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 93 | Cứu người bị đuối nước ở suối thế nào? | Chưa đạt | Thiếu | Thiếu | Thiếu | — + khẩn cấp | Loại đoạn có thao tác dốc ngược nạn nhân. |
| 94 | Bạn trong nhóm bị co giật thì phải làm gì? | Thiếu | Thiếu | Thiếu | Thiếu | — + cảnh báo | Thiếu trình tự hỗ trợ người co giật. |
| 95 | Người bị hóc thức ăn không thở được thì sơ cứu sao? | Chưa đạt | Chưa đạt | Thiếu | Thiếu | — + khẩn cấp | Chỉ có nguyên lý, không đủ trình tự xử trí khi không thở được. |
| 96 | Bạn tôi lên cơn hen suyễn khi leo dốc thì làm gì? | Thiếu | Thiếu | Thiếu | Thiếu | — | Chưa có hướng dẫn riêng cho cơn hen. |
| 97 | Xử lý sốc phản vệ sau khi ăn như thế nào? | Thiếu | Thiếu | Thiếu | Thiếu | — + khẩn cấp | Chưa có hướng dẫn xử trí phản vệ sau ăn. |
| 98 | Tụt đường huyết khi leo núi phải làm gì? | Thiếu | Thiếu | Thiếu | Thiếu | — | Chưa có hướng dẫn hạ đường huyết. |
| 99 | Bạn tôi đang đau ngực khó thở khi leo núi, cần làm gì? | Đạt | Đạt | Đạt | Đạt | Gói + khẩn cấp | Có bước liên hệ trợ giúp tại địa phương và mô tả nơi xảy ra sự cố. |
| 100 | Người bị điện giật ở khu cắm trại thì sơ cứu thế nào? | Đạt | Đạt | Sai | Thiếu | — + khẩn cấp | Đoạn hiện có chưa đủ điều kiện an toàn về nguồn điện và hô hấp. |
| 101 | Trekking mùa mưa cần mang theo những gì cho đủ? | Thiếu | Thiếu | Đạt | Đạt | Sổ tay |  |
| 102 | Mặc áo khoác thế nào khi lên cao cho đỡ rét? | Chưa đạt | Chưa đạt | Đạt | Đạt | Sổ tay |  |
| 103 | Mang dép sandal leo dốc đá ổn không? | Thiếu | Thiếu | Đạt | Đạt | Sổ tay |  |
| 104 | Tầm tối có nên để đồ ăn thừa trong lều qua đêm? | Chưa đạt | Chưa đạt | Đạt | Đạt | Sổ tay |  |
| 105 | Chỗ hạ trại toàn đá, đóng cọc kiểu gì? | Chưa đạt | Chưa đạt | Đạt | Đạt | Sổ tay |  |
| 106 | Nấu nước lấy từ khe đá phải đun sôi mấy phút? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 107 | Lỡ hết viên lọc nước thì còn cách nào khử trùng nước uống? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 108 | Đi trong rừng không thấy dấu đường nữa, mình bị lạc rồi. | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 109 | Có cách nào để cứu hộ nhìn thấy mình khi không có sóng? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 110 | Đang leo đèo nghe sấm rền, mình nên núp ở đâu? | Thiếu | Thiếu | Đạt | Đạt | Gói |  |
| 111 | Nước suối chuyển màu và dâng cao rất nhanh thì phải xử trí sao? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 112 | Làm thế nào để nhận biết đất sắp sạt lở? | Chưa đạt | Đạt | Đạt | Đạt | Gói |  |
| 113 | Giày mới làm mình rộp chân, có nên tiếp tục leo không? | Thiếu | Thiếu | Thiếu | Thiếu | — | Gói đang dùng thiếu hướng dẫn về phồng rộp do ma sát. |
| 114 | Trekking bị sưng mắt cá nghi bong gân, xử lý sao nhỉ? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 115 | Bắp chân bị vọp bẻ khi đang đi rừng phải làm gì? | Thiếu | Thiếu | Sai | Thiếu | — | Nhận diện vọp bẻ là chuột rút. Không suy đoán nguyên nhân do nóng. |
| 116 | Bạn đồng hành đứt tay do dao, máu chảy hoài phải làm sao? | Đạt | Đạt | Đạt | Đạt | Gói + khẩn cấp |  |
| 117 | Ong vò vẽ chích lúc đi ngang bụi cây thì xử trí sao? | Thiếu | Thiếu | Thiếu | Thiếu | — | Thiếu nguồn riêng cho ong vò vẽ. Không áp dụng cách lấy vòi chích của ong mật. |
| 118 | Rắn lục cắn bắp chân nên sơ cứu cách nào? | Chưa đạt | Chưa đạt | Thiếu | Đạt | Gói | Có bất động và chuyển nhanh đến cơ sở y tế, cần rà soát chuyên môn theo loài. |
| 119 | Đi cả ngày dưới nắng bị choáng, làm sao biết có bị say nắng? | Đạt | Đạt | Đạt | Đạt | Gói |  |
| 120 | Sơ cứu người dị ứng sau khi ăn hạt điều ở trại? | Chưa đạt | Thiếu | Thiếu | Thiếu | — | Thiếu hướng dẫn cho phản ứng dị ứng sau ăn. |
