# Báo cáo Nghiên cứu & Kiểm toán Quyền riêng tư Dữ liệu Y tế (CTMS)

> **Phạm vi**: Toàn bộ monorepo CTMS (`services/api`, `services/ai`, `apps/web`, `apps/mobile`) đối chiếu với các đặc tả nghiệp vụ (`CTMS-009`, `CTMS-007`, `CTMS-030`, `CTMS-042`, `CTMS-052`, `CTMS-075`, `CTMS-106`, `CTMS-454`).
> **Mục tiêu**: Thống kê toàn bộ dữ liệu y tế đang thu thập, thiết lập ma trận quyền truy cập theo Actor/mục đích/thời điểm, kiểm thử phân quyền tại UI & API, và khắc phục triệt để các lỗ hổng phát hiện được.

---

## 1. Bảng thống kê dữ liệu y tế & liên quan đang thu thập

| STT | Nhóm dữ liệu | Bảng DB | Trường dữ liệu | Kiểu / Ràng buộc | Mức nhạy cảm | Nơi thu thập & hiển thị |
|---|---|---|---|---|---|---|
| 1 | Chỉ số sinh học | `health_profiles` | `blood_type` | Enum (`A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-`, `UNKNOWN`) | Cao | Web (`HealthInfoFields`), Mobile (`CamperProfileScreen`), API `/api/camper/health-profile` |
| 2 | Thể chất | `health_profiles` | `physical_fitness_level` | Enum (`BEGINNER`, `INTERMEDIATE`, `ADVANCED`, `EXPERT`) | Trung bình | Web, Mobile, Trip Recommendations |
| 3 | Dinh dưỡng | `health_profiles` | `dietary_restrictions` | `varchar(300)` nullable | Trung bình | Web & Mobile *(đã khôi phục UI đầy đủ)*, Packing List, Shared profile |
| 4 | Khẩn cấp | `health_profiles` | `emergency_notes` | `varchar(500)` nullable | Rất cao | Web, Mobile, Shared profile cho Host/Porter |
| 5 | Dị ứng | `health_profiles` | `allergies[]` (`id`, `name`, `severity`, `reaction`) | `jsonb` (`LOW\|MEDIUM\|HIGH\|CRITICAL`) | Rất cao | Web (`AllergiesList`) & Mobile (`CamperProfileScreen`) *(đã khôi phục UI đầy đủ)*, Packing List |
| 6 | Bệnh lý & thuốc | `health_profiles` | `medical_conditions[]` (`id`, `name`, `medication`, `notes`) | `jsonb` | Rất cao | Web (`MedicalConditionsList`, đã bổ sung `notes`), Mobile, Packing List, Local Trip Health Assessment |
| 7 | Năng lực vận động | `health_profiles` | `activity_profile` (`comfortableDistanceKm`, `comfortableWalkingMinutes`, `activityNotes`, `confirmedAt`) | `jsonb` nullable | Cao (`activityNotes` là free-text) | Web (`ActivityProfileFields`), Mobile (`ActivityProfileEditor`), Local Trip Health Assessment, Local AI Chat hints |
| 8 | Consent chia sẻ chính | `health_profiles` | `is_consent_granted`, `consent_granted_at`, `consent_revoked_at`, `version` | `boolean`, `timestamptz`, `int` | Metadata kiểm soát | Web (`SharingConsentCard`), Mobile, Booking creation |
| 9 | Consent AI Chat cục bộ | `ai_health_consents`, `ai_health_consent_events` | `version`, `granted`, `revision`, `granted_at`, `revoked_at` | Table riêng (`health-preparation-local-v1`) | Metadata kiểm soát | Mobile AI Chat (`GET/PATCH /api/ai/health-profile-consent`) |
| 10 | Liên hệ khẩn cấp | `emergency_contacts` | `name`, `relationship`, `phone`, `email` (tối đa 2) | Table riêng (`user_id` FK) | Cao (PII người thân) | Web (`EmergencyContactsForm`), Mobile (`CamperProfileScreen`); trả bản rút gọn (ẩn `email`) cho Host/Porter khi có consent |
| 11 | Ngữ cảnh vận hành | `sos_alerts`, `trip_incidents`, `trip_member_journey_stops` | `emergency_type`, `description`, `receiver_type`, `note` | Các bảng vận hành chuyến | Trung bình–Cao | Không join `health_profiles`; tuân thủ phân quyền chuyến đi |

