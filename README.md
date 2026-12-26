# 🚀 Brakthroonam Router PRO (Local Gateway Engine v1.0.0)

> **Hạ tầng định tuyến API, tự động cân bằng tải & xoay tua đa tài khoản Google Gemini, OpenAI Codex & Anthropic Claude cho các Coding Assistants & IDEs.**

[![npm version](https://img.shields.io/npm/v/brakthroonam-router.svg)](https://www.npmjs.com/package/brakthroonam-router)
[![License: ISC](https://img.shields.io/badge/License-ISC-blue.svg)](https://opensource.org/licenses/ISC)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-brightgreen.svg)]()

---

## ⚡ Tính Năng Cốt Lõi (Key Features)

- **🔄 Multi-Account Pool & Auto-Rotation:** Xoay tua linh hoạt giữa nhiều tài khoản (Google OAuth, OpenAI Session/Access Token, Anthropic Console API Key) theo chiến lược Round-Robin hoặc Tiered Priority.
- **🛡️ Anti-429 Shield & Fallback:** Tự động phát hiện lỗi cạn hạn ngạch (Rate Limit 429 / Quota Exhaustion) và trượt mượt mà sang tài khoản tiếp theo mà không làm đứt gãy luồng streaming code.
- **⚡ Tích hợp 1-Click Cho Coding IDEs:**
  - **OpenAI Codex & ChatGPT Desktop:** Tự động cấu hình `config.toml` và `auth.json` để trỏ về Gateway nội bộ.
  - **Google Antigravity IDE:** Đánh chặn traffic SSL an toàn qua MITM Proxy cục bộ, hoán đổi Bearer token ngầm chống gián đoạn.
  - **Claude Code:** Gateway Anthropic native tại `http://127.0.0.1:20129/anthropic` (tool use, ảnh, thinking, prompt caching được chuyển tiếp nguyên vẹn).
  - **Cursor, Cline / Roo Code, Windsurf:** Cung cấp endpoint chuẩn OpenAI-compatible `http://localhost:20129/v1`.
- **🌐 Web Dashboard Quản Trị Trực Quan:** Quản lý tài khoản, ma trận Model, theo dõi Quota Tracker và lịch sử gọi API theo thời gian thực tại `http://localhost:20129`.
- **🔒 100% On-Device Privacy:** Xử lý và lưu trữ thông tin cấu hình hoàn toàn trên máy tính cá nhân của bạn, không gửi dữ liệu qua bất kỳ cloud server trung gian nào.

---

## 📦 Cài Đặt & Sử Dụng Nhanh (Quickstart)

### Cách 1: Chạy trực tiếp không cần cài đặt (Khuyên dùng)
```bash
npx brakthroonam-router
```

### Cách 2: Cài đặt toàn cục (Global CLI)
```bash
npm install -g brakthroonam-router
brakthroonam-router
```

Sau khi khởi động, trình duyệt sẽ tự động mở trang quản trị:
- **Web Dashboard:** `http://localhost:20129`
- **OpenAI-Compatible API Base URL:** `http://localhost:20129/v1`

---

## 🛠️ Tùy Chọn Dòng Lệnh (CLI Options)

```bash
brakthroonam-router [options]

Tùy chọn:
  -p, --port <port>   Cổng chạy dịch vụ (Mặc định: 20129)
  -H, --host <host>   Địa chỉ host (Mặc định: 0.0.0.0)
  -n, --no-browser    Không tự động bật trình duyệt khi khởi động
  -h, --help          Hiển thị thông tin trợ giúp
```

Ví dụ chạy trên cổng khác:
```bash
brakthroonam-router --port 8080 --no-browser
```

---

## 🔌 Cấu Hình Cho Client & IDE

| Client / Tool | Base URL | API Key | Model gợi ý |
| :--- | :--- | :--- | :--- |
| **Cursor** | `http://localhost:20129/v1` | `dummy-key` | `gemini-2.5-pro`, `gpt-4o`, `claude-3-7-sonnet` |
| **Claude Code** | `http://127.0.0.1:20129/anthropic` | API Key của Router | Các model API Key Anthropic của bạn gọi được |
| **Cline / Roo Code** | `http://localhost:20129/v1` | `dummy-key` | OpenAI Compatible |
| **Google Antigravity** | Kích hoạt 1-Click trên Web UI | Tự động | Tự động xoay tua OAuth |

`dummy-key` chỉ dùng được cho IDE chạy trên chính máy cài Router. Máy khác trong mạng LAN phải dùng API Key tạo trong **Settings**; trang quản trị chỉ mở được trên máy cài Router.

---

## 🤖 Claude Code qua Router

Router dùng **API Key Anthropic Console** (`sk-ant-...`, tính phí theo token). Đăng nhập gói Claude.ai (Free/Pro/Max) không được hỗ trợ vì Anthropic không cho phép ứng dụng bên thứ ba dùng.

1. Tab **Provider** → thêm API Key Anthropic → **Probe**.
2. **Settings** → thẻ **Claude Code** → **Kích hoạt**. Nút **Khôi phục gốc** trả lại giá trị cũ.
3. Mở lại Claude Code; `/model` liệt kê các model mà key của bạn gọi được.

Cấu hình thủ công trong `~/.claude/settings.json` (hoặc `$CLAUDE_CONFIG_DIR/settings.json`):

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:20129/anthropic",
    "ANTHROPIC_AUTH_TOKEN": "<API Key tạo trong Settings của Router>",
    "CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY": "1"
  }
}
```

- Base URL **không** có `/v1`: Claude Code tự nối `/v1/messages`.
- `/anthropic` **luôn** yêu cầu API Key của Router (kể cả khi tắt Require API Key). Nút **Kích hoạt** tự tạo và ghi key này; cấu hình thủ công phải điền key.
- Mạng công ty có kiểm tra TLS (TLS inspection): đặt `NODE_EXTRA_CA_CERTS=<đường dẫn file CA .pem>` cho tiến trình Router.
- Bỏ biến `ANTHROPIC_API_KEY` để tránh xung đột xác thực.
- Đường dẫn `/anthropic` chỉ dùng tài khoản Claude và không tự đổi sang model khác. Nhiều API Key thì Router tự xoay khi một key gặp lỗi.

---

## 💬 Dùng model của Router trong app Claude (MCP)

App Claude (Chat và tab Code) vẫn đăng nhập gói Pro/Max của bạn. Router được thêm vào như một MCP server cục bộ (stdio), không thay thế model Claude.

1. Chạy Router bằng Node (`npm start`). Bản `.exe` chưa hỗ trợ.
2. **Settings** → thẻ **App Claude (Chat & Code)** → **Kết nối app Claude**.
3. **Thoát hẳn** app Claude (kể cả biểu tượng ở khay hệ thống) rồi mở lại.

Hai công cụ Claude nhận được:

- `list_models`: liệt kê combo và model đang có trên Router.
- `ask_model`: gửi prompt tới một model hoặc combo (ví dụ `combo-code`, `gemini-4-hydrogen-high`) và cho biết model/tài khoản đã trả lời.

Ví dụ: "Hỏi combo-code xem đoạn code này có lỗi gì." Router phải đang chạy khi gọi công cụ.

Nút kết nối chỉ quản lý mục `brakthroonam-router` trong `claude_desktop_config.json` và đăng ký user-scope qua `claude mcp` (bỏ qua nếu chưa cài Claude CLI). Đổi cổng Router thì bấm kết nối lại. **Gỡ kết nối** xoá đúng mục này.

---

## 📜 Giấy Phép (License)

Phát hành dưới giấy phép [ISC License](LICENSE).
Tự do sử dụng, tùy chỉnh và triển khai cục bộ cho mục đích cá nhân và nhóm.
