<p align="center">
  <img src="boss-extension/icons/icon128.png" width="72" alt="Boss海投助手">
</p>

<h1 align="center">BossJob Helper · Boss海投助手</h1>

<p align="center">在 BOSS 直聘网页上筛选职位、按岗位写招呼语、核对投递结果，沟通前还能查公司。</p>

<p align="center">
  <a href="https://github.com/h1077/BossJob-Helper/releases/download/v1.3.0/boss-extension.1.3.0.zip"><strong>下载插件 v1.3.0</strong></a> ·
  <a href="#安装与更新">安装与更新</a> ·
  <a href="CHANGELOG.md">更新记录</a> ·
  <a href="https://github.com/h1077/BossJob-Helper/issues/new/choose">反馈问题</a>
</p>

**适用于 Edge 和 Chrome。** 扩展可独立运行，无需安装桌面端、Python 或 Node.js。AI 功能需要自备服务商的 API Key。

第一次使用，建议先点 **试运行 3 个岗位（不发送）**。看过岗位和招呼语后，再决定由自己勾选，还是按筛选条件自动投递。

[常见问题](docs/FAQ.md) · [同一份简历，三种招呼语](docs/AI-EXAMPLES.md) · [数据与权限](PRIVACY.md)

![24 秒演示，从设置投递目标、排序和预览，到挑选岗位、启动投递并核对结果](docs/images/walkthrough.gif)

> 演示由 v1.3.0 扩展界面截图编排而成。简历、公司、岗位、投递结果、背调内容和职位页背景均为示例，未实际发送。

<details>
<summary>展开查看完整的岗位任务面板</summary>

![岗位任务面板，左侧管理简历，右侧设置岗位、城市、完整投递目标和执行方式](docs/images/task.png)

</details>

## 安装与更新