---

## 2. Ma trận quyền truy cập theo Actor, Mục đích và Thời điểm

### Luồng kiểm tra quyền chuẩn (4 bước)
1. **Camper cập nhật thông tin y tế cá nhân** (`PUT /api/camper/health-profile?version=N`) và chủ động bật/tắt quyền chia sẻ (`POST /api/camper/health-profile/consent/grant|revoke`; mặc định `false`).
2. **Actor gửi yêu cầu truy cập** (`GET /api/camper/health-profile/:userId?tripId=...`).
3. **Hệ thống kiểm tra 5 tầng điều kiện**:
   - Xác thực JWT & trạng thái tài khoản `ACTIVE`.
   - Vai trò hợp lệ (`CAMPER` chủ sở hữu, hoặc `HOST` / `PORTER`; **từ chối `ADMIN` và `CAMPER` khác ngay trước khi truy vấn hồ sơ** để chống existence oracle).
   - `is_consent_granted === true` đối với bên thứ ba.
   - Phạm vi chuyến đi đang hoạt động: `trip.status IN ('published', 'ongoing')`, `booking.status IN ('confirmed', 'pending_reconfirmation')`, thành viên ở trạng thái `member_status IN ('registered', 'joined')`, khớp `tripId` nếu có.
   - Phân công hợp lệ: `trip.host_id = callerId` (với Host) hoặc `trip_porters.porter_id = callerId AND trip_porters.status = 'assigned'` (với Porter; hỗ trợ tài khoản đa vai trò `HOST` + `PORTER`).
4. **Cung cấp đúng trường tối thiểu & ghi dấu kiểm toán**:
   - Chính chủ (`CAMPER`): nhận `HealthProfileResponseDto` đầy đủ (`Cache-Control: no-store`).
   - `HOST` / `PORTER`: chỉ nhận `SharedHealthProfileResponseDto` rút gọn (`Cache-Control: no-store`) và hệ thống ghi `audit_logs` hành động `health_profile.viewed` (chỉ metadata `tripId`, `viewerRole` — không lưu dữ liệu y tế).
   - Mọi truy cập không hợp lệ đều trả `401` / `403` (hoặc `400` nếu UUID không hợp lệ).

### Bảng ma trận quyền truy cập chi tiết

| Trường dữ liệu | Camper (Chủ sở hữu) | Host (Chủ chuyến) | Porter (Được phân công `assigned`) | Admin | Camper khác / Guest | AI nội bộ (`services/api`) | AI bên ngoài (Google Gemini) |
|---|---|---|---|---|---|---|---|
| `bloodType` | Xem & Sửa (mọi lúc khi `ACTIVE`) | **Xem** (khi có consent + chuyến `PUBLISHED`/`ONGOING` + đơn hiệu lực) | **Xem** (cùng điều kiện + `tp.status = assigned`) | **Cấm (403)** | **Cấm (401/403)** | Không dùng | **Cấm** |
| `physicalFitnessLevel` | Xem & Sửa | **Xem** (cùng điều kiện) | **Xem** (cùng điều kiện) | **Cấm** | **Cấm** | Đánh giá độ phù hợp chuyến (khi có consent) | Chỉ mức thể lực chuẩn hóa (không kèm bệnh/thuốc) |
| `allergies[]` | Xem & Sửa | **Xem** (cùng điều kiện) | **Xem** (cùng điều kiện) | **Cấm** | **Cấm** | Packing List & cờ boolean AI chat (khi có consent) | **Cấm** |
| `medicalConditions[]` | Xem & Sửa | **Xem** (cùng điều kiện) | **Xem** (cùng điều kiện) | **Cấm** | **Cấm** | Packing List & cờ boolean đánh giá cục bộ | **Cấm** *(chỉ gửi cờ boolean `hasMedicalConditions`)* |
| `emergencyNotes` | Xem & Sửa | **Xem** (cùng điều kiện) | **Xem** (cùng điều kiện) | **Cấm** | **Cấm** | Không dùng | **Cấm** |
| `dietaryRestrictions` | Xem & Sửa | **Xem** (chuẩn bị hậu cần/suất ăn) | **Xem** (hỗ trợ ăn uống dọc cung đường) | **Cấm** | **Cấm** | Packing List & cờ boolean AI chat | **Cấm** |
| `activityProfile` (`activityNotes`, khoảng cách/thời gian) | Xem & Sửa | **Ẩn** (không thuộc phạm vi sơ cứu/hậu cần) | **Ẩn** | **Cấm** | **Cấm** | Đánh giá cục bộ & AI chat cục bộ | **Cấm gửi `activityNotes`** *(chỉ gửi cờ `hasActivityNotes`)* |
| `emergencyContacts[]` | Xem & Sửa (`/profiles/me`) | **Xem rút gọn** (`name`, `relationship`, `phone`; **ẩn `email`**) | **Xem rút gọn** (`name`, `relationship`, `phone`; **ẩn `email`**) | **Cấm** (ẩn trong audit log) | **Cấm** | Không dùng | **Cấm** |
| `consent` (`grantedAt`/`revokedAt`), `version`, `accountStatus` | Xem & Thay đổi | Chỉ nhận `activeTripScope` | Chỉ nhận `activeTripScope` | Chỉ xem **metadata** sự kiện trong `audit_logs` | **Cấm** | Kiểm tra trước & sau khi xử lý | **Cấm** |

