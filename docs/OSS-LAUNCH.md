# 开源发布与推广路线图

> 状态：执行中（本文件是本项目发布与推广的唯一依据）
> 目标仓库：https://github.com/SlowFirst/assistant
> 定位：本地优先、隐私优先的个人生活计划助手
> 原则：**不引入任何行为埋点**。这与「数据不出本机」的卖点直接冲突，所有指标只来自 GitHub 与用户自愿反馈。
> 维护：每完成一项勾选并标日期；每周记录一次数据；改路线先改本文件，再动代码。

---

## 0. 现状诊断（2026-12-19）

### 0.1 仓库状态

| 项目 | 现状 | 影响 |
|---|---|---|
| 默认分支 | `main` | 访客能看到完整代码 |
| 开发分支 | `develop` 与 `main` 同步在 `4ce49d7` | 无 |
| 公开状态 | 已公开，未登录可访问 | 可被搜索与分享 |
| LICENSE | AGPL-3.0-only | 可合法复用，禁止闭源 SaaS |
| Release | `v0.1.0` 指向 `4ce49d7` | 源码包不含旧个人路径 |
| CI | GitHub Actions `smoke` 通过 | 干净环境可复现 |
| 界面素材 | `docs/assets/` 下 3 张截图 + 演示 GIF | 可直接用于渠道 |
| 统计 | 前端无任何统计脚本 | 符合隐私卖点，必须保持 |

### 0.2 产品当前能讲什么

对外的功能必须与代码一致。当前可见入口（`web/index.html`）：

| 能力 | 状态 | 对外可讲 |
|---|---|---|
| 流式对话、会话持久化 | 已完成 | 可以 |
| 从对话抽取档案、可溯源/编辑/确认 | 已完成 | 可以 |
| 运动周计划、采纳、换一个、回访调量 | 已完成 | 可以 |
| 定时生成、邮件提醒 | 已完成 | 可以 |
| 饮食建议 | 有 API 和 `/meal.html`，但入口在 `index.html:35` 被注释收起 | **不讲**，除非先恢复入口并验证 |
| 出行建议 | 未实现 | 不讲 |
| PWA / 手机安装 | 未实现 | 不讲 |
| 加密、整库导出备份 | 未实现 | 不讲 |

**一句话定位**：一个跑在自己电脑上的生活计划助手——先聊天了解你，再用代码守住硬约束，模型只负责把话说明白。

**能讲的三点**：

1. 数据不出本机（本地模型 + 单文件 SQLite）；
2. 数字由规则层计算，模型改不了；
3. 自用成本约 0 元/月，不需要订阅。

**不能讲的三点**：

1. 不做健康管理、不诊断、不给用药建议；
2. 不承诺减脂/改善效果；
3. 不是全能助手，当前只覆盖运动计划闭环。

---

## 1. 发布前清单

### 1.0 仓库结构（最高优先级）

- [x] 处理 `main` 空壳：已把 `develop` 快进合并到 `main` 并推送（`1b4e14b`）
- [x] 确认 GitHub 默认分支与发布分支一致（`main`）
- [x] 仓库设置：
  - [x] About 描述改为对外一句话，不写内部代号
  - [x] 设置 topics：`local-first`、`privacy`、`llm`、`personal-assistant`、`qwen`、`sqlite`、`self-hosted`
  - [x] 上传 social preview（`docs/assets/social-preview.png`）
- [x] 确认公开范围：转 public 前完成 1.2 清理（清理已完成）
- [x] 公开后再验证一次匿名访问：未登录可看到 README 与代码

### 1.1 法务与元数据

- [x] 添加 `LICENSE`（AGPL-3.0-only，来自 SPDX 文本）
- [x] `package.json` 补 `license`、`repository`、`homepage`、`bugs`、`keywords`
- [x] README 增加免责声明（「不是什么」与「数据与隐私」两节）
- [x] README 增加隐私说明：数据位置、如何删除、不会上传

