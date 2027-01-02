<div align="center">
  <img src="public/noriless-logo.png" alt="NoriLess Logo" width="112" />
  <h1>NoriLess</h1>
  <p><strong>Thin, calm, less is more.</strong></p>

  <p>
    <strong>English</strong> &nbsp;|&nbsp;
    <a href="./README.zh-CN.md">简体中文</a> &nbsp;|&nbsp;
    <a href="https://noriless.thevibehosting.com/">Live Demo</a> &nbsp;|&nbsp;
    <a href="https://github.com/crazyxw6/NoriLess/releases">Releases</a> &nbsp;|&nbsp;
    <a href="https://github.com/crazyxw6/NoriLess/issues">Issues</a>
  </p>

  <p>
    <a href="https://github.com/crazyxw6/NoriLess/releases/latest">
      <img src="https://img.shields.io/github/v/release/crazyxw6/NoriLess?style=flat-square&color=3f7d58" alt="Latest Release" />
    </a>
    <a href="./LICENSE">
      <img src="https://img.shields.io/github/license/crazyxw6/NoriLess?style=flat-square&color=3f7d58" alt="MIT License" />
    </a>
    <img src="https://img.shields.io/badge/installer-~4.6%20MB-3f7d58?style=flat-square" alt="Installer Size ~4.6 MB" />
    <img src="https://img.shields.io/badge/BYOK-local--first-2563eb?style=flat-square" alt="BYOK Local First" />
    <img src="https://img.shields.io/badge/telemetry-none-10b981?style=flat-square" alt="Zero Telemetry" />
  </p>

  <p>
    <a href="#-quick-start">Quick Start</a> &nbsp;·&nbsp;
    <a href="#-screenshots">Screenshots</a> &nbsp;·&nbsp;
    <a href="#-features">Features</a> &nbsp;·&nbsp;
    <a href="#-security-by-design">Security</a> &nbsp;·&nbsp;
    <a href="#-roadmap">Roadmap</a>
  </p>
</div>

---

**NoriLess** is a lightweight, privacy-first local AI chat client for **Bring-Your-Own-Key (BYOK)** users.

No bloated workspaces, no forced accounts, no built-in proxy promos, no telemetry. Just a fast, quiet, secure chat experience across **OpenAI-compatible**, **Anthropic Claude**, and **Google Gemini** APIs — with built-in **reversible local privacy redaction** before your messages ever leave your machine.

> A small personal open-source project — if you find it useful, feel free to leave a star.

---

## 📸 Screenshots

### Dark Mode — Local Redaction, Diff Audit & Official API Setup
Paste config/logs safely: secrets, emails, phones, and IPs are swapped for placeholders locally, restored in the reply, audited side-by-side, and connected via official or custom API providers with latency checks.

![NoriLess dark mode live demo: redaction, diff audit, and official DeepSeek API setup](docs/screenshots/en/noriless-showcase.gif?v=0.2.21)

### Light Mode — Sandboxed HTML Game Generation & Live Preview
Generate single-file HTML mini-games with shimmer streaming and syntax highlighting, then click **Preview** to play them safely right inside the chat.

![NoriLess light mode live demo: HTML Sokoban generation and live preview](docs/screenshots/en/sokoban-demo-light.gif?v=0.2.21)

### Pure Chat & Thinking Collapse
Clean dark/light UI with official model icons, collapsible reasoning timer, per-message privacy badges, and instant search.

![NoriLess pure chat UI with thinking block and privacy shield badges](docs/screenshots/en/chat.png?v=0.2.15)

### Custom API Providers & Model Management
Connect OpenAI-compatible, Anthropic Claude, and Google Gemini endpoints or custom relays — toggle `Vision / Reasoning` tags, reorder models, and run single-model or 3-way batch connectivity tests.

![NoriLess custom API providers and model management](docs/screenshots/en/providers.png?v=0.2.21)

### Local Privacy Redaction & Diff Log
Inspect every masked item side-by-side (masked preview vs. actual outbound payload sent to the vendor), including shape-preserving fake keys, detection rules, and AI reply scanning.

![NoriLess local privacy redaction dashboard](docs/screenshots/en/redaction-log.png?v=0.2.15)

