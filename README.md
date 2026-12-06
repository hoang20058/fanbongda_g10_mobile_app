# Fan Bóng Đá — BTL Phát triển ứng dụng di động

**Bản v3** · [Tình trạng triển khai và tài liệu bàn giao](PROJECT_MASTER.md)

Ứng dụng cho người hâm mộ bóng đá: lịch thi đấu, kết quả, diễn biến trực tiếp, thống kê, đội bóng, giải đấu, theo dõi yêu thích, thông báo và diễn giải thống kê bằng tiếng Việt. Mã nguồn bám theo **Đặc tả BTL v1.0 (21/11/2026)** và trang Notion "Mobile app". Bản này hoàn thành phạm vi **P0, P1**,
các ý tưởng còn lại của Notion (**tin tức tổng hợp**, **thông báo tin tức**, **đánh giá trận của người hâm mộ**) và phần
**P2 trực quan hóa** (sơ đồ cú sút, heatmap, theo dõi trên sân theo sự kiện). Tọa độ thật hiện khi PitchAPI có dữ liệu cho trận.

```
fanthethao/
├── android/            App Android — Kotlin + Jetpack Compose (mở bằng Android Studio)
├── backend/            Node.js + TypeScript + Express + PostgreSQL + WebSocket
│   ├── src/
│   │   ├── providers/  PitchAPI, Soccer Data, API-Football cũ và nguồn mô phỏng để kiểm thử
│   │   ├── sync/       Worker đồng bộ: chuẩn hóa, đối chiếu, chống trùng, VAR hủy bàn…
│   │   ├── analysis/   Tóm tắt, hỏi đáp thống kê, nhận định trước trận; LLM tùy chọn có kiểm tra số liệu
│   │   ├── community/  Thảo luận + reaction, dự đoán tỉ số, bình chọn, điểm & huy hiệu (P1), đánh giá trận (Notion)
│   │   ├── news/       Tin tức tổng hợp: đọc RSS, gắn đội, bản tin mô phỏng, thông báo tin (Notion mục 4–5)
│   │   ├── notifications/  Thông báo theo dõi, nhắc trước trận, outbox, FCM
│   │   ├── routes/     REST API (công khai, tài khoản, quản trị)
│   │   └── ws/         WebSocket Gateway
│   ├── public/admin.html   Trang quản trị tối giản
│   └── test/           64 bài kiểm thử backend (REST, WebSocket, nghiệp vụ và adapter nguồn cũ)
└── docker-compose.yml  PostgreSQL 16 + Redis 7
```

---

## 1. Chuẩn bị

| Cần có | Ghi chú |
|---|---|
| Node.js 20 trở lên | `node -v` |
| PostgreSQL 14 trở lên | Dễ nhất là dùng Docker Desktop (`docker compose`) |
| Android Studio (Ladybug 2024.2 trở lên) | Có sẵn Android SDK 35 và máy ảo Android |
| Redis | **Tùy chọn.** Không có thì backend dùng cache trong bộ nhớ |

## 2. Chạy backend với dữ liệu thật

```bash
# (1) Bật PostgreSQL + Redis bằng Docker, đứng ở thư mục fanthethao/
docker compose up -d

# (2) Cài và chạy backend
cd backend
npm install
cp .env.example .env        # Windows: copy .env.example .env
cp .env.providers.example .env.providers  # Windows: copy .env.providers.example .env.providers
# Điền PITCHAPI_KEY và SOCCER_DATA_KEY vào .env.providers trước khi chạy
npm run dev
```

Thành công khi thấy dòng log:
`Backend chạy tại http://localhost:3000 | dữ liệu: pitchapi | cache: redis | push: WebSocket`

Mở thử `http://localhost:3000/api/meta`. Backend tự tạo bảng (migration) và tài khoản quản trị mặc định
`admin@fanthethao.local` / `admin123`, xem trong `.env`.

> **Không dùng Docker?** Tự cài PostgreSQL, tạo user `fan` (mật khẩu `fan`) và database `fanthethao`,
> hoặc sửa `DATABASE_URL` trong `.env`.

### 2.1. Cấu hình PitchAPI và Soccer Data

1. Bật PostgreSQL và chạy `npm.cmd ci` từ thư mục `backend` nếu chưa cài thư viện.
2. Mở `backend/.env.providers`, hoặc tạo file từ [mẫu cấu hình](backend/.env.providers.example) nếu chưa có.
   Điền `PITCHAPI_KEY` từ PitchAPI và `SOCCER_DATA_KEY` từ Soccer Data (`soccer-data.co`). Git bỏ qua file chứa key.
