# Du an 12 - Event Attendance QR App

Ứng dụng web điểm danh sinh viên tham gia sự kiện bằng QR code.

## Kiến trúc Vercel + Supabase
- Frontend: HTML, CSS, JavaScript trong thư mục `public/`
- Backend: Node.js API (Express) tại `api/index.js`, chạy qua Vercel Function
- Database: Supabase Postgres

## Chức năng chính
- Admin đăng nhập bằng `admin` / `check123`
- Admin tạo tài khoản ban tổ chức
- Admin tạo / sửa / xoá sự kiện
- Sự kiện có QR cổng vào động, đổi mỗi 30 giây và hiển thị tại khu vực điểm danh
- Xác nhận điểm danh còn kiểm tra vị trí hiện tại của sinh viên trong bán kính sự kiện
- Bật/tắt chế độ điểm danh cho từng sự kiện
- Sinh viên quét QR cổng vào, nhập Mã số sinh viên để tạo QR cá nhân đổi mỗi 30 giây
- Ban tổ chức quét QR cá nhân để điểm danh
- Xuất Excel danh sách điểm danh theo sự kiện

## Luồng hoạt động
```mermaid
flowchart LR
	A[Admin tạo sự kiện + GPS] --> B[Ban tổ chức mở trang và hiển thị QR cổng vào]
	B --> C[Sinh viên quét QR cổng vào]
	C --> D[Trình duyệt gửi vị trí hiện tại + mã QR]
	D --> E[API kiểm tra QR + bán kính GPS]
	E --> F[Sinh viên nhập MSSV]
	F --> G[Hệ thống tạo QR cá nhân 30 giây]
	G --> H[Ban tổ chức quét QR cá nhân để điểm danh]
```

## Cấu trúc triển khai
- `public/`: giao diện web tĩnh
- `api/index.js`: backend API Express cho Vercel
- `sql/schema.sql`: schema + function SQL cho Supabase
- `vercel.json`: rewrite `/api/**` và route cho trang admin/student/organizer

## Cài đặt môi trường
1. Cài dependencies gốc của repo: `npm install`
2. Tạo project trên Supabase
3. Chạy toàn bộ SQL trong `sql/schema.sql` trên Supabase SQL Editor
4. Tạo file `.env` từ `.env.example`
5. Điền:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `ALLOWED_ORIGINS` (bao gồm domain Vercel của bạn)
   - `AUTH_SECRET`, `QR_SECRET`

## Chạy local
```bash
npm run dev
```

Ứng dụng local chạy tại:
- `http://127.0.0.1:3000`
- `http://localhost:3000`

## Lệnh test local
Mở terminal thứ nhất:
```bash
npm run dev
```

Mở terminal thứ hai:
```bash
npm run test:health
npm run test:local
```

`test:local` sẽ chạy full flow:
- Health check
- Admin login + lấy danh sách sự kiện
- Student resolve event + tạo token
- Organizer login + check-in token
- Đọc lại attendance để xác nhận kết quả

## Lưu ý môi trường local
- Frontend gọi API theo same-origin `/api/...`, phù hợp với Vercel rewrite.
- Nếu frontend chạy domain khác API, cần bật đúng `ALLOWED_ORIGINS` và `credentials: include`.

## Deploy
```bash
npm install
npm run deploy
```

Sau deploy, cấu hình biến môi trường trên Vercel giống file `.env` local.

## Dữ liệu mẫu
Khi database còn trống, API sẽ tự bootstrap:
- Admin: `admin` / `check123`
- Ban tổ chức mẫu: `tochuc` / `check123`
- Sự kiện mẫu: `EVT-DEMO-001`

## Ghi chú
- QR cá nhân chỉ hiệu lực 30 giây và dùng một lần.
- QR cổng vào là mã động, được chiếu tại cửa và tự đổi sau 30 giây.
- Nếu sự kiện có cấu hình GPS, sinh viên phải đứng trong bán kính đó mới xác nhận được QR cổng vào.
- Ở production, geolocation hoạt động tốt trên HTTPS của Vercel; trình duyệt vẫn cần người dùng cấp quyền vị trí.
- Dữ liệu không đi trực tiếp từ client vào database; mọi thao tác qua API server.
