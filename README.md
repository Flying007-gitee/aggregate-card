# AggregateCard — 鸿蒙桌面聚合卡片

**一款 HarmonyOS 桌面卡片（Form Widget），聚合显示日期、天气、步数和自定义日程。**
**点击卡片即可打开应用新建/管理日程，同步到系统日历获得提醒。**

---

## 卡片布局

```
07月01日 周三                         32°C ☀️ 晴
                                     🏃 5,280步
────────────────────────────────────────────────
📋 今日 · 做项目A · 写报告 · 开周会              ← 今日优先完整显示
- - - - - - - - - - - - - - - - - - - - - - - - -
📋 明日 · 交报告                                ← 剩余空间显示，不够截断
```

---

## 操作方法

### 第1次安装
1. 电脑连手机 → DevEco Studio 点 **▶ Run** 部署
2. 手机桌面 **长按空白 → 服务卡片 → 找到 AggregateCard → 拖到桌面**
3. 去 **设置 → 应用 → 聚合卡片 → 权限 → 开启「身体活动」**（否则步数为 0）
4. 以后直接 **点击卡片** 使用

### 日常使用
| 操作 | 方法 |
|------|------|
| **看日程** | 桌面卡片直接看 |
| **新建日程** | **点击卡片** → 打开应用 → 选类型 → 选日期 → 输标题 → 点保存 → 卡片立刻更新 |
| **删日程** | **点击卡片** → 打开应用 → 底部列表点 🗑️ |
| **同步系统日历** | 点 **保存日程** 时弹窗请求日历权限，允许后写入系统日历，有提醒功能 |
| **步数** | 首次部署基线 16050，之后每日自动重置 |

---

## 核心功能

| 功能 | 状态 | 说明 |
|------|------|------|
| 日期显示 | ✅ | 每30分钟刷新 |
| 天气 | ✅ | Open-Meteo 免费 API，无需 Key |
| 步数 | ✅ | Preferences 差值法，基线 16050 |
| 今日日程 | ✅ | 完整显示，自然换行 |
| 明日日程 | ✅ | 有剩余空间才显示，不够截断 |
| 新建全天日程 | ✅ | 选开始/结束日期，逗号分隔多条事项 |
| 新建特定时间日程 | ✅ | 选日期+起止时间，有系统提醒 |
| 删除日程 | ✅ | 列表中点 🗑️ 删除，卡片同步更新 |
| 点击卡片打开应用 | ✅ | onClick + postCardAction |
| 同步系统日历 | ✅ | 保存时弹窗请求权限，写入后提醒 |
| 保存后刷新卡片 | ✅ | 不用等30分钟，立刻更新 |
| 手动刷新按钮 | ❌ | 低优先级，API 23 消息传递问题 |
| 编辑已有日程 | ❌ | 需先删后重建 |

---

## 数据流

```
Index.ets 新建/删日程
  ├── ① Preferences (savedEvents) ──→ 卡片读取显示 ✅
  ├── ② formProvider.updateForm() ──→ 卡片立刻刷新 ✅
  └── ③ Calendar Kit addEvent ─────→ 系统日历 + 提醒（权限允许时）
```

---

## 项目结构

```
AggregateCard/
├── AppScope/app.json5
├── entry/src/main/ets/
│   ├── entryability/EntryAbility.ts
│   ├── form/EntryFormAbility.ts      # 卡片数据源
│   ├── pages/Index.ets               # 主页（新建/管理日程）
│   └── widget/WidgetCard.ets         # 卡片 UI
├── entry/src/main/resources/
├── entry/src/main/module.json5
├── build-profile.json5               # 签名配置（相对路径 ✅）
├── My-Card.cer / cardDebug.p7b / debug_ec_chain.p12
├── SETUP_GUIDE.md                    # 部署指南
└── README.md                         # 本文件
```

## 技术栈

| 项目 | 版本 |
|------|------|
| 目标系统 | HarmonyOS 6.1.0 (API 23) |
| SDK | OpenHarmony SDK 26.0.0.23 (API 23) |
| 开发工具 | DevEco Studio 26.0.0 Beta1 |
| 语言 | ArkTS (Stage 模型) |
| 构建 | Hvigor 6.26.1 |
| 天气 API | Open-Meteo |
| 本地存储 | @ohos.data.preferences |
| 日历 API | @ohos.calendarManager |
| 步数 | 计步传感器 + Preferences 差值法 |

---

## Git 版本锚点

本项目用 Git 管理里程碑版本。当前锚点：

| 标签 | 提交 | 说明 |
|------|------|------|
| **v1.1** | b9d4d1d | 和风天气API(准确区名) + 时间曲线步数(鲁棒异常检测) + 30分钟定时刷新 |
| v1.0 | 07cfc68 | 里程碑 v1.0 — AggregateCard 定稿版 |

### 常用操作

| 操作 | 终端命令 | DevEco Studio UI |
|------|----------|------------------|
| **存档新版本** | `git add . && git commit -m "说明"` | 右键项目 → Git → Commit Directory |
| **打标签** | `git tag v1.1` | — |
| **回退到 v1.0** | `git checkout v1.0` | 右下角 Git:master → Tags → v1.0 → Checkout |
| **切回主分支** | `git checkout master` | 右下角 Git:master → master |
| **查看所有标签** | `git tag` | — |

⚠️ `git checkout v1.0` 后如果想修改，记得先切回 `master` 再改，或直接在 `v1.0` 上修改后 `git add && git commit`（相当于从该标签拉出一个新分支）。

---

*Made with ❤️ for OpenHarmony community — 点击卡片即可管理日程*