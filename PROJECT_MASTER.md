# Fan Bóng Đá — Tài liệu bàn giao dự án

Căn cứ yêu cầu là `Dac_ta_BTL_ung_dung_fan_the_thao.docx`, đặc tả BTL v1.0 ngày 21/11/2026. Các phần mở rộng được README quy chiếu sang Notion được mô tả theo mã nguồn và README trong thư mục bàn giao.

Ứng dụng Android bằng tiếng Việt giúp người hâm mộ bóng đá xem lịch, tỉ số, diễn biến và thống kê trận đấu, theo dõi đội, giải hoặc cầu thủ, và nhận thông báo. Người dùng có thể đọc giải thích chỉ số, xem tóm tắt trận, dự đoán giải trí và tham gia thảo luận. Khách có thể tra cứu. Đăng nhập mở các thao tác cá nhân và cộng đồng. Quản trị viên dùng trang web nội bộ `/admin`.

**Ưu tiên của dự án.** Trọng tâm là lấy dữ liệu bóng đá thật từ nhà cung cấp, chuẩn hóa, lưu và xử lý cập nhật trước khi đưa lên Android. Mọi đề xuất tính năng, demo và nghiệm thu bắt đầu từ luồng dữ liệu thật. Mock chỉ dành cho kiểm thử. Khi nguồn giới hạn mùa hoặc thiếu trường, ưu tiên dùng dữ liệu thật đã đồng bộ, xác minh coverage hoặc khảo sát nguồn khác. Nếu trình diễn với một trận lịch sử đã lưu, giữ nguồn và ngày thi đấu gốc, đồng thời ghi rõ là phát lại trận thật.

## 1. Tình trạng hiện tại

**Luồng dữ liệu.** Bzzoiro Sports Data (BSD) là nguồn chính. PitchAPI bổ sung tọa độ và dự phòng. App mở Premier League, La Liga, Bundesliga và C1 ở mùa hiện tại. Khi chọn mùa trước, lịch, bảng xếp hạng, đội bóng và cầu thủ nổi bật đổi theo mùa.

**Bản v-final.** Mã ứng dụng dựa trên v5, gồm đồng bộ bù, tab BXH theo mùa của trận, đối đầu BSD và hồ sơ chi tiết cầu thủ. Migration 011 thêm liên kết từ bản ghi lịch trùng về trận chính. Khi backend BSD khởi động, [fixtureDuplicates.ts](backend/src/providers/fixtureDuplicates.ts) đối chiếu cùng giải, mùa và đúng thứ tự chủ–khách, lưu ID PitchAPI để dự phòng. Lịch, lịch sử, các thống kê tổng hợp và worker live bỏ qua bản ghi đã quy về trận chính. Bản ghi cũ vẫn giữ dữ liệu và ID để tra cứu.

