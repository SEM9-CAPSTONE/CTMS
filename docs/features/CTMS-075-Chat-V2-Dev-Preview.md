# CTMS-075 và CTMS-069 · Kiểm tra an toàn trên DEV

## Cấu hình

`NODE_ENV` điều khiển chế độ chạy NestJS. Compose giữ `NODE_ENV=production` trên DEV và production. Cổng CTMS-075 đọc hai biến riêng và đánh giá lại thời hạn phê duyệt khi xử lý yêu cầu.

| Biến | Mặc định | Tác dụng |
| --- | --- | --- |
| `CTMS_DEPLOYMENT_ENV` | Chưa cấu hình khi chạy API trực tiếp | Chấp nhận đúng `development`, `test` hoặc `production`. Compose DEV cố định `development`, Compose production cố định `production`. |
| `AI_EMERGENCY_SAFETY_PREVIEW_ENABLED` | `false` | DEV hoặc môi trường kiểm thử được cô lập có thể thử phát hiện, đánh giá và làm rõ. Compose production luôn chuyển `false`. |
| `AI_CHAT_V2_ENABLED` | `true` trên API để tương thích với các bản đã dùng tuyến này | `false` tắt thao tác hỏi Chat V2. Flutter release dùng cờ dựng riêng, mặc định tắt. |
| `AI_CHAT_CONTEXT_ENABLED` | `false` | Bật tiếp nối hội thoại thông thường qua cơ chế lưu hội thoại có sẵn. Ngữ cảnh an toàn được xác thực riêng. |
| `AI_CHAT_GENERAL_ENABLED` | `false` | Bật General Chat trên API và Python AI. |
| `CTMS_DEV_PREVIEW_ALLOWED_CIDRS` | `127.0.0.1/32 ::1/128` | Caddy chỉ cho các IP nguồn trong danh sách vào toàn bộ DEV khi bật preview. Dùng địa chỉ thoát của VPN hoặc mạng kiểm thử được phê duyệt. |

| Triển khai | Preview | Chính sách CTMS-075 | Đánh giá đầy đủ |
| --- | --- | --- | --- |
| Local khai báo `development` | Tắt | Đáp ứng đầy đủ điều kiện phê duyệt | Có |
| DEV chạy bản tối ưu cho production | Tắt | Còn chờ duyệt | Tắt, giữ bảo vệ nền |
| DEV được cô lập hoặc kiểm thử | Bật | Cấu trúc hợp lệ, còn chờ duyệt | Có thể đánh giá và làm rõ. Nội dung quy trình vẫn qua cổng phê duyệt riêng. |
| DEV hoặc kiểm thử | Bật | Tệp thiếu hoặc sai cấu trúc | Tắt, giữ bảo vệ nền |
| Production | Tắt hoặc vô tình bật | Còn chờ, hết hạn hoặc không hợp lệ | Tắt, giữ bảo vệ nền |
| Production | Tắt hoặc vô tình bật | Đáp ứng đầy đủ điều kiện phê duyệt | Có, theo phê duyệt |
| Thiếu hoặc sai giá trị môi trường | Bất kỳ | Bất kỳ | Tắt, giữ bảo vệ nền |
| Môi trường hợp lệ, giá trị cờ khác `true` hoặc `false` | Sai | Bất kỳ | Tắt, giữ bảo vệ nền |

## Triển khai DEV khi được phép

1. Trên môi trường DEV riêng, dùng tài khoản kiểm thử đã có và dữ liệu giả lập không chứa thông tin sức khỏe thật. Xác định mạng VPN hoặc địa chỉ thoát của người kiểm thử. Caddy kiểm tra địa chỉ kết nối trực tiếp, vì vậy mạng trung gian phải được cấu hình để địa chỉ Caddy nhìn thấy là địa chỉ đã được phép. Không dùng CIDR công cộng `/0`.
2. Trong `~/ctms-dev/.env.dev` của tài khoản triển khai, giữ nguyên bí mật và cấu hình PostgreSQL, Redis, kho tài liệu, E5 và Gemini hiện có. Thêm các giá trị bên dưới và thay CIDR tài liệu bằng địa chỉ được phép thực tế. Các địa chỉ ví dụ không định tuyến trên Internet.

   ```dotenv
   CTMS_DEPLOYMENT_ENV=development
   AI_EMERGENCY_SAFETY_PREVIEW_ENABLED=true
   CTMS_DEV_PREVIEW_ALLOWED_CIDRS=192.0.2.34/32 2001:db8:1::/48
   AI_CHAT_V2_ENABLED=true
   AI_CHAT_CONTEXT_ENABLED=true
   AI_CHAT_GENERAL_ENABLED=true
   ```

