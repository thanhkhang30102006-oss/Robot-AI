# Robot AI · Web Dashboard

Website log thật cho `Server_AI.py`. Không sửa `code_AI/`, firmware hay
`face_params.json`; mọi thứ nằm trong thư mục này.

## Chạy đầy đủ (có tab Log server)

1. Tắt cửa sổ `Server_AI.py` cũ nếu đang chạy (để trống cổng 8765).
2. Double-click **`start_all.bat`**.

File này chạy website ở `http://localhost:8080` và chạy `Server_AI.py` như
tiến trình con, bắt stdout của nó. Tab **Log server** vì vậy hiện đúng những
dòng server in ra — kể cả khi ESP32 thật đang nói chuyện, không cần website
kết nối WebSocket.

Nếu cổng 8765 đang bận, tab Log server sẽ báo *Server ngoài · không đọc được
stdout*. Tắt server cũ rồi chạy lại `start_all.bat`.

## Chỉ chạy website

Double-click **`start_web.bat`** (hoặc `python serve.py`). Website vẫn kết nối
WebSocket bình thường, nhưng tab **Log server** chỉ hiện thông báo vì không
bắt được stdout của server.

## Dùng

- **Kết nối:** URL mặc định `ws://localhost:8765`; bấm Kết nối.
- **Thu mic:** bấm Thu mic, nói, bấm lần nữa để dừng. Cần `localhost`/HTTPS.
- **Nạp WAV:** chọn file hoặc kéo–thả vào thẻ Thu & gửi. Dùng được từ LAN.
- **Sine 1s / Ping:** test nhanh, không cần micro.
- **Log kỹ thuật:** PCM, JSON, audio, `DONE`, độ trễ, lỗi; lọc/tìm/xuất.
- **Hội thoại:** câu nói + câu trả lời, chấm sao.
- **Log server:** stdout của `Server_AI.py`; Tải `.log` hoặc Xoá trên màn hình.
  Log này không lưu `localStorage` và sẽ mất khi server/dashboard khởi động lại.

## Lưu ý

- Cần Ollama đang chạy với model `my-robot-model` để gọi LLM; STT dùng Groq,
  TTS dùng Google/Edge. Server bỏ qua audio ngắn hơn ~0,3 s hoặc RMS < 200;
  mỗi lượt tối đa ~12 s.
- Cầu log là endpoint nội bộ không xác thực. Chỉ mở trong LAN tin cậy, đừng
  forward cổng 8080 ra Internet.
- Mic trên điện thoại qua `http://IP:8080` sẽ bị chặn vì không phải secure
  context; dùng file WAV.