3. Dừng tiến trình backend cũ bằng **Ctrl+C** rồi chạy `npm.cmd run dev` trong `backend`. `npm.cmd start` chạy cùng
   luồng dữ liệu trong chế độ không theo dõi thay đổi mã nguồn. Có thể dùng `demo:real` để chọn nguồn này tường minh.
4. Kiểm tra `http://localhost:3000/api/meta` có `dataMode` là `pitchapi`. Đợi lịch tải xong, rồi chọn ngày có trận
   trong app. Trang `/admin` cho biết trạng thái đồng bộ và hạn mức nguồn.

Backend lấy mùa hiện tại và mùa ngay trước đó của **Premier League**, **La Liga**, **Bundesliga** và
**UEFA Champions League (C1)**. Trong **Khám phá → Giải đấu**, mở một giải rồi chọn mùa bằng hai nút ở đầu trang.
Lịch, bảng xếp hạng, đội bóng và cầu thủ nổi bật dùng mùa đang chọn. Khi mở giải, app chọn mùa hiện tại.
Mã hai nguồn cho từng giải nằm trong `backend/src/providers/coveredCompetitions.ts`.
[Tài liệu PitchAPI](https://pitchapi.dev/docs) · [Tài liệu Soccer Data](https://soccer-data.co/docs)

PitchAPI cung cấp lịch, trạng thái, tỉ số, đội hình, diễn biến và thống kê. Sơ đồ sút và heatmap phụ thuộc dữ liệu từng trận.
Backend bổ sung ảnh và thông tin cầu thủ theo nhóm nhỏ rồi dùng chung hồ sơ cho đội hình, dự bị, danh sách đội và cầu thủ nổi bật.
Tab **Đội hình** hiển thị sơ đồ của hai đội, điểm trận gần nhất đã đồng bộ trước giờ đá và điểm trận hiện tại khi nguồn cung cấp.
Mặc định backend kiểm tra các trận đang đá theo chu kỳ 60 giây và gửi thay đổi về app qua WebSocket.
Soccer Data cung cấp bảng xếp hạng nếu ghép được đội. Khi PitchAPI hết hạn mức, lỗi tạm thời hoặc trả trạng thái cũ,
Soccer Data có thể bổ sung tỉ số, trạng thái và thống kê đội cho trận gần giờ đá hoặc mới kết thúc. Backend cần đã tải
lịch PitchAPI và ghép đúng mùa, giờ đá và hai đội. Diễn biến và thông báo bàn thắng tiếp tục dựa trên timeline PitchAPI.
Tab **Không ra sân** lấy báo cáo chấn thương hoặc treo giò còn hiệu lực từ Soccer Data cho trận gần giờ đá. Danh sách
đội hình đã xác nhận được ưu tiên khi đối chiếu. Dữ liệu thiếu được hiển thị theo trạng thái của nguồn.

Thống kê cầu thủ được bổ sung dần từ các trận đã kết thúc. Tab **Cầu thủ nổi bật** chọn tối đa một người cho mỗi hạng mục
ghi bàn, kiến tạo và điểm trung bình, dựa trên số trận đã đồng bộ. Khi Soccer Data hết hạn mức ngày, bảng xếp hạng chưa lưu
sẽ hiện trạng thái chờ dữ liệu và được thử tải lại ở các lượt đồng bộ sau.

## 3. Chạy app Android

1. Android Studio → **File › Open** → chọn thư mục `fanthethao/android` → chờ **Gradle Sync**.
2. Chọn máy ảo (API 26 trở lên, khuyên dùng API 34–35) → bấm **Run ▶**.
3. Máy ảo gọi backend qua địa chỉ `http://10.0.2.2:3000/`. Địa chỉ này đã đặt sẵn trong `android/gradle.properties`.

**Chạy trên điện thoại thật:** bật backend bằng `npm.cmd run dev` rồi cài bản **debug**. Điện thoại và máy tính
dùng cùng mạng LAN. App tự tìm backend qua UDP `30303` và dùng IP tìm được cho cả REST và WebSocket. Windows Firewall
cần cho phép UDP `30303` và TCP cổng backend (mặc định `3000`) trên mạng riêng.

Nếu Wi-Fi chặn broadcast nhưng vẫn cho phép hai thiết bị kết nối trực tiếp, có thể đặt URL cố định trong
`android/local.properties` rồi Sync và Run lại. Thay IP ví dụ bằng IPv4 LAN của máy chạy backend.

```
api.baseUrl=http://192.168.1.10:3000/
api.lanDiscovery=false
```

> Nếu Gradle báo lỗi JDK: vào **Settings › Build, Execution, Deployment › Build Tools › Gradle › Gradle JDK**
> và chọn JDK 17 hoặc 21 (bản *jbr-17/21* có sẵn trong Android Studio). Nếu Studio đề nghị nâng cấp
> Android Gradle Plugin, có thể đồng ý qua *AGP Upgrade Assistant*.

---

## 4. Trình diễn mùa đã lưu và kiểm thử bằng dữ liệu mô phỏng

**Trình diễn theo giờ của mùa thật đã lưu.** Sau khi đồng bộ lịch và diễn biến ngày cuối mùa bằng `demo:legacy`, dừng backend rồi chạy từ thư mục `backend`:

```powershell
npm.cmd run demo:archive -- 22:00 30
```

Hai tham số là giờ Việt Nam và tốc độ. Ví dụ ở ×30, 2 giây thật bằng 1 phút thi đấu. Mở lại app sau khi đổi chế độ. Nếu muốn minh họa thông báo khai cuộc, chọn giờ sớm hơn giờ đá vài phút và dùng tốc độ thấp để có thời gian mở app. Đăng nhập, theo dõi đội hoặc giải và bật loại thông báo muốn trình diễn.

Các trận kết thúc trong 90 phút có diễn biến đã lưu cùng chuyển trạng thái theo đồng hồ demo. Backend dùng PostgreSQL và WebSocket. Điểm, tỉ số và thống kê giữa trận phụ thuộc dữ liệu đã lưu. Nếu chỉ có thống kê chung cuộc thì hiện khi kết thúc; mốc nghỉ giữa hiệp và bù giờ được dựng theo dữ liệu có sẵn. Những trận thiếu timeline vẫn có thể xem dưới dạng kết quả lưu trữ. Thông báo demo gửi qua WebSocket khi app mở. Dừng lệnh và chạy lại để đổi giờ hoặc bắt đầu lại phiên.

**Đổi nhanh giữa dữ liệu mô phỏng và dữ liệu thật (PowerShell):**

```powershell
cd D:\JJin\Lap_trinh\fanthethao\backend
npm.cmd run demo:mock       # Dữ liệu mô phỏng, cập nhật mỗi 3 giây
```

Để đổi sang dữ liệu thật: nhấn **Ctrl+C** dừng backend, rồi chạy:

```powershell
npm.cmd run demo:real       # PitchAPI + Soccer Data
```

Để quay lại mô phỏng: **Ctrl+C** rồi `npm.cmd run demo:mock`. Chỉ chạy một backend tại một thời điểm.
Hai lệnh chọn nguồn cho lần chạy hiện tại, không sửa `.env`, không lưu lựa chọn vào PowerShell và không dùng
chế độ watch. Dữ liệu thật dùng thông tin kết nối, key, giải/mùa và chu kỳ đã cấu hình; mô phỏng luôn cập nhật
trận mỗi 3 giây, lịch và tin mỗi 30 giây. Cache lịch được phân biệt theo nguồn.

Sau mỗi lần đổi, đóng hẳn app trên điện thoại (buộc dừng nếu cần) rồi mở lại để tải nguồn mới; không cần build
lại Android. Nếu dùng URL cố định, giữ nguyên địa chỉ backend trong `local.properties`. Ở chế độ mô phỏng chọn **Hôm nay**; ở chế độ
thật chọn ngày có trận thuộc mùa đã đồng bộ. Có thể kiểm tra nguồn tại `http://localhost:3000/api/meta`,
trường `dataMode` có giá trị `replay`, `pitchapi` hoặc `api-football`.

Trình diễn dùng dữ liệu thật theo lịch thi đấu hoặc đồng hồ của mùa đã lưu. Dùng `demo:mock` trong phiên kiểm thử
khi cần kiểm tra dự đoán, VAR và thông báo theo kịch bản cố định. Mỗi lần khởi động mô phỏng sẽ phát lại từ đầu và xóa
dữ liệu cộng đồng của lượt mô phỏng trước như ghi chú bên dưới.

Trong phiên kiểm thử `demo:mock`, backend sinh một giải và một cúp **hư cấu**. App luôn hiện dải nhãn
**"Dữ liệu mô phỏng — chế độ phát lại"** đúng yêu cầu mục 10. Mỗi lần khởi động backend, hoặc khi bấm
*"Phát lại dữ liệu mô phỏng từ đầu"* ở trang quản trị, dòng thời gian được neo lại theo giờ hiện tại:

| Trận (Vòng 8, giải VĐ Mô phỏng) | Thời điểm | Dùng để demo |
|---|---|---|
| Phương Nam FC – Sông Hồng United | bắt đầu sau **3 phút**, đá xong trong ~11 phút (tốc độ ×9) | Dự đoán tỉ số trước giờ bóng lăn, trực tiếp, thông báo, VAR, thẻ đỏ, tóm tắt, thảo luận, bình chọn |
| Cao Nguyên FC – Hải Cảng FC | +17 phút | **Nhắc trước 15 phút**, rồi đá trực tiếp |
| Phố Biển FC – Cố Đô FC | +20 phút → **đổi lịch** sang +45 phút | Lập lại lịch nhắc khi giờ thi đấu đổi |
| Miền Tây FC – Sao Bắc FC | đã đá cách đây 3 giờ | Kết quả, thống kê đầy đủ |

Các tình huống trong trận trực tiếp: bàn 12' → thẻ vàng 23' → bàn gỡ 31' (**nguồn gửi trùng 2 lần**, rồi
**sửa phút 31 → 32**) → nghỉ giữa hiệp (tạo *tóm tắt hiệp 1*) → bàn 54' → **VAR kiểm tra 55'** →
**VAR hủy bàn 56' (việt vị)**, tỉ số về 1-1 và có thông báo đính chính → thẻ vàng thứ hai 74' (thẻ đỏ) →
penalty 81' → kết thúc 2-1 (tạo *tóm tắt kết thúc trận*). Ngoài ra còn có trận hoãn (vòng 6), trận cúp bị
hủy, trận cúp kết thúc bằng luân lưu, và mùa 2025 *thiếu thống kê/đội hình* để minh họa trạng thái "chưa có dữ liệu".

