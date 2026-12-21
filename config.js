// Cấu hình ứng dụng. File này công khai trên GitHub: KHÔNG ghi token vào đây.
window.SCAN_CONFIG = {
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzrJXMH_lKaLxJbksK2q2YNUYd9EwBKb-sAWUW7i3e_G7WlDjpsnLqW4Gs9249RWgZxww/exec',   // URL Web app, kết thúc bằng /exec
  MAX_INPUT: 2200,       // cạnh dài tối đa của ảnh chụp (px)
  MAX_OUTPUT: 1800,      // cạnh dài tối đa của trang đã quét (px)
  JPEG_QUALITY: 0.8,     // 0 đến 1
  BW_THRESHOLD: 0.85     // tăng: chữ đậm hơn, nhiều nhiễu hơn
};
