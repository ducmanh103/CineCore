# CineCore — Nền Tảng Đặt Vé & Quản Trị Chuỗi Rạp Chiếu Phim

CineCore là hệ thống đặt vé xem phim trực tuyến và quản lý chuỗi cụm rạp chiếu phim theo kiến trúc **Monorepo**, tối ưu nghiệp vụ chống đặt trùng ghế, bán vé tại quầy POS, soát vé QR, doanh thu đa chiều và trải nghiệm responsive trên mọi thiết bị.

---

## 1. Công Nghệ Sử Dụng

| Thành phần | Công nghệ |
| :--- | :--- |
| **Backend API** | NestJS 11, TypeScript, Prisma 6, Socket.IO (`/seats` real-time), Nodemailer |
| **Cơ sở dữ liệu & Cache** | PostgreSQL 16 (Partial Unique Index chống double-booking), Redis 7 (Lua lock & Security Stamp) |
| **Frontend Web** | React 19, Vite 6, React Router 7, Tailwind CSS 3, Zustand, TanStack Query, Chart.js |
| **Hạ tầng & Triển khai** | Docker Compose (`docker-compose.local.yml` & `docker-compose.prod.yml`), Nginx reverse proxy |

---

## 2. Cấu Trúc Thư Mục Dự Án

```text
CineCore/
├── backend/                 # NestJS 11 API, Prisma schema & seed, Socket.IO, unit tests
│   ├── prisma/              # schema.prisma, migrations, seed.ts
│   └── Dockerfile           # Multi-stage image (migrator & runner)
├── frontend/                # React 19 + Vite + Nginx production config
│   ├── src/                 # Pages (Public, Booking, Auth, Admin CMS), components, utils
│   ├── nginx.conf           # Proxy /api, /uploads, /socket.io & SPA fallback
│   └── Dockerfile
├── scripts/
│   ├── dev-up.mjs           # Script khởi chạy local 1 lệnh (Docker -> Migrate -> Seed -> Dev)
│   ├── postinstall.mjs      # Tự động prisma generate sau npm install
│   └── run-tests.mjs        # Biên dịch TypeScript & chạy 5 test suites (31 test cases)
├── .env.example             # Mẫu cấu hình biến môi trường đầy đủ
├── docker-compose.local.yml # PostgreSQL 16 (5433) + Redis 7 (6379) phục vụ dev
├── docker-compose.prod.yml  # Full-stack Production / Demo (Postgres + Redis + Migrate + Backend + Nginx)
└── package.json             # NPM Workspaces scripts
```

---

## 3. Tính Năng Nghiệp Vụ & Kiến Trúc Trọng Tâm

### 3.1. Đặt Vé Trực Tuyến & Zero Overbooking
- **Khóa ghế ở bước Checkout (TTL 6 phút):** Ghế chỉ khóa khi tạo đơn thanh toán (`BOOKING_HOLD_TTL_SECONDS=360`) qua Redis Lua script kết hợp Partial Unique Index PostgreSQL (`WHERE status IN ('PENDING', 'BOOKED', 'CHECKED_IN')`).
- **Ràng buộc 1 User = 1 Đơn Pending:** Tạo đơn thanh toán mới sẽ tự hủy đơn giữ chỗ cũ chưa thanh toán của chính user đó, nhả ghế, hoàn tồn kho combo và hoàn điểm thưởng ngay lập tức.
- **3 Quy tắc chống ghế lẻ CGV/Lotte:** Cấm bỏ trống 1 ghế sát biên/lối đi, cấm bỏ trống 1 ghế kẹp giữa, nhưng mở ngoại lệ cho khe đúng 2 ghế kẹp sẵn.
- **Bỏ qua luật ghế lẻ tại quầy POS:** Tài khoản `STAFF` / `THEATER_MANAGER` / `ADMIN` bán vé tại `/admin/pos` được phép bán vét ghế đơn lẻ còn trống.
- **Vé điện tử QR HMAC-SHA256 & Gmail:** Tạo mã QR có chữ ký HMAC chống giả mạo và gửi email vé điện tử kèm QR qua Gmail SMTP (`DEV_PREVIEW` khi chưa điền SMTP).

