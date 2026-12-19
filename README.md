# 小助 · 生活计划助手

[![license: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](package.json)

[English](README.en.md)

![小助 · 生活计划助手](docs/assets/social-preview.png)

一个跑在自己电脑上的生活计划助手：先通过聊天了解你，再用代码守住过敏、伤病、预算这些硬约束，最后给出可执行的计划。数据不出本机。

## 它是什么

- **有记忆**：每轮对话后抽取关于你的稳定事实，每条都能追溯到原话，可改可删。
- **有边界**：跑量上限、伤病降级、备孕/孕期保守规则由规则层计算，模型只负责措辞。
- **有闭环**：计划可以采纳、换一个、回访；没完成下周就减量，连续完成才加量。
- **可自托管**：一个 SQLite 文件装下全部数据，服务默认只监听 `127.0.0.1`。

## 不是什么

- 不是医疗产品：不做诊断、不给用药建议、不承诺减脂或疗效。涉及伤病、孕期、慢性病时，请先咨询医生。
- 不是万能助手：当前只覆盖运动计划闭环；出行建议未实现，饮食入口未开放。
- 不是云端服务：没有账号体系、没有同步、没有任何行为埋点。

## 快速开始（不需要模型）

```powershell
npm install
npm run demo
```

打开终端打印的地址，粘贴同一屏打印的令牌即可。演示模式使用 mock provider，数据写在 `data/demo.db`，可随时删除。

接真实模型、局域网访问、邮件提醒等配置见下方「接真实模型」与「登录与访问令牌」。

## 界面

![演示：聊天 → 档案 → 本周计划](docs/assets/demo.gif)

| 聊天与档案 | 本周计划 |
|---|---|
| ![聊天页](docs/assets/screenshot-chat.png) | ![本周计划](docs/assets/screenshot-advice.png) |

## 为什么不是另一个聊天套壳

```
档案事实 → 规则层（纯函数，可单测）
              ├─ 算出跑量上限、时长、强度、能否跑
              ├─ 伤病 / 备孕 / 预算命中 → 换项目或降量
              └─ 产出骨架
                    ↓
              模型只改写 why 与替代方案
                    ↓
              校验：数字必须等于规则值、必须提到卡片项目，否则整份回退骨架
```

模型可以写错话，但不能改数字。这条分工写进了代码和测试，不靠提示词自觉。

## 当前限制

- 单账号：表结构已按多用户设计，但没有注册与用户管理界面。
- 启动脚本以 Windows 为主；Linux/macOS 可直接 `node server/index.mjs`。
- 本地模型需要约 1GB 下载；不想下载时用 `npm run demo`。
- 抽取召回仍会漏：一句话塞太多信息时可能只抽一部分。

设计文档：[`docs/PLAN.md`](docs/PLAN.md)（三层记忆模型、建议生成管线、成本核算）

发布与推广：[`docs/OSS-LAUNCH.md`](docs/OSS-LAUNCH.md)（发布清单、首月渠道节奏、验证指标）

---

## 当前进度：P0 + P1

**P0（已完成）**

- 本地 HTTP 服务 + 浏览器界面，零框架依赖（只用 `node:http`）
- 会话与消息持久化：SQLite（官方 wasm 构建），单文件落在 `data/assistant.db`，重启不丢
- 流式对话：SSE 增量输出，中途断开会被记录
- Provider 抽象：`ollama`（真模型）/ `mock`（假模型，用于无模型环境）
- 会话列表、自动标题、删除会话

**P1（已完成）**

- 抽取管线：每轮对话后把"关于用户的稳定事实"抽成结构化 JSON（`core/extract.mjs`）
- 合并策略：高置信度自动生效，低置信度进「待确认」，与旧值冲突时按置信度决定替代还是询问
- 档案面板：右侧「我了解到的你」，显示完成度、字段来源（可溯源到原话）、支持编辑/删除/确认
- 每条事实带 `evidence`（用户原话片段），改过的记 `source=manual`

### 补全缺失字段

关键字段缺一项，建议就缺一块输入（比如没有"伤病"就只能给通用方案）。所以面板里把缺的项列出来，直接填：

```
还差 4 项，可以直接填
  伤病与限制        [填写]
  主要目标          [填写]
  每周可支配时间     [填写]
  预算             [填写]
```

点「填写」就地展开输入框，保存后写为 `source=manual`、置信度 1、直接生效。

**为什么这类字段用表单而不是对话抽取**：过敏、伤病、预算这类硬约束，模型抽取容易写成"膝盖有点疼"这种模糊值，而且会被临时状态污染。表单是精确输入，代价是用户要打字——对关键字段值得。

字段白名单在 `core/extract.mjs` 的 `STANDARD_KEYS`，不在白名单里的 key 会被拒绝（400），防止档案被写脏。

**P2（进行中）**

- 建议引擎：规则层算数字（跑量上限、时长、能否跑），模型只写措辞（`core/advice/`）
- 三重校验：数字必须等于规则值、必须围绕卡片项目写、字段缺一即回退默认文案
- 建议页 `/advice.html`：本周计划卡片 + 采纳 / 换一个 / 不想要
- 采纳埋点：按用户统计生成量、采纳率、按周分布
- 鉴权与多用户隔离（B+）：令牌登录、`user_id` 隔离

**尚未实现**

- 出行建议器
- 检索层（FTS5 / 向量）
- 加密、云同步
- 饮食入口：规则和页面已有，但验证不足，暂未在界面开放

## 建议引擎怎么工作

```
档案事实 → 规则层（纯函数，可单测）
              ├─ 解析跑量：「每周跑 3 次，每次 5 公里」→ 15 公里/周
              ├─ 周上限 = 基线 × 1.1（无记录时按 10 公里起步）
              ├─ 伤病命中（膝/踝/腰/疼…）→ 换低冲击项目
              └─ 产出骨架：主课 / 副课 / 拉伸，含时长与强度
                    ↓
              模型只改写 why 与替代方案
                    ↓
              校验：数字必须对得上、必须提卡片项目、长度合规，否则整份回退骨架
```

**为什么这么分工**：模型可以写错话，但不能改数字。用户信任建立在"从不违反硬约束"上，这一点不能交给概率。

采纳率定义：`accepted / (accepted + rejected)`，只统计用户明确表过态的；`shown` 未处理的不计入。

满两周后，`/advice.html` 会出现"按周采纳情况"表：**周次（本周/上周/N 周前）· 生成 · 采纳 · 不要 · 采纳率 · 档案完成度**。

最后那一列是**生成计划当时的档案快照**——它让"采纳率低"可归因：完成度 2/6 时低是"还不了解你"，完成度 5/6 还低才是"建议本身不行"。

### 完成回访与执行率

采纳只代表"打算做"。所以一周过去后，`/advice.html` 顶部会问一次：

```
上周的计划，完成得怎么样？
W43 · 3 个动作 · 约 65 分钟
[ 都做了 ]  [ 做了一部分 ]  [ 没做 ]
```

聊天页顶部同时会出现「上周计划还没回访」的提示，点进去就是这张卡。

| 指标 | 含义 |
|---|---|
| 采纳率 | 采纳周数 / 表态周数 —— 愿不愿意用 |
| **执行率** | `done / (done + partial + none)` —— 采纳之后真的做完了多少 |

只有"周已经过去 + 已采纳 + 没回访"才会问，周中不会催。

### 回访结果会改变下周

回访不是"记一笔"，而是下一步的输入：

| 上周结果 | 本周的量 | 卡片 |
|---|---|---|
| 都做了 | 正常加量（×1.1） | 正常 |
| 做了一部分 | 持平，不加量 | 正常 |
| 没做 | 减到 ×0.9 | 标题带「轻松版」 |

理由里会写明原因（"上周没做成，这周先把量降下来"），不是悄悄改数字。

### "换一个"是真的换

规则按约束给出 3 个变体，点「换一个」把变体往后推一格：

```
variant 0: 散步 30 分钟
variant 1: 快走 30 分钟
variant 2: 室内拉伸 + 靠墙静蹲 30 分钟
```

**时长、强度、禁忌都不变**，换的只是项目——所以"换一个"不会把约束换掉。

之前这里有个 bug：规则是确定性的，重新生成出来的卡片一模一样，按钮等于"重新说一遍同样的话"。现在变体存在 `payload.variant`，反复点会在三种形式之间循环。

### 特殊情况：备孕 / 孕期 / 哺乳

规则的输入是用户自己写的自由文本，有些状态必须单独识别，否则会给出不该给的建议：

| 命中 | 处理 |
|---|---|
| `备孕 / 怀孕 / 孕期 / 哺乳` | 主课换成**散步**（不推单车、不推跑跳），单次 ≤ 30 分钟，强度压到"能正常说话、不喘" |
| 计划顶部 | 一条黄色提示：按最保守方案给出，强度请先和医生确认 |

这不是医疗建议，是把"我不确定，请先问医生"写进方案里——比假装懂安全。代码在 `core/advice/rules.mjs` 的 `SPECIAL_STATE`。

## 定时推送

默认**每周五 20:00** 自动生成下一周的计划，服务启动时会先补一次（关着机错过周五，开机后仍会生成）。

| 变量 | 默认 | 说明 |
|---|---|---|
| `ASSISTANT_ADVICE_AUTO` | `on` | 设 `off` 关闭定时生成 |
| `ASSISTANT_ADVICE_WEEKDAY` | `5` | 周几生成（1=周一 … 7=周日） |
| `ASSISTANT_ADVICE_TIME` | `20:00` | 生成时刻 |

生成后会有两条提醒路径：

1. **聊天页顶部提示条**：「本周计划已生成 · 去看看」，点进去即标记已读；
2. **`/advice.html`**：打开页面自动标记已读。

### 邮件通知（手机能收到的那种）

浏览器推送在国内基本不可用（要 HTTPS + Google FCM，华为浏览器也不给普通网页开 Web Push），所以走邮件：

```powershell
# 1. 填 .env（参考 .env.example）
ASSISTANT_NOTIFY=email
ASSISTANT_SMTP_USER=你的QQ邮箱@qq.com
ASSISTANT_SMTP_PASS=授权码          # 邮箱设置里生成的，不是登录密码
ASSISTANT_NOTIFY_TO=你的QQ邮箱@qq.com
ASSISTANT_PUBLIC_URL=http://<你的局域网IP>:8787

# 2. 验证
npm run notify:test
```

只在两件事发生时发信，其它时间不打扰：

| 时机 | 内容 |
|---|---|
| 周五生成计划后 | 「本周计划已经生成，共 3 个动作」+ 链接 |
| 每天 8:00–21:00，上周还没回访 | 「上周的计划还没回访」+ 链接（每份只催一次） |

**内容刻意含糊**：不写伤病、体重、备孕这些，只写"有事发生"。邮件会落在邮件服务商的服务器上，健康信息不出本机。

同一份计划不会重复发——`notifications` 表按 `(user_id, kind, ref)` 去重。

实现上没有第三方库：`core/notify/smtp.mjs` 自己实现了 SMTP 协议（EHLO / AUTH LOGIN / DATA），QQ 邮箱走 `smtp.qq.com:465` 隐式 TLS。

## P1 怎么用

1. `npm start` 打开界面，随便聊几句，例如：「我一般一点睡八点起」「我不能吃辣」「每周大概能空两个晚上」。
2. 右侧面板会逐条出现卡片，底下有完成度（6 项关键信息齐了才算"能开口给建议"）。
3. 低置信度的条目在黄色「需要你确认」区，点确认才生效；点字段可以改，也可以删。
4. 卡片左下角显示依据的原话，鼠标悬停能看到完整句子。

---

## 快速开始

**最省心：装一次开机自启，之后什么都不用点。**

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

它注册一个计划任务「小助 Daemon」：登录后 30 秒启动，隐藏窗口，然后**每分钟自检一次**——模型挂了、应用挂了都会自动拉起来。

```powershell
Start-ScheduledTask -TaskName '小助 Daemon'        # 立刻启动，不用等下次登录
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove   # 取消自启
```

自检记录在 `logs\daemon.log`。守护脚本是 `scripts/daemon.ps1`，它调用幂等的 `start-all.ps1`（健康的会跳过，缺什么起什么），所以重复执行没有副作用。

> 为什么要这个：定时生成跑在应用进程里，应用没起来，周五 20:00 就等于不存在。实测过一次——周五那天没开机，W44 是第二天开机后才"补生成"的。

**手动方式：双击项目根目录的 `start.bat`**（Windows）。

它会依次起两个模型服务（1.5B 对话 / 3B 抽取）+ 应用，等就绪后自动打开浏览器。关掉命令行窗口不影响服务（进程是隐藏窗口独立运行的）。要停就双击 `stop.bat`。

手动启动：

```powershell
npm install
npm run doctor                                   # 检查 Node、数据库、模型是否就绪
npm run user:create -- --name 你的名字 --password "你的密码"   # 设置访问密码
npm start                                        # 打开 http://127.0.0.1:8787，用密码登录
```

> 也可以继续用随机令牌：`npm run user:create -- --name 你的名字`，终端会打印一串 43 位令牌，复制保存。

> 两个脚本都按**端口是否真的响应**来判断服务状态，而不是只看 pid 文件——
> Windows 的 pid 会被复用，只查 pid 会出现"以为在跑，其实早就退了"（踩过一次：
> `chat.pid` 指向了系统进程 `audiodg.exe`，导致 11435 一直没起来）。

没有装 Ollama 也想先看界面：

```powershell
$env:ASSISTANT_LLM='mock'; npm start
```

## 登录与访问令牌

服务不再匿名开放：除了 `/api/health` 和静态页，所有接口都要求凭证。

- 两种都可以，登录页填任意一种：
  - **自定义密码**：`npm run user:create -- --password "至少 8 位"`；
  - **随机令牌**：`npm run user:create`，终端打印一次，复制保存。
- 登录页（`/login.html`）验证后换成 HttpOnly cookie，30 天有效；
- 登录失败每分钟限 5 次，防暴力猜；
- 忘记密码/令牌：先停服务，再重新执行 `user:create -- --password ...` 或 `--rotate`（旧的立即失效）。

密码只存 sha256 哈希，适合本机/局域网使用；建议 12 位以上，不要复用其他网站的密码。

**顺序很重要**：`user:create` 要在服务停止时执行，否则服务内存里的库会把文件覆盖，刚设置的凭证会丢。检测到服务在跑时命令会直接退出。

### 让同一个局域网的手机/平板访问

```powershell
$env:HOST='0.0.0.0'; npm start
# 然后用 http://<本机局域网IP>:8787 打开，登录页同样填那串令牌
```

需要放行 Windows 防火墙的 8787 端口。**不要做公网端口映射**：这是明文 http，且健康数据敏感。跨网络访问请用 Tailscale 组网。

### 数据归属

`conversations` 和 `profile_facts` 都带 `user_id`，所有查询按用户隔离。当前只有一个账号（B+ 阶段），但表结构和代码已经是多用户的——开注册时只需加用户管理界面，不用改表。

## 接真实模型

两条路，按你的网络环境选。**实测**：本机拉 Ollama 的模型只有约 137 KB/s（940MB 要两小时），而 ModelScope 有 4.3 MB/s，所以当前用的是第二条。

### A. llama.cpp + ModelScope GGUF（当前使用，推荐）

```powershell
# 1. 模型（约 1GB，几分钟下完）
curl.exe -L -C - -o "$env:USERPROFILE\models\qwen2.5-1.5b-instruct-q4_k_m.gguf" `
  https://modelscope.cn/models/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/master/qwen2.5-1.5b-instruct-q4_k_m.gguf

# 2. 运行时（22MB，纯绿色，解压即用）
curl.exe -L -o llama-cpu.zip https://github.com/ggml-org/llama.cpp/releases/download/b11796/llama-b11796-bin-win-cpu-x64.zip
Expand-Archive llama-cpu.zip -DestinationPath "$env:USERPROFILE\Downloads\llama\bin"

# 3. 起模型服务（OpenAI 兼容，监听 11435）
powershell -File scripts\start-model.ps1

# 4. 另开一个终端起应用
$env:ASSISTANT_LLM='openai'
$env:ASSISTANT_OPENAI_BASE='http://127.0.0.1:11435/v1'
$env:ASSISTANT_MODEL='qwen2.5-1.5b-instruct'
npm start
```

整条链路不写注册表、不装服务，模型文件放哪都行（改 `start-model.ps1` 的 `-Model` 即可）。

### B. Ollama

```powershell
# 安装： https://ollama.com/download  然后
ollama pull qwen2.5:1.5b-instruct
$env:ASSISTANT_LLM='ollama'; npm start
```

网络好时 Ollama 更省事（自动管理模型、提供 GUI）；网络差就换 A。

### 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ASSISTANT_LLM` | `ollama` | `ollama` / `openai` / `mock` |
| `ASSISTANT_OPENAI_BASE` | `http://127.0.0.1:11435/v1` | OpenAI 兼容端点（llama.cpp / DeepSeek / vLLM 都行） |
| `ASSISTANT_API_KEY` | 空 | 用云端 OpenAI 兼容服务时填 |
| `ASSISTANT_MODEL` | `qwen2.5:7b-instruct-q4_K_M` | 对话模型 |
| `ASSISTANT_EXTRACT_MODEL` | 同对话模型 | 抽取模型（建议单独指 3B，更准） |
| `ASSISTANT_EXTRACT_BASE` | 同 `ASSISTANT_OPENAI_BASE` | 抽取走另一个端点（如 3B 跑在 11436） |
| `ASSISTANT_EXTRACT_PASSES` | `2` | 抽取轮数，取并集；设 `1` 关闭（快一倍但会漏） |
| `ASSISTANT_EXTRACT` | 开 | 设为 `off` 关闭自动抽取 |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Ollama 地址 |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | 服务监听；默认只本机可访问 |
| `ASSISTANT_DB` | `data/assistant.db` | 数据库文件 |

---

## 抽取质量实测（CPU）

`npm run eval:extract` 用 5 段真实语气的对话做回归。两个模型各跑两轮：

| 能力 | Qwen2.5-1.5B | Qwen2.5-3B |
|---|---|---|
| 作息 / 运动 / 过敏 / 口味 | 稳定命中 | 稳定命中 |
| 临时状态（「这两天胃不舒服」） | **会记成事实**（50%，进待确认） | 正确返回空 |
| 「想减五公斤」归类 | 正确 → `goals.primary` | 一律归 `diet.diet_goal`（已加归一规则修正） |
| 多余噪音（把「不想节食」记成次要目标） | 有 | 几乎没有 |
| 两轮结果一致性 | 有波动 | 两轮完全一致 |
| 单次抽取耗时 | 1.5–3 s | 2.3–7 s |

**结论：抽取用 3B，对话用 1.5B。** 抽取在 `done` 之后才跑，慢几秒不影响体验；对话要的是首字快。

不加硬校验时，1.5B 的原始输出大约只有 3/5 可用。因此这些校验是必需品，不是优化：

| 校验 | 拦住的真实错误 |
|---|---|
| `key` 属于该 domain 的白名单 | 作息被塞进 `goals.work_schedule` |
| `evidence` 必须出自用户原话 | 编造「过敏 = 无」、把助手问句当事实 |
| 抽取上下文不含助手发言 | 助手问「几点下班」被抽成用户目标 |
| 临时状态降置信度 | 「这两天胃不舒服」变成长期健康事实 |
| 多值字段合并 + 同主题覆盖 | 「花生过敏」被当成与「不能吃辣」冲突 |
| 字段级取值校验 | 「不喜欢节食」被记成外食频率 |
| 结果目标归一 | 3B 把减重归到 `diet.diet_goal`，完成度永远差一项 |

已知剩余弱点：**召回不稳**（同样一句话，偶尔漏抽作息或目标）。已经用「两次抽取取并集」缓解：

| 配置（3B，每样例重复 10 次） | 完全正确率 | A 样例耗时 | 多余条目 |
|---|---|---|---|
| 单轮 | 48/50（96%） | 5.3 s | 1 |
| **两轮并集（默认）** | **50/50（100%）** | 10.3 s | 2 |
| 两轮并集 + 单轮降级 | 50/50（100%） | 10.3 s | 2（全部进待确认） |

并集的规则：两轮都抽到且一致 → 置信度 +0.05；两轮说法不同 → 取更确信的但压到 0.7；只在一轮出现 → 压到 0.7（当作"可能是采样编的"，等用户确认）。

**仍会漏的情况**：一句话里塞太多信息时（例如把作息、运动、目标、过敏写进同一段），模型会只抽一部分。解决办法是让抽取按句子分段做，或引导用户一次说一件事。

## 目录结构

```
server/index.mjs      HTTP 服务、路由、SSE、鉴权中间件
core/chat.mjs         一轮对话的编排：落库 → 拼上下文 → 流式产出 → 落库
core/extract.mjs      从对话抽结构化事实（提示词 + 容错解析）
core/memory.mjs       档案合并：自动生效 / 待确认 / 冲突替代，读写与完成度
core/auth.mjs         令牌哈希、用户查询、登录限速
core/prompt.mjs       系统提示词（会把已知档案拼进去）
core/llm/             provider 抽象（ollama / openai 兼容 / mock）与错误翻译
db/index.mjs          SQLite 封装：迁移、查询、整库原子落盘
db/migrations/        SQL 迁移，按文件名版本号顺序执行
web/app.js            聊天界面与 SSE 消费
web/profile.js        「我了解到的你」面板：编辑/删除/确认
web/login.html/js     登录页
scripts/doctor.mjs    环境体检
scripts/smoke.mjs     端到端冒烟（33 项检查，含鉴权、隔离、建议、定时、回访、补档案、饮食）
scripts/extract-eval.mjs  抽取质量评估（5 段真实语气对话）
scripts/start-all.ps1     一键起两个模型 + 应用
scripts/daemon.ps1        守护：每分钟自检，缺什么补什么
scripts/install-autostart.ps1  注册/移除登录自启任务
scripts/create-user.mjs   生成/轮换访问令牌
```

## API

除 `/api/health` 与登录相关接口外，全部需要登录（`Authorization: Bearer <token>` 或 `assistant_token` cookie）。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/login` | 用令牌换 cookie |
| POST | `/api/logout` | 清除 cookie |
| GET | `/api/me` | 当前用户 |
| GET | `/api/health` | 服务、模型、数据库状态 |
| GET | `/api/conversations` | 会话列表 |
| POST | `/api/conversations` | 新建会话 |
| DELETE | `/api/conversations/:id` | 删除会话及其消息 |
| GET | `/api/conversations/:id/messages` | 会话历史 |
| POST | `/api/conversations/:id/chat` | 流式对话（SSE：`start` / `delta` / `done` / `facts` / `error`） |
| GET | `/api/profile` | 档案：活跃事实 + 待确认 + 完成度 |
| POST | `/api/profile/facts/:id/confirm` | 确认一条待定事实 |
| POST | `/api/profile/facts/:id/reject` | 忽略一条待定事实 |
| PATCH | `/api/profile/facts/:id` | 修改事实（值 / 置信度） |
| DELETE | `/api/profile/facts/:id` | 删除事实 |
| GET | `/api/advice` | 建议列表 + 采纳埋点 |
| POST | `/api/advice/generate` | 生成本周运动计划 |
| POST | `/api/advice/:id/feedback` | 采纳 / 不要 / 换一个 |
| GET | `/api/advice/unseen` | 未读提醒 |
| POST | `/api/advice/:id/seen` | 标记已读 |
| GET | `/api/advice/checkin` | 待回访的计划 |
| POST | `/api/advice/:id/checkin` | 记录完成情况（done / partial / none） |

---

## 数据与隐私

- 全部数据在 `data/assistant.db` 单个文件里，不上传任何地方；模型推理在本机 llama.cpp / Ollama 完成。
- 服务默认只监听 `127.0.0.1`；改成 `0.0.0.0` 供局域网访问时，务必确认令牌已设置。
- 令牌只存 sha256 哈希，cookie 是 HttpOnly；登录失败每分钟限 5 次。
- `data/*.db` 已忽略，不会进 git。备份就是复制这个文件。

## 已知限制

- **只有一个账号**：表结构已按多用户设计（`user_id` 隔离），但没有注册/用户管理界面。
- 明文 http：局域网内可被嗅探，跨网络请用 Tailscale，不要做公网端口映射。

- 每次写入会把整库导出落盘（wasm 方案的限制）。单用户量级无感，数据到几十万行再换原生驱动。
- Node 18 可用；升到 20+ 能少一层 wasm 依赖（`node:sqlite`），但不是必须。
- 对话模型仍是 1.5B：质量够用但会偶尔跑偏，P2 建议器上线前建议换 3B 或 API。
