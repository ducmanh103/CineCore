# CineCore - Cinema Management Platform

CineCore là nền tảng đặt vé xem phim trực tuyến và quản trị hệ thống chuỗi cụm rạp chiếu phim thế hệ mới, được xây dựng theo kiến trúc Monorepo (NestJS 11 + Prisma 6 + PostgreSQL 16 + Redis 7 + React 19 + Vite + Tailwind CSS).

---

## 1. Công Nghệ & Kiến Trúc Trọng Tâm

### 1.1. Đặt Vé Chuẩn Nghiệp Vụ & Zero Overbooking
- **Khóa ghế ở bước Checkout (TTL 6 phút):** Ghế chỉ bị khóa khi khách hàng bấm tạo đơn thanh toán (`BOOKING_HOLD_TTL_SECONDS=360`) bằng Redis Lua script + Partial Unique Index trên PostgreSQL (`WHERE status IN ('PENDING', 'BOOKED', 'CHECKED_IN')`).
- **Ràng buộc 1 User = 1 Đơn Pending:** Tạo đơn thanh toán mới sẽ tự động hủy đơn giữ chỗ cũ của chính user đó, giải phóng ghế, tồn kho combo và điểm thưởng ngay lập tức.
- **3 Quy tắc chống ghế lẻ CGV/Lotte:** Cấm bỏ trống 1 ghế sát biên/lối đi, cấm bỏ trống 1 ghế kẹp giữa, nhưng mở ngoại lệ cho khe đúng 2 ghế kẹp sẵn.
- **Phân quyền POS quầy vé:** Tài khoản `STAFF` / `THEATER_MANAGER` / `ADMIN` bán vé tại quầy POS được phép bỏ qua 3 luật ghế lẻ để bán vét ghế đơn.
- **Vé điện tử QR HMAC-SHA256 & Gmail:** Tự động tạo mã QR ký HMAC chống giả mạo và gửi kèm vé điện tử về Gmail khách hàng (hỗ trợ `DEV_PREVIEW` khi chưa cấu hình SMTP).

### 1.2. Doanh Thu Đa Chiều, F&B, Loyalty & Vận Hành Chuỗi Rạp
- **Bảng giá động (Dynamic Pricing):** Tính giá theo ngày thường / Thứ 4 vui vẻ / cuối tuần / ngày lễ, khung giờ, định dạng phòng (`IMAX`, `4DX`, `2D`...) và đối tượng (`ADULT`, `U22`, `CHILD`, `SENIOR`).
- **Bắp nước F&B theo rạp:** Quản lý tồn kho từng cụm rạp, trừ kho an toàn trong transaction và hàng đợi giao bắp nước tại quầy.
- **Khách hàng thân thiết (Loyalty):** Hạng `MEMBER / U22 / VIP / VVIP`, đổi điểm tối đa 50% đơn hàng, hoàn điểm khi hủy vé và tích điểm khi soát vé `CHECKED_IN`.
- **Quản trị chuỗi rạp & Phân quyền theo rạp:** Vai trò `THEATER_MANAGER` và `STAFF` bị khóa phạm vi thao tác theo `theaterId`; hỗ trợ **Visual Seat Map Designer**, **Xếp lịch chiếu hàng loạt**, **Hủy suất chiếu khẩn cấp hoàn tiền**, **Ca thu ngân POS (mở/chốt ca & đối soát lệch quỹ)**, **Thống kê doanh thu/lấp đầy/RevPAS** và **Xuất báo cáo CSV / Excel (.xls)**.

### 1.3. Bảo Mật & Thanh Toán
- Mã hóa PII (`fullName`, `email`) bằng **AES-256-GCM** kèm Blind Index **HMAC-SHA256** (`emailHash`).
- 2FA MFA Telegram cho `ADMIN`, Security Stamp thu hồi phiên tức thì qua Redis.
- VNPay Sandbox với chữ ký `HMAC-SHA512` (`crypto.timingSafeEqual`), IPN idempotent và chống Late Payment Overbooking.