### 1.2 仓库卫生（公开前必须清理）

- [x] 清理 README 中的个人路径与本机信息（局域网 IP 改为占位符，模型路径改为 `$env:USERPROFILE`）
- [x] 扫描 git 历史中的密钥与令牌（只命中占位符与文档说明）
- [x] 确认 `.env`、`data/*.db`、`logs/` 未进入版本库（`.gitignore` 已覆盖）
- [x] `.env.example` 只保留占位符，不含真实邮箱与授权码
- [x] 处理 `git-proxy-fix.bat`：已从仓库删除（属于本机代理配置，历史里可找回）
- [x] 确认没有把 `node_modules/`、`.npm-cache/` 提交进历史
- [x] 检查 `docs/PLAN.md` §10 中的本机路径，已改为中性表述

### 1.3 仓库门面

- [x] README 首屏结构改为：定位 → 是什么/不是什么 → 两条命令 → 架构 → 限制
  - [x] 界面截图与演示 GIF（`docs/assets/screenshot-*.png`、`demo.gif`，3 帧 5.4 秒）
- [x] 增加「功能边界 / 非目标」小节
- [x] 增加「当前限制」小节（单账号、Windows 优先、1GB 模型、抽取召回）
- [x] 增加英文摘要 `README.en.md`
- [x] 对外名称统一为「生活计划助手」（README、页面标题、登录页）

### 1.4 陌生人能否跑通

- [x] 验证 mock 模式全链路（health、登录、/api/me 均通过）
- [x] 新增 `npm run demo`：
  - 自动建演示用户并打印令牌；
  - 使用 mock provider；
  - 数据隔离在 `data/demo.db`；
  - 验收：`npm install && npm run demo` 两条命令可用。
- [x] `npm run doctor` 输出可读，缺模型时给明确指引
- [x] `npm run smoke` 全绿（33 项）
- [ ] 明确 Node 版本：`>=18`，至少在 18 / 20 / 22 各跑一次 smoke（当前只验证 18）
- [x] 加 GitHub Actions：`windows-latest` + Node 22 跑 `npm run smoke`（首次 push 后确认）
- [x] 明确跨平台态度：Windows 脚本优先，Linux/macOS 用手动 `node server/index.mjs`
- [x] 检查首次启动的引导：无令牌时控制台提示清楚

### 1.5 发布物

- [x] 打 tag：`v0.1.0`（指向 `4ce49d7`）
- [x] Release Notes 草稿：`docs/RELEASE-NOTES-v0.1.0.md`
- [x] 可选：本次未附 zip（GitHub 自动提供 Source code 压缩包）
- [x] 开启 GitHub Issues 模板：`.github/ISSUE_TEMPLATE/`（跑不起来 / 建议不对）
- [x] 开启 Discussions，用于使用场景交流

---

## 2. 推广路线

### 2.1 人群优先级：先技术圈，后普通用户

| 人群 | 在乎什么 | 首选渠道 | 转化特点 | 进入条件 |
|---|---|---|---|---|
| **A. 本地 LLM / self-hosted 玩家** | llama.cpp、SQLite、零云依赖 | dev.to、即刻 | star/issue 高，日常使用低 | 第 1 节完成即可 |
| **B. 数据敏感的效率工具用户** | 不上传、不要账号、可备份 | 少数派、即刻、知乎 | 中 | 有截图与稳定 demo |
| **C. 想开始跑步的普通人** | 具体计划、别让我想 | 小红书、B站 | 量大但门槛高 | 有演示视频/打包版 |

**顺序固定为 A → B → C。** 理由：A 能容忍源码部署，能提供最值钱的技术反馈；C 需要安装包和视频，当前不具备。

### 2.2 首月路线

