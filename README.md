# Trợ lý Chỉ số 766

Ứng dụng web theo dõi điểm, thứ hạng **Bộ chỉ số phục vụ người dân, doanh nghiệp** (Quyết định 766/QĐ-TTg):
xếp hạng tỉnh/thành, xã/phường, sở/ngành; tổng quan đi sâu theo nhóm → chỉ tiêu → thủ tục; xu hướng điểm;
bảng màu nhóm chỉ số; mô phỏng tăng hạng; gợi ý cải thiện; báo cáo PDF/Excel.

Trang web tĩnh thuần HTML/CSS/JS, không cần máy chủ riêng, không cần build.

## Nguồn dữ liệu
- **Cổng Dịch vụ công quốc gia** (công khai): xếp hạng 34 tỉnh/thành, đơn vị trong từng tỉnh.
- **bochiso766.com** (tài khoản Gmail của người dùng): chi tiết chỉ tiêu, lịch sử điểm, số liệu theo thủ tục.
  Người dùng đăng nhập bochiso766.com, bấm dấu trang "Gửi về Trợ lý 766" (Tài khoản › Đồng bộ bochiso766).
  Dữ liệu chỉ lưu trong trình duyệt của người dùng (IndexedDB), không gửi đi đâu khác.

## Chạy trên máy
```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```
Mở http://localhost:8766

## Đưa lên web (GitHub Pages)
Repo này bật GitHub Pages từ nhánh `main`, thư mục gốc. Mỗi lần đẩy (push) lên `main`,
trang web tự cập nhật sau khoảng 1 phút tại `https://<tài-khoản>.github.io/troly766/`.

Cập nhật sau khi sửa (nhớ tăng số `?v=` của `styles.css` và `app.js` trong `index.html`
để trình duyệt của người dùng tải bản mới thay vì bản trong bộ nhớ đệm):
```powershell
git add -A
git commit -m "Mô tả thay đổi"
git push
```

## Cài lên điện thoại
Mở địa chỉ trang trên Chrome Android › menu ⋮ › **Thêm vào màn hình chính / Cài đặt ứng dụng**.

## Cấu trúc
| Tệp | Nội dung |
|---|---|
| `index.html` | Khung trang |
| `app.js` | Toàn bộ logic: gọi API, tính điểm, các màn hình |
| `styles.css` | Giao diện (sáng/tối, điện thoại/máy tính) |
| `manifest.webmanifest`, `sw.js`, `icon*` | Cài như ứng dụng, chạy ngoại tuyến |
| `serve.ps1` | Máy chủ chạy thử trên Windows |

Số liệu chỉ mang tính tham khảo; kết quả chính thức xem tại Cổng Dịch vụ công quốc gia.