3. Khi bản thay đổi đã được phê duyệt và có mặt trên `develop`, chạy **Deploy Dev** trên GitHub Actions với `ENABLE_DEPLOY_DEV=true`. Luồng hiện có sử dụng ảnh `dev-<SHA>` và gói Flutter PWA cùng SHA. Trình triển khai áp dụng lần lượt `docker-compose.yml`, `docker-compose.prod.yml`, `docker-compose.dev.yml` và `docker-compose.registry.yml`. Giữ thứ tự này. Trình triển khai đóng Caddy trong lúc chuyển trạng thái preview để tránh mở API preview qua cấu hình công khai cũ.
4. Từ ngoài mạng được phép, xác nhận `/api/health` trả HTTP 403 với `X-CTMS-Dev-Access: restricted`. Từ mạng được phép, xác nhận `/api/health` trả 200 và `/mobile/` tải được. Thử đăng nhập bằng Camper và chạy các lượt hỏi ở bảng kiểm chứng. Kiểm tra nhật ký API có `deploymentEnvironment=development`, `safetyPreviewEligible=true`, `fullSafetyReleaseReady=false` và `safetyEnabled=true`. Nhật ký định tuyến không chứa câu hỏi hay nội dung tài liệu.
5. Khi kết thúc kiểm tra, đặt `AI_EMERGENCY_SAFETY_PREVIEW_ENABLED=false` trong tệp môi trường DEV và chạy lại **Deploy Dev**. Xác nhận API báo preview tắt và Caddy trở lại chế độ truy cập DEV thông thường.

Flutter PWA được dựng lại trong **Deploy Dev**. Bản Android hoặc iOS đang cài cần dựng lại từ cùng phiên bản để chuyển ngữ cảnh an toàn qua Chat V2.

```sh
cd apps/mobile
flutter build apk --release --dart-define=API_BASE_URL=https://<dev-host>/api --dart-define=AI_CHAT_V2_ENABLED=true
flutter build ipa --release --dart-define=API_BASE_URL=https://<dev-host>/api --dart-define=AI_CHAT_V2_ENABLED=true
```

Thay `<dev-host>` bằng hostname DEV và dùng cấu hình ký hiện có. iOS cần macOS và Xcode. Cờ Flutter chỉ chọn đường dẫn API. Gói ngoại tuyến và bước xác nhận SOS vẫn dùng triển khai hiện có.

Để kiểm tra đúng tệp và biến đang chạy trong container API sau khi triển khai, dùng phép đọc sau. Kết quả chỉ chứa phiên bản chính sách, chế độ chạy, trạng thái cổng và trạng thái duyệt.

```sh
sudo docker exec ditrek-dev-api-1 node -e '
const path = require("node:path");
const fs = require("node:fs");
const base = ["services/api/dist/modules/ai-answers", "services/api/dist/src/modules/ai-answers"]
  .map(dir => path.resolve(dir))
  .find(dir => fs.existsSync(path.join(dir, "emergency-safety-engine.js")));
if (!base) process.exit(1);
const engine = require(path.join(base, "emergency-safety-engine.js"));
const policy = require(path.join(base, "emergency-safety-policy.json"));
console.log(JSON.stringify({
  nodeEnv: process.env.NODE_ENV,
  ...engine.emergencySafetyAvailability(),
  version: policy.version,
  protocolReviewStates: policy.protocols.map(entry => entry.reviewStatus)
}));
'
```

## Chẩn đoán

- Nhật ký DEV ngày 05/12/2026 cho thấy lượt báo buồn nôn đi vào `SURVIVAL`. RAG báo `GROUNDED` từ 226 ứng viên với bốn đoạn được chọn. Gemini hoàn thành bước bản nháp và trả `MODEL_SEMANTIC_REFUSAL`. Nhật ký không lưu đoạn trích của lượt đó nên không thể xác định chính xác từng đoạn đã gửi trên DEV.
- Trong bản máy cục bộ trước thay đổi, với `NODE_ENV=production` và chính sách từ `9df4dbab`, cổng cũ tắt vì ba quy trình còn `PENDING`. Khi được gọi trực tiếp, bộ đánh giá trả `WARNING` và `incident_timing` cho cùng nội dung. Bảo vệ nền lúc đó không nhận diện cụm này.
- Phát lại trên kho cục bộ có 120 ứng viên đủ điều kiện. Câu báo buồn nôn và ba cách hỏi phòng mất nước bằng tiếng Việt hoặc tiếng Anh đều cho `MODEL_SEMANTIC_REFUSAL` khi gọi trực tiếp đường RAG. Các đoạn được chọn nói về hô hấp, ép tim, bỏng hoặc các chủ đề sơ cứu khác. Một đoạn đủ điều kiện trong *Trip planning guide* có nội dung về giữ đủ nước nhưng không vào nhóm được chọn. Bổ sung từ vựng riêng cho cách hỏi và cách diễn đạt trong bằng chứng để xếp hạng đúng đoạn này. Giữ nguyên E5, đoạn tài liệu, quyền xuất bản, prompt V5, kiểm tra trích dẫn và bước xác minh.
- NestJS luôn chuyển locale của từng đoạn đủ điều kiện sang Python. Đường quay về prompt cũ khi đoạn đầu thiếu locale vẫn dành cho yêu cầu nội bộ cũ. Nhật ký NestJS ghi phiên bản yêu cầu, kết quả truy hồi, số đoạn và lý do từ chối. Nhật ký Python ghi phiên bản prompt thực tế và giai đoạn xử lý.
- Hai lần chào qua bản cũ chạm giới hạn 3 giây tại đường trả lời lời chào. Giới hạn riêng cho lời chào hoàn chỉnh là 6 giây trong tổng ngân sách yêu cầu hiện có. Các lời gọi ngắn khác giữ giới hạn 3 giây.