---

## 3. Danh sách lỗ hổng phát hiện & phương án khắc phục đã triển khai

| Mã | Mức độ | Lớp | Lỗ hổng phát hiện trước khi sửa | Khắc phục đã áp dụng |
|---|---|---|---|---|
| **VULN-01** | **CRITICAL** | Backend API | `CamperHealthProfileService.snapshot()` ghi toàn bộ dữ liệu y tế thô vào `audit_logs.before/after`; `maskSensitiveFields()` không che trường y tế → Admin đọc được toàn bộ hồ sơ bệnh án qua `GET /api/audit-logs` bất chấp consent. `ProfilesService` cũng ghi raw `emergencyContacts` vào audit log. | Thay bằng `auditMetadataSnapshot()` chỉ lưu metadata (`version`, `isConsentGranted`, `allergyCount`, `medicalConditionCount`, `updatedFields`); `ProfilesService` chỉ lưu `emergencyContactCount`; nâng cấp `maskSensitiveFields()` che toàn bộ key y tế/liên hệ khẩn cấp cho cả bản ghi cũ (và sửa lỗi biến mảng thành object). |
| **VULN-02** | **CRITICAL** | Backend & AI | `TripRecommendationsService.generateAiInsight()` gửi `medicalConditions` (tên bệnh + thuốc) và `activityNotes` nguyên văn sang `services/ai` → Google Gemini, vi phạm `CTMS-106 BR-266`. | Loại bỏ hoàn toàn `medicalConditions` và `activityNotes` khỏi `AiTripExplanationRequest` & `AnonymizedCamperContext` (Pydantic `extra="forbid"` reject cứng nếu truyền trường y tế thô), ẩn free-text trong `comparisons`, thay bằng cờ boolean `hasMedicalConditions` / `hasActivityNotes`, và gắn `userId` vào cache key. |
| **VULN-03** | **CRITICAL** | Backend API | `GET /api/camper/health-profile/:userId` cho phép `ADMIN` đọc trực tiếp; không lọc `trip.status`, `booking.status`, `booking_members.member_status`, `trip_porters.status = 'assigned'`; lỗi `else if` cho user đa vai trò; thiếu `tripId` scoping; không ghi audit log khi xem. | Thu hồi quyền `ADMIN` ở cả `@Roles()` và service; siết chặt lọc `trip.status IN (published, ongoing)`, `booking.status IN (confirmed, pending_reconfirmation)`, `member_status IN (registered, joined)`, `trip_porters.status = assigned`; sửa logic đa vai trò `HOST` + `PORTER`; hỗ trợ `?tripId=`; ghi `health_profile.viewed` (chỉ metadata). |
| **VULN-04** | **CRITICAL** | Mobile App | `CamperHealthProfileController` & `CamperProfileController` không `watch(authControllerProvider)` → đăng xuất rồi đăng nhập tài khoản khác trên cùng thiết bị gây rò rỉ toàn bộ hồ sơ sức khỏe & liên hệ khẩn cấp của Camper trước. | Gắn `ref.watch(authControllerProvider)` vào `build()` của cả 2 controller: trả `null` ngay khi đăng xuất hoặc vai trò không phải `UserRole.camper`, tự động tải lại đúng tài khoản mới khi chuyển session. |
| **VULN-05** | **HIGH** | Backend API | Trả full `HealthProfileResponseDto` cho Host/Porter (lộ `activityProfile`, `accountStatus`, `version`, lịch sử consent); ném `404` trước khi authorize gây existence oracle; thiếu `ParseUUIDPipe` gây HTTP 500. | Tách `SharedHealthProfileResponseDto` tối giản (kèm `emergencyContacts` ẩn `email`), thêm `Cache-Control: no-store`, thêm `ParseUUIDPipe` cho `:userId` và `tripId`, luôn trả `403` cho bên thứ ba khi không có quyền/không có hồ sơ/chưa consent. |
| **VULN-06** | **HIGH** | Web UI | Route `/camper/profile` & `/profile` thiếu `AppRoleGuard`; `HealthProfileContainer` hardcode `UnauthorizedViewGuard isAuthorized={true}` và vẫn bắn `GET /camper/health-profile` với Host/Admin; chuỗi giao diện lẫn ký tự ngoại ngữ (`رضایت`) và mã BR. | Bọc route bằng `<AppRoleGuard allowedRoles={["camper"]}>`, kiểm tra role `camper` thực tế trong `useHealthProfile` (`enabled: isAuthorized`), truyền `isAuthorized` thật vào `UnauthorizedViewGuard`, chuẩn hóa copywriting tiếng Việt tự nhiên. |
| **VULN-07** | **HIGH** | Mobile Sync | `MemoryOfflineMedicalStore` mặc định fail-open (`_consentActive = true`); `ReconnectionSyncCoordinator` gọi `GET /camper/health-profile` cho cả Porter; thu hồi consent trên `CamperProfileScreen` không purge store & không invalidate cache gợi ý. | Đổi mặc định `_consentActive = false` (fail-closed) gắn `ownerUserId`; chỉ tiêm `healthProfileRepository` cho role `camper`; khi thu hồi consent trên `CamperHealthProfileController`, lập tức purge `OfflineMedicalStore` và invalidate `tripRecommendationsProvider`. |
| **VULN-08** | **MEDIUM** | Backend API | `BookingsService.create` bật `isConsentGranted` toàn cục không tăng `version` và không ghi audit log; `updateProfile` dùng `clientVersion < profile.version` thay vì `!==`. | Ghi audit log `health_profile.consent_granted` (chỉ metadata) + tăng `version` khi bật consent lúc đặt chỗ; sửa optimistic lock thành `clientVersion !== profile.version`. |
| **VULN-09** | **MEDIUM** | Web & Mobile UI | Web & Mobile ẩn UI `allergies` & `dietaryRestrictions` (Web thiếu `medicalConditions.notes`); Mobile Porter hardcode dữ liệu bệnh lý giả; Web `CamperRegisterForm` thu thập nhóm máu/thể lực/SĐT khẩn cấp không lưu; `AuditLogDetailsDialog` thiếu redaction phòng thủ. | Khôi phục đầy đủ UI quản lý `allergies`, `dietaryRestrictions`, `medicalConditions.notes` trên Web & Mobile; khóa toàn bộ control khi tài khoản không `ACTIVE`; xóa dữ liệu y tế giả trên màn Porter Mobile; bỏ các trường y tế dư thừa khỏi `CamperRegisterForm`; bổ sung redaction trường y tế trong `displayAuditSnapshot`. |