### 3.2. Doanh Thu, F&B, Loyalty & Điều Hành Chuỗi Rạp
- **Bảng giá động (Dynamic Pricing):** Tính giá theo ngày thường / Thứ 4 / cuối tuần / ngày lễ, khung giờ chiếu, loại phòng (`2D`, `3D`, `IMAX`, `4DX`...) và đối tượng (`ADULT`, `U22`, `CHILD`, `SENIOR`).
- **Quầy Bắp Nước F&B & Tồn kho theo rạp:** Trừ kho an toàn trong transaction và quản lý trạng thái giao nhận tại quầy (`PENDING` → `PREPARING` → `PICKED_UP`).
- **Thành viên Loyalty:** Hạng `MEMBER / U22 / VIP / VVIP`, đổi điểm tối đa 50% đơn hàng, tự hoàn điểm khi hủy vé và tích điểm khi soát vé `CHECKED_IN`.
- **Admin CMS & Phân quyền cụm rạp:** Khóa phạm vi thao tác của `THEATER_MANAGER` và `STAFF` theo `theaterId`; hỗ trợ **Visual Seat Map Designer**, **Xếp lịch hàng loạt**, **Hủy suất chiếu khẩn cấp hoàn tiền hàng loạt**, **Mở/Chốt ca thu ngân POS & đối soát lệch quỹ**, **Báo cáo doanh thu / tỷ lệ lấp đầy / RevPAS** và **Xuất CSV / Excel (`.xls`)**.

### 3.3. Bảo Mật, Giao Diện Responsive & Điều Hướng
- Mã hóa PII (`fullName`, `email`) bằng **AES-256-GCM** kèm Blind Index **HMAC-SHA256** (`emailHash`).
- 2FA OTP Telegram cho tài khoản `ADMIN`, Security Stamp thu hồi JWT tức thì qua Redis.
- Thanh toán **VNPay Sandbox** dùng chữ ký `HMAC-SHA512` (`crypto.timingSafeEqual`), IPN idempotent và chống Late Payment Overbooking.
- Giao diện hỗ trợ responsive từ mobile (`360px`/`375px`), tablet (`768px`) đến desktop (`1024px`/`1280px+`), đầy đủ trang danh sách cụm rạp (`/theaters`), trang `404` và đồng bộ lịch sử `Back` / bộ lọc URL hai chiều.

---

## 4. Hướng Dẫn Khởi Chạy Dự Án

### Yêu Cầu Hệ Thống
- **Node.js** `>= 20.x` và **npm** `>= 10.x` (cho Cách 1 và Cách 2).
- **Docker** (Docker Desktop trên Windows/macOS hoặc Docker Engine + Compose plugin trên Linux — cho Cách 1 và Cách 3).

---

### Cách 1: Chạy Dev Local Đầy Đủ PostgreSQL & Redis (Khuyên dùng)

Chỉ cần 2 lệnh (không cần tự tay gõ các bước migrate hay seed):

```bash
# 1. Cài dependencies toàn monorepo (tự động chạy prisma generate sau khi cài)
npm install

# 2. Một lệnh khởi chạy toàn bộ:
#    Tự tạo .env từ .env.example (nếu chưa có) -> bật Docker Postgres & Redis -> đợi DB -> migrate deploy -> auto-seed nếu trống -> bật Backend + Frontend
npm run up
```

**Khi muốn tắt:**
- Nhấn `Ctrl + C` ở terminal đang chạy để dừng Backend & Frontend.
- Chạy `npm run docker:down` nếu muốn dừng luôn container PostgreSQL & Redis.

---

### Cách 2: Chạy Dev Không Dùng Docker

- **Chế độ nhanh in-memory fallback** (không cần PostgreSQL hay Redis, phù hợp test nhanh giao diện/luồng cơ bản):
  ```bash
  npm install
  npm run dev
  ```
- **Hoặc dùng PostgreSQL + Redis cài sẵn trên máy / Cloud DB (Neon, Supabase, Upstash...):**
  1. Tạo `.env` từ `.env.example` và điền `DATABASE_URL`, `REDIS_HOST`/`REDIS_URL`.
  2. Chạy:
     ```bash
     npm install
     npm run up -- --no-docker
     ```

---