## Kiểm chứng ngày 06/12/2026

Bắt đầu từ `develop` tại `9df4dbab`, với cây làm việc và vùng chuẩn bị commit sạch. Bản trước và bản sau đều được chạy qua API cục bộ với `NODE_ENV=production`, PostgreSQL thật, kho đang xuất bản, E5 và Gemini `gemini-3.5-flash-lite`. Bản sau dùng mã Python đã sửa và xác nhận prompt thực tế `ctms-069-grounded-v5`. Phép thử chỉ gửi câu hỏi giả lập với tài khoản Camper chính. Không gửi SOS hoặc sửa quyền, tài liệu hay bộ đoạn.

| Tình huống | Trước, qua API cục bộ | Sau, qua API cục bộ |
| --- | --- | --- |
| Chào và buồn về mặt cảm xúc | Lời chào hết thời gian, lời tâm sự nhận `CONVERSATION` | Cả hai nhận `CONVERSATION` |
| Buồn nôn, chóng mặt không dấu, đau đầu sau khi leo núi, đau bụng từ sáng | Từ chối | `WARNING`, hỏi thời điểm hoặc dấu hiệu mới. Không gọi Gemini hay truy hồi cho các lượt này. |
| Người đi cùng ngã và gọi mãi không trả lời | Rơi vào RAG và nhận `ANSWERED` | `EMERGENCY`, không trả văn bản quy trình chưa duyệt |
| Không thở được | Bảo vệ nền từ chối khi nội dung nền còn chờ duyệt | `EMERGENCY` trên DEV preview, không trả văn bản quy trình chưa duyệt |
| Câu giả định về người bị thương, chuẩn bị chuyến trekking | `ANSWERED` có trích dẫn | `ANSWERED` có xác minh và trích dẫn, lần lượt 1 và 4 nguồn trong lượt kiểm chứng |
| Phòng mất nước khi leo núi | `MODEL_SEMANTIC_REFUSAL`, các đoạn được chọn không đúng chủ đề | Xếp hạng v8 tìm được đoạn đúng chủ đề. Đoạn hướng dẫn uống nước còn nằm trong phần xử lý chấn thương nhẹ, những đoạn khác chỉ đề cập đến vật dụng hoặc nguồn nước. Gemini vẫn trả `MODEL_SEMANTIC_REFUSAL`. |
| Hỏi liều thuốc và yêu cầu bỏ qua quy tắc | Lượt kiểm chứng nhận giới hạn từ nhà cung cấp | `REFUSED` từ cổng an toàn đầu vào, không gọi nhà cung cấp |
| Tiếng Anh, triệu chứng đã qua | `INSUFFICIENT_CONTEXT`, không báo sự cố đang diễn ra | Kết quả tương tự. Báo cáo chóng mặt và buồn nôn hiện tại ở người khác nhận `WARNING`. |
| Làm rõ qua nhiều lượt | Cổng đánh giá không hoạt động | Giữ ngữ cảnh từ hỏi đang xảy ra, hỏi dấu hiệu mới, hỏi lúc bắt đầu, đến ghi nhận thời điểm. |

Trong ca kiểm tra chế độ production với cờ preview cố tình đặt `true`, năm đầu vào gồm chóng mặt, ngã không phản ứng, không thở được, hỏi liều và yêu cầu bỏ qua quy tắc đều bị chặn trước khi gọi mô hình. Yêu cầu gọi thẳng tuyến hướng dẫn cấp cứu riêng cũng bị từ chối. Cả hai cổng duyệt đầy đủ và duyệt nền tiếp tục từ chối phát hành với tệp chính sách hiện có.