**Các bước gợi ý:**
1. Mở app → tab **Trận đấu** (lọc theo ngày và trạng thái) → **Cá nhân › Đăng ký**.
2. Màn **Chọn mục yêu thích**: bấm ★ cho *Phương Nam FC* và *Cao Nguyên FC* → **Xong** → cho phép thông báo.
3. Mở `http://localhost:3000/admin` → đăng nhập admin → **Phát lại dữ liệu mô phỏng từ đầu**.
4. Trên app mở trận *Phương Nam FC – Sông Hồng United* → tab **Dự đoán**: nhập tỉ số và lưu **trong 3 phút đầu**
   (sau giờ bóng lăn máy chủ khóa dự đoán). Tab **Phân tích** → *Nhận định trước trận*.
5. Trận bắt đầu: tỉ số và **Diễn biến** tự cập nhật. Bàn bị VAR hủy hiện gạch ngang với nhãn "Đã bị hủy theo cập nhật của nguồn".
6. Tab **Thảo luận**: gửi bình luận, thả cảm xúc ⚽🔥 (đăng nhập bằng 2 máy ảo để thấy tin đến tức thì; nhấn giữ tin nhắn để báo cáo).
   Tab **Dự đoán** → *Cầu thủ được cộng đồng yêu thích*: bình chọn (mở từ khi bắt đầu đến 15 phút sau khi kết thúc).