| 周 | 目标 | 必须完成 | 验收 |
|---|---|---|---|
| **Week 0** | 可被传播 | 1.0 分支、1.1 许可证、1.2 清理、`npm run demo`、GIF/截图 | 无痕窗口能看仓库；两条命令跑起来 |
| **Week 1** | 技术圈首发 | dev.to、即刻、掘金；Issue 模板 | 至少 3 人明确跑通 |
| **Week 2** | 深度内容 | 掘金/知乎长文、FAQ、`good first issue` | 至少 3 条有效反馈 |
| **Week 3–4** | 普通用户 | 小红书图文、B站 3 分钟录屏、5 个真实试用 | 至少 1 个用户连续用满一周 |

### 2.3 首周时间表

| 时间 | 动作 | 产出 |
|---|---|---|
| D-2 | 完成第 1 节所有必须项 | 可公开的仓库 |
| D-1 | 录制 GIF、写三版文案、准备截图 | 素材包 |
| D0 | 仓库转 public、打 tag、发 Release | 发布链接 |
| D1 | 即刻、掘金 | 2 条帖子 |
| D2 | dev.to、掘金 | 1 篇英文帖 + 1 篇技术文 |
| D3 | 少数派、知乎回答 | 2 条面向效率用户的帖子 |
| D4 | 发布技术文《为什么让模型只写措辞，数字交给代码》 | 1 篇长文 |
| D5 | 跑步社群轻量分享（不涉疗效） | 1 条分享 |
| D6-7 | 集中回 issue、复盘数据 | 复盘记录 |

### 2.4 渠道矩阵

| 渠道 | 人群 | 形式 | 预期 | 风险 |
|---|---|---|---|---|
| 即刻 | 独立开发者、AI 使用者 | 短图文 + GIF | 曝光 | 转化低 |
| 少数派 | 效率工具用户 | 长文/Matrix 帖 | 高质量用户 | 审稿周期 |
| 掘金 | 国内开发者 | 架构文 | 长期搜索流量 | 与产品用户重合低 |
| 小红书 | 普通用户 | 「数据不出本机」图文 | 女性/健康人群 | 合规措辞要求高 |
| 知乎 | 搜索流量 | 回答「有没有本地 AI 助手」类问题 | 长尾 | 易被当成广告 |
| B站 | 普通用户 | 3 分钟录屏 | 信任度高 | 制作成本高 |

**三个内容角度，每个渠道只选一个主打**：

1. **隐私**：健康与作息数据只在自己电脑上，模型也在本机跑。
2. **架构**：数字由规则层计算，模型只负责措辞；模型可以写错话，但不能改数字。
3. **成本**：自用运营成本约 0 元/月，不需要订阅，不需要显卡也能先用 mock 模式看界面。

### 2.5 内容选题（按渠道分配）

1. 《我把计划里的数字从大模型手里拿走了》→ 掘金 / 知乎（架构）
2. 《1.5B 对话 + 3B 抽取：在家用 CPU 跑一个私人助手》→ dev.to（本地模型）
3. 《为什么你的 AI 助手总忘了你花生过敏》→ 小红书 / 即刻（记忆与证据）
4. 《一个 SQLite 文件装下全部数据》→ r/selfhosted / 少数派（隐私）
5. 《0 元/月跑一个私人计划助手》→ 即刻 / 知乎（成本）

### 2.6 发布节奏原则

- 首周只发 2–3 个渠道，**不要全渠道铺开**：没人回复的帖子会拉低后续账号权重。
- 每个渠道的帖子都带同一张 GIF，但文案按人群重写，不复制粘贴。
- 发布后 24 小时内必须回完所有评论；跑不起来的优先远程帮跑通。
- 不在健康类社区做「改善」「治疗」「减脂效果」承诺，只讲「计划与记录」。
- 不刷 star、不群发、不伪装普通用户；是作者就明说。

---

## 3. 验证指标

### 3.1 漏斗

