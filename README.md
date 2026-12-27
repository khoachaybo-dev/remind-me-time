# Remind Me Time — Nhắc Lịch Cá Nhân & Hỏi Lịch Rảnh Bạn Bè

Web app giúp bạn:
- **Nhắc lịch cá nhân** có đếm ngược, báo chuông & thông báo trình duyệt, xem giờ rảnh/bận trong ngày.
- **Tạo link hỏi lịch bạn bè** (☕ hẹn cà phê, 💻 họp online) — tự đối chiếu lịch cá nhân để gợi ý giờ rảnh, nhận phản hồi real-time từ bạn bè qua link chia sẻ, tự tìm **Khung giờ vàng** và chốt lịch 1 chạm (tự lưu vào lịch cá nhân + xuất `.ics`).

---

## Publish miễn phí 100% lên GitHub Pages + Supabase (5 phút)

### Bước 1: Tạo Database miễn phí trên Supabase
1. Truy cập **https://supabase.com** → đăng nhập bằng GitHub → bấm **New Project** (chọn gói **Free**).
2. Chờ project khởi tạo (~1 phút), vào menu bên trái chọn **SQL Editor** → **New Query**.
3. Mở file `supabase_schema.sql` trong dự án này, copy toàn bộ dán vào và bấm **Run** (thấy *Success* là xong!).
4. Vào **Project Settings → API**, sao chép 2 giá trị:
   - **Project URL** (dạng `https://xxxx.supabase.co`)
   - **anon / public key** (chuỗi bắt đầu bằng `eyJ...`)

### Bước 2: Điền cấu hình vào `public/config.js`
Mở file `public/config.js` và dán 2 giá trị vừa copy:

```js
window.RMT_CONFIG = {
  supabaseUrl: "https://xxxx.supabase.co",
  supabaseAnonKey: "eyJ...",
};
```

> Lưu ý: `anon / public key` là khóa công khai thiết kế riêng cho trình duyệt web của Supabase — an toàn để đưa vào GitHub Pages.

### Bước 3: Đẩy lên GitHub & Bật GitHub Pages
1. Tạo 1 repository mới (Public) trên **https://github.com/new** (ví dụ đặt tên `remind-me-time`).
2. Upload toàn bộ thư mục này lên repo (hoặc push bằng Git / GitHub Desktop).
3. Trong repo GitHub, vào **Settings → Pages**:
   - Ở mục **Build and deployment → Source**, chọn **GitHub Actions** (đã có sẵn workflow `.github/workflows/deploy-pages.yml` tự deploy thư mục `public/`).
   - *(Hoặc nếu bạn chỉ upload trực tiếp 4 file trong thư mục `public/` lên root repo, chọn **Deploy from a branch → main / root** đều chạy được ngay!)*
4. Sau ~30 giây, web của bạn sẽ online 24/7 tại:
   `https://<ten-github-cua-ban>.github.io/remind-me-time/`

### Bước 4: Gửi link cho bạn bè & Đồng bộ giữa Máy tính ↔ Điện thoại
- Khi tạo cuộc hẹn mới, link chia sẻ sẽ có dạng:
  `https://<ten-github-cua-ban>.github.io/remind-me-time/?poll=ca-phe-cuoi-tuan-xxxx`
- Bạn bè mở link trên điện thoại → chọn **`✅ Rảnh`** / **`🤔 Có thể`** → bấm gửi là bảng tổng hợp trên máy bạn tự cập nhật!
- Để xem chung lịch cá nhân trên cả máy tính và điện thoại của bạn: bấm nút **☁️ Cloud Online** trên thanh trên cùng → chép **Mã đồng bộ lịch cá nhân (`rmt_...`)** dán sang thiết bị kia.

---

## Chạy cục bộ trên máy tính (tùy chọn)
Chạy `start.bat` hoặc mở terminal:
```bash
python server.py
```
Sau đó mở `http://127.0.0.1:8765`.