7. Tab **Phân tích** → *Hỏi đáp thống kê*: "Đội nào tạo nhiều cơ hội hơn?", "xG này có ý nghĩa gì?", "Có tình huống VAR nào không?".
8. Tab **Thống kê** → chạm tên chỉ số để xem giải thích. Tab **Đội hình** → điểm cầu thủ của nguồn → chạm vào cầu thủ để mở **trang cầu thủ**, bấm ★ để theo dõi.
9. Hết trận: tab **Dự đoán** hiện điểm (3/1/0); **Cá nhân** hiện tổng điểm và tiến độ huy hiệu *Fan tích cực* (20 điểm).
10. Tắt Wi-Fi máy ảo vài giây → app báo "Mất kết nối…", bật lại → tự kết nối và tải lại snapshot.
11. Cá nhân › **Cài đặt thông báo**: tắt "Bàn thắng", đổi nhắc trước 30 phút, tắt toàn bộ thông báo.
    Bật **"Tin tức về đội yêu thích"** (mặc định tắt) → khi trận kịch bản kết thúc sẽ có bản tin kết quả và thông báo tin mới.
12. Tab **Sân đấu** của trận kịch bản (P2): khung *Theo dõi trực tiếp* cập nhật theo sự kiện; **Sơ đồ cú sút** (chạm vào
    điểm để xem phút/cầu thủ/kết quả, có danh sách cú sút bằng chữ) và **Heatmap cầu thủ**. Tất cả có nhãn
    *"Dữ liệu mẫu (chế độ demo)"*; số cú sút trên sơ đồ khớp đúng tab Thống kê và thống kê cầu thủ.