```
曝光（帖子浏览）
  → 仓库访问（GitHub Traffic: views / unique visitors）
  → 克隆或下载（clones / Release downloads）
  → 跑通（issue/discussion 明确反馈）
  → 留下反馈（issue / discussion / fork）
  → 一周后仍在使用（自愿回访，无法自动统计）
```

### 3.2 目标

| 层级 | 指标 | 首周 | 首月 | 来源 |
|---|---|---|---|---|
| 曝光 | 各渠道总浏览 | 5,000 | 20,000 | 各平台后台 |
| 访问 | 仓库 unique visitors | 300 | 1,200 | GitHub Insights |
| 获取 | clones + Release downloads | 80 | 300 | GitHub Insights |
| 跑通 | 明确说「跑起来了」 | 3 | 10 | Issues / Discussions |
| 反馈 | 有效 issue / discussion | 3 | 12 | GitHub |
| 传播 | star / fork | 30 / 3 | 100 / 10 | GitHub |
| 产品 | 自愿反馈的建议采纳率 | ≥ 50% | ≥ 50% | 用户主动贴出的截图或描述 |

> 产品指标无法自动采集。若需要，发一个**自愿填写**的反馈 issue 模板，明确说明「填写即公开」，不做事后埋点。

### 3.3 复盘决策规则

- 跑通 ≥ 3 且反馈 ≥ 3：继续投入，进入第二批渠道。
- 跑通 < 3：先停下推广，把「一条命令跑起来」做到位。
- star 高但跑通为 0：卖点与体验不匹配，优先做 60 秒演示视频。
- 访问高、clone 低：改 README 首屏与 GIF，不加功能。
- 出现 3 次以上同类问题：写进 README 的「常见问题」，而不是逐个私聊。
- 有人提健康疗效需求：记录，但不接；对外话术不改。

### 3.4 每周记录模板

| 周次 | unique visitors | clones | downloads | 跑通 | issue | star | fork | 结论 |
|---|---|---|---|---|---|---|---|---|
| W__ | | | | | | | | |

---

## 4. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 默认分支是空壳 | 访客直接离开 | 发布前合并到 `main` 并验证匿名访问 |
| 无 LICENSE | 他人不能合法复用，企业用户直接离开 | 发布前必须加 |
| Windows-only 脚本 | Linux/macOS 用户第一步就失败 | README 明示，或补 `start.sh` / Dockerfile |
| 1GB 模型下载 | 试用流失 | mock 模式作为默认演示路径 |
| 健康合规 | 被举报或平台限流 | 全渠道禁用「诊断/治疗/改善」措辞，加免责声明 |
| 隐私叙事被埋点破坏 | 核心卖点崩塌 | 不引入任何统计脚本；指标只来自 GitHub |
| 维护者时间被 issue 吞掉 | 无法继续开发 | 首周每天固定 1 小时处理 issue，其余时间不响应 |
| 被当成「AI 健康教练」 | 期望错位 | 对外统一叫「生活计划助手」 |
| star 增长但不使用 | 虚假繁荣 | 以「跑通人数」和「有效反馈」为唯一推进依据 |

---

## 5. 文案草稿

### 一句话（中文）

> 一个跑在自己电脑上的生活计划助手：它先通过聊天了解你，再用代码守住过敏、伤病、预算这些硬约束，模型只负责把话说明白。数据不出本机。

### 一句话（英文）

> A local-first personal planning assistant. It learns about you through chat, enforces hard constraints in code, and lets the LLM handle only the wording. Your data never leaves your machine.

### dev.to 标题

> I built a local-first planner where the LLM cannot change the numbers

### 小红书标题

> 把作息和健康数据留在自己电脑里的 AI 助手，长什么样

### 首帖结构（所有渠道通用）

1. 一句痛点：通用 AI 记不住你的约束，也保不住你的数据。
2. 一张 GIF：聊天 → 档案 → 计划。
3. 三条能力：了解你、守约束、给具体计划。
4. 一条边界：不做诊断，不给用药建议。
5. 一个请求：跑一下，告诉我哪里卡住。