![NoriLess side-by-side privacy redaction diff view](docs/screenshots/en/redaction-diff.png?v=0.2.15)

---

## ✨ At a Glance

| | NoriLess |
| :--- | :--- |
| **Focus** | Pure multi-model chat — zero bloat, zero distractions |
| **Footprint** | **~4.6 MB** Windows installer · **~5.8 MB** portable ZIP (Tauri v2) |
| **Privacy** | Reversible local PII/secret redaction + side-by-side diff logs |
| **Web Search** | Built-in keyless **Exa** (works on desktop & web) & **Bing** (`adlt=strict`), plus Custom JSON API |
| **Security** | WebCrypto `AES-GCM 256` key vault, dual-layer CSP, exact-origin proxy token |
| **Data Ownership** | Local storage (`localStorage` + `IndexedDB`); backups strip API keys by default |
| **Languages** | English · 简体中文 · 繁體中文 · 日本語 · 한국어 |

---

## 🚀 Features

### Multi-Protocol & Proxy
- **Direct BYOK Support**: OpenAI-compatible (DeepSeek, SiliconFlow, OpenRouter, OpenAI, Ollama, custom relays), native Anthropic Claude, and native Google Gemini
- **Resilient Requests**: Automatic `/v1` fallback, scheme-less/uppercase Base URL normalization, custom HTTP headers per provider, header/idle stream timeouts, and HTTP 400 unsupported-parameter auto-retry
- **Built-in Local Proxy**: Auto-detects Windows system proxy or environment variables, with custom HTTP/HTTPS/SOCKS5 proxy, bypass rules, and one-click connectivity testing

### Reversible Local Privacy Redaction
- Masks secrets before leaving your computer: **API keys, private keys, DB connection strings, JWTs, Bearer tokens, UUIDs, phone numbers, emails, ID cards (GB 11643), bank cards (Luhn), USCC (GB 32100), IPv4/IPv6/MAC, physical addresses**, plus custom terms and regex rules
- Supports **shape-preserving fake keys**, **cross-turn in-memory recall**, **AI reply & reasoning scanning**, **optional local restoration**, and **confirmation before disabling the shield**
- Dedicated **Redaction Log** view with daily summary chart and masked side-by-side diff

### Keyless Web Search
- **Exa (keyless)**: Out-of-the-box semantic AI search that works on both Windows desktop and the static web demo (`CORS: *`)
- **Bing (keyless)**: Smart region routing, strict SafeSearch (`adlt=strict`), RSS/alternate-host fallback, and conversational query cleanup
- **Custom Search API**: Generic JSON endpoint slot supporting both `POST` and `GET`
- **Privacy-aware & context-aware**: Resolves short follow-up queries using prior context, anchors relative dates locally, and redacts search terms before sending

### Thoughtful Chat Experience
- Streaming output with **auto-collapsing thinking blocks**, live elapsed timer, **smart code-block scroll preservation**, and **5-level reasoning effort slider**
- Manual **Vision / Reasoning capability toggles** per model so relays with unusual model names work reliably
- **In-chat search (`Ctrl+F`)**, **per-conversation drafts**, **edit ("Save only" or "Save & resend")**, **retry with another model**, **conversation branching**, **double-`Esc` stop guard**, **long-chat pagination**, and **quick-jump turn strip**
- Rich **Markdown** (optional single line breaks), **LaTeX math**, **syntax highlighting**, **isolated sandboxed HTML/SVG live & fullscreen preview** (play generated HTML mini-games right inside the chat), and **Save As**
- Attachments: raster images (`IndexedDB`), text/code files, **ZIP archives**, **folders**, and one-click conversion for long pasted text
- **Silent update notifications** (subtle badge & dismissible notice), SHA-256 verified desktop auto-updater, **8 gentle locally synthesized completion chimes**, and light/dark/system themes

---

## ⚡ Quick Start