13. Hết trận: tab **Đánh giá** mở — chấm 1–5 sao, viết nhận xét ngắn; xem điểm trung bình và phân bố số sao
    (nhấn giữ nhận xét của người khác để báo cáo; 3 báo cáo → tự ẩn; quản trị viên xử lý ở `/admin`).
14. Tab **Tin tức** (thanh dưới): bản tin mô phỏng *trước trận / kết quả / hoãn – hủy* dựng từ dữ liệu trận; mục
    **Đội của tôi** lọc theo đội đang theo dõi; trang đội có thêm tab **Tin tức**.

> Mỗi lần phát lại (khởi động backend hoặc bấm nút ở trang quản trị), dữ liệu cộng đồng của các trận mô phỏng
> (bình luận, reaction, dự đoán, bình chọn, đánh giá, bản tin mô phỏng) được xóa để bắt đầu buổi demo sạch. Dữ liệu cầu thủ mùa 2025 và
> cúp không có điểm đánh giá (nguồn "không chấm điểm") để minh họa trạng thái chưa có dữ liệu.

> Không cấu hình Firebase thì thông báo vẫn hiện khi app đang mở (đi qua WebSocket).
> Muốn nhận thông báo cả khi app đóng, cấu hình FCM theo mục 5.3.

---

## 5. Tính năng tùy chọn (bật bằng `.env`)

### 5.1 Nguồn cũ — API-Football

Chạy `npm.cmd run demo:legacy` để mở dữ liệu cũ theo cấu hình sau.
```
DATA_MODE=api-football
APIFOOTBALL_KEY=<khóa từ dashboard.api-football.com>
APIFOOTBALL_LEAGUES=340:2026        # id giải:mùa, ví dụ V.League 1 = 340, Premier League = 39
POLL_LIVE_SECONDS=60                # chỉnh theo hạn mức gói
```
Đặc tả yêu cầu **kiểm chứng coverage trước**: gói miễn phí giới hạn số request mỗi ngày, và có thể giới hạn
cả mùa giải được truy cập. Hãy kiểm tra trên dashboard của bạn. Trang quản trị hiển thị số lần gọi, lỗi và
hạn mức còn lại. Khi hết hạn mức, app vẫn hiển thị dữ liệu đã lưu kèm cảnh báo "dữ liệu có thể đã cũ".

Với gói Free, chọn mùa được tài khoản cho phép (ví dụ `APIFOOTBALL_LEAGUES=39:2024` để thử Premier League 2024/2025),
rồi chọn ngày có trận trong mùa đó trên app; ngày hiện tại sẽ không có trận của mùa cũ. Khi API từ chối tham số
`ids`, backend tự chuyển sang tải từng trận bằng `id`, ghi nhớ lựa chọn này và giới hạn tối đa 10 request/phút.
Lần đồng bộ đầu có thể mất vài phút; hạn mức 100 request/ngày của gói Free vẫn áp dụng.

### 5.2 Diễn giải bằng AI (LLM)
Backend gọi API kiểu **OpenAI Chat Completions**, nên dùng được nhiều nhà cung cấp:
```
LLM_API_KEY=<khóa>
LLM_BASE_URL=https://api.openai.com/v1           # hoặc endpoint tương thích OpenAI của nhà cung cấp khác
LLM_MODEL=gpt-4o-mini
```
(Ví dụ endpoint tương thích: Groq `https://api.groq.com/openai/v1`, Ollama chạy máy `http://localhost:11434/v1`.
Hãy kiểm tra tài liệu của nhà cung cấp.) AI chỉ được dùng dữ liệu của trận. Câu trả lời có con số **không có
trong dữ liệu** sẽ bị loại. Khi AI lỗi hoặc quá hạn chờ, app hiển thị bản tóm tắt theo mẫu câu kèm lý do.

### 5.3 Push khi app đóng — Firebase Cloud Messaging
1. Firebase Console → tạo project → **Add app › Android**, package `vn.btl.fanbongda`
   → tải `google-services.json` đặt vào `android/app/` → Sync lại Gradle.
2. Project settings › Service accounts → **Generate new private key** → lưu file JSON vào thư mục backend
   → `.env`: `FIREBASE_SERVICE_ACCOUNT=./ten-file.json`.

