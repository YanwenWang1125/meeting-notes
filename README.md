# 会议笔记 (Meeting Notes)

自用的 Windows 桌面应用，界面类似 Notion：每场会议是一个页面。在本机监听电脑播放的声音（Zoom / Teams / Meet 里别人的声音）和你的麦克风，**不加入会议、不装插件**，实时转写成带时间和说话人的逐字稿，可以一键让 AI 写纪要、整理成干净的脚本，最后导出 Markdown 或 PDF。

## 打开

双击桌面上的 **会议笔记** 图标（开始菜单里也有）。程序装在 `%LOCALAPPDATA%\Programs\MeetingNotes\MeetingNotes.exe`。

改了代码之后重新打包（会覆盖安装目录、重建快捷方式；打包前先关掉正在运行的会议笔记）：

```powershell
cd MeetingNotes
npm install
npm run dist
```

开发时直接跑：`npm start`。自检（不用任何 key，检查声音捕获和 MD/PDF 导出）：`npm run selftest`。图标：`npm run icon` 重新生成 `assets/icon.ico`。

## 用法

1. **新建会议**（`Ctrl+N`），改标题、换图标；「说话人」里把「我 / 对方」改成真实名字。
2. **开始录制**：电平条跳动说明声音进来了。逐字稿每句一行：`时间 · 说话人 · 内容`，点任意一句可以直接改字（清空一句就是删掉它）。停止后可以「继续录制」，时间接着往下算。
3. **纪要**：✨ 生成纪要 → 概要、讨论要点、决定、待办（`- [ ] 负责人 — 事项`）、未决问题。会参考「笔记」页里你自己写的东西。
4. **整理稿**：✨ AI 整理成脚本 → 修正识别错误、去掉口头禅、合并碎句，保留全部内容和时间，不总结。长会议会分段处理。
5. **笔记**：点一下就能写，支持 Markdown（`#` 标题、`-` 列表、`- [ ]` 待办、`**加粗**`），列表里回车自动续项。
6. **导出**（`Ctrl+E`）：选 Markdown 或 PDF，勾选包含哪些部分（纪要 / 笔记 / 整理稿 / 逐字稿）。默认存到 `CyberSecurity\Meeting_Notes\`。

左侧搜索框会搜标题和内容。删除页面会移到应用数据里的 `trash` 文件夹，不会彻底删掉。

## Key 和设置

- 语音识别：AssemblyAI / Deepgram / OpenAI Realtime 任一，不可用时自动换下一个有 key 的。识别语言默认「中英混合」，「专有名词」里填人名、公司名、技术词。
- 纪要和整理：Claude（默认 Opus 5.5，可换 Sonnet / Haiku）或 OpenAI，一个出错自动换另一个。
- 没在设置里填的 key 会依次从 `MeetingNotes\api.txt`、`InterviewCopilot\api.txt`、面试提词器保存的设置、环境变量里找，所以现在不用再填一遍。注意这两个 `api.txt` 都在 OneDrive 里，会同步到云端。
- 会议页面和设置都存在本机 `%APPDATA%\meeting-notes\`（不在 OneDrive 里）。

## 限制

- 电脑声音是一路，远端几个人说话都记在「对方」名下；AI 整理稿会按内容分段，但分不出具体是谁。
- 戴耳机效果最好：外放时麦克风会把对方的声音也录进「我」这一路。
- 录会议前请先征得参会者同意，有些地区法律要求所有人知情。

## 结构

| 文件 | 作用 |
|---|---|
| `main.js` | 主进程：窗口、系统声音 loopback、录制、AI、导出 |
| `lib/store.js` | 会议页面（每页一个 JSON） |
| `lib/stt.js` + `deepgram.js` / `assemblyai.js` / `openai-stt.js` | 流式语音识别（从 InterviewCopilot 复用） |
| `lib/llm.js` | 纪要、整理稿的提示词和流式调用 |
| `lib/format.js`, `lib/md.js` | 导出 Markdown / PDF |
| `src/` | 界面 |
| `scripts/build.js` | 打包 exe、安装、建快捷方式 |