1. 下载 [boss-extension.1.3.0.zip](https://github.com/h1077/BossJob-Helper/releases/download/v1.3.0/boss-extension.1.3.0.zip)，解压到准备长期保留的位置。
2. 在地址栏输入 `edge://extensions/` 或 `chrome://extensions/`，打开开发者模式。
3. 点击「加载解压缩的扩展」或「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的 **boss-extension** 文件夹。
4. 登录 [BOSS 直聘](https://www.zhipin.com/)，刷新已打开的页面，点击浏览器工具栏里的「Boss海投助手」图标。

**从旧版升级**　先停止正在执行的任务。旧版如有「本地配置备份」，请先导出。将新版文件放到原扩展目录，在扩展管理页点击「重新加载」，再刷新 BOSS 页面。核对版本、简历、AI 设置和定时计划后再运行。

## 第一次投递

| 步骤 | 在哪里操作 | 需要做什么 |
| --- | --- | --- |
| 1. 连接模型 | AI 服务 | 选择 DeepSeek、OpenAI 或硅基流动，填写 API Key，选择模型并测试连接。 |
| 2. 提供经历 | 岗位任务 → 导入简历 | 粘贴简历原文，或导入 MD / TXT 文件。「分析简历」可选，同一份简历的分析可复用。 |
| 3. 设置目标 | 岗位任务 → 本轮投递 | 填写关键词、城市和完整投递目标。常用条件可以保存为方案。 |
| 4. 看预览 | 试运行 3 个岗位（不发送） | 根据岗位卡片生成预览，不建立联系、不发送消息。试运行仍可能产生模型费用。 |
| 5. 选方式 | 岗位任务 → 收集后 | 「由我挑选」先收集再勾选。「自动投递」会直接处理符合条件的岗位。也可单独设置定时计划。 |

> [!IMPORTANT]
> 「开始自动投递」和「投递选中岗位」会启动真实投递。发送前请核对简历与筛选条件。图片简历和 BOSS 附件简历分别设置，导入的简历文字用于匹配和生成内容。

想了解招呼语怎么随岗位变化？[看同一段工厂项目经历如何分别用于开发、售前和交付](docs/AI-EXAMPLES.md)。

## 怎样筛选和挑选岗位

例如，在深圳找产品经理，期望月薪 15–30K，偏好企业软件和数据产品。可以把「产品经理」作为关键词，把具体方向放到「高级筛选」的方向偏好里。这样会优先排列相关岗位，仍可看到其他可能合适的机会。

- **先筛条件**　支持月薪区间、福利、双休、工作时间、猎头过滤、公司黑名单和否决词。薪资面议或无法识别时会标注待确认。
- **再看顺序**　简历关键词和方向偏好影响排序。同等匹配时优先展示选中的招聘者活跃状态，最长未活跃天数单独生效。
- **最后选岗位**　在「挑选岗位」里搜索公司或职位，按薪资排序，查看详情，取消不想投的岗位。正式投递前会结合完整职位描述和个人资料判断适配情况并生成招呼语。

![挑选岗位，左侧按公司勾选，右侧查看职位描述和排序依据](docs/images/review.png)

<details>
<summary>展开查看高级筛选、工作时间和方向偏好</summary>

![高级筛选中的薪资范围、双休、活跃状态和简历关键词辅助排序](docs/images/filters.png)

</details>

## 怎样核对投递结果

**已确认沟通**和**完整投递**分开统计。例如，你启用了图片简历，招呼语已确认发送，但图片没有确认成功，这个岗位会显示为部分完成。插件会继续在原搜索范围内补充岗位，所以沟通次数可能超过完整投递目标。

「投递信息」按成功、筛选排除、跳过、失败、待确认和未完成分类。遇到发送结果不确定的情况，先查看对应会话，避免重复联系。任务可暂停、继续或停止。

![投递信息，示例中检查了 8 个岗位，筛选排除 2 个，完整投递 6 个](docs/images/results.png)

## 聊天与公司背调

### 回复招聘方

在「AI 沟通」中选择关闭、只生成草稿或自动回复。建议先用草稿检查事实和语气。自动回复需要保持 BOSS 聊天页打开，针对当前可识别会话的新消息生效。切换招聘方后请核对会话状态，开启前的历史消息不会自动补回。已有消息可在聊天页点「生成回复」。

### 了解公司，再决定问什么

从职位详情页或聊天页的「AI 公司背调」发起查询。职位页有工商信息时，先核对公司全称。遇到同名、品牌简称或外包岗位，还要向招聘方确认实际签约主体。

![示例职位右侧的 AI 公司背调卡片，显示公司全称、来源线索和待确认事项](docs/images/research.png)

一次点击先展示初步检索结果，再复查重点信息。完整报告可查看业务、员工反馈、岗位追问、核实变化、资料来源及耗时费用。**检索到链接不代表原文已核实**，重要结论请点开来源核对。

联网背调需要 DeepSeek 官方接口与 Flash 模型。仅提交公开的企业、岗位信息和复查线索，聊天内容只在本地用于整理追问。报告保存在当前浏览器本地，再次查看可复用，主动更新才重新查询。

<details>
<summary>展开查看完整报告示例</summary>

![公司背调报告，区分来源摘录和有待向招聘方确认的出差问题](docs/images/report.png)

</details>

## 数据、费用与排查

- **数据去向**　扩展在浏览器本地保存配置、简历、投递记录和报告。使用简历分析、匹配、招呼语或 AI 回复时，所需的简历、岗位或对话内容会发送给你配置的 AI 服务，可能产生费用。
- **更换电脑**　在「AI 服务 → 本地配置备份」导出设置。备份含简历文字和图片，不含 API Key 和投递记录。恢复后需重新核对密钥，定时计划默认保持关闭。
- **遇到异常**　在「日志」查看运行过程和技术详情。需要复现时可以开启「测试记录」，标记问题发生的时刻，再结束并导出 JSON。分享前请检查敏感信息，不要公开密钥、简历、聊天原文或配置备份。
- **页面或登录异常**　出现登录、验证或平台额度提示时，先查看 BOSS 页面。请遵守平台规则，谨慎使用自动发送功能。

[图片未确认、自动回复与升级排查](docs/FAQ.md) · [权限用途与数据清除](PRIVACY.md) · [报告故障、提建议或咨询](https://github.com/h1077/BossJob-Helper/issues/new/choose)

## 源码与许可

[`boss-extension/`](boss-extension/) 是可以直接加载的 Manifest V3 扩展目录。无需构建，修改后在扩展管理页重新加载并刷新 BOSS 页面。

| 源码入口 | 主要职责 |
| --- | --- |
| [manifest.json](boss-extension/manifest.json) | 浏览器权限、页面匹配和脚本入口 |
| [sidepanel.js](boss-extension/src/sidepanel.js) · [overlay-host.js](boss-extension/src/overlay-host.js) | 任务面板和页面浮窗 |
| [background.js](boss-extension/src/background.js) · [content-search.js](boss-extension/src/content-search.js) | 任务调度、职位收集与投递 |
| [greeting-policy.js](boss-extension/src/greeting-policy.js) · [content-chat.js](boss-extension/src/content-chat.js) | 招呼语策略与聊天页操作 |
| [company-research.js](boss-extension/src/company-research.js) · [chat-assistant-panel.js](boss-extension/src/chat-assistant-panel.js) | 公司查询、报告与会话辅助 |

本项目沿用 [AGPL-3.0](LICENSE)。感谢 [JobCopilot](https://github.com/huluobo2237-pixel/JobCopilot)，原项目许可见[第三方声明](THIRD_PARTY_NOTICES.md)。
