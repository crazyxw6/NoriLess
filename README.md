<p align="center">
  <img src="public/noriless-logo.png" alt="NoriLess" width="96" />
</p>

# NoriLess

> **薄而纯粹，少即是多。**  
> *Thin, calm, less is more.*

**NoriLess**（*Nori* 如海苔般轻薄纯净，*Less* 取意少即是多）是一款主打简约克制、隐私安全的本地多模型 AI 聊天客户端。  
没有多余的全家桶功能，只把最核心的聊天、安全与脱敏打磨得干净、顺手、安静——打开就能聊，对话与密钥都留在你自己手里。

## ✨ 核心特性

- **多协议直连**：支持 OpenAI 兼容格式（DeepSeek、硅基流动、OpenRouter、OpenAI、Ollama 等）、Anthropic Claude 原生协议、Google Gemini 原生协议；支持供应商级自定义请求头与 400 未知参数自动降级重试
- **本地隐私脱敏（含对比日志）**：发往厂商前自动在本地遮蔽 API Key / 私钥 / 数据库连接串 / JWT / UUID / 手机号 / 邮箱 / 身份证 / 银行卡 / 统一社会信用代码 / IP / IPv6 / MAC / 实体地址与自定义规则；支持**仿形脱敏**、**跨轮记忆**、**AI 回复同步检测**及本地可视化脱敏 diff 记录
- **安全加固**：
  - API Key 与自定义敏感词采用 WebCrypto `AES-GCM 256` 本地加密存储（不可导出密钥存 `IndexedDB`），`localStorage` 0 毫秒明文落盘
  - 主页面与 HTML 预览双层 CSP 隔离，代码预览默认断网沙盒（手动放行仅限 HTTPS 并封禁本机/内网请求）
  - 本地代理强制校验 `Host` / 同端口 `Origin` 与随机会话令牌 `X-NoriLess-Token`，防 DNS 重绑定、CSRF 与 SSRF 重定向
  - 无自定义链接协议、无远程命令执行、无外链跟踪统计；全量 JSON 备份默认**不导出** API Key
- **内置网络代理**：自动读取 Windows 系统代理或环境变量，支持自定义 HTTP / HTTPS / SOCKS5 代理、绕过规则与连通性测试
- **流畅对话体验**：流式输出（含响应头与流空闲超时）、深度思考过程自动折叠计时、5 档推理强度滑块、模型「看图 / 思考」能力手动开关、会话内搜索（`Ctrl+F`）、按会话保存草稿、编辑「仅保存 / 保存并重发」、换模型重试、对话分叉、双击 `Esc` 停止生成、长对话自动分页与右侧快速跳转条
- **富文本与附件**：Markdown（可选保留单次换行）、表格、LaTeX 公式、代码高亮、HTML/SVG 沙盒实时/全屏预览与另存为；支持粘贴/拖拽/上传位图图片（存入 `IndexedDB`）、文本/代码文件、ZIP 压缩包与文件夹
- **个性化与多语言**：亮/暗/跟随系统主题，海苔绿默认强调色，8 种本地合成轻柔完成提示音（默认「晨露水滴」），支持简中 / 繁中 / 英语 / 日语 / 韩语

## 🚀 本地运行（Windows）

### 最简单的方法
直接双击项目目录中的 **`启动 NoriLess.bat`**，等待几秒后浏览器会自动打开。

### 命令行启动
```bash
npm install
npm run dev
```
打开浏览器访问 `http://127.0.0.1:5173`。

### 构建生产包
```bash
npm run build
npm run preview
```

## ⌨️ 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Ctrl + K` | 新建对话 |
| `Ctrl + /` | 搜索侧边栏对话 |
| `Ctrl + F` | 搜索当前对话内容 |
| `Ctrl + ,` | 打开设置 |
| 双击 `Esc` | 停止生成（防误触） |

## 🔒 安全说明

- 请**不要**把你的 API Key 写死在任何代码文件里。
- 备份导出默认剥离 API Key；若手动勾选包含 Key，请勿分享或上传至公开仓库（`noriless-backup-*.json` 已加入 `.gitignore`）。
- 如发现安全问题，欢迎通过 GitHub Issues 或 Private Vulnerability Reporting 反馈。

## 📦 路线图

- [ ] 使用 Tauri 打包为轻量 Windows `.exe` 桌面应用（并接入系统凭据库）
- [ ] 配置 GitHub Actions 自动构建 Release

## 📄 开源协议

基于 [MIT License](LICENSE) 开源。
