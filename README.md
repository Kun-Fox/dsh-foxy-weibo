# dsh-foxy-weibo

> 🖥️ **免 DSH 启动版**：[下载 Foxy 桌面版](https://github.com/Kun-Fox/dsh-foxy/releases/latest)——把 DeepSeek Harness 与全部 6 个 Foxy 插件打成一个独立目录，解压双击 `Foxy.exe` 即用，不必单独安装 DSH；数据存在程序目录 `data\` 下。

Foxy 的微博子插件：按预设关注微博账号、阅读博文、判断是否评论或记录，并通过 `foxyMemory` 写入微博事件。

> 运行于 DSH。它依赖 `dsh-foxy`（人设）和可选的 `dsh-foxy-memory`（记忆）。

## 依赖关系

- 必需：`dsh-foxy`。
- 记忆：`dsh-foxy-memory`；跨平台落库时可连接 `koishi-plugin-chatluna-foxy-memory`，微博事件通过 `foxyMemory` provider 写入。
- QQ 侧记忆由 Koishi 插件管理，本插件不直接读写 Koishi 数据库。

## 功能

- **阅读目标账号博文**：按设定时间阅读监控账号的博文，每篇写入一条“目标账号博文”记忆，按博文 ID 去重；`replyMode: off` 时定时任务也只做“读取 + 写记忆”，不跑判断模型、不发评论；
- 自动运行一定留痕：每次运行都会写 `state.json` 的 `lastRun/lastResult`，失败再写 `lastError` 与 `history`（`action: error`）；设置页显示「上次读取失败：…」，定时失败后 15 分钟自动重试一次；
- 记忆写入失败（记忆桥/插件未加载）不会把博文标成已处理，下一轮会自动重试，避免永久漏记；
- 可选对博文发表一级评论；可设置评论起始时间（`replyAfter`），只评论该时间之后的博文；
- 评论前按预设判断 `skip / comment`，不设最少字数，最多 80 字；
- 可读取 Foxy 已有记忆作为判断上下文；支持回复博文下针对 Foxy 评论的楼中楼（含接口未内联返回时按评论 cid 拉取子评论）；
- 自检去重：已评论/已跳过的博文写入 `postSeen`，不会重复评论同一篇；运行前还会检查博文下是否已有本账号评论，避免 state 重置后重复评论；
- 跨进程状态锁：同一 `DSH_HOME` 下多个 DSH 实例不会同时扫描并互相覆盖 `state.json`；
- 阅读、评论事件写入 Foxy 记忆，字段包含 `platform: weibo`、`channelType: weibo_post`、`eventType: weibo_owner_post|weibo_comment`；博文记忆由预设提炼为 1–2 句，日期只到天，不保存全文、图片地址或博文链接；
- 回复楼中楼使用 `POST https://weibo.com/ajax/comments/reply`（`id` + `cid` + `comment`），并带 `without_mention=1`，避免额外 @；
- **快速提取记忆**：一次性读取监控账号的全部往期博文，按自然周/月/年分组；每组调用模型整合为一条阶段记忆，重要事件保留日期与细节，并在正文标注时间段；同一分组不会重复写入；
- 设置页提供扫码登录、Cookie 备用、监控账号 UID、模型、每日时间、评论模式、评论起始时间、楼中楼回复开关、记忆开关、调试日志，以及「立即检查博文 / 立即读取博文 / 立即回复」。

## 安装

```powershell
dsh plugin --profile desktop add file:D:\Documents\deepseek-harness\default-workspace\dsh-foxy-weibo
```

安装后完整重启 DSH。入口在 **Foxy → 微博**，设置页也会出现同名条目。

## 配置

判断提示词可通过设置页的「判断提示词（附加）」追加到内置提示词后；留空使用内置。自定义要求不会改变 JSON 输出格式。

### 扫码登录

设置页点「扫码登录」，用微博 App 扫码确认即可。插件会：

1. 获取 `login.sina.com.cn` 的二维码；
2. 轮询扫码状态；
3. 登录成功后合并 `SUB/SUBP/XSRF-TOKEN` 等 Set-Cookie；
4. 自动填写账号 UID，并把 Cookie 保存到本机。

二维码过期时点「刷新二维码」。也可以继续手动填 Cookie 作为备用。

### 微博 Cookie

读取公开时间线在部分网络环境会触发微博风控（HTTP 432），因此建议登录：

- `SUB`
- `SUBP`
- `XSRF-TOKEN`

Cookie 只保存在本机 `~/.dsh/foxy-weibo/settings.json`，不会回传给前端。插件优先使用 `m.weibo.cn`，失败时用 `weibo.com/ajax/statuses/mymblog` 作为备用接口。

### 监控账号 UID

`监控账号 UID` 是被阅读、被评论的目标账号（通常是主人账号）；`当前账号` 是扫码登录的机器人账号，两者可以不同。插件不会把登录的机器人账号当成监控账号。

UID 是微博用户主页 URL 里的数字 ID，例如 `https://weibo.com/u/1234567890`。

### AI 模型

插件不经过 DSH 内置 agent，直接调用 OpenAI 兼容的 `/chat/completions`：

- Base URL：例如 `https://api.deepseek.com`
- 模型名：例如 `deepseek-chat`
- API Key：只保存在本机

系统提示词来自 `~/.dsh/foxy/presets/preset.yml` 的 `persona` 字段。

### 快速提取记忆

设置页「快速提取记忆」用于把全部历史博文一次性整理成长期记忆：

- 分组单位：按周、按月或按年；每一组只写入一条阶段记忆；
- 读取范围：监控账号的全部可见博文（不是只取最近一个时间段）；
- 每组内容：阶段总结 + 最多 5 条重要事件；重要事件会保留日期、标题和细节；
- 记忆正文以 `我在微博回顾了 YYYY-MM-DD 至 YYYY-MM-DD 的博文：...` 开头，召回时能看出时间段；
- 提取只读博文，不评论；任务在后台运行，设置页会显示当前分组与进度；
- 同一分组已完成后不会重复写入；需要重新生成时需更换分组单位或清理 `state.digests`。

提取提示词可在同一卡片中追加，不会改变 JSON 输出契约。

## 建议顺序

1. 扫码登录，填监控账号 UID，`enabled: true`、`replyMode: off`；
2. 设置每日检查时间，或先点「立即检查博文」，只拉取博文列表、不写记忆、不评论；
3. 点「立即读取博文」把未读博文写入 Foxy 记忆，按博文 ID 去重；
4. 确认判断正常后，再开启 `replyMode: auto`，每日上限先设为 1；
5. 「立即回复」会真实评论一篇，适合测试；「回复楼中楼」只处理针对 Foxy 评论的新回复；
6. 评论有账号风控，不要高频；阅读往期博文会写入记忆，但按博文 ID 去重。

## 记忆事件

微博插件写入的示例：

- 阅读目标博文：`我看到 <博主> 发了一条微博：「...」`
- 评论博文：`我在微博评论了 <博主> 的博文「...」：...`

事件字段：

```json
{
  "platform": "weibo",
  "channelType": "weibo_post",
  "channelId": "<post id>",
  "eventType": "weibo_browse",
  "sourceLabel": "微博",
  "scene": "weibo"
}
```

## 限制

- 微博没有稳定的官方开放评论 API；Cookie 过期、风控或接口变更会导致读取/评论失败；
- 未登录时微博常返回 HTTP 200 + `{ok:-100}` 或空 cards，插件会显式判定为“登录态失效”而不是“没有新博文”；Cookie 失效只能在设置页重新扫码，插件不会自动绕过登录墙；
- 读取评论使用热门评论接口，可能不是全量；
- 评论是否显示受微博审核影响，插件只能提交，不能保证公开可见；
- 当前只做关注用户的时间线，不做搜索/超话/转发；
- 自动评论默认关闭。

## 开发

```powershell
node --check lib/index.js
node test/test-weibo.cjs
node test/test-client.cjs
```

## License

MIT

## 使用状态

**只读可用**：浏览时间线、抓取内容不会触发风控。
**评论、回复、点赞等写操作有账号风控风险**，请自行判断要不要开；只读不回复是安全的。

## 遇到问题

- 提交 [GitHub Issue](https://github.com/Kun-Fox/dsh-foxy-weibo/issues/new/choose)
- 或直接联系作者 QQ：**2242711967**
