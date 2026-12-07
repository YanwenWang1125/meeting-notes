# 会议笔记 · Meeting Notes

一个 Notion 风格的 Windows 桌面应用：**录会议 → 实时转写成逐字稿 → AI 写纪要 / 整理成脚本 → 导出 Markdown 或 PDF**。

它在本机直接听电脑播放的声音（Zoom、Teams、Google Meet、腾讯会议等任何会议软件里别人的声音）和你的麦克风，**不加入会议、不装插件、不需要会议软件配合**。

![会议笔记界面](docs/screenshot.jpg)

> A Notion-style Windows desktop app that records a meeting from your speakers and microphone, transcribes it live with speaker labels and timestamps, has Claude (or OpenAI) write minutes and a clean script, and exports to Markdown or PDF. Bring your own API keys.

## 功能

- **一场会议一个页面**：左侧会议列表 + 搜索（标题和内容都能搜），每页可以改标题、图标、说话人名字。
- **实时逐字稿**：每句一行 `时间 · 说话人 · 内容`，「我」（麦克风）和「对方」（电脑声音）分开标注；点任意一句可以直接改字。停了可以继续录，时间接着算。
- **✨ AI 纪要**：概要、讨论要点、决定、待办（`- [ ] 负责人 — 事项`）、未决问题；会参考你自己写的笔记。
- **✨ AI 整理稿**：修正识别错误、去掉口头禅、合并碎句，保留全部内容和时间点，不做总结。长会议自动分段处理。
- **笔记**：Markdown 编辑，列表里回车自动续项。
- **导出**：Markdown（`.md`）或 PDF，自己勾选包含纪要 / 笔记 / 整理稿 / 逐字稿。
- **识别服务自动切换**：AssemblyAI、Deepgram、OpenAI 任填一个即可；当前服务 key 失效或额度用完会自动换下一个。
- 数据全部存在本机。

## 系统要求