### Cách 3: Chạy Full-Stack Production / Demo Khách Hàng / Deploy VPS (1 Lệnh Docker)

Trên máy chưa cài Node.js hoặc trên server VPS, chỉ cần có Docker:

```bash
# 1. Tạo .env (tùy chọn chỉnh PORT, Domain, VNPay, Gmail SMTP, Telegram...)
# Linux/macOS/Git Bash:
cp .env.example .env
# Windows PowerShell:
Copy-Item .env.example .env

# 2. Build & chạy toàn bộ stack: Postgres -> Redis -> Auto Migrate & Seed -> Backend NestJS -> Frontend Nginx
docker compose -f docker-compose.prod.yml up -d --build
```

Hoặc dùng script rút gọn:
```bash
npm run docker:prod:up
```

**Dừng hệ thống production:**
```bash
npm run docker:prod:down
```
*(Nếu muốn xóa luôn dữ liệu DB/Redis/uploads cũ để chạy lại sạch từ đầu: `docker compose -f docker-compose.prod.yml down -v`)*

> **Ghi chú:** Dự án tách `docker-compose.local.yml` (chỉ chạy DB + Redis để dev NestJS/Vite hot-reload ngoài host) và `docker-compose.prod.yml` (đóng gói chạy full-stack có sẵn `migrate` container và Nginx cổng `80`).

---

## 5. Địa Chỉ Truy Cập Sau Khi Chạy

| Dịch vụ | Chạy Dev Local (`npm run up` / `npm run dev`) | Chạy Docker Production (`docker-compose.prod.yml`) |
| :--- | :--- | :--- |
| **Giao diện Web** | `http://localhost:5173` | `http://localhost` *(cổng cấu hình bởi `APP_PORT`, mặc định `80`)* |
| **Backend API** | `http://localhost:3000/api` | `http://localhost/api` |
| **Health Check** | `http://localhost:3000/api/health` | `http://localhost/api/health` |
| **Swagger Docs** | `http://localhost:3000/api/docs` | `http://localhost/api/docs` *(khi `ENABLE_SWAGGER=true`)* |

---

## 6. Tài Khoản Thử Nghiệm (Auto-Seed)

Khi database rỗng, hệ thống tự động tạo 4 tài khoản mẫu sau:

| Vai Trò | Tên Đăng Nhập | Mật Khẩu | Xác Thực | Phạm Vi Quyền Hạn |
| :--- | :--- | :--- | :--- | :--- |
| **Quản trị viên (`ADMIN`)** | `admin` | `Admin@123` hoặc `Admin@123456` | 2FA OTP Telegram *(xem ghi chú bên dưới)* | Toàn quyền chuỗi rạp, phân quyền nhân sự, bảng giá động, hoàn tiền, xuất báo cáo |
| **Quản lý cụm rạp (`THEATER_MANAGER`)** | `manager1` | `Manager@123456` | Đăng nhập trực tiếp | Quản lý phòng, sơ đồ ghế, lịch chiếu, hủy khẩn cấp, POS, F&B & báo cáo cụm rạp #1 |
| **Nhân viên quầy (`STAFF`)** | `staff1` | `Staff@123456` | Đăng nhập trực tiếp | Mở/chốt ca POS, bán vé quầy, soát vé QR, giao bắp nước thuộc cụm rạp #1 |
| **Khách hàng (`CUSTOMER`)** | `customer1` | `Customer@123456` | Đăng nhập trực tiếp | Đặt vé, chọn ghế, đổi điểm Loyalty, xem vé QR & nhận vé Gmail |

### Lấy mã OTP 2FA khi đăng nhập tài khoản `admin`:
- **Môi trường Dev (`NODE_ENV` khác `production`):** Có thể nhập trực tiếp mã test **`123456`** hoặc xem mã OTP 6 số ngẫu nhiên in trong terminal của Backend.
- **Môi trường Production (`docker-compose.prod.yml`):** Mã OTP 6 số được gửi về **Telegram Bot** (nếu đã cấu hình `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID`), hoặc xem trực tiếp trong log backend bằng lệnh:
  ```bash
  docker compose -f docker-compose.prod.yml logs -f backend
  ```

---