---

## 6. 执行看板

按依赖顺序推进，上一阶段未完成不进入下一阶段。

### P0：仓库可公开（阻塞项）

- [x] 合并 `develop` 到 `main` 并推送
- [x] 确认默认分支、About、topics、social preview
- [x] 加 LICENSE（AGPL-3.0-only）
- [x] 清理个人路径与历史密钥
- [x] 转 public，并验证匿名可见
- 验收：陌生人打开仓库能看到完整 README 与代码，且无个人信息。

### P1：可跑通（阻塞项）

- [x] `npm run demo` 可用（mock + 自动演示用户）
- [x] README 快速开始压缩到两条命令
- [x] `npm run smoke` 在干净环境全绿（33 项）
- [x] Windows CI 配置已加（`windows-latest` + Node 22）
- 验收：找 1 个没用过项目的人，按 README 独立跑通。

### P2：门面

- [x] 截图 3 张：聊天、档案证据、计划卡片
- [x] 演示 GIF（3 帧）
- [x] README 首屏重写（定位、截图位、命令、边界、限制）
- [x] 英文摘要
- 验收：不看其他材料，只看 README 能说出「它是什么、不是什么、怎么跑」。

### P3：发布物

- [x] tag `v0.1.0` + Release Notes
- [x] Issue 模板（跑不起来 / 建议不对）
- [x] Discussions 开启
- 验收：Release 页能独立完成下载与启动。

### P4：首发

草稿已备好：`docs/marketing/jike.md`、`juejin.md`、`zhihu.md`、`sspai.md`、`discussions.md`、`devto.md`。

- [x] 即刻
- [x] 掘金
- [ ] 少数派（未发布：需实名认证）
- [x] 知乎（文章已发）
- [x] GitHub Discussions（Show and tell，无需实名）
- [x] dev.to（英文开发者社区）
- 验收：24 小时内回完评论；记录每个渠道的访问与跑通数。

### P5：复盘与迭代

- [ ] 首周数据填入 3.4
- [ ] 按 3.3 决定继续投放还是回修产品
- [ ] 更新本文件的状态与下一阶段

---

## 7. 本期不做

- 出行建议器、更多饮食场景（先验证现有闭环）
- 行为埋点、账号体系、云端同步
- 应用商店上架、软著、ICP 备案
- 付费与定价（等有 10 个真实用户后再谈）
- 为推广而夸大功能或健康效果

---

## 8. 与产品开发的关系

- 产品功能优先级仍以 `docs/PLAN.md` 的里程碑为准；本文件只负责「发布与推广」。
- 两者冲突时：**先修发布阻塞项**（默认分支、许可证、一键 demo），再上新功能；因为没人能跑起来的版本，功能再多也无法验证。
- 任何面向用户的文案，必须先核对第 0.2 节的能力表；未验证的功能不写进 README、Release 或帖子。
- 每次推广动作完成后，在本文件第 6 节勾选，并记录日期与数据，不另建文档。

---

## 9. 执行记录