API hỏi đáp đã được kiểm tra với Gemini và có phản hồi `source: "ai"` trên backend cục bộ. Android hiển thị nhãn nguồn của từng câu trả lời. Tóm tắt lịch sử đã lưu và hỏi đáp là hai luồng riêng. [Thiết lập LLM và cách kiểm tra](README.md#52-diễn-giải-bằng-ai-llm)

**Kế hoạch tiếp theo.** Nghiệm thu trên điện thoại với một trận thật, kiểm tra WebSocket, FCM nền và độ phủ hồ sơ cầu thủ theo tài khoản nguồn.

| Phạm vi | Mã hiện có | Phần còn cần |
| --- | --- | --- |
| P0, luồng nghiệm thu chính | Có luồng Android → REST → PostgreSQL, tài khoản, yêu thích, lịch, chi tiết, WebSocket, cấu hình thông báo và tóm tắt theo mẫu. | Chốt và ghi bằng chứng coverage của ít nhất một giải/mùa thật. Kiểm tra push và quyền thông báo trên thiết bị. Đo các mục tiêu NFR. |
| P1, cầu thủ, phân tích và cộng đồng | Có hồ sơ và theo dõi cầu thủ, điểm từ nguồn, hỏi đáp, nhận định, thảo luận, reaction, dự đoán, bình chọn và huy hiệu. | Xác minh điểm cầu thủ và endpoint dự đoán có dữ liệu ở giải/mùa và gói API đã chọn. |
| P2, trực quan hóa | PitchAPI cấp tọa độ thật cho sơ đồ cú sút và heatmap khi trận có dữ liệu. Tab Sân đấu có khung theo dõi theo sự kiện. | Xác minh độ phủ theo trận. Tracking vị trí liên tục, giải thích chi tiết từ tường thuật và các môn khác thuộc hướng mở rộng. |
| Tính năng bổ sung theo README | Có RSS và bản tin mock, thông báo tin của đội yêu thích, đánh giá trận và kiểm duyệt. | Việc gắn đội trên RSS chủ yếu so khớp tên đội. Tên viết tắt và bí danh chưa được xử lý đầy đủ. |

**Bản hiện tại.** Android debug tự tìm backend trong LAN. Trang Trận đấu ưu tiên đội theo dõi rồi đến giải theo dõi. Tab Đội hình có sơ đồ, điểm theo giai đoạn trận và hai danh sách dự bị/vắng mặt theo đội. Các danh sách cầu thủ dùng chung bố cục thông tin. Khi chỉ có mùa cũ, lịch mặc định mở ngày cuối đã đồng bộ. Có thể trình diễn nhiều trận thật cùng lúc bằng đồng hồ chung của backend.

**Cách đọc trạng thái.** “Có mã” nghĩa là chức năng đã được triển khai trong nguồn. “Có test” nghĩa là đã có kịch bản trong `backend/test/`. Build, kiểm thử trên thiết bị và số liệu nghiệm thu là các bằng chứng riêng.

## 2. Mở đúng file theo việc cần làm

Các đường dẫn Android trong cột thứ ba bắt đầu từ `android/app/src/main/java/vn/btl/fanbongda/`, trừ đường dẫn Gradle và cấu hình tài nguyên.

| Việc cần tìm | Backend hoặc cấu hình | Android |
| --- | --- | --- |
| Khởi động ứng dụng, hiểu các màn hình | [index.ts](backend/src/index.ts), [app.ts](backend/src/app.ts), [README](README.md) | [MainActivity.kt](android/app/src/main/java/vn/btl/fanbongda/MainActivity.kt), [FanAppRoot.kt](android/app/src/main/java/vn/btl/fanbongda/ui/FanAppRoot.kt), [AppContainer.kt](android/app/src/main/java/vn/btl/fanbongda/AppContainer.kt) |
| Lịch, lọc ngày/giải/trạng thái, trận rỗng | [routes/public.ts](backend/src/routes/public.ts) → `GET /fixtures`, [services/fixtures.ts](backend/src/services/fixtures.ts) | `ui/matches/MatchesViewModel.kt`, `ui/matches/MatchesScreen.kt` |
| Ưu tiên trận của đội và giải yêu thích | [routes/me.ts](backend/src/routes/me.ts) → `GET /api/me/follows` | `ui/matches/MatchesScreen.kt` → `FixtureGroups`, `data/Repositories.kt` → `AccountRepository` |
| Ngày cuối mùa và đồng hồ demo dùng dữ liệu thật | [seasonCalendar.ts](backend/src/services/seasonCalendar.ts), [archiveDemo.ts](backend/src/services/archiveDemo.ts), [demo-mode.mjs](backend/scripts/demo-mode.mjs) | `ui/common/ArchiveClockBanner.kt`, `ui/matches/MatchesViewModel.kt`, `data/LiveSocket.kt` |
| Mất kết nối, tỉ số và timeline không nhảy | [sync/worker.ts](backend/src/sync/worker.ts) → `syncLive`, [fixtureSync.ts](backend/src/sync/fixtureSync.ts), [pipeline.ts](backend/src/sync/pipeline.ts), [ws/gateway.ts](backend/src/ws/gateway.ts) | `data/LiveSocket.kt`, `ui/match/MatchDetailViewModel.kt`, `ui/match/TimelineTab.kt` |
| Đổi nguồn, lỗi API, hạn mức | [config.ts](backend/src/config.ts), [bsdProvider.ts](backend/src/providers/bsdProvider.ts), [pitchApi.ts](backend/src/providers/pitchApi.ts), [providerHttp.ts](backend/src/providers/providerHttp.ts) | `ui/common/LiveBanner.kt` và dữ liệu từ `GET /api/meta` |
| Đổi tên đội, giờ đá, bàn thắng mock | [world.ts](backend/src/providers/replay/world.ts) → `TEAM_DEFS`, [replayProvider.ts](backend/src/providers/replay/replayProvider.ts) → `SCRIPTED_KICKOFF_OFFSET_MS`, `scriptedLiveMatch`, `genScript` | `ui/matches/`, `ui/match/` |
| Đăng nhập, onboarding, yêu thích | [routes/auth.ts](backend/src/routes/auth.ts), [auth/auth.ts](backend/src/auth/auth.ts), [routes/me.ts](backend/src/routes/me.ts) | `data/SessionStore.kt`, `ui/profile/`, `ui/favorites/`, `ui/common/FollowSupport.kt` |
| Đội, giải, cầu thủ, tìm kiếm | [routes/public.ts](backend/src/routes/public.ts), [services/players.ts](backend/src/services/players.ts), [routes/community.ts](backend/src/routes/community.ts) | `ui/team/`, `ui/competition/`, `ui/player/`, `ui/explore/` |
| Lịch sử đối đầu, hồ sơ chi tiết cầu thủ | [services/fixtures.ts](backend/src/services/fixtures.ts), [bsdPlayerProfile.ts](backend/src/providers/bsdPlayerProfile.ts), [services/players.ts](backend/src/services/players.ts) | `ui/match/OverviewTab.kt`, `ui/player/PlayerDossierScreen.kt` |
| Chọn mùa giải và đối chiếu ID hai nguồn | [coveredCompetitions.ts](backend/src/providers/coveredCompetitions.ts), [routes/public.ts](backend/src/routes/public.ts) → `seasonId` | `ui/competition/CompetitionScreen.kt`, `data/ApiService.kt` |
| Làm mới BXH và thành tích khi mở | [seasonRefresh.ts](backend/src/services/seasonRefresh.ts), [seasonStandings.ts](backend/src/services/seasonStandings.ts), [routes/public.ts](backend/src/routes/public.ts) → `/api/fixtures/:id/standings` | `ui/match/MatchStandingsTab.kt`, `ui/competition/CompetitionScreen.kt`, `ui/team/TeamScreen.kt` |
| Đội hình, ảnh cầu thủ, dự bị, vắng mặt và cầu thủ nổi bật | [fixtures.ts](backend/src/services/fixtures.ts), [playerIdentity.ts](backend/src/services/playerIdentity.ts), [fixtureAbsences.ts](backend/src/services/fixtureAbsences.ts), [standoutPlayers.ts](backend/src/services/standoutPlayers.ts) | `ui/match/LineupsTab.kt`, `ui/common/PlayerListItem.kt`, `ui/util/AbsenceReason.kt` |
| Quyền thông báo, nhắc trận, push | [notifications/](backend/src/notifications/), [routes/me.ts](backend/src/routes/me.ts) | `ui/profile/NotificationSettingsScreen.kt`, `notifications/NotificationHelper.kt`, `notifications/Push.kt` |
| Thống kê, tóm tắt và hỏi đáp | [services/fixtures.ts](backend/src/services/fixtures.ts), [analysis/](backend/src/analysis/) | `ui/match/OverviewTab.kt`, `StatsTab.kt`, `AnalysisTab.kt`, `ui/util/MetricGlossary.kt` |
| Dự đoán, bình chọn, điểm, thảo luận, đánh giá | [community/](backend/src/community/), [routes/community.ts](backend/src/routes/community.ts), [routes/admin.ts](backend/src/routes/admin.ts) | `ui/match/PredictionTab.kt`, `DiscussionTab.kt`, `ReviewsTab.kt`, `ui/profile/ProfileScreen.kt` |
| RSS, bản tin mock, thông báo tin | [news/](backend/src/news/), [routes/news.ts](backend/src/routes/news.ts) | `ui/news/`, `ui/team/TeamScreen.kt`, `notifications/Push.kt` |
| Sơ đồ cú sút, heatmap, theo dõi sân đấu | [providers/replay/visuals.ts](backend/src/providers/replay/visuals.ts), [services/pitch.ts](backend/src/services/pitch.ts), [routes/community.ts](backend/src/routes/community.ts) | `ui/match/PitchTab.kt` |
| URL, timeout, hợp đồng REST và mô hình JSON | [app.ts](backend/src/app.ts) → tiền tố route, [routes/](backend/src/routes/) | [app/build.gradle.kts](android/app/build.gradle.kts), `AppContainer.kt`, `data/Network.kt`, `ApiService.kt`, `Models.kt`, `Repositories.kt` |
| Bảng, quan hệ và dữ liệu kiểm thử | [db/migrations/](backend/src/db/migrations/), [db/pool.ts](backend/src/db/pool.ts), [test/](backend/test/) | DTO trong `data/Models.kt` |
| Quản trị nguồn và kiểm duyệt | [public/admin.html](backend/public/admin.html), [routes/admin.ts](backend/src/routes/admin.ts) | Trang quản trị được mở trên trình duyệt. |

Khi sửa API, đọc route để lấy phương thức, tham số và mã lỗi, rồi đối chiếu DTO Kotlin và nơi ViewModel hoặc màn hình sử dụng. Khi sửa nghiệp vụ, mở test tương ứng ở mục 7. Tìm theo hàm và mã FR/BR để tra cứu ổn định dù số dòng thay đổi.

## 3. Kiến trúc và dữ liệu

| Thư mục | Vai trò |
| --- | --- |
| [android/](android/) | Một module `app` native với Kotlin, Jetpack Compose, Navigation Compose, Retrofit, OkHttp và DataStore cho phiên đăng nhập. Đặc tả cho phép chọn Kotlin native thay cho Flutter. Điểm vào UI là `FanAppRoot.kt`. |
| [backend/](backend/) | Node.js, TypeScript và Express. REST, worker, quản trị web và WebSocket chạy chung tiến trình. `index.ts` chạy migration, khởi tạo admin, cache, FCM, HTTP và worker. |
| [backend/src/providers/](backend/src/providers/) | `FootballProvider` quy định hợp đồng chuẩn. BSD dùng cho luồng `dev` và `start`, PitchAPI bổ sung dữ liệu và dự phòng, replay dùng khi kiểm thử. |
| [backend/src/sync/](backend/src/sync/) | Lịch đồng bộ, quản lý lỗi nguồn, lưu snapshot, đối chiếu sự kiện và xử lý sau khi dữ liệu được ghi. |
| [backend/src/db/migrations/](backend/src/db/migrations/) | PostgreSQL lưu dữ liệu bền vững. Redis là cache tùy chọn và có cache trong bộ nhớ khi không cấu hình Redis hoặc kết nối Redis lúc khởi tạo thất bại. |
| [backend/public/](backend/public/), [backend/test/](backend/test/), [reports/](reports/) | Trang admin, các kịch bản kiểm thử và báo cáo tiến độ. Mã và migration là căn cứ cho hành vi hiện tại. |
| [docker-compose.yml](docker-compose.yml) | Môi trường phát triển PostgreSQL 16 và Redis 7. Compose chỉ khởi động dịch vụ dữ liệu. |

```mermaid
flowchart LR
    Source["BSD và PitchAPI"] --> Worker["Worker chuẩn hóa và đối chiếu"]
    Worker --> DB["PostgreSQL"]
    Worker --> Pipeline["Xử lý sau khi lưu"]
    Pipeline --> WS["WebSocket"]
    Pipeline --> Jobs["Thông báo và outbox PostgreSQL"]
    Pipeline --> Analysis["Tóm tắt và chấm dự đoán"]
    DB --> REST["Express REST và cache"]
    REST --> App["Android Compose"]
    WS --> App
    Jobs --> FCM["Firebase Cloud Messaging nếu cấu hình"]
    FCM --> App
```

1. **Đồng bộ.** [catchUp.ts](backend/src/sync/catchUp.ts) chạy nền khi backend khởi động, sau đó theo chu kỳ đồng bộ lịch. Worker đọc `sync_checkpoints.last_successful_sync_at`, đối chiếu lịch/kết quả BSD theo khoảng ngày và ID, rồi ghi mốc mới sau khi đủ các giải. `syncSchedule` tải giải, mùa, đội, lịch và bảng xếp hạng. `syncLive` kiểm tra trận đang hoặc sắp diễn ra mỗi 30 giây ở chế độ dữ liệu thật và theo dõi một số trận vừa kết thúc để nhận đính chính. `fetchDetailNow` hỗ trợ trận chưa có chi tiết khi người dùng mở.
2. **Lưu và chống trùng.** `applyFixtureDetail` dùng transaction, snapshot hash và phiên bản dữ liệu. `eventKeyOf` và `reconcileEvents` đối chiếu bản cập nhật, gộp bản trùng, sửa phút và đánh dấu hủy để giữ lịch sử. Tỉ số tăng tự nó chưa đủ để gửi thông báo bàn thắng.
3. **Hiển thị và phục hồi.** Android tải trạng thái ban đầu qua REST rồi đăng ký các mã trận quan tâm trên WebSocket. Bản tin chứa phiên bản. Khi có phiên bản mới, màn chi tiết tải lại dữ liệu cần thiết. Khi kết nối lại, app tải snapshot mới để bù các cập nhật đã lỡ.
4. **Thông báo và phân tích.** Theo dõi chồng lặp được gộp theo người nhận. Nhắc trước trận được tính theo giờ mới khi nguồn đổi lịch. Outbox trong PostgreSQL hỗ trợ thử lại. Ứng dụng đang kết nối nhận WebSocket, còn push nền cần FCM đã cấu hình và quyền hệ điều hành. Tóm tắt có bản mẫu gắn phiên bản. LLM tùy chọn dùng dữ liệu trận, có timeout và kiểm tra số xuất hiện trong đầu vào.

| Migration | Nhóm dữ liệu chủ chốt |
| --- | --- |
| [001_init.sql](backend/src/db/migrations/001_init.sql) | Tài khoản, thiết bị, yêu thích, cấu hình thông báo, giải/mùa/đội/cầu thủ, trận, snapshot, sự kiện, thống kê, đội hình, phân tích, thông báo, outbox và log gọi API. |
| [002_p1.sql](backend/src/db/migrations/002_p1.sql) | Thống kê cầu thủ, dự đoán nguồn, câu hỏi, chat, báo cáo, reaction, dự đoán người dùng, sổ điểm, bình chọn và huy hiệu. |
| [003_notion_p2.sql](backend/src/db/migrations/003_notion_p2.sql) | Bài tin và liên kết đội, cài đặt thông báo tin, đánh giá và báo cáo, cú sút và heatmap. |
| [004_lineup_ratings.sql](backend/src/db/migrations/004_lineup_ratings.sql) | Chỉ mục tra lịch sử điểm cầu thủ theo mã nguồn. |
| Migration 005–007 | Liên kết ID trận theo nguồn, làm mới hồ sơ cơ bản và theo dõi phiên bản chi tiết trận. |
| Migration 008–010 | Liên kết đội/cầu thủ BSD, bảng dẫn đầu theo mùa, trạng thái làm mới BXH và mốc đồng bộ bù trong PostgreSQL. |

**Quy ước cần giữ khi sửa.** Mã từ bên cung cấp gắn với nguồn và được ánh xạ sang ID nội bộ dùng trong API. Thời điểm lưu ở PostgreSQL theo UTC và được hiển thị theo múi giờ thiết bị. `null` biểu thị dữ liệu chưa có hoặc chưa hỗ trợ. Số `0` là giá trị đã biết. Dữ liệu mock, mẫu câu, nội dung AI, dự đoán nguồn và bình chọn cộng đồng có nguồn gốc riêng. Khóa của nguồn và LLM thuộc cấu hình backend.

## 4. Đối chiếu đặc tả

### Yêu cầu chức năng

| ID | Tình trạng và bằng chứng trong mã | Giới hạn hoặc việc cần xác nhận |
| --- | --- | --- |
| FR01 P0 | Đăng ký, đăng nhập, đăng xuất, hồ sơ. JWT và bcrypt trong [auth](backend/src/auth/auth.ts), endpoint trong [routes/auth.ts](backend/src/routes/auth.ts) và [routes/me.ts](backend/src/routes/me.ts). | Quên mật khẩu là phần bổ sung chưa có luồng email. Logout gỡ token push khi client gửi token và app xóa phiên cục bộ. Backend chưa có cơ chế thu hồi JWT riêng. |
| FR02 P0/P1 | Theo dõi đội, giải và cầu thủ, đồng bộ theo tài khoản. Có danh sách trận liên quan và onboarding tùy chọn. [routes/me.ts](backend/src/routes/me.ts), [màn yêu thích](android/app/src/main/java/vn/btl/fanbongda/ui/favorites/FavoritesScreen.kt). | Thông báo theo dõi cầu thủ gắn với các sự kiện được mã xử lý như bàn thắng và thẻ đỏ. |
| FR03 P0 | Tùy chọn nhắc, bắt đầu, bàn thắng, thẻ đỏ, kết thúc và công tắc tổng. Nhắc mặc định 15 phút và lập lại khi đổi lịch. Có UI giải thích quyền. [reminders.ts](backend/src/notifications/reminders.ts), [cài đặt thông báo](android/app/src/main/java/vn/btl/fanbongda/ui/profile/NotificationSettingsScreen.kt). | Cần bằng chứng trên Android khi từ chối quyền và khi nhận push nền bằng FCM. |
| FR04 P0 | Có lịch theo ngày, hiển thị theo nhóm giải và lọc trạng thái. REST nhận `competitionId` và trang giải có lịch riêng. [routes/public.ts](backend/src/routes/public.ts), [ui/matches/](android/app/src/main/java/vn/btl/fanbongda/ui/matches/). | Màn Trận đấu hiện có bộ lọc trạng thái. Để xem riêng một giải, mở trang giải từ danh sách. |
| FR05 P0/P1 | Tìm đội, giải và cầu thủ, chuẩn hóa tiếng Việt bỏ dấu. [routes/public.ts](backend/src/routes/public.ts), [ExploreScreen.kt](android/app/src/main/java/vn/btl/fanbongda/ui/explore/ExploreScreen.kt). | Phạm vi tìm kiếm là dữ liệu nguồn đã nhập. |
| FR06 P0 | Chi tiết trận, đội hình khi có, timeline và cập nhật tự động qua WebSocket. Có trạng thái kết nối và thời điểm cập nhật. [services/fixtures.ts](backend/src/services/fixtures.ts), [ui/match/](android/app/src/main/java/vn/btl/fanbongda/ui/match/). | Độ mới phụ thuộc nguồn, polling và quota. Kiểm thử backend về snapshot chưa thay thế bài ngắt mạng trên điện thoại. |
| FR07 P0 | Đối đầu trong tab Tổng quan ưu tiên BSD, ghép trận đã lưu bằng ID nguồn và thống kê theo cặp đội. Phong độ đội dùng dữ liệu đã lưu. [services/fixtures.ts](backend/src/services/fixtures.ts), [OverviewTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/OverviewTab.kt). | Tối đa 10 trận đối đầu đã có kết quả trước trận đang xem. |
| FR08 P0 | Trang đội và giải có thông tin, lịch, kết quả, mùa và bảng xếp hạng nếu thể thức hỗ trợ. [routes/public.ts](backend/src/routes/public.ts), [TeamScreen.kt](android/app/src/main/java/vn/btl/fanbongda/ui/team/TeamScreen.kt), [CompetitionScreen.kt](android/app/src/main/java/vn/btl/fanbongda/ui/competition/CompetitionScreen.kt). | Bảng xếp hạng, cầu thủ và thống kê mùa tùy nguồn. |
| FR09 P1 | Trang phong độ và hồ sơ mở rộng gồm tiểu sử, thống kê sự nghiệp và đội tuyển, nhật ký theo trang, chuyển nhượng và định giá. [services/players.ts](backend/src/services/players.ts), [PlayerDossierScreen.kt](android/app/src/main/java/vn/btl/fanbongda/ui/player/PlayerDossierScreen.kt). | Phạm vi phụ thuộc dữ liệu BSD. PitchAPI dự phòng hồ sơ cơ bản cho ID đã biết. |
| FR10 P0 | Có định nghĩa chỉ số tiếng Việt biên soạn sẵn và hiển thị xG theo dữ liệu. [MetricGlossary.kt](android/app/src/main/java/vn/btl/fanbongda/ui/util/MetricGlossary.kt), [StatsTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/StatsTab.kt). | Định nghĩa không phụ thuộc LLM. |
| FR11 P0 | Tóm tắt hiệp một, cả trận và mốc có thay đổi đáng kể. Lưu theo trận, mốc, phiên bản và nguồn. Có mẫu khi AI tắt hoặc lỗi. [pipeline.ts](backend/src/sync/pipeline.ts), [analysisService.ts](backend/src/analysis/analysisService.ts). | Kiểm tra số liệu giảm nguy cơ sai, vẫn cần đọc đối chiếu nội dung AI khi nghiệm thu. |
| FR12 P1 | Hỏi đáp từ dữ liệu trận, có mốc dữ liệu và phản hồi khi thiếu thông tin. [qa.ts](backend/src/analysis/qa.ts), [AnalysisTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/AnalysisTab.kt). | Câu hỏi được giới hạn theo dữ liệu và quy tắc của trận. |
| FR13 P1 | Nhận định định tính và xác suất từ BSD khi có. [insight.ts](backend/src/analysis/insight.ts), [bsdProvider.ts](backend/src/providers/bsdProvider.ts). | Cần kiểm tra độ phủ dữ liệu dự đoán với token BSD. |
| FR14 P0/P2 | P0 có diễn giải sự kiện từ trường đã xác nhận. [EventText.kt](android/app/src/main/java/vn/btl/fanbongda/ui/util/EventText.kt), [TimelineTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/TimelineTab.kt). | P2 chi tiết phạm lỗi hoặc VAR từ tường thuật chưa có nguồn và luồng riêng. |
| FR15 P1 | Chat theo trận, lịch sử phân trang, lưu trước khi phát, reaction gộp, giới hạn gửi, báo cáo và kiểm duyệt. [chat.ts](backend/src/community/chat.ts), [DiscussionTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/DiscussionTab.kt), [admin.html](backend/public/admin.html). | Kiểm thử nhiều thiết bị là bước nghiệm thu giao diện. |
| FR16 P1 | Một dự đoán mỗi người mỗi trận. Backend khóa theo giờ hoặc trạng thái bắt đầu. [predictions.ts](backend/src/community/predictions.ts), [PredictionTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/PredictionTab.kt). | Giữ logic khóa và chấm điểm ở server khi sửa UI. |
| FR17 P1 | Bình chọn trong trận đến 15 phút sau khi kết thúc. Điểm 3/1/0, huy hiệu từ 20 điểm, chấm lại theo phiên bản kết quả. [votes.ts](backend/src/community/votes.ts), [predictions.ts](backend/src/community/predictions.ts). | Dùng tỉ số 90 phút và bù giờ để chấm. Bình chọn là kết quả cộng đồng. |
| FR18 P0 | Thanh so sánh có số và nhãn. [StatsTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/StatsTab.kt). | Cần kiểm tra chữ và vùng chạm trên các kích thước thiết bị chọn nghiệm thu. |
| FR19 P2 | Có schema, API và UI cho tọa độ. PitchAPI cung cấp bản đồ cú sút và heatmap nếu trận có dữ liệu. Replay sinh dữ liệu mẫu có nhãn. [pitchApi.ts](backend/src/providers/pitchApi.ts), [pitch.ts](backend/src/services/pitch.ts), [PitchTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/PitchTab.kt). | Coverage tùy từng trận, khi thiếu UI báo trạng thái nguồn. |
| FR20 P2 | Khung Sân đấu cập nhật theo sự kiện có sẵn. [PitchTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/PitchTab.kt), [ws/gateway.ts](backend/src/ws/gateway.ts). | Tracking vị trí liên tục và widget bên ngoài chưa tích hợp. Cần xác minh nguồn, quyền dùng và cách giữ khóa ở backend nếu mở rộng. |

### Quy tắc nghiệp vụ

| ID | Nơi kiểm tra |
| --- | --- |
| BR01 | Polling và giới hạn phạm vi ở [worker.ts](backend/src/sync/worker.ts) và [config.ts](backend/src/config.ts). WebSocket chuyển dữ liệu đã xử lý tới app. |
| BR02 | Kiểu chuẩn ở [types.ts](backend/src/providers/types.ts), ánh xạ thật ở [bsdMapping.ts](backend/src/providers/bsdMapping.ts), DTO và UI thống kê ở mục 2. |
| BR03, BR04 | [fixtureSync.ts](backend/src/sync/fixtureSync.ts) cập nhật và chống trùng. [pipeline.ts](backend/src/sync/pipeline.ts) quyết định gửi bàn thắng/đính chính, xóa cache và phát WebSocket. |
| BR05 | [predictions.ts](backend/src/community/predictions.ts) dùng kết quả 90 phút, khóa kết quả theo phiên bản và cập nhật sổ điểm/huy hiệu khi nguồn sửa. |
| BR06 | [analysis/](backend/src/analysis/) và các tab Phân tích, Dự đoán, Sân đấu hiển thị loại và nguồn thông tin. |
| BR07 | [notify.ts](backend/src/notifications/notify.ts), [reminders.ts](backend/src/notifications/reminders.ts), [outbox.ts](backend/src/notifications/outbox.ts) lọc theo dõi và cài đặt, chống tạo thông báo trùng và hỗ trợ gửi lại. |

### Phi chức năng và nghiệm thu

| ID | Có trong mã | Bằng chứng còn cần |
| --- | --- | --- |
| NFR01 | Cache danh sách và chi tiết. | Đo p95 ≤ 2 giây với 50 phiên đồng thời trong môi trường demo. Ghi riêng ảnh, nguồn bóng đá và AI. |
| NFR02 | Backend phát WebSocket sau khi xử lý. | Đo ≤ 3 giây từ khi backend xử lý xong đến khi màn hình foreground nhận cập nhật, tách độ trễ nguồn. |
| NFR03 | Backoff, đăng ký lại trận khi WS kết nối lại và tải snapshot qua REST. Có kịch bản test snapshot mới nhất ở backend. | Ngắt mạng trên Android, bỏ lỡ nhiều cập nhật, kết nối lại và kiểm tra lịch sử. |
| NFR04 | bcrypt, JWT, phân quyền và khóa nguồn ở backend. Android có cấu hình HTTP riêng cho debug. | Môi trường triển khai cần HTTPS/WSS, thay các giá trị mẫu và kiểm tra quản lý bí mật. Chưa có bằng chứng triển khai HTTPS/WSS trong bản đối chiếu này. |
| NFR05 | Backoff nguồn, cảnh báo dữ liệu cũ, tóm tắt mẫu khi AI lỗi, PostgreSQL giữ dữ liệu đã nhập. | Có kịch bản test lỗi. Cần bằng chứng trải nghiệm khi mất nguồn trong môi trường demo. |
| NFR06 | Có `api_call_log`, quota khi nguồn trả về, giới hạn chat, hỏi đáp và ngân sách giờ cho LLM. | Ghi lượng request thật của giải/mùa đã chọn và thử trong giới hạn gói. |
| NFR07 | Có trạng thái tải, rỗng, lỗi và nhãn biểu đồ. | Kiểm tra vùng chạm, bố cục và độ mượt trên thiết bị mục tiêu. |

## 5. Chạy với dữ liệu thật và kiểm thử bằng mock

1. **Cơ sở dữ liệu.** Ở gốc repo chạy `docker compose up -d`, hoặc dùng PostgreSQL sẵn có với cơ sở dữ liệu riêng cho dự án. Mã dùng driver `pg` và migration PostgreSQL, vì vậy cần PostgreSQL kể cả khi máy đã có MySQL Server. Redis tùy chọn.
2. **Backend.** Trong `backend/`, chạy `npm.cmd ci` trên Windows, tạo `.env` từ [mẫu cấu hình](backend/.env.example) nếu là máy mới rồi thiết lập `DATABASE_URL`. Điền `BSD_API_KEY` và giữ `PITCHAPI_KEY` nếu đã có trong `.env.providers` theo [mẫu](backend/.env.providers.example). Chạy `npm.cmd run dev` hoặc `npm.cmd start`. Kiểm tra `dataMode=bsd` ở `http://localhost:3000/api/meta`.
3. **Android.** Mở `android/` trong Android Studio. Mã hiện tại dùng JDK 17, SDK compile/target 35, min API 26. Bản debug tự tìm IP và cổng backend qua UDP `30303` trên cùng LAN, xác nhận bằng `/health`, rồi dùng chung địa chỉ cho REST và WebSocket. Emulator có URL dự phòng `http://10.0.2.2:3000/`. Tìm phần xử lý trong [LanBackendDiscovery.kt](android/app/src/main/java/vn/btl/fanbongda/data/LanBackendDiscovery.kt) và [lanDiscovery.ts](backend/src/lanDiscovery.ts).
4. **Nếu điện thoại không tới backend.** Thử `http://<IP-LAN>:3000/api/meta` từ trình duyệt điện thoại. Kiểm tra quyền UDP `30303`, TCP cổng backend và thiết lập cách ly thiết bị trên Wi-Fi. Có thể đặt `api.baseUrl` và `api.lanDiscovery=false` trong `android/local.properties`, rồi Sync và Run lại. Discovery dành cho debug HTTP và backend chạy ngoài production. Bản dùng cấu hình [main](android/app/src/main/res/xml/network_security_config.xml) chỉ có ngoại lệ HTTP cho emulator và loopback.
5. **Mở dữ liệu trên Android.** Trong **Khám phá → Giải đấu**, mở một giải và chọn mùa hiện tại hoặc mùa trước. Khi cần kiểm thử với kịch bản cố định, dừng backend và chạy `npm.cmd run demo:mock` trong phiên kiểm thử riêng.

| Việc chỉnh replay | Điểm sửa và tác động |
| --- | --- |
| Tên đội | `TEAM_DEFS` trong [world.ts](backend/src/providers/replay/world.ts). `name` là tên hiển thị, `code` là tên ngắn. Giữ thứ tự vì ID đội được tạo theo vị trí. Tin, lịch và bảng xếp hạng dùng chung đội. |
| Trận kịch bản chính | Provider ID `R-F-2026-8-2`, vòng 8. Dùng mã đội `PNA` gặp `SHU` để tìm nhanh. Mã hiện hiển thị **Machester United – Liverpool** theo đúng chuỗi trong `world.ts`. README vẫn ghi tên cũ **Phương Nam FC – Sông Hồng United**. Đội hình, sân và sự kiện của trận này vẫn là dữ liệu mô phỏng. |
| Giờ khai cuộc | `SCRIPTED_KICKOFF_OFFSET_MS` ở [replayProvider.ts](backend/src/providers/replay/replayProvider.ts) hiện là `3 * 60_000`. Giá trị `0` cho trận bắt đầu ngay khi neo lại replay. Giữ khoảng chờ nếu cần demo dự đoán trước giờ bóng lăn. |
| Tốc độ | `REPLAY_SPEED` mặc định 9. Một phút thi đấu tương ứng `60 / REPLAY_SPEED` giây thật. Tốc độ này điều khiển diễn biến sau giờ khai cuộc. |
| Tỉ số | Trong `scriptedLiveMatch`, sửa các sự kiện `GOAL` của đội nhà hoặc khách. Hiện trận kết thúc 2–1, bàn phút 54 bị VAR hủy. Với các trận sinh tự động, đọc `genScript` và tùy chọn `forceScore`. |
| Chạy lại | Khởi động lại backend sau khi đổi mã. Nút phát lại ở `/admin` dùng mã đã nạp trong tiến trình và neo lại đồng hồ. Mỗi lượt phát lại xóa bình luận, reaction, dự đoán, bình chọn, đánh giá và các dữ liệu replay liên quan của lượt cũ. |

**Nguồn thật.** [bsdProvider.ts](backend/src/providers/bsdProvider.ts) nhập hai mùa, bảng xếp hạng, top 5 ghi bàn và kiến tạo cùng dữ liệu live. [coveredCompetitions.ts](backend/src/providers/coveredCompetitions.ts) liên kết mã giải. [bsdIdentity.ts](backend/src/providers/bsdIdentity.ts) ghép và lưu ID nguồn trong PostgreSQL. Namespace `pitchapi` là khóa nội bộ giữ lại để bảo toàn ID đã lưu. `fixture_provider_links` ghi liên kết trận theo nguồn. Bảng `bsd_season_leaders` phục vụ tab nổi bật. [pitchApi.ts](backend/src/providers/pitchApi.ts) bổ sung tọa độ và dự phòng cho trận đã ghép. Khi vào trang giải, Android truyền `seasonId` để tải đúng mùa.

**Phát lại riêng một trận.** Trong **Diễn biến → Phát lại trận thật**, Android dùng bản ghi đã tải và đồng hồ riêng với tốc độ ×15, ×30 hoặc ×60. Tỉ số trong lúc phát lại chỉ hiển thị nếu các bàn thắng đã lưu khớp với kết quả chính thức. Chế độ này phù hợp khi chỉ cần xem lại một timeline trên một thiết bị. [ArchivedMatchPlayback.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/ArchivedMatchPlayback.kt)

Khi nguồn chỉ có các mùa cũ đã kết thúc, **Hôm nay** mặc định là ngày thi đấu cuối đã đồng bộ, tính theo múi giờ thiết bị. Màn **Yêu thích** lấy kết quả trong 7 ngày tính tới mốc cuối mùa. Nhãn ghi rõ mùa đang xem. Mốc này dùng cho việc duyệt lịch và không thay đổi giờ máy chủ, ngày trận, trạng thái trận, thông báo hoặc quy tắc dự đoán. [seasonCalendar.ts](backend/src/services/seasonCalendar.ts)

**Demo đồng hồ chung.** Dừng tiến trình hiện tại rồi chạy `npm.cmd run demo:archive -- 22:00 30` trong `backend/`. App vào mốc 22:00 giờ Việt Nam ngày cuối mùa đã đồng bộ, tốc độ ×30. Backend dựng trạng thái từ lịch và diễn biến của các trận đã kết thúc trong thời gian thi đấu chính thức. Trận đấu, Chi tiết, Yêu thích, lịch đội và lịch giải nhận cập nhật qua WebSocket. Thông báo có nhãn Demo gửi qua WebSocket khi app mở và tài khoản theo dõi đội hoặc giải đã bật loại thông báo tương ứng. Chọn giờ sớm hơn giờ đá để trình diễn khai cuộc. Điểm và thống kê giữa trận cần snapshot tương ứng. Bảng xếp hạng là bản đã đồng bộ của mùa. Dừng lệnh và chạy lại để đặt mốc mới. [archiveDemo.ts](backend/src/services/archiveDemo.ts)

## 6. Trang chủ và giao diện cầu thủ

### Thứ tự trên trang Trận đấu

Sau khi lọc theo ngày và trạng thái, app chia các trận thành ba mục theo thứ tự **Đội yêu thích → Giải yêu thích → Các trận khác**. Chỉ cần một đội trong trận được theo dõi để trận vào mục đầu. Trận khớp cả đội và giải chỉ xuất hiện một lần ở mục ưu tiên cao hơn. Mỗi mục tiếp tục nhóm theo giải và giữ thứ tự giờ của danh sách gốc. Theo dõi hoặc bỏ theo dõi cập nhật thứ tự ngay. [MatchesScreen.kt](android/app/src/main/java/vn/btl/fanbongda/ui/matches/MatchesScreen.kt)

### Tab Đội hình của một trận đấu

Tab **Đội hình** dùng sơ đồ sân hai nửa để trình bày đội hình của hai đội trong cùng trận. Backend đổi tọa độ và vị trí thủ môn từ PitchAPI thành `grid` dùng chung với Android. Bản ghi cũ có thể dùng sơ đồ chiến thuật và thứ tự đội hình khi đủ thông tin. Khi chưa đủ thông tin để bố trí sân, app hiện danh sách đã có. [pitchApi.ts](backend/src/providers/pitchApi.ts)

| Thứ tự trên màn hình | Nội dung |
| --- | --- |
| 1. Đội hình xuất phát | Cầu thủ đá chính có tên, số áo, ảnh nếu có và điểm. Trước trận, điểm lấy từ lần ra sân gần nhất đã đồng bộ. Trong trận và sau trận, hiển thị điểm của trận đang xem. Dấu “–” biểu thị thiếu điểm. |
| 2. Cầu thủ dự bị | Dùng hai tab tên đội bên dưới sơ đồ để xem danh sách dự bị của đội được chọn. |
| 3. Cầu thủ vắng mặt | [bsdProvider.ts](backend/src/providers/bsdProvider.ts) lấy danh sách từ `unavailable_players` của trận. App hiển thị theo đội, lý do và tình trạng chưa chắc ra sân khi có. |

Điểm trong trận được tải lại khi WebSocket báo phiên bản mới. Chạm cầu thủ mở hồ sơ hoặc thẻ thông tin nếu hồ sơ chưa đồng bộ. Lý do vắng mặt phổ biến có bản dịch tiếng Việt. Backend lấy thông tin vắng mặt khi mở tab và lưu đệm để hạn chế gọi nguồn. [LineupsTab.kt](android/app/src/main/java/vn/btl/fanbongda/ui/match/LineupsTab.kt), [players.ts](backend/src/services/players.ts), [fixtureAbsences.ts](backend/src/services/fixtureAbsences.ts).

Các danh sách cầu thủ dùng [PlayerListItem.kt](android/app/src/main/java/vn/btl/fanbongda/ui/common/PlayerListItem.kt) để hiện ảnh, tên, số áo, vị trí và đội khi có. Tab **Cầu thủ nổi bật** của giải gọi `GET /api/competitions/:id/standout` cho mùa đang hiển thị. Thành tích của đội hoặc giải được tổng hợp theo cầu thủ và đội từ các trận đã kết thúc có thống kê trong PostgreSQL. [standoutPlayers.ts](backend/src/services/standoutPlayers.ts)

## 7. Kiểm thử và việc bàn giao còn lại

| Test backend | Kịch bản đã viết trong nguồn |
| --- | --- |
| [api.test.ts](backend/test/api.test.ts) | 6 ca cho REST, xác thực, yêu thích, thông báo, lịch/tìm kiếm và bản tin WebSocket. |
| [bsd.test.ts](backend/test/bsd.test.ts) | Kiểm tra giữ ID trận khi ghép BSD, lưu bảng xếp hạng, cầu thủ dẫn đầu và dự phòng PitchAPI khi BSD trả `429`. |
| [fixture_duplicates.test.ts](backend/test/fixture_duplicates.test.ts) | Kiểm tra hợp nhất lịch trùng từ hai nguồn, giữ ID PitchAPI, giữ trận lượt về và chạy lại đối chiếu an toàn. |
| [catch_up.test.ts](backend/test/catch_up.test.ts) | Kiểm tra khôi phục kết quả, đổi lịch theo ID và giữ mốc cũ khi một giải gặp lỗi. |
| [player_history.test.ts](backend/test/player_history.test.ts) | Kiểm tra đối đầu đổi sân, ghép trận, hồ sơ và phân trang lịch sử thi đấu. |
| [replay.test.ts](backend/test/replay.test.ts) | 7 ca cho phát lại cả trận, VAR, đính chính, thông báo, phân tích và bảng xếp hạng. |
| [scenarios.test.ts](backend/test/scenarios.test.ts) | 17 ca cho nghiệp vụ chống trùng, đổi lịch, dữ liệu thiếu, lỗi nguồn/AI và snapshot. |
| [p1.test.ts](backend/test/p1.test.ts) | 17 ca cho dự đoán, điểm, bình chọn, chat, hỏi đáp, điểm và theo dõi cầu thủ. |
| [notion_p2.test.ts](backend/test/notion_p2.test.ts) | 8 ca cho tin, đánh giá và tính nhất quán của tọa độ mẫu. |

Bản v5 đạt 59/59 ca kiểm thử backend. Đã xác minh với dữ liệu thật rằng lịch chỉ hiển thị một trận Chelsea – Liverpool FC ngày 05/12/2026 và bản ghi chính có cả ID BSD lẫn PitchAPI. Bảng xếp hạng C1 và BXH tạm tính La Liga đã được kiểm tra ở bản v4. Đối đầu và hồ sơ mở rộng có kiểm thử tích hợp với phản hồi theo đặc tả nguồn. Độ phủ hồ sơ vẫn tùy giải, mùa và gói API.

Khi chạy `npm.cmd test`, cấu hình `TEST_DATABASE_URL` trỏ tới PostgreSQL test riêng, mặc định `fanthethao_test`. Helper kiểm thử **xóa schema `public` của cơ sở dữ liệu đích** để tạo lại migration. [setup-env.ts](backend/test/setup-env.ts), [helpers.ts](backend/test/helpers.ts), [package.json](backend/package.json).

Thứ tự hoàn tất bàn giao đề xuất theo tiêu chí mục 10–11 của đặc tả:

1. Ghi lại một giải/mùa thật hoạt động, phạm vi dữ liệu có hoặc thiếu, thời điểm và tài khoản/gói dùng để kiểm chứng. Lưu ví dụ phản hồi đã bỏ thông tin bí mật.
2. Kiểm chứng đồng hồ demo trên điện thoại với trận thật cuối mùa, gồm chuyển trạng thái, cập nhật timeline và thông báo. Kiểm tra riêng FCM nền trong chế độ dữ liệu thật và khả năng nối lại WebSocket sau mất mạng.
3. Chạy lại test backend trên database riêng, đo NFR01/NFR02 và rà lỗi hiển thị trên các kích thước Android chọn nghiệm thu. Thư mục nguồn Android hiện chưa có bộ test tự động được bàn giao.
4. Cập nhật kịch bản trong README theo trận thật chọn để trình bày. Chuẩn bị APK bàn giao riêng với địa chỉ backend đã thống nhất. APK debug trong thư mục build là đầu ra cục bộ.
5. Chỉ mở rộng FR14 P2, tọa độ thật, tracking nâng cao, môn thể thao khác hoặc bình luận chuyên gia khi có nguồn và phạm vi được chốt. Video trực tiếp, giao dịch tiền thật và thuật toán tự chấm điểm cầu thủ nằm ngoài phạm vi đặc tả.

**Nguồn tra cứu.** Đặc tả xác định mục tiêu nghiệm thu. Mã nguồn, migration và test xác định trạng thái của bản hiện tại. README chứa lệnh chạy và kịch bản demo. Khi mở rộng dự án, cập nhật bảng đối chiếu, điểm vào file và bằng chứng nghiệm thu ở đây cùng với thay đổi.