App tự bật plugin Google Services khi có `google-services.json`. Không có file này thì app vẫn build bình thường.

### 5.4 Tin tức từ báo thật (RSS)

Khi chạy chế độ dữ liệu thật, backend tự đọc RSS của **VnExpress Thể thao** và **BBC Sport Football** mỗi 15 phút
(đổi bằng `NEWS_FEEDS="Tên|URL,Tên|URL"`, `NEWS_POLL_SECONDS`; ghi `NEWS_FEEDS=off` để tắt). Ứng dụng chỉ lưu
**tiêu đề, đoạn tóm tắt ngắn (≤ 280 ký tự) do nguồn đăng, ảnh minh họa và đường dẫn** — người dùng bấm
"Đọc bài đầy đủ" để mở bài gốc. Bài được gắn với đội khi tiêu đề/tóm tắt nhắc tên đội (so khớp không dấu); tên viết
tắt kiểu "MU", "Man Utd" chưa được nhận ra. Lần đọc đầu tiên sau khi khởi động chỉ nạp tin, không gửi thông báo dồn.

---

## 6. Kiểm thử backend

```bash
cd backend
npm test        # cần PostgreSQL; database fanthethao_test được docker compose tạo sẵn
```

64 bài kiểm thử, gồm các kịch bản bắt buộc ở mục 10 và 9 ca kiểm tra adapter API-Football cũ.
cùng sự kiện nhận nhiều lần · nguồn gửi trùng trong một snapshot · sửa phút bàn thắng · bàn thắng bị hủy sau VAR ·
theo dõi chồng lặp chỉ nhận 1 thông báo · tắt từng loại / toàn bộ thông báo · đổi lịch (nhắc lập lại theo giờ mới) ·
hoãn trận · hết hạn mức API · AI quá hạn chờ · AI bịa số liệu · kết nối lại sau khi lỡ nhiều cập nhật ·
phát lại trọn trận kịch bản · REST/WebSocket.
**P1:** khóa dự đoán bằng giờ server (đến giờ / đã bắt đầu / đổi lịch chỉ mở lại khi chưa bắt đầu) · chấm điểm một lần ·
tính lại khi nguồn sửa kết quả · chấm theo tỉ số 90 phút (bỏ hiệp phụ) · trận hoãn/hủy không chấm · cấp và thu hồi huy hiệu ·
cửa sổ bình chọn · giới hạn tần suất/độ dài tin nhắn · tự ẩn khi bị báo cáo · gộp reaction · hỏi đáp "chưa đủ thông tin" ·
AI bịa số bị loại · nhận định không có/có dự đoán của nguồn · điểm cầu thủ null giữ nguyên.
**Notion + P2:** đọc RSS/Atom (bỏ HTML, giải mã ký tự, ảnh) · lần đọc đầu không gửi thông báo dồn · tin mới về đội theo dõi →
chỉ người bật "tin tức" nhận, không trùng · nguồn tin lỗi không làm mất tin cũ · bản tin mô phỏng không ghi bàn bị VAR hủy ·
đánh giá chỉ mở khi trận kết thúc · sửa đánh giá · trung bình và phân bố sao · 3 báo cáo → tự ẩn, không tính điểm, sửa
không tự hiện lại · nguồn không có tọa độ → không vẽ bản đồ · **sơ đồ cú sút khớp thống kê đội, tỉ số và tổng cú sút của
từng cầu thủ ở mọi trận có tọa độ** · cú sút chỉ tới phút hiện tại khi trận đang đá · heatmap đủ cầu thủ ra sân.

---

## 7. Đối chiếu yêu cầu ↔ mã nguồn