## 7. Cấu Hình Biến Môi Trường (`.env`)

Xem chi tiết toàn bộ biến mẫu trong [`.env.example`](file:///d:/codebase/CineCore/.env.example). Các nhóm quan trọng gồm:

| Nhóm cấu hình | Biến môi trường tiêu biểu | Ghi chú |
| :--- | :--- | :--- |
| **App & URL** | `PORT`, `FRONTEND_URL`, `CORS_ORIGINS`, `APP_PORT`, `ENABLE_SWAGGER` | Khi deploy thật, đổi `FRONTEND_URL`, `CORS_ORIGINS`, `VNPAY_RETURN_URL` sang domain/IP thật |
| **PostgreSQL & Redis** | `DATABASE_URL`, `POSTGRES_*`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | Mặc định khớp `docker-compose.local.yml` (cổng PG `5433`, Redis `6379`) |
| **Bảo mật & Mã hóa** | `JWT_SECRET`, `JWT_REFRESH_SECRET`, `PII_ENCRYPTION_KEY` (64 ký tự hex), `PII_BLIND_INDEX_SALT`, `QR_SIGNING_SECRET` | **Bắt buộc thay chuỗi ngẫu nhiên mới** trước khi đưa lên Production |
| **Thanh toán VNPay** | `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_URL`, `VNPAY_RETURN_URL` | Khi dùng VNPay Sandbox thật, điền đủ TMN Code & Hash Secret |
| **Gmail SMTP & 2FA** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Dùng Google App Password 16 ký tự cho `SMTP_PASS` |
| **Seed & AI** | `AUTO_SEED_DEMO`, `GEMINI_API_KEY` | `AUTO_SEED_DEMO=true` chỉ seed khi bảng User đang trống (`--if-empty`) |

---

## 8. Bảng Lệnh Hữu Ích & Kiểm Thử

| Lệnh | Tác dụng |
| :--- | :--- |
| `npm run up` | Khởi chạy toàn bộ môi trường dev (Docker DB/Redis + Migrate + Seed + Backend + Frontend) |
| `npm run dev` | Chỉ chạy Backend + Frontend (hỗ trợ fallback in-memory nếu không bật DB) |
| `npm run db:setup` | Chỉ bật Docker Postgres/Redis + migrate + seed (chưa mở dev server) |
| `npm run build` | Build kiểm tra TypeScript & Vite (`nest build` + `tsc -b && vite build`) |
| `npm test` | Biên dịch backend và chạy **5 test suites (31 tests)** cho Phase 1–4 & kiểm tra ghế lẻ |
| `npm run prisma:studio` | Mở giao diện quản lý dữ liệu Prisma Studio |
| `npm run prisma:migrate` | Tạo/áp dụng migration mới khi chỉnh sửa `backend/prisma/schema.prisma` |
| `npm run prisma:seed` | Chạy lại seed dữ liệu mẫu thủ công |
| `npm run docker:up` / `npm run docker:down` | Bật/tắt PostgreSQL & Redis local (`docker-compose.local.yml`) |
| `npm run docker:prod:up` / `npm run docker:prod:down` | Bật/tắt full-stack Production Docker (`docker-compose.prod.yml`) |

---

## 9. Xử Lý Sự Cố Thường Gặp

- **Lỗi `Không tìm thấy "docker compose"` hoặc không kết nối được Postgres port `5433`:** Hãy mở **Docker Desktop** trước khi chạy `npm run up`, hoặc chạy `npm run dev` (không cần Docker), hoặc dùng DB có sẵn với `npm run up -- --no-docker`.
- **Trùng cổng (`80`, `3000`, `5173`, `5433`, `6379`):** Đổi `APP_PORT`, `PORT`, `POSTGRES_PORT`, `REDIS_PORT` trong `.env`.
- **Muốn làm sạch toàn bộ dữ liệu dev local để seed lại từ đầu:**
  ```bash
  docker compose -f docker-compose.local.yml down -v
  npm run up
  ```
- **Kiểm tra trạng thái Backend trong Docker Prod:**
  ```bash
  docker compose -f docker-compose.prod.yml ps
  docker compose -f docker-compose.prod.yml logs -f backend
  ```

---

## Giấy Phép
MIT License.