- Windows 10 / 11（系统声音靠 Windows 的 loopback 捕获，macOS / Linux 暂不支持）
- 从源代码安装才需要：[Node.js](https://nodejs.org/) 18 或更新版本、[Git](https://git-scm.com/)；直接下载 exe 不需要
- 至少一个**语音识别** API key（必需）；想用 AI 纪要 / 整理稿再加一个 **Claude 或 OpenAI** key（可选），见下文

## 安装

### 最简单：直接下载 exe（不用装 Node.js）

1. 到 [Releases](https://github.com/YanwenWang1125/meeting-notes/releases/latest) 下载 `MeetingNotes-vX.Y.Z-win-x64.zip`（约 170 MB）。
2. 解压到任意位置，例如 `D:\Apps\`，不要直接在压缩包里运行。
3. 双击解压出来的 `MeetingNotes-win32-x64\MeetingNotes.exe`。想要桌面图标的话，右键 exe →「发送到」→「桌面快捷方式」。
4. 第一次打开时 Windows 可能弹出「Windows 已保护你的电脑」（因为程序没有付费签名）：点「更多信息」→「仍要运行」。
5. 按下面「配置 API key」填 key 就能用。用 `api.txt` 的话，放在 `MeetingNotes.exe` 同一个文件夹里。

下载版导出的文件默认存到「文档\Meeting_Notes」。更新时下载新版本解压覆盖即可，会议记录和设置存在 `%APPDATA%\meeting-notes\`，不受影响。

下面是从源代码安装的方式，想自己改代码时用。

### 1. 下载代码并安装依赖

```powershell
git clone https://github.com/YanwenWang1125/meeting-notes.git
cd meeting-notes
npm install
```

### 2a. 直接运行（开发模式）

```powershell
npm start
```

### 2b. 打包成 .exe（推荐日常使用）

```powershell
npm run dist
```

会做三件事：

1. 打包出 `MeetingNotes.exe`（带图标）
2. 装到 `%LOCALAPPDATA%\Programs\MeetingNotes\`
3. 在**桌面**和**开始菜单**各建一个「会议笔记」快捷方式

之后双击桌面图标就能用。改了代码想更新时，先关掉正在运行的会议笔记，再跑一次 `npm run dist`。

### 3. 自检（可选，不需要任何 key）

```powershell
npm run selftest
```

以「没有任何 key 的新用户」身份运行，检查系统声音和麦克风能不能捕获、Markdown 和 PDF 能不能导出、没填 key 时界面提示是否正常。结果写在 `%TEMP%\meeting-notes-selftest\selftest.log`，界面截图是同目录的 `nokeys.png`。

## 配置 API key

应用需要两类 key：

| 用途 | 服务（任选其一即可） | 在哪申请 | 说明 |
|---|---|---|---|
| **语音识别**（必需） | **AssemblyAI**（默认） | [assemblyai.com](https://www.assemblyai.com/) → Dashboard → API Keys | 边说边出字，断句好，支持中英混合 |
| | **Deepgram** | [console.deepgram.com](https://console.deepgram.com/) → API Keys | 延迟最低 |
| | **OpenAI** | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | 准确率高，一句说完才出字 |
| **AI 纪要 / 整理稿**（可选） | **Claude**（默认） | [console.anthropic.com](https://console.anthropic.com/) → API Keys | 默认模型 Claude Opus 5.5，可换 Sonnet / Haiku（更便宜） |
| | **OpenAI** | 同上 | 两个都填时，一个出错自动换另一个 |

**最少只要一个语音识别 key 就能用**：录制、实时逐字稿、改字、笔记、导出 MD / PDF 全都可以。不填 Claude / OpenAI 的 key 时，只是「✨ 生成纪要」和「✨ AI 整理成脚本」两个按钮会变灰，并提示去设置里填；以后想用再补上就行。只有一个 OpenAI key 的话，转写和 AI 功能都能用。

这些服务都按用量收费（大多有免费额度），具体价格看各自官网。

### 填 key 的三种方式（任选一种）

**方式一：在应用里填（最简单）**
打开应用 → 左下角 **⚙ 设置** → 把 key 粘贴到对应输入框，自动保存。

**方式二：`api.txt` 文件**
新建 `api.txt`，一行一个。下载版放在 `MeetingNotes.exe` 同一个文件夹；源代码版放在项目文件夹（和 `package.json` 同一层）：

```text
AssemblyAI: 你的key
Deepgram: 你的key
OpenAI: 你的key
Anthropic: 你的key
```

冒号前写服务名（大小写随意，中文冒号也行），不用的行可以不写。`api.txt` 已经在 `.gitignore` 里，**不会被提交到 Git**。

**方式三：环境变量**

```powershell
setx ASSEMBLYAI_API_KEY "你的key"
setx ANTHROPIC_API_KEY "你的key"
# 也支持 DEEPGRAM_API_KEY、OPENAI_API_KEY
```

设完需要重新打开应用。

优先级：应用里填的 > `api.txt` > 环境变量。

> ⚠️ **安全提醒**：不要把 key 写进代码或提交到 GitHub。如果 `api.txt` 放在 OneDrive / Dropbox 之类的同步文件夹里，它会被同步到云端。key 一旦泄露，去对应网站删掉重新生成。

### 其他设置

- **识别语言**：中英混合（默认）/ 英语 / 中文。
- **专有名词**：填人名、公司名、技术词（逗号分隔），识别时会优先认出这些词。
- **纪要语言**：中文 / English / 跟会议语言一致。
- **思考强度**：low 更快更省，high 更细。
- **默认导出文件夹**：下载版默认是「文档\Meeting_Notes」，源代码版默认是项目文件夹旁边的 `Meeting_Notes/`。

## 使用

1. **新建会议**：`Ctrl+N` 或左上角「＋ 新建会议」，改个标题；在「说话人」里把「我 / 对方」改成真实名字。
2. **开始录制**：点「● 开始录制」。第一次可能会问麦克风权限。两条电平条在跳说明声音进来了，绿点表示识别服务已连上。
3. **看逐字稿**：内容实时出现在「逐字稿」标签页；灰色斜体是正在识别的半句话。识别错的字点一下直接改。
4. **停止录制**：再点一次按钮。之后可以「继续录制」。
5. **生成纪要**：切到「纪要」→「✨ 生成纪要」。生成后可以点进去手动改。
6. **整理成脚本**：「整理稿」→「✨ AI 整理成脚本」。
7. **写笔记**：「笔记」标签页随时写，生成纪要时会参考。
8. **导出**：右上角「导出」或 `Ctrl+E` → 选 Markdown / PDF → 勾选要包含的部分 → 选保存位置。导出后可以直接打开或在文件夹中显示。

| 快捷键 | 作用 |
|---|---|
| `Ctrl+N` | 新建会议 |
| `Ctrl+E` | 导出 |
| `Esc` | 关闭弹窗 / 退出编辑 |

### 小贴士

- **戴耳机效果最好**。外放时麦克风会把对方的声音也录进「我」这一路。
- 电脑声音只有一路，远端多个人都会记在「对方」名下；AI 整理稿会按内容分段，但分不出具体是谁。
- 不想录自己，可以在设置里关掉「同时录我的麦克风」。
- 录会议前请先征得参会者同意，有些地区法律要求所有人知情。

## 数据存在哪里

| 内容 | 位置 |
|---|---|
| 会议页面（每页一个 JSON） | `%APPDATA%\meeting-notes\pages\` |
| 删除的页面（可以手动找回） | `%APPDATA%\meeting-notes\trash\` |
| 设置和在应用里填的 key | `%APPDATA%\meeting-notes\settings.json` |
| 导出的 MD / PDF | 你选的文件夹（默认 `Meeting_Notes/`） |
| 安装的程序（`npm run dist` 后） | `%LOCALAPPDATA%\Programs\MeetingNotes\` |

音频不会保存，只会发给你选的语音识别服务做实时转写；生成纪要时转写文字会发给 Claude 或 OpenAI。

## 卸载

1. 删除 `%LOCALAPPDATA%\Programs\MeetingNotes\`
2. 删除桌面和开始菜单里的「会议笔记」快捷方式
3. （可选，会删掉所有会议记录）删除 `%APPDATA%\meeting-notes\`

## 常见问题

**点开始录制提示「还没填语音识别的 API key」**：按上面「配置 API key」至少填一个 AssemblyAI / Deepgram / OpenAI 的 key。

**电平条不动 / 没有字**：确认会议声音是从这台电脑的扬声器或耳机播放的；电脑声音那一路的小圆点变绿才表示识别已连上，变红把鼠标放上去能看到原因（多半是 key 无效或额度用完）。

**生成纪要失败**：检查 Claude / OpenAI 的 key 和余额；也可以在设置里换成 Haiku 之类更便宜的模型。

**`npm run dist` 报「MeetingNotes.exe 正在运行」**：先关掉会议笔记再打包。

## 项目结构

| 文件 | 作用 |
|---|---|
| `main.js` | Electron 主进程：窗口、系统声音 loopback、录制、AI、导出 |
| `preload.js` | 主进程和界面之间的接口 |
| `src/` | 界面（`index.html`、`renderer.js`、`styles.css`），`pcm-worklet.js` 把声音转成 16 kHz PCM |
| `lib/stt.js` | 语音识别服务选择和自动切换 |
| `lib/assemblyai.js` `lib/deepgram.js` `lib/openai-stt.js` | 三家流式语音识别 |
| `lib/llm.js` | 纪要、整理稿的提示词和流式调用（Claude / OpenAI） |
| `lib/store.js` | 会议页面存储 |
| `lib/format.js` `lib/md.js` | 导出 Markdown / PDF |
| `lib/settings.js` | 设置和 key 的读取 |
| `scripts/build.js` | 打包 exe、安装、建快捷方式；`npm run release` 打出发布用的 zip（在 `dist/`） |
| `scripts/make-icon.js` | 生成 `assets/icon.ico`（`npm run icon`） |