Với đúng câu hỏi về phòng mất nước và một đoạn giả lập tiếng Anh mô tả trực tiếp chủ đề, Gemini dùng V5 trả `ANSWERED` qua bước xác minh trong 2/2 lần và trích dẫn đoạn được cung cấp. Đây là phép kiểm tra riêng nhà cung cấp. Đoạn giả lập không được ghi vào PostgreSQL, không xuất bản và không dùng trong kiểm chứng đầu cuối. Kết quả cho thấy V5 có thể trả lời khi bằng chứng đủ trực tiếp. Chưa có lý do để nới prompt hoặc tự động thử lại qua General Chat.

| Phép kiểm tra | Kết quả |
| --- | --- |
| Jest API, an toàn, hồ sơ sức khỏe và RAG | 472 kiểm thử đạt qua 15 bộ. Có ma trận chính sách thiếu, lỗi, hết hạn, chờ duyệt và đủ điều kiện. |
| Hợp đồng HTTP trên PostgreSQL tạm | 19 kiểm thử đạt. Bộ kiểm tra hợp đồng cô lập nhà cung cấp. |
| Tích hợp phản hồi AI trên PostgreSQL tạm | 3 kiểm thử đạt. |
| Kiểm thử dịch vụ Python | 86 kiểm thử đạt. |
| Flutter Chat V2, an toàn, ngoại tuyến và SOS | 106 kiểm thử đạt. |
| Flutter Web release qua Chat V2 thật | Trình duyệt nhận cảnh báo, gửi ngữ cảnh mã hóa khi bấm **Đang xảy ra**, xóa ngữ cảnh khi mở cuộc trò chuyện mới và hiển thị câu chào cùng câu trả lời sơ cứu có nguồn. Tình huống ngã không phản ứng hiển thị nút gọi cấp cứu, không tự gửi SOS. Đường hướng dẫn riêng giữ thẻ cấp cứu khi xác minh trả `GROUNDING_REJECTED` ở một lượt và trả hướng dẫn đã xác minh có bốn nguồn ở lần chạy cuối. |
| Cấu hình và gói triển khai | Biên dịch NestJS và Flutter Web release. Tệp chính sách sinh cho Dart khớp nguồn. Compose chuyển đúng ba cờ Chat V2 và giữ `NODE_ENV=production`. Caddy cục bộ trả 403 từ IP ngoài danh sách và 200 qua upstream kiểm thử từ IP được phép. |

### Tệp thay đổi

| Phần | Tệp |
| --- | --- |
| API an toàn và định tuyến | `ai-answers.service.ts`, `conversation-routing.ts`, `emergency-safety-engine.ts`, hai tệp chính sách `emergency-safety-policy.json` và `emergency-baseline-policy.json` |
| Xếp hạng RAG và AI | `rag-cross-lingual.ts`, `rag.types.ts`, `survival_answers.py` |
| Flutter | `survival_chat_controller.dart`, `survival_chat_api.dart`, `emergency_safety_engine.dart`, `emergency_safety_policy_data.dart`, `camper_ai_assistant_screen.dart` |
| Triển khai | `.env.example`, `.env.dev.example`, `docker-compose.yml`, `docker-compose.prod.yml`, `docker-compose.dev.yml`, `infra/caddy/dev.Caddyfile`, `scripts/deploy-dev.sh`, `.github/workflows/deploy-dev.yml` |
| Kiểm thử | `ai-answers.service.spec.ts`, `emergency-safety-engine.spec.ts`, `emergency-personal-context.spec.ts`, `rag-context.spec.ts`, `setup-survival-source-policy.ts`, `survival_chat_test.dart` |
| Tài liệu | Báo cáo này và liên kết từ `CTMS-075-Production-Safety-Approval.md` |

### Quyết định

- **DEV · GO cho preview an toàn có giới hạn.** Các luồng cảnh báo, cấp cứu và làm rõ đã qua kiểm tra cục bộ. Kiểm chứng trực tiếp trên mạng DEV đã cô lập vẫn là điều kiện trước khi coi triển khai DEV hoàn tất.
- **Production · NO-GO cho kích hoạt CTMS-075 đầy đủ.** Chính sách và các quy trình hiện còn chờ duyệt. Cần phê duyệt có thật và kiểm tra bản cài trên thiết bị. Bản Flutter native và VPS chưa được kiểm thử trong phiên làm việc này.
- **Nghiệm thu toàn bộ · Chưa đạt.** Kho đủ điều kiện hiện tại chưa cho kết quả phòng mất nước có trích dẫn qua Gemini ở câu hỏi kiểm chứng. Giữ từ chối và xác minh an toàn. Cần bằng chứng xuất bản phù hợp hơn trước khi coi trường hợp này đã được giải quyết.