---

## 4. Kết quả kiểm thử phân quyền & truy cập trái phép (UI & API)

| Tầng kiểm thử | Bộ test & Phạm vi kiểm tra | Lệnh thực thi | Kết quả |
|---|---|---|---|
| **Backend API — Service & DTO Unit Tests** | `camper-health-profile.service.spec.ts`, `audit-log-response.dto.spec.ts`, `profiles.service.spec.ts`, `trip-recommendations.service.spec.ts`, `bookings.service.spec.ts` (kiểm thử chặn Admin, chặn Camper khác, chặn không có consent, kiểm tra lọc trạng thái chuyến/đơn/porter, tài khoản đa vai trò, chống existence oracle, tối giản DTO, che sạch audit log, chặn gửi bệnh nền/thuốc sang Gemini) | `pnpm --filter @ctms/api test -- camper-health-profile audit-log-response profiles.service trip-recommendations.service bookings.service` | **PASS — 10/10 suites, 162/162 tests** |
| **Backend API — HTTP RBAC, Guards & Pipes** | `camper-health-profile.controller.spec.ts` (Supertest kiểm chứng `RolesGuard` chặn Admin/Host/Porter đúng endpoint, `ParseUUIDPipe` trả `400`, header `Cache-Control: no-store`, phân tách `SharedHealthProfileResponseDto` vs `HealthProfileResponseDto`) | `pnpm --filter @ctms/api test -- camper-health-profile.controller.spec` | **PASS — 1/1 suite, 6/6 tests** |
| **Backend API — Integration Test (Postgres)** | `test/health-profile.integration-spec.ts` (đã cập nhật đầy đủ kịch bản chuyến `published`/`completed`, đơn `confirmed`/`cancelled`, Porter `assigned`/`unassigned`, Admin `403`, invalid UUID `400`, audit log sạch) | `pnpm --filter @ctms/api test:integration -- health-profile.integration-spec` | **Chưa chạy được cục bộ** do PostgreSQL tại `127.0.0.1:5432` chưa khởi động (`ECONNREFUSED`); sẵn sàng chạy trên CI/môi trường có Postgres |
| **AI Service (`services/ai`)** | `app/test_trip_recommendation_explanation_service.py` (kiểm chứng Pydantic `extra="forbid"` reject cứng mọi payload chứa `medicalConditions`, `activityNotes`, `allergies`, `bloodType`, `emergencyNotes`, `fullName`, `dateOfBirth`) | `pytest app/test_trip_recommendation_explanation_service.py` | **PASS — 3/3 tests** |
| **Web Frontend (`apps/web`)** | `HealthProfile.spec.tsx`, `useHealthProfile.test.tsx`, `audit-display.test.ts`, `ActivityProfileFields.test.tsx`, `health-profile.service.test.ts` (kiểm chứng chặn `admin`, `host`, `porter`, `guest` không gọi API và hiện `UnauthorizedViewGuard`, hiển thị đủ `allergies`/`dietaryRestrictions`/`notes`, redaction audit log) | `pnpm --filter @ctms/web test -- health-profile audit-display` | **PASS — 5/5 files, 18/18 tests** |
| **Mobile App (`apps/mobile`)** | `camper_health_profile_controller_test.dart`, `camper_profile_controller_test.dart`, `reconnection_sync_coordinator_test.dart` (kiểm chứng chống rò rỉ chéo tài khoản sau đăng xuất, chặn vai trò Porter, fail-closed `MemoryOfflineMedicalStore`, purge tự động khi thu hồi consent) | `flutter test test/features/camper/profile/ test/features/sync/reconnection_sync_coordinator_test.dart` | **PASS — 22/22 tests** |
| **Chất lượng mã nguồn** | Biome lint/format check trên toàn bộ 23 file TS/TSX đã sửa/tạo + `tsc --noEmit` trên cả Backend API và Web Frontend | `npx biome check ...` & `tsc --noEmit` | **PASS — 0 errors (`API_TSC_OK`, `WEB_TSC_OK`)** |

---

## 5. Khuyến nghị mở rộng cho giai đoạn tiếp theo

1. **Phân tách Consent theo mục đích (Granular Consent)**: Tách cờ `is_consent_granted` đơn lẻ thành các phạm vi độc lập (`shareWithTripTeam`, `allowTripRecommendations`, đồng bộ thu hồi 1 chạm với `ai_health_consents`) để Camper kiểm soát chi tiết hơn.
2. **UI xem Hồ sơ sức khỏe tối giản cho Host/Porter**: Khi triển khai giao diện xem hồ sơ sức khỏe trong danh sách đoàn hoặc sự cố SOS trên Web/Mobile, chỉ cần kết nối trực tiếp `GET /api/camper/health-profile/:camperId?tripId=<tripId>` (đã được bảo vệ đầy đủ 5 tầng + trả `SharedHealthProfileResponseDto` rút gọn + tự động ghi `health_profile.viewed`).
3. **Tín hiệu thu hồi ngoại tuyến thời gian thực (BR-206)**: Bổ sung sự kiện WebSocket / push notification khi Camper gọi `POST /camper/health-profile/consent/revoke` để các thiết bị đang mở tự động xóa bộ đệm ngay lập tức.