---

## 2. Khởi Chạy Nhanh (Chuẩn Senior — Không Cần Cài Tay Lẻ)

### Yêu Cầu Hệ Thống
- **Node.js** `>= 20.x` và **npm** `>= 10.x`
- **Docker** (dùng để chạy PostgreSQL 16 + Redis 7 hoặc full-stack production)

### Cách A: Chạy Môi Trường Dev Local (Hot-Reload, Tự Động Hóa 100%)

```bash
# 1. Cài dependencies (postinstall tự động chạy prisma generate)
npm install

# 2. Một lệnh duy nhất: tự tạo .env -> bật Postgres & Redis -> đợi DB -> migrate deploy -> auto-seed nếu trống -> bật Backend + Frontend
npm run up
```

Các tùy chọn phụ trợ khi phát triển:
- `npm run dev` — Chạy ngay Backend + Frontend ở chế độ **in-memory fallback** (không cần Docker/DB).
- `npm run up -- --no-docker` — Nếu máy đã có sẵn PostgreSQL/Redis hoặc dùng Cloud DB (Neon/Upstash) trong `.env`.
- `npm run db:setup` — Chỉ khởi tạo Docker Postgres/Redis + migrate + seed (chưa bật dev server).
- `npm test` — Biên dịch và chạy toàn bộ bộ unit test (Phase 1–4 + Seat Validation).
- `npm run build` — Build kiểm tra cả Backend và Frontend.

Truy cập local:
- **Frontend:** `http://localhost:5173`
- **Backend API & Health:** `http://localhost:3000/api` và `http://localhost:3000/api/health`
- **Swagger API Docs:** `http://localhost:3000/api/docs`

### Cách B: Chạy Full-Stack / Demo Khách Hàng / Deploy VPS Bằng 1 Lệnh Docker

Trên máy mới (không cần cài Node.js hay gõ lệnh Prisma) hoặc trên VPS:

```bash
# (Tùy chọn) Tạo .env nếu cần đổi domain, mật khẩu DB, VNPay Sandbox, Gmail SMTP...
cp .env.example .env

# Bật toàn bộ stack: Postgres -> Redis -> Auto Migrate & Seed -> Backend NestJS -> Frontend Nginx
docker compose -f docker-compose.prod.yml up -d --build
```

Hoặc dùng script npm: `npm run docker:prod:up` (tắt bằng `npm run docker:prod:down`).
Mở trình duyệt tại `http://localhost` (hoặc IP/Domain VPS trên cổng `APP_PORT`).

---

## 3. Danh Sách Tài Khoản Thử Nghiệm (Auto-Seed)

| Vai Trò | Tên Đăng Nhập | Mật Khẩu | Xác Thực | Phạm Vi Quyền Hạn |
| :--- | :--- | :--- | :--- | :--- |
| **Quản trị viên (`ADMIN`)** | `admin` | `Admin@123` hoặc `Admin@123456` | 2FA Telegram (Local OTP: `123456`) | Toàn quyền chuỗi rạp, phân quyền nhân sự, bảng giá, hoàn tiền, xuất báo cáo |
| **Quản lý rạp (`THEATER_MANAGER`)** | `manager1` | `Manager@123456` | Đăng nhập trực tiếp | Quản lý phòng, sơ đồ ghế, lịch chiếu, hủy khẩn cấp, POS, F&B & báo cáo thuộc cụm rạp #1 |
| **Nhân viên (`STAFF`)** | `staff1` | `Staff@123456` | Đăng nhập trực tiếp | Mở/chốt ca POS, bán vé quầy, soát vé QR, giao bắp nước thuộc cụm rạp #1 |
| **Khách hàng (`CUSTOMER`)** | `customer1` | `Customer@123456` | Đăng nhập trực tiếp | Đặt vé, chọn ghế, đổi điểm Loyalty, xem vé QR & nhận vé qua Gmail |

---

## 4. Giấy Phép (License)
MIT License.