| 日期 | 动作 | 结果 |
|---|---|---|
| 2026-12-19 | 添加 AGPL-3.0 `LICENSE`，补 `package.json` 元数据 | 完成 |
| 2026-12-19 | 新增 `scripts/demo.mjs` 与 `npm run demo` | `health=true provider=mock`，令牌登录 `/api/me` 返回「演示用户」 |
| 2026-12-19 | README 首屏重写、`README.en.md`、页面统一改称「生活计划助手」 | 完成 |
| 2026-12-19 | 清理个人路径、删除 `git-proxy-fix.bat`、扫描历史密钥 | 仅命中占位符 |
| 2026-12-19 | 添加 `.github/workflows/smoke.yml`、Issue 模板、Release Notes 草稿 | 完成（Actions 首次运行待网页确认） |
| 2026-12-19 | `node scripts\smoke.mjs` | 33 项全部通过 |
| 2026-12-19 | `develop` 快进合并到 `main` 并推送 | `1b4e14b` |
| 2026-12-19 | 仓库转 public，补 About 描述、7 个 topics、social preview | 匿名可访问，API 返回 7 个 topics |
| 2026-12-19 | 清理 `192.168.100.2` 与 `C:\Users\zcf` 残留并推送 | `4ce49d7`；公开文件复检无命中 |
| 2026-12-19 | Issue 模板、Discussions 开启 | 已登录确认模板可选，欢迎帖已发 |
| 2026-12-19 | Release `v0.1.0` 重做到 `main` | tag 指向 `4ce49d7`，源码包不再含旧地址 |
| 2026-12-19 | GitHub Actions `smoke` | `main` / `develop` 共 6 次运行全部 success |
| 2026-12-19 | 生成 3 张截图与演示 GIF，README 加入界面展示 | `docs/assets/` |
| 2026-12-19 | 准备即刻 / 掘金 / 知乎首发草稿 | `docs/marketing/` |
| 2026-12-19 | 即刻首发 | https://web.okjike.com/u/121f39d7-0d52-4586-8980-cc677b558166/post/6b266004377d3c8ff942d502 |
| 2026-12-19 | 掘金长文首发 | https://juejin.cn/post/7720842651529101346 |
| 2026-12-19 | 少数派 Matrix 草稿完成 | 未发布：需实名认证（姓名+身份证） |
| 2026-12-19 | GitHub Discussions 首发 | https://github.com/SlowFirst/assistant/discussions/2 |
| 2026-12-19 | 知乎专栏首发 | https://zhuanlan.zhihu.com/p/2118012317216593640 |
| 2026-12-19 | dev.to 首发 | https://dev.to/slowfirst/i-built-a-local-first-planner-where-the-llm-cannot-change-the-numbers-pll |
| 待办 | 少数派（需实名，暂缓） | P4 |

---

## 10. GitHub 网页操作指引

> 以下步骤需要仓库管理员权限。按顺序做，每一步都给出验收点。

### 10.1 确认默认分支

1. 打开 `https://github.com/SlowFirst/assistant`。
2. 点 **Settings → General → Default branch**。
3. 若不是 `main`，点铅笔图标改成 `main`，确认 **Update**。
4. 回到仓库首页，确认文件列表里能看到 `core/`、`server/`、`web/`。

验收：首页显示的是完整代码，而不是只有一行 README。

### 10.2 转公开

1. **Settings → General → 页面最下方 Danger Zone → Change repository visibility**。
2. 选 **Change to public**，按提示输入仓库名 `SlowFirst/assistant` 确认。
3. 立刻用无痕窗口打开仓库，确认未登录也能看到 README 与代码。

验收：无痕窗口能访问；地址栏没有登录跳转。

> 不可逆提醒：公开后代码会被搜索引擎和第三方镜像抓取。确认 1.2 清理已完成再操作。

### 10.3 填 About 与 Topics

1. 仓库首页右侧 **About** 旁的齿轮图标。
2. Description 填：
   ```
   本地优先的个人生活计划助手：聊天了解你，代码守住硬约束，模型只写措辞。数据不出本机。
   ```
3. Website 可留空（没有官网时不要填 GitHub 自身）。
4. Topics 逐个添加：
   ```
   local-first
   privacy
   llm
   personal-assistant
   qwen
   sqlite
   self-hosted
   ```
5. 勾选 **Releases**、**Packages** 不需要；保存。

验收：仓库标题下方出现描述和 topics，搜索这些 topic 能找到仓库。

### 10.4 上传 social preview

1. **Settings → General → Social preview → Edit**。
2. 直接上传 `docs/assets/social-preview.png`（已生成，1280×640，约 170KB）。
3. 需要改文案时，编辑 `docs/assets/social-preview.html`，用 Edge 重新渲染：
   ```powershell
   & "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --disable-gpu --hide-scrollbars --window-size=1280,640 --screenshot="docs\assets\social-preview.png" "file:///E:/assistant/docs/assets/social-preview.html"
   ```