### Live Web Demo (No Download)
- **URL**: [https://noriless.thevibehosting.com/](https://noriless.thevibehosting.com/)
- Each visitor's chats and API keys stay strictly inside **their own browser storage** (nothing is stored on the server). The free host may sleep after ~30 minutes of inactivity, so first load can take a few seconds.
- *Keyless **Exa** web search works right in the web demo; for CORS-free API requests, system/custom proxy, Bing keyless search, native tray, and verified auto-updates, use the Windows desktop app below.*

### Windows 10 / 11 (x64) Desktop App (Recommended — No Node.js Needed)
Download the latest release from [GitHub Releases](https://github.com/crazyxw6/NoriLess/releases/latest):
- **`NoriLess_0.2.21_x64-portable.zip`** (**~5.8 MB**) — unzip and double-click `NoriLess.exe` (no install needed)
- **`NoriLess_0.2.21_x64-setup.exe`** (**~4.6 MB**) — lightweight installer (recommended if you want a desktop shortcut or use an older Windows 10 build missing WebView2)

> **Windows tips for first launch:**
> - Works on both **Windows 10 & Windows 11 (64-bit)**. Windows 11 includes WebView2 out of the box.
> - Because NoriLess is a free, unsigned open-source app, SmartScreen may show *"Windows protected your PC"* on first run — click **More info → Run anyway** (you can verify integrity via `SHA256SUMS.txt`).

### Run from Source (Developers)
```bash
git clone https://github.com/crazyxw6/NoriLess.git
cd NoriLess
npm install
npm run dev
```

### Production Build
```bash
npm run build
npm run preview
```

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + N` | New conversation |
| `Ctrl + K` | Search conversations in sidebar |
| `Ctrl + F` | Search inside current conversation |
| `Ctrl + B` | Toggle sidebar |
| `Ctrl + ,` | Open settings |
| Double `Esc` | Stop streaming (anti-accidental trigger) |

---

## 🔒 Security by Design

NoriLess was audited against historical vulnerabilities in desktop LLM clients:

- **Zero External Custom Protocol Handlers / Zero OS Command Execution** — immune to one-click external protocol RCE vectors (the internal `noriless-preview://` scheme is strictly an isolated, read-only HTML preview sandbox)
- **Zero-Plaintext `localStorage` Secrets** — API keys and custom sensitive terms are encrypted via WebCrypto `AES-GCM 256` with a non-extractable key in `IndexedDB` (0 ms plaintext writes)
- **Strict Gemini Key Handling** — sent via `x-goog-api-key` header, never in URL query strings
- **Dual-Layer CSP** — strict CSP on production builds; HTML/SVG previews run inside `sandbox="allow-scripts"` with offline-by-default CSP (optional HTTPS-only toggle still blocks local/LAN `http://`, `file:`, `ws:`, and forms)
- **Hardened Local Proxy** — validates `Host` and exact `Origin` (`host:port`), enforces per-session `X-NoriLess-Token` (constant-time check), strips `Cookie`/`Referer`/`Origin`, limits body to `25 MB`, and blocks external redirects to loopback/metadata IPs
- **Safe Backups** — JSON backup exports **exclude API keys by default**; imports verify source integrity and confirm before replacing data
- **0 Runtime Vulnerabilities** — verified via `npm audit --omit=dev`

> **Never** hardcode API keys in source files. If you manually enable "Include API Keys" when exporting a backup, keep that `.json` file private (`noriless-backup-*.json` is gitignored).

---

## 🗺️ Roadmap

- [x] **Tauri Desktop App** (~4.6 MB Windows installer / ~5.8 MB portable `.zip`, zero Node.js required)
- [x] **GitHub Actions** automated Windows release builds & silent update notifications
- [ ] **OS Credential Manager** integration for desktop API key storage
- [ ] **Optional custom timeouts** for very slow reasoning models

---

## 🤝 Contributing

Bug reports, security feedback, and minimalist-friendly pull requests are welcome!  
Please open an issue in [GitHub Issues](https://github.com/crazyxw6/NoriLess/issues) before large feature changes — we intentionally keep NoriLess thin and calm.

## 📄 License

[MIT License](./LICENSE)

## 🔗 Community & Links

This project links to and recognizes the [LINUX DO](https://linux.do/) community for its open-source sharing spirit.

- [LINUX DO](https://linux.do/) — A new ideal community