| Yêu cầu | Backend | App Android |
|---|---|---|
| FR01 Tài khoản, phiên đăng nhập | `routes/auth.ts`, `auth/auth.ts` (bcrypt, JWT) | `ui/profile/AuthScreens.kt`, `ProfileScreen.kt` |
| FR02 Theo dõi yêu thích | `routes/me.ts` (follows) | ★ ở trang đội/giải, `ui/favorites/` |
| FR03 Cấu hình thông báo (mặc định 15', đổi lịch) | `notifications/reminders.ts`, `outbox.ts` | `NotificationSettingsScreen.kt` (giải thích quyền hệ điều hành) |
| FR04 Lịch và kết quả theo ngày/giải/trạng thái, múi giờ | `GET /api/fixtures` (lưu UTC) | `ui/matches/` |
| FR05 Tìm kiếm đội, giải (không dấu) | `GET /api/search` | `ui/explore/` |
| FR06 Chi tiết trận, cập nhật trực tiếp, mất kết nối | `ws/gateway.ts`, `sync/worker.ts` | `ui/match/`, `data/LiveSocket.kt` |
| FR07 Thống kê, đối đầu, phong độ (nêu phạm vi) | `services/fixtures.ts` | `OverviewTab.kt`, `StatsTab.kt` |
| FR08 Đội bóng, giải đấu, bảng xếp hạng | `routes/public.ts` | `ui/team/`, `ui/competition/` |
| FR10 Giải thích chỉ số | — | `ui/util/MetricGlossary.kt` |
| FR11 Tóm tắt theo phiên bản dữ liệu, dự phòng khi AI lỗi | `analysis/` | `AnalysisTab.kt` |
| FR14 (P0) Câu dễ đọc từ trường đã xác nhận | — | `ui/util/EventText.kt` |
| FR18 Biểu đồ so sánh có số và nhãn | — | `StatsTab.kt` (ComparisonBar) |
| FR02/FR05 (P1) Theo dõi, tìm cầu thủ; người theo dõi cầu thủ nhận thông báo khi cầu thủ ghi bàn/thẻ đỏ (Notion) | `routes/me.ts`, `GET /api/search`, `notifications/notify.ts` | ★ trang cầu thủ, Khám phá, Yêu thích |
| FR08 + Notion mục 3: "Cầu thủ nổi bật" của đội | `GET /api/teams/:id` (standout) | Trang đội › tab Cầu thủ |
| FR09 (P1) Hồ sơ, thống kê, điểm cầu thủ (ghi nguồn, không tự tạo điểm) | `services/players.ts`, `player_match_stats` | `ui/player/`, tab Đội hình |
| FR12 (P1) Hỏi đáp thống kê, nêu thời điểm dữ liệu | `analysis/qa.ts` | tab Phân tích |
| FR13 (P1) Nhận định trước trận; % chỉ từ endpoint dự đoán của nguồn | `analysis/insight.ts` | tab Phân tích |
| FR15 (P1) Phòng thảo luận, reaction, báo cáo, kiểm duyệt | `community/chat.ts`, `routes/admin.ts` | `DiscussionTab.kt`, trang `/admin` |
| FR16 (P1) Dự đoán tỉ số, khóa theo giờ server | `community/predictions.ts` | `PredictionTab.kt` |
| FR17, BR05 (P1) Bình chọn cầu thủ, điểm 3/1/0, huy hiệu 20 điểm, tính lại khi sửa kết quả | `community/votes.ts`, `point_ledger` | `PredictionTab.kt`, Cá nhân |
| Notion mục 4: tổng hợp tin tức từ nguồn tin đáng tin cậy | `news/` (RSS + bản tin mô phỏng), `GET /api/news`, `/api/me/news` | Tab **Tin tức**, `ui/news/`, trang đội › Tin tức |
| Notion mục 5: đăng ký thông báo tin tức | `news/newsService.ts` (`notifyNewsFollowers`), cột `notification_preferences.news` | Cài đặt thông báo › "Tin tức về đội yêu thích"; chạm thông báo mở bài viết |
| Notion mục 6: người hâm mộ đánh giá trận đấu | `community/reviews.ts`, `/api/fixtures/:id/reviews`, kiểm duyệt ở `/admin` | `ReviewsTab.kt` (tab Đánh giá) |
| FR19 (P2) Sơ đồ cú sút, heatmap — chỉ khi có tọa độ; dữ liệu mẫu có nhãn | `providers/pitchApi.ts`, `providers/replay/visuals.ts`, `match_shots`, `player_heatmaps`, `GET /api/fixtures/:id/pitch` | `PitchTab.kt` (tab Sân đấu) |
| FR20 (P2) Theo dõi trận trên sân theo mức dữ liệu có thật | sự kiện + tọa độ (nếu có) qua WebSocket | Khung "Theo dõi trực tiếp" trong tab Sân đấu |
| BR02 Phân biệt 0 / chưa có dữ liệu | `null` xuyên suốt | "Chưa có dữ liệu", ẩn xG khi nguồn không có |
| BR03, BR04 Sửa/hủy sự kiện, chống trùng | `sync/fixtureSync.ts` (dấu vân tay + đối chiếu) | Gạch ngang sự kiện bị hủy |
| BR06 Phân biệt loại thông tin | nguồn và phiên bản lưu trong `analyses` | Nhãn "Nhận xét do AI tạo" / "Tóm tắt theo mẫu câu" |
| BR07 Không gửi trùng khi theo dõi chồng lặp | `notifications/notify.ts` | — |
| NFR04 Không để khóa API trong mobile | khóa ở cấu hình backend, gồm `.env.providers` cho hai nguồn mới | App chỉ gọi backend |
| NFR05, NFR06 Dùng được khi API/AI lỗi; theo dõi hạn mức | `sync/health.ts`, `api_call_log`, giới hạn AI theo giờ | Cảnh báo dữ liệu cũ |
| Quản trị viên | `routes/admin.ts`, `public/admin.html` | — |

**Các giới hạn theo đặc tả**

- *Tọa độ thật cho sơ đồ cú sút/heatmap*: PitchAPI cung cấp theo độ phủ từng trận. Trận thiếu tọa độ hiện trạng thái thiếu dữ liệu.
- *Giải thích chi tiết nguyên nhân phạm lỗi/VAR từ tường thuật (FR14 mức P2)*: nguồn không có tường thuật bằng chữ → giữ timeline cơ bản.
- *Thêm môn thể thao khác (P2)*: đặc tả v1.0 chốt phạm vi bóng đá; mỗi môn cần nguồn dữ liệu riêng.
- *Bình luận của chuyên gia* (Notion mục 4): không có nguồn hợp lệ; ý kiến chuyên gia đến từ bài báo trong mục Tin tức.

---

## 8. Danh sách API chính

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/api/meta` | Chế độ dữ liệu, loại thông báo nguồn hỗ trợ, AI/push đã bật chưa |
| GET | `/api/fixtures?from=&to=&status=` | Trận theo khoảng thời gian (UTC), nhóm theo giải |
| GET | `/api/fixtures/:id` · `/h2h` · `/analysis` | Chi tiết trận · đối đầu và phong độ · tóm tắt |
| GET | `/api/competitions` · `/:id` · `/:id/fixtures` · `/:id/standings` · `/:id/standout` | Chi tiết giải trả hai mùa. Các route theo giải nhận `seasonId` và mặc định chọn mùa hiện tại. |
| GET | `/api/teams/:id` · `/:id/fixtures` | Đội bóng |
| GET | `/api/search?q=` | Tìm đội và giải |
| POST | `/api/auth/register` · `/login` · `/logout` | Tài khoản |
| GET/PUT/DELETE | `/api/me/follows[/:type/:id]`, `/api/me/follows/fixtures` | Yêu thích |
| GET/PUT | `/api/me/notification-preferences` | Cấu hình thông báo |
| POST | `/api/me/devices` | Đăng ký token FCM |
| GET | `/api/players/:id` · `/api/fixtures/:id/players` | Hồ sơ cầu thủ · thống kê và điểm cầu thủ trong trận (P1) |
| POST | `/api/fixtures/:id/ask` | Hỏi đáp thống kê (P1) |
| GET | `/api/fixtures/:id/insight` | Nhận định trước trận + dự đoán của nguồn nếu có (P1) |
| GET/POST | `/api/fixtures/:id/chat` · `/reactions`, `POST /api/chat/messages/:id/report` | Thảo luận, reaction, báo cáo (P1) |
| GET/PUT | `/api/fixtures/:id/prediction` · `/votes`, `PUT /vote` | Dự đoán tỉ số, bình chọn cầu thủ (P1) |
| GET | `/api/me/fan-stats` | Điểm dự đoán và huy hiệu (P1) |
| GET | `/api/news?teamId=&before=` · `/api/news/:id` · `/api/me/news` | Tin tức tổng hợp, tin về đội đang theo dõi (Notion) |
| GET/PUT/DELETE | `/api/fixtures/:id/reviews` · `/review`, `POST /api/reviews/:id/report` | Đánh giá trận của người hâm mộ (Notion) |
| GET | `/api/fixtures/:id/pitch` | Cú sút có tọa độ, heatmap cầu thủ, nhãn nguồn tọa độ (P2) |
| WS | `/ws?token=` | `subscribe`/`unsubscribe` → `fixture_update`, `analysis_ready`, `notification`, `chat_message`, `chat_hidden`, `reactions`, `votes_updated`, `reviews_updated` |
| GET/PATCH/POST | `/api/admin/status` · `/competitions/:id` · `/replay/restart` · `/reports` · `/messages/:id/hide` · `/review-reports` · `/reviews/:id/hide` | Quản trị, kiểm duyệt thảo luận và đánh giá, trạng thái nguồn tin |