4. 没有界面截图前，这张卡片就是仓库的对外预览图；有截图后可替换。

验收：把仓库链接粘贴到聊天窗口，预览卡片显示的是自定义图，而不是默认头像。

### 10.5 开启 Issues 与 Discussions

1. **Settings → General → Features**。
2. 勾选 **Issues**（模板已在 `.github/ISSUE_TEMPLATE/`，无需再建）。
3. 勾选 **Discussions**，点 **Set up discussions**。
4. 建议分类：
   - General：使用交流
   - Ideas：功能建议
   - Q&A：跑不起来 / 配置问题
   - Show and tell：使用场景
5. 回到仓库 **Issues → New issue**，确认能看到「跑不起来」「建议不对」两个模板。

验收：新 issue 页面出现模板选择；Discussions 页面能发帖。

### 10.6 创建 v0.1.0 Release（绕过 tag 推送失败）

本地 `v0.1.0` tag 推送被网络重置，可直接在网页创建同名 tag：

1. 仓库首页右侧 **Releases → Draft a new release**。
2. **Choose a tag** 输入 `v0.1.0`，点 **Create new tag: v0.1.0 on publish**。
3. Target 选 **main**。
4. Release title 填 `v0.1.0`。
5. 描述直接复制 `docs/RELEASE-NOTES-v0.1.0.md` 的内容。
6. 可选：上传 `assistant-v0.1.0-win.zip`（不要包含 `data/`、`.env`、模型文件）。
7. 点 **Publish release**。
8. 发布后回到本地执行 `git fetch --tags`，确认远端 tag 已存在。

验收：Release 页面能独立完成「下载 → 解压 → `npm install` → `npm run demo`」。

### 10.7 检查 Actions

1. 打开 **Actions** 标签页。
2. 确认 `smoke` 工作流在 `main` 上有一次运行记录。
3. 若失败，点进去看是 `npm ci` 还是 `npm run smoke` 失败，把日志贴回来。
4. 若是首次运行提示需要启用 Actions，点 **I understand my workflows, go ahead and enable them**。

验收：`smoke` 显示绿色对勾。

### 10.8 公开后自检

- [x] 无痕窗口能看到 README、LICENSE、`.github/`、`core/`、`web/`
- [x] README 顶部 license / node 徽章正常显示
- [x] About 描述与 topics 已生效
- [x] Issues 模板可选（已登录确认）
- [x] Discussions 可发帖
- [x] Release 页面可下载，启动说明完整
- [x] Actions 的 `smoke` 通过
- [x] 仓库里搜索不到 `C:\Users\`、`192.168.`、真实邮箱、令牌
- [ ] 可选：个人主页把该仓库 Pin 到第一位

### 10.9 常见问题

| 现象 | 处理 |
|---|---|
| 转 public 后仍 404 | 等 1–2 分钟；确认不是浏览器缓存；确认仓库名大小写 |
| Actions 不运行 | Settings → Actions → General → 允许所有 actions；确认工作流在默认分支 |
| Release 选不到 tag | 用「Create new tag on publish」，目标分支选 `main` |
| Discussions 入口没有 | Settings → Features 里勾选后刷新页面 |
| social preview 不更新 | 平台有缓存，等几分钟或换无痕窗口 |

---

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-19 | 初稿：发布清单、首周渠道、验证指标 |
| 2026-12-19 | 补充现状诊断、人群优先级、首月路线、内容选题、执行看板、与产品开发的关系 |
| 2026-12-19 | 执行发布准备：许可证、演示模式、CI、Issue 模板、README 门面；记录执行结果 |
| 2026-12-19 | 完成公开与自检：topics、social preview、Release 重做、截图/GIF、渠道草稿 |
